/**
 * Loads every command module off disk and resolves an input line to the
 * deepest matching command node.
 *
 * `,voicemaster default name {user}` resolves greedily:
 *   voicemaster → default → name, leaving ['{user}'] as args.
 * No handler ever inspects `args[0]` to decide what it is.
 */
import { readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { logger } from './logger.js';
/**
 * Prefix shortcuts for commands that live under a parent.
 *
 * Discord allows an application 100 top-level slash commands. Grouping is the
 * only way to stay under it, but nobody should have to type
 * `economy balance` — so these keep the short form working.
 */
const SHORTCUTS = {
    balance: 'economy balance', bal: 'economy balance', wallet: 'economy balance',
    daily: 'economy daily', weekly: 'economy weekly', monthly: 'economy monthly', work: 'economy work', crime: 'economy crime',
    deposit: 'economy deposit', dep: 'economy deposit',
    withdraw: 'economy withdraw', wd: 'economy withdraw',
    give: 'economy give', pay: 'economy give',
    rob: 'economy rob', steal: 'economy rob',
    rich: 'economy rich', baltop: 'economy rich', richest: 'economy rich',
    cooldowns: 'economy cooldowns', cds: 'economy cooldowns', cd: 'economy cooldowns',
    ecostats: 'economy ecostats',
    bank: 'economy bank', gtop: 'economy global', globalrich: 'economy global',
    prestige: 'economy prestige',
    challenge: 'economy challenge', quest: 'economy challenge',
    job: 'economy job', pet: 'economy pet',
    business: 'economy business', biz: 'economy business',
    stocks: 'economy stocks', market: 'economy stocks',
    // Moderation
    hardban: 'ban hard', perma: 'ban hard', unhardban: 'ban unhard', hardunban: 'ban unhard',
    hardbans: 'ban hardlist', hardlist: 'ban hardlist', nuke: 'purge nuke',
    // Server info
    inrole: 'info inrole', roles: 'info roles', firstmessage: 'info firstmessage', firstmsg: 'info firstmessage',
    emojis: 'info emojis', emotes: 'info emojis', perms: 'info perms', permissions: 'info perms',
    // Roleplay: ,hug @user and friends (each action adds its own via addShortcuts)
    roleplay: 'fun roleplay', rp: 'fun roleplay', rpstats: 'fun roleplay stats',
    // The short forms people type in other bots (hesis, 2026-12-01: "typical shi that edgy servers might use"). A
    // command bounty doesn't answer reads as bounty being down. Each one only works where nothing real owns the word.
    // Music: ,skip ,q ,np without the "music" in front.
    skip: 'music skip', sk: 'music skip', next: 'music skip', previous: 'music previous', prev: 'music previous',
    stop: 'music stop', dc: 'music stop', pause: 'music pause', resume: 'music resume', unpause: 'music resume',
    queue: 'music queue', q: 'music queue', shuffle: 'music shuffle', loop: 'music loop', repeat: 'music loop',
    volume: 'music volume', vol: 'music volume', lyrics: 'music lyrics', ly: 'music lyrics',
    nowplaying: 'music nowplaying', '247': 'music home',
    // Last.fm: ,np is the Last.fm "now playing" card in most bots.
    np: 'lastfm nowplaying', wk: 'lastfm whoknows', whoknows: 'lastfm whoknows', wka: 'lastfm whoknowsalbum',
    ta: 'lastfm topartists', tal: 'lastfm topalbums', crowns: 'lastfm crowns', collage: 'lastfm collage',
    // Snipe
    es: 'snipe edit', esnipe: 'snipe edit', editsnipe: 'snipe edit',
    rs: 'snipe reaction', rsnipe: 'snipe reaction', reactionsnipe: 'snipe reaction',
    cs: 'snipe clear', csnipe: 'snipe clear', clearsnipe: 'snipe clear',
    // Roles
    rr: 'role restore', restore: 'role restore', rrestore: 'role restore', rolerestore: 'role restore',
    rc: 'role create', rd: 'role delete', rcolor: 'role color', ricon: 'role icon',
    // Moderation
    um: 'untimeout', to: 'timeout', hb: 'ban hard', ws: 'warnings',
    // Info
    sinfo: 'server info', guildinfo: 'server info', ri: 'info role', roleinfo: 'info role',
    ci: 'info channel', channelinfo: 'info channel', bi: 'bot info', about: 'bot info', uptime: 'bot info', up: 'bot info',
    boosters: 'server boosters', boosts: 'server boosters',
    // Voice (your own Join to Create channel)
    vcl: 'voice lock', vcu: 'voice unlock', vch: 'voice hide', vcuh: 'voice unhide', vcg: 'voice ghost',
    vck: 'voice kick', vcn: 'voice name', vclimit: 'voice limit', vcp: 'voice permit', vcr: 'voice reject',
    vcclaim: 'voice claim', vct: 'voice transfer', vci: 'voice info',
    // Giveaways
    gstart: 'giveaway start', gend: 'giveaway end', greroll: 'giveaway reroll', glist: 'giveaway list', gcancel: 'giveaway cancel',
    // Fun
    rps: 'fun rps', '8ball': 'fun magic8', ship: 'fun ship', wyr: 'fun wouldyourather', truth: 'fun truth', dare: 'fun dare',
    choose: 'fun choose', roll: 'fun dice', dice: 'fun dice', rate: 'fun rate', joke: 'fun joke', topic: 'fun topic',
    // Lookups
    ud: 'lookup urban', urban: 'lookup urban', define: 'lookup define', weather: 'lookup weather',
    sticker: 'steal sticker', lb: 'leaderboard',
};
/**
 * Lets a module add prefix shortcuts for its own grouped commands without
 * this file importing that module (which would make an import cycle).
 * Never overrides an existing shortcut.
 */
export function addShortcuts(map) {
    for (const [name, target] of Object.entries(map))
        SHORTCUTS[name] ??= target;
}
export class CommandRegistry {
    /** Root commands by primary name. */
    commands = new Map();
    /** Root aliases → primary name. */
    aliases = new Map();
    async loadAll(modulesDir) {
        const entries = await readdir(modulesDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory())
                continue;
            const commandsDir = path.join(modulesDir, entry.name, 'commands');
            const files = await readdir(commandsDir).catch(() => []);
            for (const file of files) {
                if (!/\.(js|ts)$/.test(file) || file.endsWith('.d.ts'))
                    continue;
                const url = pathToFileURL(path.join(commandsDir, file)).href;
                const mod = await import(url).catch((err) => {
                    // A single bad file — a missing native dependency (sharp is the
                    // usual suspect on an unfamiliar host/architecture), a typo, a
                    // stray syntax error — must not take every other command down
                    // with it. Skip it, log it clearly, keep loading the rest.
                    logger.error({ err, file: path.join(commandsDir, file) }, 'command file failed to load — skipped, the rest of the bot will still start');
                    return null;
                });
                if (!mod)
                    continue;
                for (const exported of Object.values(mod)) {
                    if (!isCommand(exported))
                        continue;
                    this.register(exported);
                }
            }
        }
        logger.info({ commands: this.commands.size, aliases: this.aliases.size }, 'commands loaded');
    }
    register(command) {
        markPremium(command, false);
        if (this.commands.has(command.name)) {
            throw new Error(`Duplicate command name: ${command.name}`);
        }
        this.commands.set(command.name, command);
        for (const alias of command.aliases ?? []) {
            const existing = this.aliases.get(alias);
            if (existing && existing !== command.name) {
                throw new Error(`Alias "${alias}" is claimed by both ${existing} and ${command.name}`);
            }
            this.aliases.set(alias, command.name);
        }
    }
    /**
     * @param content Message body with the prefix already stripped.
     * @param guildAliases Custom `,alias add` mappings for this guild, expanded
     *        before resolution so an alias can point at a full path with args.
     */
    resolve(content, guildAliases) {
        let words = content.trim().split(/\s+/).filter(Boolean);
        if (!words.length)
            return null;
        // Custom aliases expand once. No recursion, so an alias cannot loop.
        const custom = guildAliases?.get(words[0].toLowerCase());
        if (custom)
            words = [...custom.split(/\s+/), ...words.slice(1)];
        else {
            // Built-in shortcuts do the same for grouped commands, so that
            // grouping for the slash cap never costs a familiar prefix command.
            const first = words[0].toLowerCase();
            // Only expand when nothing real owns that name. A shortcut that
            // shadows a genuine command hides every subcommand beneath it.
            const builtin = this.commands.has(first) || this.aliases.has(first)
                ? undefined
                : SHORTCUTS[first];
            if (builtin)
                words = [...builtin.split(' '), ...words.slice(1)];
        }
        const head = words[0].toLowerCase();
        const rootName = this.commands.has(head) ? head : this.aliases.get(head);
        if (!rootName)
            return null;
        let node = this.commands.get(rootName);
        const chain = [node];
        const segments = [node.name];
        let index = 1;
        // Walk as deep as the input allows.
        while (index < words.length && node.subcommands) {
            const next = findChild(node, words[index].toLowerCase());
            if (!next)
                break;
            node = next;
            chain.push(node);
            segments.push(node.name);
            index += 1;
        }
        return { command: node, path: segments.join('.'), args: words.slice(index), chain };
    }
    /** For help output and the dashboard. */
    byModule(module) {
        return [...this.commands.values()].filter((c) => c.module === module);
    }
}
/**
 * Premium commands (`premium: true` on a command or any parent) show a star at the start of their
 * description, everywhere a description is shown: the slash picker, help and the dashboard. The flag
 * is copied down so `pro emojis` is premium because `pro` is. The gate itself is in middleware.js.
 */
