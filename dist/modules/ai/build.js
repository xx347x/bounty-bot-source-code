/**
 * `/ai build`: the AI builds a small website with the person's own key, and shows its work as it goes
 * (hesis, 2026-11-26: "make the website build send embeds of the bot's thinking … like Claude sends pills of its
 * thoughts … thin, like one line, and a small button underneath … images in the thought pills … a dropdown to
 * show the image in full").
 *
 * Each step is its own thin card ("pill"): one grey line, the verb then the thing in white ("Created index.html"),
 * a small thought-bubble button underneath that shows the whole step privately (the thought, the file, the
 * change), and, on a screenshot step, the screenshot as a small picture in the line (uploaded as an emoji, see
 * preview.js) with a dropdown to see it full size. A step being worked on shows a spinner and "…", and turns into
 * its finished line when done.
 *
 * The steps are the real work, not decoration:
 *   1. the plan (with the model's own thinking where the provider returns it, else its written notes, labelled
 *      "Planned" rather than "Thought")
 *   2. each file written (and what the model thought while writing it, when it shares that)
 *   3. a screenshot of the site (preview.js)
 *   4. the model looks at the screenshot and its files and fixes up to four things, each shown as a diff
 *   5. another screenshot if anything changed
 *   6. the finished site: the files attached, plus the whole thing as one HTML file
 *
 * It runs only on the person's own key (core/byok.js): a site is a long answer, and bounty's shared AI allowance
 * isn't for that. One build at a time per person, three at a time in all. A finished build's steps stay viewable
 * for six hours (in memory: after a restart the buttons say the build has gone).
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, PermissionFlagsBits, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder,
} from 'discord.js';
import { randomBytes } from 'node:crypto';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { AiError } from '../../core/ai.js';
import { parseJson } from '../../core/aiweb.js';
import { ownChat } from '../../core/byok.js';
import { logger } from '../../core/logger.js';
import { screenshot, thumbEmoji } from './preview.js';
import { modelIcon, prettyModel } from './ui.js';

export const NS = 'aibuild';
const MAX_PILLS = 24;
const KEEP_MS = 6 * 3600_000;
const sessions = new Map();
const running = new Set();

const SYSTEM = [
    'You build small static websites: plain HTML, CSS and JavaScript that open straight from the files, with no build step and no frameworks (Google Fonts are fine).',
    'Make them look finished and modern, work on phones, and use believable placeholder text, never lorem ipsum.',
    'Never copy a real company\'s site, logo, or login, payment or account pages, and never make anything meant to deceive people or collect their details; if asked for that, build a clearly fictional version instead.',
    'Follow the answer format you are asked for exactly.',
].join(' ');

/* ------------------------------------------------------------------ pills */
const td = (s) => new TextDisplayBuilder().setContent(s);
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const esc = (s) => String(s).replace(/([*_~`|])/g, '\\$1');
/** One emoji as discord.js wants it on a button or option. */
function emojiOf(str) {
    const m = /^<(a?):(\w+):(\d+)>$/.exec(String(str ?? ''));
    return m ? { id: m[3], name: m[2], animated: Boolean(m[1]) } : str || undefined;
}
/** The gist of a thought for its one line: its first sentence, short, with no markdown. */
function gist(text, max = 70) {
    const plain = String(text).replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
    const first = plain.split(/(?<=[.!?])\s/)[0] ?? plain;
    if (first.length <= max)
        return first.replace(/[.:;]$/, '');
    const cut = first.slice(0, max);
    return `${cut.slice(0, cut.lastIndexOf(' ') > 30 ? cut.lastIndexOf(' ') : max).replace(/[,;:]$/, '')}…`;
}
/** Splits thinking into its paragraphs, leaving out scraps. */
const paragraphs = (texts, most) => texts.flatMap((t) => String(t).split(/\n\s*\n/)).map((p) => p.trim()).filter((p) => p.length > 24).slice(0, most);

/**
 * A step as a thin card. `step` is { icon?, verb, object, suffix?, kind, detail?, image? }; `working` shows it as
 * still going (spinner, "…", no button yet).
 */
function pill(step, token, index, working = false) {
    const line = `-# ${working ? `${emoji('loading')} ` : step.icon ? `${step.icon} ` : ''}${step.verb} **${esc(step.object)}**${working ? '…' : step.suffix ? ` · ${step.suffix}` : ''}`;
    const container = new ContainerBuilder();
    const files = [];
    if (step.image && !working) {
        if (step.thumb) {
            // The screenshot as a small picture in the line itself, like the file rows in Claude.
            container.addTextDisplayComponents(td(`-# ${step.thumb} ${step.verb} **${esc(step.object)}**${step.suffix ? ` · ${step.suffix}` : ''}`));
        }
        else {
            // No small picture could be made: the picture goes at the side instead.
            const name = `step-${index}.${step.image.ext}`;
            files.push(new AttachmentBuilder(step.image.buffer, { name }));
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(td(line)).setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${name}`)));
        }
        container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(cid.build(NS, 'pick', token, String(index)))
            .setPlaceholder('See more')
            .addOptions(
                { label: 'See the screenshot full size', value: 'image', emoji: emojiOf(emoji('eye')) },
                { label: 'About this screenshot', value: 'detail', emoji: emojiOf(emoji('think')) },
            )));
    }
    else {
        container.addTextDisplayComponents(td(line));
        if (!working && step.kind !== 'header')
            container.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder()
                .setCustomId(cid.build(NS, 'see', token, String(index))).setStyle(ButtonStyle.Secondary).setEmoji(emojiOf(emoji('think')))));
    }
    return { components: [container], flags: MessageFlags.IsComponentsV2, files, attachments: [], allowedMentions: { parse: [] }, keepIcons: true };
}

/** What a step's button shows, only to whoever pressed it. */
function detailCard(step, showImage) {
    const c = new ContainerBuilder().addTextDisplayComponents(td(`### ${step.verb} ${esc(step.object)}`));
    const files = [];
    if (showImage && step.image) {
        const name = `full.${step.image.ext}`;
        files.push(new AttachmentBuilder(step.image.buffer, { name }));
        c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`)));
    }
    else if (step.kind === 'code') {
        const body = String(step.detail ?? '').replace(/```/g, '`​``');
        const lang = (step.object.split('.').pop() ?? '').replace('js', 'js');
        c.addTextDisplayComponents(td(`\`\`\`${lang}\n${clip(body, 3400)}\n\`\`\``));
        if (body.length > 3400) {
            // A Components V2 message only shows a file that a File component names.
            files.push(new AttachmentBuilder(Buffer.from(step.detail, 'utf8'), { name: step.object }));
            c.addTextDisplayComponents(td('-# That is the start of it. The whole file:'));
            c.addFileComponents(new FileBuilder().setURL(`attachment://${step.object}`));
        }
    }
    else if (step.kind === 'diff') {
        c.addTextDisplayComponents(td(`${step.why ? `${step.why}\n` : ''}\`\`\`diff\n${clip(String(step.detail ?? '').replace(/```/g, '`​``'), 3300)}\n\`\`\``));
    }
    else {
        c.addTextDisplayComponents(td(clip(step.detail || 'Nothing more to show for this step.', 3600)));
    }
    if (step.note)
        c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents(td(`-# ${step.note}`));
    return { components: [c], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, files, allowedMentions: { parse: [] }, keepIcons: true };
}

