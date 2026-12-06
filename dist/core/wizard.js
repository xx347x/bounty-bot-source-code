/**
 * Setup wizards.
 *
 * The problem this solves: `,verification setup #channel @role "text"` asks a
 * person to know three things before they can start, and punishes them with a
 * usage error if they get the order wrong. A wizard asks one question at a
 * time using Discord's own pickers, so a channel is chosen from a list rather
 * than typed, and nothing can be malformed.
 *
 * Any module can declare a wizard; this file owns the state, the rendering,
 * the back button, and expiry.
 */
import { ActionRowBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, MessageFlags, ModalBuilder, RoleSelectMenuBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, } from 'discord.js';
import { cid } from './client.js';
import { buildEmbed, button as makeButton, PALETTE } from './branding.js';
import { redis } from './cache.js';
import { logger } from './logger.js';
export const WIZARD_NS = 'wiz';
/** Rejects if the promise has not settled within `ms`, so nothing blocks the
 * interaction response. */
function withTimeout(promise, ms) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref()),
    ]);
}
const TTL_SECONDS = 900; // 15 minutes, matching Discord's interaction token life
export class WizardRunner {
    client;
    wizards = new Map();
    constructor(client) {
        this.client = client;
    }
    register(wizard) {
        this.wizards.set(wizard.id, wizard);
    }
    /** Starts a wizard from a prefix command. */
    async start(ctx, wizardId) {
        const wizard = this.wizards.get(wizardId);
        if (!wizard)
            throw new Error(`Unknown wizard: ${wizardId}`);
        const session = {
            wizard: wizardId,
            guildId: ctx.guild.id,
            userId: ctx.author.id,
            step: 0,
            answers: {},
        };
        const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        await this.save(token, session);
        const payload = this.render(wizard, session, token);
        return ctx.send({
            embeds: payload.embeds,
            components: payload.components,
        });
    }
    /**
     * Modal submits only expose update() when the modal came from a message
     * component, so every edit goes through here rather than guessing.
     */
    async edit(interaction, payload) {
        if (interaction.isModalSubmit()) {
            if (interaction.isFromMessage())
                await interaction.update(payload);
            else
                await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
            return;
        }
        await interaction.update(payload);
    }
    /** Component router entry point. */
    async handle(interaction, args) {
        const [action, token] = args;
        const session = await this.load(token);
        if (!session) {
            await interaction.reply({
                content: 'That setup expired. Run the command again — nothing was saved.',
                flags: MessageFlags.Ephemeral,
            }).catch(() => undefined);
            return;
        }
        // Someone else's setup. Say so rather than silently doing nothing.
        if (interaction.user.id !== session.userId) {
            await interaction.reply({
                content: `<@${session.userId}> started this setup. Run the command yourself to do your own.`,
                flags: MessageFlags.Ephemeral,
            }).catch(() => undefined);
            return;
        }
        const wizard = this.wizards.get(session.wizard);
        if (!wizard)
            return;
        const step = wizard.steps[session.step];
        switch (action) {
            case 'cancel': {
                await withTimeout(redis.del(key(token)), 1500).catch(() => undefined);
                await this.edit(interaction, {
                    embeds: [buildEmbed({}, {
                            tone: 'warn',
                            title: 'Setup cancelled',
                            description: 'Nothing was changed.',
                        })],
                    components: [],
                });
                return;
            }
            case 'back': {
                session.step = Math.max(session.step - 1, 0);
                delete session.answers[wizard.steps[session.step].id];
                await this.save(token, session);
                await this.edit(interaction, this.render(wizard, session, token));
                return;
            }
            case 'skip': {
                await this.advance(interaction, wizard, session, token);
                return;
            }
            // A text step shows a button that opens the modal, because a modal
            // cannot be the response to a select menu.
            case 'open': {
                if (step.kind !== 'text' || interaction.isModalSubmit())
                    return;
                await interaction.showModal(this.modal(step, token));
                return;
            }
            case 'answer': {
                let value;
                if (interaction.isModalSubmit()) {
                    value = interaction.fields.getTextInputValue('value').trim();
                    if (step.kind === 'text' && step.validate) {
                        const problem = step.validate(value);
                        if (problem) {
                            await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
                            return;
                        }
                    }
                }
                else if ('values' in interaction && Array.isArray(interaction.values)) {
                    // Channel, role and string pickers all answer the same way.
                    value = interaction.values[0];
                }
                if (value === undefined)
                    return;
                session.answers[step.id] = value;
                await this.advance(interaction, wizard, session, token);
                return;
            }
        }
    }
    async advance(interaction, wizard, session, token) {
        session.step += 1;
        if (session.step >= wizard.steps.length) {
            await withTimeout(redis.del(key(token)), 1500).catch(() => undefined);
            // Acknowledge before the feature does its work, which may take seconds.
            await this.edit(interaction, {
                embeds: [buildEmbed({}, { title: wizard.title, description: 'Setting everything up…' })],
                components: [],
            });
            try {
                await wizard.complete(interaction, session.answers);
            }
            catch (err) {
                logger.error({ err, wizard: wizard.id }, 'wizard completion failed');
                // The interaction may be updated, replied or neither by this point,
                // so try each route rather than assuming one. A silent failure here
                // is what makes a setup look like it simply does nothing.
                const reason = err instanceof Error && err.message.length < 200
                    ? err.message
                    : 'Something failed while applying the setup.';
                const payload = {
                    embeds: [buildEmbed({}, {
                            tone: 'danger',
                            title: 'That did not finish',
                            description: `${reason}\n\nNothing partial was left behind — run the command again.`,
                        })],
                    components: [],
                };
                await interaction.editReply(payload)
                    .catch(() => interaction.followUp({ ...payload, flags: MessageFlags.Ephemeral }))
                    .catch(() => interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }))
                    .catch(() => undefined);
            }
            return;
        }
        await this.save(token, session);
        await this.edit(interaction, this.render(wizard, session, token));
    }
    /* ----------------------------------------------------------- rendering */
    render(wizard, session, token) {
        const step = wizard.steps[session.step];
        const total = wizard.steps.length;
        const embed = buildEmbed({}, {
            color: PALETTE.violet,
            title: step.question,
            description: [
                session.step === 0 && wizard.intro ? wizard.intro : null,
                step.hint,
            ].filter(Boolean).join('\n\n') || undefined,
            footer: `${wizard.title} · step ${session.step + 1} of ${total}`,
            fields: Object.keys(session.answers).length
                ? [{ name: 'So far', value: this.summary(wizard, session) }]
                : [],
        });
        const rows = [];
        switch (step.kind) {
            case 'channel':
                rows.push(new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder()
                    .setCustomId(cid.build(WIZARD_NS, 'answer', token))
                    .setPlaceholder('Pick a channel')
                    .setChannelTypes(step.channelTypes ?? [ChannelType.GuildText])
                    .setMaxValues(1)));
                break;
            case 'role':
                rows.push(new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder()
                    .setCustomId(cid.build(WIZARD_NS, 'answer', token))
                    .setPlaceholder('Pick a role')
                    .setMaxValues(1)));
                break;
            case 'choice':
                rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
                    .setCustomId(cid.build(WIZARD_NS, 'answer', token))
                    .setPlaceholder('Choose one')
                    .addOptions(step.options.map((o) => ({
                    value: o.value, label: o.label, description: o.description, emoji: o.emoji,
                })))));
                break;
            case 'text':
                rows.push(new ActionRowBuilder().addComponents(makeButton({
                    id: cid.build(WIZARD_NS, 'open', token),
                    label: session.answers[step.id] ? 'Edit answer' : 'Type it in',
                    style: ButtonStyle.Secondary,
                })));
                break;
        }
        const nav = [];
        if (session.step > 0)
            nav.push(makeButton({ id: cid.build(WIZARD_NS, 'back', token), label: 'Back' }));
        if (step.optional)
            nav.push(makeButton({ id: cid.build(WIZARD_NS, 'skip', token), label: 'Skip' }));
        nav.push(makeButton({ id: cid.build(WIZARD_NS, 'cancel', token), label: 'Cancel', style: ButtonStyle.Danger }));
        rows.push(new ActionRowBuilder().addComponents(nav));
        return { embeds: [embed], components: rows };
    }
    /** Answers so far, rendered as mentions rather than raw IDs. */
    summary(wizard, session) {
        return wizard.steps
            .filter((s) => session.answers[s.id] !== undefined)
            .map((s) => {
            const value = session.answers[s.id];
            const shown = s.kind === 'channel' ? `<#${value}>`
                : s.kind === 'role' ? `<@&${value}>`
                    : s.kind === 'choice' ? (s.options.find((o) => o.value === value)?.label ?? value)
                        : value.length > 60 ? `${value.slice(0, 60)}…` : value;
            return `**${s.question.replace(/\?$/, '')}** — ${shown}`;
        })
            .join('\n')
            .slice(0, 1000) || 'Nothing yet';
    }
    modal(step, token) {
        return new ModalBuilder()
            .setCustomId(cid.build(WIZARD_NS, 'answer', token))
            .setTitle(step.question.slice(0, 45))
            .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
            .setCustomId('value')
            .setLabel(step.label.slice(0, 45))
            // Examples live here, so they are visible while typing rather
            // than in a usage error after getting it wrong.
            .setPlaceholder(step.placeholder ?? '')
            .setStyle(step.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
            .setMaxLength(step.maxLength ?? 1000)
            .setRequired(!step.optional)));
    }
    /* -------------------------------------------------------------- state */
    /**
     * Redis with a hard 2-second ceiling. The interaction must be answered
     * inside Discord's 3-second window, so a slow or unreachable store must
     * never be waited on indefinitely — that was the "bot took too long to
     * respond" on setup. An in-memory fallback keeps a wizard usable even with
     * Redis down, for the length of one sitting.
     */
    memory = new Map();
    async save(token, session) {
        this.memory.set(token, session);
        setTimeout(() => this.memory.delete(token), TTL_SECONDS * 1000).unref();
        await withTimeout(redis.set(key(token), JSON.stringify(session), 'EX', TTL_SECONDS), 2000).catch(() => undefined);
    }
    async load(token) {
        const cached = this.memory.get(token);
        if (cached)
            return cached;
        try {
            const raw = await withTimeout(redis.get(key(token)), 2000);
            return raw ? JSON.parse(raw) : null;
        }
        catch {
            return null;
        }
    }
}
const key = (token) => `bounty:wizard:${token}`;
export function registerWizards(client, runner) {
    client.registerComponent({
        namespace: WIZARD_NS,
        execute: (interaction, args) => runner.handle(interaction, args),
    });
}
//# sourceMappingURL=wizard.js.map