export const PREMIUM_STAR = '\u2B50';
// Read from the environment here (not imported from core/premium.js, which would load the database first).
const PREMIUM_IS_OFF = !/^(on|1|true|yes)$/i.test(String(process.env.PREMIUM ?? '').trim());
function markPremium(node, inherited) {
    if (inherited && node.premium === undefined)
        node.premium = true;
    // No star while Premium is switched off (core/premium.js): those commands are everyone's for now.
    if (node.premium && !PREMIUM_IS_OFF && typeof node.description === 'string' && !node.description.startsWith(PREMIUM_STAR))
        node.description = `${PREMIUM_STAR} ${node.description}`;
    if (PREMIUM_IS_OFF && typeof node.description === 'string')
        node.description = node.description.replace(/^Premium: (\w)/, (_, c) => c.toUpperCase());
    for (const child of Object.values(node.subcommands ?? {}))
        markPremium(child, Boolean(node.premium));
}
function findChild(node, token) {
    const children = node.subcommands;
    if (children[token])
        return children[token];
    for (const child of Object.values(children)) {
        if (child.aliases?.includes(token))
            return child;
    }
    return undefined;
}
function isCommand(value) {
    return typeof value === 'object' && value !== null &&
        'name' in value && 'module' in value &&
        ('execute' in value || 'subcommands' in value);
}
/** Human-readable list of a group's children, for the "no subcommand" reply. */
export function describeSubcommands(command, prefix) {
    if (!command.subcommands)
        return '';
    return Object.values(command.subcommands)
        .map((child) => `\`${prefix}${command.name} ${child.name}\` — ${child.description}`)
        .join('\n');
}
//# sourceMappingURL=registry.js.map