/* ------------------------------------------------------------------ the build */
const FILE_NAME = /^[a-z0-9][a-z0-9-]{0,30}\.(html|css|js)$/;
const unfence = (text) => {
    const m = /^\s*```[\w-]*\n([\s\S]*?)\n?```\s*$/.exec(String(text));
    return (m ? m[1] : String(text)).trim() + '\n';
};
const lines = (text) => String(text).split('\n').length;
/** The site as one file: the stylesheet and script put inside the page. */
function singleFile(files) {
    let html = files['index.html'] ?? '';
    for (const [path, body] of Object.entries(files)) {
        if (path.endsWith('.css'))
            html = html.replace(new RegExp(`<link[^>]+href=["']\\.?/?${path.replace('.', '\\.')}["'][^>]*>`, 'i'), () => `<style>\n${body}</style>`);
        if (path.endsWith('.js'))
            html = html.replace(new RegExp(`<script[^>]+src=["']\\.?/?${path.replace('.', '\\.')}["'][^>]*>\\s*</script>`, 'i'), () => `<script>\n${body}</script>`);
    }
    return html;
}
const filesText = (files, each = 14_000) => Object.entries(files).map(([p, b]) => `--- ${p} ---\n${clip(b, each)}`).join('\n\n');

/** Can bounty post in this channel itself? Then the pills go there (and can be edited); otherwise as replies. */
function poster(ctx) {
    const ch = ctx.channel;
    const me = ctx.guild?.members?.me;
    const can = ch?.send && (!ctx.guild || ch.permissionsFor?.(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]));
    return can ? (payload) => ch.send(payload) : (payload) => ctx.send(payload);
}

export async function runBuild(ctx, idea, link) {
    const user = ctx.author.id;
    if (running.has(user))
        throw new AiError('You already have a site being built. Wait for it to finish.');
    if (running.size >= 3)
        throw new AiError('Three sites are being built right now. Try again in a minute.');
    running.add(user);
    const token = randomBytes(9).toString('base64url');
    const session = { owner: user, steps: [], until: Date.now() + KEEP_MS };
    sessions.set(token, session);
    for (const [k, v] of sessions)
        if (v.until < Date.now()) sessions.delete(k);
    const model = link.model;
    const send = poster(ctx);
    let first = true;
    /** Posts a step; returns a handle to finish it. Past MAX_PILLS, steps are kept for the summary but not posted. */
    const post = async (step, working = false) => {
        const i = session.steps.push(step) - 1;
        if (i >= MAX_PILLS)
            return { i, msg: null };
        const payload = pill(step, token, i, working);
        const msg = first ? await ctx.send(payload).catch(() => null) : await send(payload).catch((err) => { logger.debug({ err: err?.message }, 'pill not sent'); return null; });
        first = false;
        return { i, msg };
    };
    const finish = async (handle, patch) => {
        Object.assign(session.steps[handle.i], patch);
        if (handle.msg?.edit)
            await handle.msg.edit(pill(session.steps[handle.i], token, handle.i)).catch((err) => logger.debug({ err: err?.message }, 'pill not updated'));
    };
    // A whole file can take a few minutes to write, so these wait longer than a chat answer does.
    const ask = (content, opts = {}) => ownChat(link, { system: SYSTEM, messages: [{ role: 'user', content, ...(opts.images ? { images: opts.images } : {}) }], maxTokens: opts.maxTokens ?? 2000, thinking: opts.thinking ?? false, timeoutMs: 240_000 });
    const thoughtPills = async (result, notes, most) => {
        const real = paragraphs(result.thoughts ?? [], most);
        if (real.length) {
            for (const p of real)
                await post({ verb: 'Thought', object: gist(p), kind: 'thought', detail: p });
            return real.length;
        }
        for (const n of (notes ?? []).slice(0, most))
            await post({ verb: 'Planned', object: gist(n), kind: 'note', detail: n, note: 'A note the model wrote about its plan. It didn\'t share its thinking for this step.' });
        return 0;
    };

    try {
        await post({ kind: 'header', icon: modelIcon(model), verb: `${prettyModel(model)} is building`, object: gist(idea, 60), detail: idea });

        /* 1. the plan */
        const thinking = await post({ verb: 'Thinking about', object: 'your site', kind: 'thought' }, true);
        const planned = await ask(`Plan a website for this request:\n"""${idea}"""\n\nAnswer with ONE JSON object and nothing else:\n{"title": "the site's name, 2 to 5 words", "summary": "one sentence on what you will build", "notes": ["3 to 6 short notes on your approach, one sentence each"], "files": [{"path": "index.html", "purpose": "…"}, {"path": "styles.css", "purpose": "…"}, {"path": "script.js", "purpose": "…"}]}\nUse at most 3 files: index.html always; styles.css and script.js only if needed. index.html must link them by those exact names.`, { thinking: true, maxTokens: 1500 });
        const plan = parseJson(planned.text) ?? {};
        const title = clip(typeof plan.title === 'string' && plan.title.trim() ? plan.title.trim() : gist(idea, 40), 80);
        const notes = Array.isArray(plan.notes) ? plan.notes.filter((n) => typeof n === 'string').slice(0, 6) : [];
        let wanted = (Array.isArray(plan.files) ? plan.files : []).filter((f) => FILE_NAME.test(String(f?.path ?? ''))).slice(0, 3);
        if (!wanted.some((f) => f.path === 'index.html'))
            wanted = [{ path: 'index.html', purpose: 'the page' }, ...wanted].slice(0, 3);
        const realThoughts = paragraphs(planned.thoughts ?? [], 5);
        await finish(thinking, realThoughts.length
            ? { verb: 'Thought', object: gist(realThoughts[0]), detail: realThoughts[0] }
            : { verb: 'Read', object: 'your request', kind: 'text', detail: idea });
        if (realThoughts.length > 1)
            for (const p of realThoughts.slice(1))
                await post({ verb: 'Thought', object: gist(p), kind: 'thought', detail: p });
        else if (!realThoughts.length)
            await thoughtPills({ thoughts: [] }, notes, 5);
        await post({ verb: 'Planned', object: `${wanted.length} file${wanted.length === 1 ? '' : 's'}`, suffix: title, kind: 'text', detail: [plan.summary ? String(plan.summary) : null, ...wanted.map((f) => `- **${f.path}**: ${f.purpose ?? ''}`)].filter(Boolean).join('\n') });

        /* 2. the files */
        const files = {};
        for (const f of wanted) {
            const h = await post({ verb: 'Creating', object: f.path, kind: 'code' }, true);
            const out = await ask(`Write the complete ${f.path} for this website.\n\nRequest: """${idea}"""\nPlan: ${JSON.stringify({ title, summary: plan.summary, files: wanted })}\n${Object.keys(files).length ? `\nFiles written so far:\n${filesText(files)}\n` : ''}\nAnswer with only the contents of ${f.path}: no explanation and no code fences.`, { maxTokens: 9000, thinking: true });
            if (!out.text.trim())
                throw new AiError(`The model sent back an empty ${f.path}. Try again.`);
            files[f.path] = unfence(out.text);
            const made = { verb: 'Created', object: f.path, kind: 'code', suffix: `${lines(files[f.path])} lines`, detail: files[f.path] };
            // What it thought while writing the file, when it shared that, reads first: Thought, then Created.
            const why = paragraphs(out.thoughts ?? [], 1)[0];
            if (why) {
                await finish(h, { verb: 'Thought', object: gist(why), kind: 'thought', detail: why });
                await post(made);
            }
            else
                await finish(h, made);
        }

        /* 3. a screenshot */
        const shoot = async (verb, done, object = 'a screenshot') => {
            const h = await post({ verb, object, kind: 'shot' }, true);
            const shot = await screenshot(files);
            const thumb = shot ? await thumbEmoji(ctx.client, shot) : null;
            await finish(h, shot
                ? { verb: done, object, image: shot, thumb, detail: 'The site at 1280 × 800, as a laptop shows it.' }
                : { verb: 'Couldn\'t take', object: 'a screenshot', kind: 'text', detail: 'A screenshot couldn\'t be taken this time. The screenshot service allows about 50 a day for free, and it has to be able to reach rival from outside. The build carried on without it.' });
            return shot;
        };
        let shot = await shoot('Taking', 'Took');

        /* 4. look it over and fix things */
        const checking = await post({ verb: 'Checking', object: 'the layout', kind: 'text' }, true);
        const reviewPrompt = `Here is the site you wrote${shot ? ', and a screenshot of it at 1280 × 800' : ''}.\n\n${filesText(files)}\n\nFind up to 4 small improvements to how it looks or works (spacing, contrast, alignment, overflow, hover states, links between the files). Answer with ONE JSON object and nothing else: {"summary": "one sentence", "edits": [{"path": "styles.css", "find": "an exact piece of the current file, copied character for character, long enough to appear only once", "replace": "what it becomes", "why": "one short sentence"}]}. Use an empty list when nothing needs changing.`;
        const images = shot ? [{ mime: shot.ext === 'jpg' ? 'image/jpeg' : 'image/png', data: shot.buffer.toString('base64') }] : null;
        let review;
        try {
            review = await ask(reviewPrompt, { thinking: true, maxTokens: 3000, images });
        }
        catch (err) {
            // A model that can't take pictures gets the files only.
            if (!images)
                throw err;
            review = await ask(reviewPrompt, { thinking: true, maxTokens: 3000 });
        }
        const r = parseJson(review.text) ?? {};
        await thoughtPills(review, [], 3);
        const applied = [];
        for (const e of (Array.isArray(r.edits) ? r.edits : []).slice(0, 4)) {
            const path = String(e?.path ?? '');
            const find = typeof e?.find === 'string' ? e.find : '';
            if (!files[path] || find.length < 4 || files[path].split(find).length !== 2)
                continue;
            files[path] = files[path].replace(find, () => String(e.replace ?? ''));
            applied.push(path);
            const diff = [...find.split('\n').map((l) => `- ${l}`), ...String(e.replace ?? '').split('\n').map((l) => `+ ${l}`)].join('\n');
            await post({ verb: 'Edited', object: path, kind: 'diff', detail: diff, why: typeof e.why === 'string' ? e.why : '' });
        }
        await finish(checking, {
            verb: 'Checked', suffix: applied.length ? `${applied.length} fix${applied.length === 1 ? '' : 'es'}` : 'nothing to change',
            detail: (typeof r.summary === 'string' && r.summary.trim()) || 'It looked the site over.',
        });

        /* 5. again, if anything changed */
        if (applied.length)
            shot = (await shoot('Taking', 'Took', 'another screenshot')) ?? shot;

        /* 6. the finished site */
        // The one-file copy never takes the name of a file the model wrote (a site called "Index" or "About").
        let slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'site';
        if (files[`${slug}.html`])
            slug = `${slug}-site`;
        const whole = Object.keys(files).length > 1 ? `${slug}.html` : null;
        const attach = [
            ...Object.entries(files).map(([p, b]) => new AttachmentBuilder(Buffer.from(b, 'utf8'), { name: p })),
            ...(whole ? [new AttachmentBuilder(Buffer.from(singleFile(files), 'utf8'), { name: whole })] : []),
        ];
        const done = new ContainerBuilder().addTextDisplayComponents(td(`## ${esc(title)}`));
        if (plan.summary)
            done.addTextDisplayComponents(td(String(plan.summary).slice(0, 600)));
        if (shot) {
            attach.push(new AttachmentBuilder(shot.buffer, { name: `screenshot.${shot.ext}` }));
            done.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://screenshot.${shot.ext}`)));
        }
        done.addTextDisplayComponents(td(whole ? `Open **${whole}** to see it: it holds the whole site in one file. The separate files are under it.` : 'Open **index.html** to see it.'));
        // A Components V2 message only shows a file that a File component names: the one-file site first, then each file.
        for (const name of [whole, ...Object.keys(files)].filter(Boolean))
            done.addFileComponents(new FileBuilder().setURL(`attachment://${name}`));
        done.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
            .addTextDisplayComponents(td(`-# ${modelIcon(model)} ${prettyModel(model)} • your own key • ${session.steps.length} steps • Results are AI generated`));
        await send({ components: [done], flags: MessageFlags.IsComponentsV2, files: attach, allowedMentions: { parse: [] }, keepIcons: true })
            .catch(() => ctx.send({ components: [done], flags: MessageFlags.IsComponentsV2, files: attach, allowedMentions: { parse: [] }, keepIcons: true }));
    }
    catch (err) {
        const why = err instanceof AiError ? err.message : 'Something went wrong while building. Try again in a minute.';
        if (!(err instanceof AiError))
            logger.warn({ err: err?.message }, 'ai build failed');
        await post({ verb: 'Stopped:', object: clip(why, 90), kind: 'text', detail: why });
    }
    finally {
        running.delete(user);
    }
}

/* ------------------------------------------------------------------ the buttons */
export function registerBuild(client) {
    client.registerComponent({
        namespace: NS,
        // Personal cards that need neither the server nor the channel: they also work where bounty is someone's own install.
        anywhere: true,
        async execute(interaction, [action, token, index]) {
            const session = sessions.get(token);
            const step = session?.steps[Number(index)];
            if (!step)
                return interaction.reply({ content: 'That build isn\'t in memory any more (they are kept for six hours, and a restart clears them).', flags: MessageFlags.Ephemeral });
            const wantImage = action === 'pick' && interaction.values?.[0] === 'image';
            return interaction.reply(detailCard(step, wantImage));
        },
    });
}

export const _test = { pill, detailCard, gist, singleFile, unfence, paragraphs };
