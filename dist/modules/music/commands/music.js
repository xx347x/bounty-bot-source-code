/**
 * Music, via an audio node.
 *
 * The bot itself does no audio work. An audio node — Cadence or Lavalink, a
 * separate server — does the decoding and streaming; Shoukaku is the thin
 * client that sends it play/pause/skip over a websocket.
 *
 * Which node, in order:
 *  1. LAVALINK_NODES, if set (host:port:password:secure, comma separated).
 *  2. The bundled Cadence (../cadence.js), started by bounty itself on Linux
 *     when `bounty/cadence/cadence` is present. Nothing to configure.
 *  3. A few free public Lavalink v4 servers (PUBLIC_NODES below), unless
 *     LAVALINK_PUBLIC=off. Public servers come and go.
 *
 * Searches: on Lavalink, YouTube then YouTube Music then SoundCloud. Cadence
 * has no YouTube; it plays Deezer (with a Deezer account set up on it) and
 * SoundCloud, so searches go to SoundCloud there. MUSIC_SEARCH overrides the
 * order for every node, e.g. "dzsearch,scsearch" once Deezer is set up, and
 * "plain" means the node's own default search.
 *
 * Each track posts a now-playing card (../player-card.js) with artwork, artist,
 * progress and buttons. When Discord's voice server drops the audio, bounty
 * moves the voice channel to another region, the way greed does, or joins
 * again; see recover().
 *
 * When a song will not play: the same song is looked up from another source on
 * the same node (YouTube failing is the usual case; SoundCloud takes over), and
 * if that fails too the session moves to another node and tries again. Only
 * then is the song skipped. A node that failed is avoided for ten minutes, and
 * nodes that have actually played something are preferred. See trackFailed().
 */
import { MessageFlags, PermissionFlagsBits, } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError, UpstreamError } from '../../../core/errors.js';
import { logger } from '../../../core/logger.js';
import { emoji as faIcon } from '../../../core/emoji.js';
import { brandLogoUrl } from '../../../core/branding.js';
import { startBundledCadence } from '../cadence.js';
import { BANNER_NAME, NS, bannerFile, buildPlayerCard, livePosition, notFoundCard, primeBanner, primeCover, queuedCard, searchingCard, wantsBanner } from '../player-card.js';
import { moreMenu, queueView, sleepPanel, toast, displayOf, coverOf as trackCover } from '../spotify-card.js';
import { PLAYER_DEFAULTS, playerSettings, toSaved } from '../player-style.js';
import { LIKED_NS, LIKED_PAGE, SEARCH_NS, keepSearch, likedCard, searchCard, searchModal, searchOf } from '../browse.js';
import { PANEL_NS, SAMPLE_SONGS, applyChange, colourModal, playerPanel, previewQueue } from '../player-panel.js';
import { isLiked, likedAll, likedCount, likedPage, toggleLike } from '../liked.js';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, TextDisplayBuilder } from 'discord.js';
import { cid } from '../../../core/client.js';
import { findLyrics, lyricsCards, lyricsMessages, sendAll, songOf } from '../lyrics.js';
import { canFollow, followLyrics, lineAt, lyricsFrame } from '../livelyrics.js';
import { ChannelType } from 'discord.js';
import { eq, isNotNull } from 'drizzle-orm';
import { db, getGuildConfig, invalidateGuild, schema } from '../../../db/index.js';
/** How many now-playing cards bounty moves each second in total; more than this and they slow down together. */
const EDITS_PER_SECOND = 8;
const LAVALINK_SEARCH = ['ytsearch', 'ytmsearch', 'scsearch'];
const CADENCE_SEARCH = ['scsearch'];
/** A broken node is logged at most this often, instead of on every retry. */
const LOG_EVERY_MS = 10 * 60_000;
/**
 * A failure that says the audio node itself is not answering (it hangs, is down, or lost bounty's
 * session), as opposed to a song it refused. These used to reach people as "this didn't work".
 */
function nodeTrouble(err) {
    if (!err)
        return false;
    if (err.name === 'AbortError' || err.name === 'TimeoutError')
        return true;
    if (err.name === 'RestError')
        return Number(err.status) >= 500 || Number(err.status) === 404;
    const text = `${err.message ?? ''} ${err.cause?.code ?? ''} ${err.cause?.message ?? ''}`;
    return /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|other side closed|UND_ERR/i.test(text);
}
/**
 * A music reply: one Components V2 card with no coloured edge, whatever colour the server set for
 * embeds (hesis, 2026-11-24: "make all of them cv2", "no color on the side").
 */
function plainCard(ctx, content) {
    const container = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(String(content).slice(0, 3900)));
    return ctx.send({ components: [container], flags: MessageFlags.IsComponentsV2 });
}
const okCard = (ctx, content) => plainCard(ctx, `${faIcon('check2')} ${content}`);
const warnCard = (ctx, content) => plainCard(ctx, `${faIcon('warn2')} ${content}`);
const troubleText = (err) => (err?.name === 'AbortError' || err?.name === 'TimeoutError' ? 'no answer in time' : String(err?.message ?? err).slice(0, 60));
/**
 * Shoukaku hands a node's "track ended" and position messages to the server's player whichever node
 * sent them. Once music has moved off a node that stopped answering, that node's late messages must
 * not move the queue on (or skip a song on the new node): they are dropped. Done once.
 */
export function guardLateMessages(Node) {
    if (!Node?.prototype?.message || Node.prototype.message.bountyGuarded)
        return;
    const original = Node.prototype.message;
    const guarded = async function (message) {
        let json = null;
        try {
            json = JSON.parse(message);
        }
        catch {
            // the original reports it
        }
        if (json && (json.op === 'event' || json.op === 'playerUpdate')) {
            const player = this.manager?.players?.get(json.guildId);
            if (player && player.node !== this)
                return;
        }
        return original.call(this, message);
    };
    guarded.bountyGuarded = true;
    Node.prototype.message = guarded;
}
/** Discord's voice regions to move to, nearest first, by where the failing server is. */
const REGION_NAMES = {
    'us-east': 'US East', 'us-central': 'US Central', 'us-south': 'US South', 'us-west': 'US West',
    rotterdam: 'Rotterdam', brazil: 'Brazil', singapore: 'Singapore', japan: 'Japan', sydney: 'Sydney',
    india: 'India', southafrica: 'South Africa', hongkong: 'Hong Kong',
};
const NA_REGIONS = ['us-east', 'us-central', 'us-south', 'us-west'];
/** Airport codes of Discord's European voice servers; anything else counts as North America. */
const EUROPE = new Set(['ams', 'arn', 'cdg', 'fra', 'hel', 'lhr', 'mad', 'mil', 'mxp', 'waw', 'vie', 'prg', 'buh', 'otp', 'dub', 'zrh', 'cph', 'osl', 'bru', 'lis', 'rot']);
/** "c-ewr08-1a2b3c4d.discord.media:443" → "EWR"; older names like "rotterdam1234" → "rotterdam". */
function voiceServer(connection) {
    const host = connection?.serverUpdate?.endpoint?.split(':')[0]?.split('.')[0] ?? '';
    const airport = /^c-([a-z]{3})\d/i.exec(host)?.[1];
    if (airport)
        return airport.toUpperCase();
    return /^([a-z-]+?)\d/i.exec(host)?.[1] ?? null;
}
/** The region to move a channel to: near the failing server, not the one set now, not one already tried. */
function nextRegion(server, current, tried) {
    const european = EUROPE.has(String(server).toLowerCase()) || /rotterdam|europe|amsterdam|frankfurt|london/i.test(String(server));
    const order = european ? ['rotterdam', ...NA_REGIONS] : NA_REGIONS;
    return order.find((r) => r !== current && !tried.has(r)) ?? null;
}
const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export class MusicEngine {
    client;
    shoukaku = null;
    queues = new Map();
    /** Shoukaku's state number for a connected node, set once it loads. */
    CONNECTED = 1;
    /** Node name → true when it is a Cadence node (its /v4/info says so). */
    cadence = new Map();
    /** Node name → true once it is known to speak DAVE (Lavalink 4.2+ or Cadence). */
    dave = new Map();
    /** Nodes Discord refused with 4017 (DAVE required); new players avoid them. */
    noDave = new Set();
    /** Node name → time its last trouble was logged. */
    lastLogged = new Map();
    /** The nodes music was set up with, so a dropped one can be added back. */
    nodeOptions = [];
    /** Node name → consecutive re-adds without it coming up, for the back-off. */
    failures = new Map();
    /** Node name → earliest time it may be re-added again. */
    nextTry = new Map();
    /** Node name → time until which new players stay away from it (it could not play, or could not carry voice). */
    avoid = new Map();
    /** Nodes a song has really played on since bounty started; new players go to these first. */
    proven = new Set();
    /** Node name → what its /v4/info said (version, sources), for `music status`. */
    info = new Map();
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.registerButtons();
        this.registerBrowse();
        this.registerPanel();
        void this.loadPlayers();
        // Imported and started here, not at the top: music is optional, and a
        // missing install or node should not stop the bot booting.
        void (async () => {
            let nodes = parseNodes();
            if (!nodes.length) {
                const bundled = await startBundledCadence().catch((err) => {
                    logger.warn({ err: err?.message }, 'bundled Cadence could not be started');
                    return null;
                });
                if (bundled) {
                    nodes = [bundled];
                    this.cadence.set(bundled.name, true);
                }
            }
            if (!nodes.length) {
                if (process.env.LAVALINK_PUBLIC === 'off') {
                    logger.warn('no audio node: LAVALINK_NODES is empty, no bundled Cadence, and public nodes are off; music is unavailable');
                    return;
                }
                nodes = PUBLIC_NODES;
                logger.info({ nodes: nodes.map((n) => n.url) }, 'no LAVALINK_NODES set; using public Lavalink servers');
            }
            try {
                const { Shoukaku, Connectors, Constants, Node } = await import('shoukaku');
                guardLateMessages(Node);
                // Shoukaku's own number for "connected" (it is 1; this used to check 2,
                // which is DISCONNECTING, so music always said it was not connected).
                this.CONNECTED = Constants.State.CONNECTED;
                this.nodeOptions = nodes;
                this.shoukaku = new Shoukaku(new Connectors.DiscordJS(this.client), nodes, {
                    moveOnDisconnect: true,
                    resume: true,
                    // Shoukaku gives up quickly; the watchdog below keeps trying with a back-off.
                    reconnectTries: 2,
                    reconnectInterval: 5,
                    // A public server that hangs must not keep "Searching…" up for a minute (the default).
                    restTimeout: 12,
                    // New players go to the node pick() chooses.
                    nodeResolver: (all) => this.pick(all),
                });
                this.shoukaku.on('error', (name, err) => this.trouble(name, err));
                this.shoukaku.on('ready', (name, resumed) => this.nodeUp(name, resumed));
                // Shoukaku adds its nodes on the client's ready event. If that has
                // already happened (the bundled Cadence took a moment to start), add them now.
                if (this.client.isReady())
                    this.shoukaku.connector.ready(nodes);
                setInterval(() => this.watchdog(), 15_000).unref();
                // 24/7 music channels: load them, then keep bounty sitting in each one.
                void this.loadHomes();
                setInterval(() => void this.keepHomes().catch(() => undefined), 60_000).unref();
                setTimeout(() => void this.keepHomes().catch(() => undefined), 15_000).unref();
                logger.info({ nodes: nodes.map((n) => n.name) }, 'music engine attached');
            }
            catch (err) {
                logger.warn({ err: err?.message }, 'lavalink client unavailable; music commands disabled');
            }
        })();
    }
    nodeUp(name, resumed) {
        this.failures.delete(name);
        this.nextTry.delete(name);
        this.lastLogged.delete(name);
        logger.info({ node: name, resumed }, 'music node ready');
        // Cadence answers /v4/info with "wireClock": true; it gets SoundCloud searches.
        // Lavalink 4.2+ and Cadence both speak DAVE, which Discord voice requires.
        const node = this.shoukaku?.nodes.get(name);
        void node?.rest.getLavalinkInfo()
            .then((info) => {
                if (info?.wireClock)
                    this.cadence.set(name, true);
                this.dave.set(name, Boolean(info?.wireClock) || hasDave(info));
                this.info.set(name, { version: info?.version?.semver ?? null, sources: Array.isArray(info?.sourceManagers) ? info.sourceManagers.map(String) : [] });
                logger.info({ node: name, version: info?.version?.semver, dave: this.dave.get(name) }, 'music node version');
            })
            .catch(() => undefined);
    }
    /**
     * Shoukaku 4.3 deletes a node from its list for good once it gives up
     * reconnecting (and it also tears down a connection that only succeeded
     * after a failed attempt), so music used to stay dead until bounty
     * restarted. Every 15 s, add any missing node back, backing off from 15 s
     * to 5 min while it keeps failing. Queues on a lost node are cleared.
     */
    watchdog() {
        const manager = this.shoukaku;
        if (!manager?.id)
            return; // nodes are only added once the client is ready
        const now = Date.now();
        for (const options of this.nodeOptions) {
            if (manager.nodes.has(options.name))
                continue;
            this.dropQueuesOn(options.name);
            if (now < (this.nextTry.get(options.name) ?? 0))
                continue;
            const tries = (this.failures.get(options.name) ?? 0) + 1;
            this.failures.set(options.name, tries);
            this.nextTry.set(options.name, now + Math.min(5 * 60_000, 15_000 * 2 ** Math.min(tries - 1, 5)));
            try {
                manager.addNode({ ...options });
            }
            catch (err) {
                this.trouble(options.name, err);
            }
        }
    }
    /** A queue whose player lived on a node that is gone cannot be resumed: clear it, and say so. */
    dropQueuesOn(name) {
        for (const [guildId, queue] of this.queues) {
            if (queue.player?.node?.name !== name)
                continue;
            this.say(queue, `${faIcon('warn2')} Music lost its connection. Play again in a moment.`);
            this.destroy(guildId);
        }
    }
    /** One short line per broken node every ten minutes, not a stack trace on every retry. */
    trouble(name, err) {
        const now = Date.now();
        if (now - (this.lastLogged.get(name) ?? 0) < LOG_EVERY_MS)
            return;
        this.lastLogged.set(name, now);
        const reason = err?.errors?.[0]?.code ?? err?.code ?? (err?.message || String(err));
        logger.warn({ node: name, reason }, 'music node unreachable; retrying quietly');
    }
    /**
     * The node a new player should use: connected, speaks DAVE when any node does, never one Discord
     * refused for lacking it, not one that failed in the last ten minutes when there is another, one
     * that has really played a song before one that has not, and then the least busy.
     */
    pick(all = this.shoukaku?.nodes) {
        const now = Date.now();
        const up = [...(all?.values() ?? [])].filter((n) => n.state === this.CONNECTED && !this.noDave.has(n.name));
        const dave = up.some((n) => this.dave.get(n.name)) ? up.filter((n) => this.dave.get(n.name)) : up;
        const fresh = dave.filter((n) => (this.avoid.get(n.name) ?? 0) <= now);
        const pool = fresh.length ? fresh : dave;
        return pool.sort((a, b) => (Number(this.proven.has(b.name)) - Number(this.proven.has(a.name))) || ((a.penalties ?? 0) - (b.penalties ?? 0)))[0];
    }
    /** Keeps new players off a node for a while after it failed. */
    shun(name, why, ms = 10 * 60_000) {
        if (!name)
            return;
        this.avoid.set(name, Date.now() + ms);
        this.proven.delete(name);
        logger.warn({ node: name, why, minutes: Math.round(ms / 60_000) }, 'music is avoiding this node for a while');
    }
    /** A usable node other than `node`, or null when it is the only one. */
    otherNode(node) {
        const now = Date.now();
        const rest = new Map([...(this.shoukaku?.nodes ?? [])].filter(([name]) => name !== node?.name && (this.avoid.get(name) ?? 0) <= now));
        return this.pick(rest) ?? null;
    }
    /** The search prefixes to try on a node, in order. */
    searchOrder(node) {
        const set = (process.env.MUSIC_SEARCH ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        if (set.length)
            return set;
        return this.cadence.get(node.name) ? CADENCE_SEARCH : LAVALINK_SEARCH;
    }
    get available() {
        return Boolean(this.shoukaku && [...this.shoukaku.nodes.values()].some((n) => n.state === this.CONNECTED));
    }
    /** One row per node bounty was set up with, for `music status`. Names and state only, never an address or a password. */
    status() {
        const now = Date.now();
        return this.nodeOptions.map((options) => {
            const node = this.shoukaku?.nodes.get(options.name);
            const connected = Boolean(node && node.state === this.CONNECTED);
            return {
                name: options.name,
                connected,
                version: this.info.get(options.name)?.version ?? null,
                dave: this.noDave.has(options.name) ? false : (this.dave.get(options.name) ?? null),
                avoided: (this.avoid.get(options.name) ?? 0) > now,
                proven: this.proven.has(options.name),
                players: connected ? (node.stats?.players ?? null) : null,
            };
        });
    }
    /**
     * Runs one request to the audio node for a queue. When the node does not answer, the music moves
     * to another node at the same spot (moveOff) and the request is tried there once. With no other
     * node left, the music stops with a plain message instead of "this didn't work".
     */
    async withPlayer(queue, what, op, { retry = true } = {}) {
        const player = queue.player;
        try {
            return await op(player);
        }
        catch (err) {
            if (!nodeTrouble(err) || this.queues.get(queue.guildId) !== queue)
                throw err;
            logger.warn({ guildId: queue.guildId, node: player?.node?.name, what, err: troubleText(err) }, 'audio node did not answer; moving the music');
            const moved = await this.moveOff(queue, `${what}: ${troubleText(err)}`);
            if (this.queues.get(queue.guildId) !== queue)
                return undefined;
            if (!moved) {
                this.say(queue, `${faIcon('warn2')} The music server stopped answering, so the music stopped. Play again in a moment.`);
                this.destroy(queue.guildId);
                throw new UpstreamError('The music server stopped answering, so the music stopped.', 'Play the song again in a moment: rival will use another server.');
            }
            if (retry)
                return await op(queue.player);
            return undefined;
        }
    }
    /**
     * Moves a queue's player to another audio node without leaving the voice channel, carrying on
     * from the same spot. The old node is told to drop it without waiting (it may never answer), and
     * kept off for ten minutes. Returns whether the music now plays somewhere.
     */
    async moveOff(queue, why) {
        const player = queue.player;
        const from = player?.node;
        this.shun(from?.name, why);
        const connection = this.shoukaku?.connections.get(queue.guildId);
        if (!player || !connection?.serverUpdate)
            return false;
        const tried = new Set([from?.name]);
        for (let attempt = 0; attempt < 2; attempt++) {
            const now = Date.now();
            const pool = new Map([...(this.shoukaku?.nodes ?? [])].filter(([name]) => !tried.has(name) && (this.avoid.get(name) ?? 0) <= now));
            const to = this.pick(pool);
            if (!to)
                break;
            tried.add(to.name);
            const position = queue.current ? Math.round(livePosition(queue)) : 0;
            try {
                player.node = to;
                await player.update({
                    // The voice details come from bounty's own Discord connection, which stays as it is.
                    ...player.data.playerOptions,
                    track: { encoded: queue.current?.encoded ?? null },
                    position,
                    paused: queue.paused,
                    volume: queue.volume,
                });
                if (from && from !== to)
                    void from.rest.destroyPlayer(queue.guildId).catch(() => undefined);
                queue.position = position;
                queue.positionAt = Date.now();
                logger.info({ guildId: queue.guildId, from: from?.name, to: to.name }, 'music moved to another audio node');
                this.refreshCard(queue);
                return true;
            }
            catch (err) {
                this.shun(to.name, `taking over: ${troubleText(err)}`);
            }
        }
        if (from)
            player.node = from;
        return false;
    }
    /**
     * Leaves voice straight away. Shoukaku's own leave waits for the node to drop the player first,
     * which is 12 s when the node hangs, and then removed whatever player the server had by then:
     * the new one, if someone had played again meanwhile, so its songs never moved on.
     */
    leave(guildId) {
        const manager = this.shoukaku;
        if (!manager)
            return;
        const connection = manager.connections?.get(guildId);
        if (connection) {
            connection.disconnect();
            manager.connections.delete(guildId);
        }
        const player = manager.players?.get(guildId);
        if (player) {
            manager.players.delete(guildId);
            void Promise.resolve().then(() => player.destroy()).catch(() => undefined);
            player.clean?.();
        }
    }
    ensureAvailable() {
        if (!this.shoukaku) {
            throw new UpstreamError('Music is not set up on this instance.', 'The host runs a Lavalink server and sets LAVALINK_NODES. See the readme.');
        }
        if (!this.available) {
            throw new UpstreamError('The music server is not connected right now. Try again in a moment.');
        }
    }
    queue(guildId) {
        return this.queues.get(guildId) ?? null;
    }
    /** Joins the caller's voice channel and returns the queue, creating it once. */
    async join(ctx, voice) {
        this.ensureAvailable();
        const existing = this.queues.get(ctx.guild.id);
        if (existing) {
            // Waiting in the 24/7 channel: the player card goes where the song was asked for.
            if (!existing.current)
                existing.textChannelId = ctx.channel.id;
            return existing;
        }
        const player = await this.shoukaku.joinVoiceChannel({
            guildId: ctx.guild.id,
            channelId: voice.id,
            shardId: ctx.guild.shardId,
            deaf: true,
        }).catch((err) => {
            logger.warn({ guildId: ctx.guild.id, err: err?.message }, 'could not join voice');
            throw new UpstreamError('Could not connect to your voice channel.', 'Discord did not hand over a voice server in time. Try again in a moment.');
        });
        return this.makeQueue(ctx.guild.id, player, ctx.channel.id, voice.id);
    }
    /* ------------------------------------------------ 24/7 music channel */
    /** guildId → the voice channel bounty lives in there. */
    homes = new Map();
    async loadHomes() {
        const rows = await db.select({ id: schema.guilds.id, home: schema.guilds.musicHomeChannelId }).from(schema.guilds)
            .where(isNotNull(schema.guilds.musicHomeChannelId)).catch(() => []);
        for (const r of rows)
            this.homes.set(r.id, r.home);
    }
    home(guildId) {
        return this.homes.get(guildId) ?? null;
    }
    /**
     * Where a request plays (hesis, 2026-11-26: "make it so bounty can just play music anywhere"): in the voice channel
     * the person asking is in. The 24/7 channel is where bounty waits, and where a request plays when the person is not
     * in a voice channel. Music that people are listening to is never pulled away from them: in the 24/7 channel it
     * takes requests from anywhere, as before; in any other channel `blocked` names it (join it, or stop it). Music
     * playing to an empty channel gives way to whoever asks.
     * Returns { home, voice, blocked }: voice is null when there is nowhere to play.
     */
    whereFor(guild, member) {
        const homeId = this.home(guild.id);
        const home = homeId ? guild.channels.cache.get(homeId) ?? null : null;
        const here = member?.voice?.channel ?? null;
        const playing = this.queue(guild.id);
        const at = playing?.current ? guild.channels.cache.get(playing.voiceChannelId) ?? null : null;
        const heard = Boolean(at?.members?.some?.((m) => !m.user.bot));
        if (at && heard && here?.id !== at.id) {
            if (home && at.id === home.id)
                return { home, voice: home, blocked: null };
            return { home, voice: here ?? home, blocked: at.id };
        }
        return { home, voice: here ?? home, blocked: null };
    }
    /** guildId → the last card left behind when the music stopped there, so the next card takes its place. */
    lastEnded = new Map();
    /* ----------------------------------------- the card's look (music player) */
    /** guildId → that server's player settings, for servers that changed anything. */
    players = new Map();
    async loadPlayers() {
        const rows = await db.select({ id: schema.guilds.id, player: schema.guilds.musicPlayer, colour: schema.guilds.embedColor }).from(schema.guilds)
            .where(isNotNull(schema.guilds.musicPlayer)).catch(() => []);
        for (const r of rows)
            this.players.set(r.id, playerSettings(r.player, r.colour));
    }
    /** A server's settings: what it saved, or the defaults (the Spotify-style card). */
    playerOf(guildId) {
        return this.players.get(guildId) ?? playerSettings(null);
    }
    /** Saves a server's settings and redraws the card that is playing (posted again when the style changed). */
    async setPlayer(guild, settings, serverColour = null) {
        const before = this.playerOf(guild.id);
        const saved = toSaved(settings);
        await db.update(schema.guilds).set({ musicPlayer: saved }).where(eq(schema.guilds.id, guild.id));
        await invalidateGuild(guild.id).catch(() => undefined);
        const next = playerSettings(saved, serverColour);
        if (saved)
            this.players.set(guild.id, next);
        else
            this.players.delete(guild.id);
        const queue = this.queues.get(guild.id);
        if (queue?.current && queue.card) {
            if (before.style !== next.style || wantsBanner(before) !== wantsBanner(next)) {
                // The drawn picture is a file on the message: when it comes or goes, a fresh card, not an edit.
                const old = queue.card;
                queue.card = null;
                clearInterval(queue.ticker);
                void old.delete().catch(() => undefined);
                await this.postCard(queue);
            }
            else {
                this.refreshCard(queue);
            }
        }
        return next;
    }
    /**
     * Looks up the playing song's synced lyrics once, for servers that show them on the card, and keeps them on the
     * track (`lyrics`: the result, or null for a song with none). The card is not held up: it gains the lines when
     * they arrive.
     */
    primeLyrics(queue) {
        const track = queue.current;
        if (!track || track.lyrics !== undefined || track.info?.isStream)
            return;
        track.lyrics = null;
        const d = displayOf(track);
        const lookup = track.catalog?.title ? { artist: d.artist, title: d.title, seconds: track.info?.length ? Math.round(track.info.length / 1000) : null } : songOf(track.info);
        void findLyrics(lookup).then((result) => {
            if (!canFollow(result))
                return;
            track.lyrics = result;
            if (queue.current === track)
                this.refreshCard(queue);
        }).catch(() => undefined);
    }
    /** The card for a queue, in its server's style. */
    cardFor(queue, opts = {}) {
        if (this.playerOf(queue.guildId).lyrics)
            this.primeLyrics(queue);
        return buildPlayerCard(queue, { avatar: this.avatar(), settings: this.playerOf(queue.guildId), ...opts });
    }
    /** Remembers (or clears) a server's 24/7 channel, then moves bounty there. */
    async setHome(guild, channelId) {
        await db.update(schema.guilds).set({ musicHomeChannelId: channelId }).where(eq(schema.guilds.id, guild.id));
        await invalidateGuild(guild.id).catch(() => undefined);
        const queue = this.queues.get(guild.id);
        if (channelId)
            this.homes.set(guild.id, channelId);
        else
            this.homes.delete(guild.id);
        // Sitting somewhere else with nothing playing: leave, so the stay below lands in the right place.
        if (queue && queue.voiceChannelId !== channelId && !queue.current)
            this.destroy(guild.id);
        if (channelId)
            await this.stay(guild.id);
    }
    /** Sits in the server's 24/7 channel with an empty queue, ready to play. */
    async stay(guildId) {
        const channelId = this.home(guildId);
        if (!channelId || this.queues.has(guildId) || !this.shoukaku || !this.available)
            return null;
        const guild = this.client.guilds.cache.get(guildId);
        const channel = guild?.channels.cache.get(channelId);
        if (!channel?.isVoiceBased?.())
            return null;
        const me = guild.members.me;
        if (me && !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]))
            return null;
        const player = await this.shoukaku.joinVoiceChannel({ guildId, channelId, shardId: guild.shardId, deaf: true }).catch((err) => {
            logger.debug({ guildId, err: err?.message }, 'could not join the 24/7 music channel');
            return null;
        });
        if (!player || this.queues.has(guildId))
            return null;
        return this.makeQueue(guildId, player, channelId, channelId);
    }
    /** Every minute: rejoin any 24/7 channel bounty is not in (after a restart, a kick, or a lost connection). */
    async keepHomes() {
        if (!this.available)
            return;
        for (const [guildId, channelId] of this.homes) {
            const guild = this.client.guilds.cache.get(guildId);
            if (!guild)
                continue;
            const queue = this.queues.get(guildId);
            const sitting = guild.members.me?.voice?.channelId;
            if (queue && sitting && queue.voiceChannelId === channelId)
                continue;
            // Idle somewhere else (a song was played where someone asked, and it is over): back to the 24/7 channel.
            // A queue made a moment ago is still starting its first song, so it is left alone.
            if (queue && !queue.current && queue.voiceChannelId !== channelId && Date.now() - (queue.madeAt ?? 0) < 20_000)
                continue;
            if (queue && !queue.current && queue.voiceChannelId !== channelId)
                this.destroy(guildId);
            else if (queue && !sitting && !queue.recovering && !queue.leaving)
                this.destroy(guildId);
            if (!this.queues.has(guildId))
                await this.stay(guildId);
        }
    }
    makeQueue(guildId, player, textChannelId, voiceChannelId) {
        const queue = {
            guildId,
            /** Goes into every button id, so an old card cannot steer a new session. */
            sessionId: Math.random().toString(36).slice(2, 8),
            player,
            textChannelId,
            voiceChannelId,
            tracks: [],
            history: [],
            current: null,
            loop: 'off',
            paused: false,
            volume: 100,
            position: 0,
            /** What the audio node last said about the voice connection. */
            connected: null,
            disconnectedSince: null,
            recoveries: 0,
            triedRegions: new Set(),
            card: null,
            ticker: null,
            /** When this queue was made: a queue this new has not had time to start its first song. */
            madeAt: Date.now(),
            /** Shuffle as the app does it: on, the queue is mixed (the order before is kept to go back to). */
            shuffleMode: false,
            unshuffled: null,
            /** Sleep timer: when to stop (ms), or stop when the song ends. */
            sleepAt: null,
            sleepAfterTrack: false,
            sleepTimer: null,
        };
        this.queues.set(guildId, queue);
        this.bindPlayer(queue, player);
        return queue;
    }
    /** Wires a player's events to its queue; done again for the new player after a rejoin. */
    bindPlayer(queue, player) {
        const guildId = queue.guildId;
        const live = () => this.queues.get(guildId) === queue && queue.player === player;
        // "replaced" means a new track took over on purpose; only a real end moves the queue on.
        player.on('end', (data) => {
            if (!live() || data?.reason === 'replaced')
                return;
            // A track that failed to load ends right after its exception. trackFailed() is already
            // finding another way to play it, and decides itself what comes next.
            if (data?.reason === 'loadFailed' && queue.retrying)
                return;
            void this.playNext(guildId).catch((err) => logger.warn({ guildId, err: err?.message }, 'could not start the next track'));
        });
        player.on('closed', (data) => { if (live()) this.voiceClosed(queue, data); });
        player.on('exception', (data) => { if (live()) void this.trackFailed(guildId, data).catch((err) => logger.warn({ guildId, err: err?.message }, 'could not recover a failed track')); });
        // Ten seconds with no audio: find another way to play it rather than sit in silence.
        player.on('stuck', () => { if (live()) void this.trackFailed(guildId, { exception: { message: 'no audio for ten seconds', severity: 'stuck' } }, true).catch(() => void player.stopTrack().catch(() => undefined)); });
        player.on('update', (data) => { if (live()) this.playerUpdate(queue, data?.state ?? {}); });
    }
    /**
     * The audio node reports every few seconds. `connected: false` while a
     * track plays means Discord's voice server is not taking the audio; 12 s of
     * that starts a recovery.
     */
    playerUpdate(queue, state) {
        if (typeof state.position === 'number') {
            queue.position = state.position;
            queue.positionAt = Date.now();
        }
        const was = queue.connected;
        queue.connected = typeof state.connected === 'boolean' ? state.connected : null;
        if (queue.connected === true && was !== true)
            queue.connectedAt = Date.now();
        // Eight seconds of a song actually going out: this node works.
        if (queue.current && state.connected === true && (state.position ?? 0) > 8_000 && queue.player?.node?.name)
            this.proven.add(queue.player.node.name);
        if (queue.current && state.connected === false && !queue.recovering && !queue.leaving) {
            queue.disconnectedSince ??= Date.now();
            if (Date.now() - queue.disconnectedSince >= 12_000) {
                queue.disconnectedSince = null;
                void this.recover(queue.guildId, 'voice not connected');
            }
        }
        else {
            queue.disconnectedSince = null;
        }
    }
    /** Discord closed the voice connection. Log why, and recover unless bounty was simply removed. */
    voiceClosed(queue, data) {
        const server = voiceServer(this.shoukaku?.connections.get(queue.guildId));
        logger.warn({ guildId: queue.guildId, code: data?.code, reason: data?.reason || undefined, byRemote: data?.byRemote, server }, 'voice connection closed');
        if (queue.leaving)
            return;
        queue.connected = false;
        if (data?.code === 4017) {
            // "E2EE/DAVE protocol required": this audio node cannot do Discord voice
            // at all. Stop using it, and carry on from another node.
            const node = queue.player?.node?.name;
            if (node)
                this.noDave.add(node);
            logger.warn({ guildId: queue.guildId, node }, 'audio node lacks DAVE; moving music to another node');
            this.say(queue, `${faIcon('warn2')} That music server can't do Discord's encrypted voice, switching to another one…`);
            void this.rejoin(queue.guildId).catch((err) => {
                logger.warn({ guildId: queue.guildId, err: err?.message }, 'music could not rejoin voice');
                this.say(queue, `${faIcon('warn2')} No music server could join voice right now. Try again in a few minutes.`);
                this.destroy(queue.guildId);
            });
            return;
        }
        if (data?.code === 4014 || data?.code === 4022) {
            // Kicked, channel deleted, or the voice server changed (Discord sends
            // 4022 "call terminated" for that too). Only a removal ends the session:
            // a new server is handed over by itself, and if it never takes the
            // audio, the silence check in playerUpdate() starts a recovery.
            setTimeout(() => {
                if (this.queues.get(queue.guildId) !== queue)
                    return;
                const me = this.client.guilds.cache.get(queue.guildId)?.members.me;
                if (!me?.voice?.channelId) {
                    this.say(queue, `${faIcon('stop')} Disconnected from voice, so the queue was cleared.`);
                    this.destroy(queue.guildId);
                    return;
                }
                // Still in the channel: give the new voice server a moment, then
                // recover if the audio node never reconnected to it.
                const closedAt = Date.now();
                setTimeout(() => {
                    if (this.queues.get(queue.guildId) === queue && !(queue.connected === true && queue.connectedAt > closedAt))
                        void this.recover(queue.guildId, `no voice ${data.code === 4022 ? 'after the call ended' : 'after the server changed'}`);
                }, 15_000).unref?.();
            }, 3_000).unref?.();
            return;
        }
        void this.recover(queue.guildId, `closed ${data?.code ?? '?'}`);
    }
    /**
     * Gets audio flowing again after Discord's voice server dropped it, the way
     * greed does: move the voice channel to another region (Discord then hands
     * over a new voice server, which Shoukaku passes to the audio node), or,
     * without Manage Channels or once the nearby regions are used up, join
     * again from scratch. Gives up after three tries in one session.
     */
    /**
     * What a voice recovery would have said in the channel, kept to the log instead (hesis, 2026-11-30: "stop making
     * it send this"): bounty fixes the sound on its own without posting about it. Only "Disconnected from voice" and
     * the like, outside recover(), still post.
     */
    quietly(queue, text) {
        logger.info({ guildId: queue.guildId, text: String(text).replace(/<[^>]+>\s*/g, '') }, 'music recovery (not posted)');
    }
    async recover(guildId, why) {
        const queue = this.queues.get(guildId);
        if (!queue || queue.recovering || queue.leaving)
            return false;
        queue.recovering = true;
        setTimeout(() => { queue.recovering = false; }, 15_000).unref?.();
        queue.recoveries += 1;
        const server = voiceServer(this.shoukaku?.connections.get(guildId));
        const where = server ? `the ${server} voice server` : 'the voice server';
        if (queue.recoveries > 3) {
            this.quietly(queue, `${faIcon('warn2')} Voice keeps dropping on ${where}. Try again in a few minutes, or pick another region in this voice channel's settings.`);
            this.destroy(guildId);
            return false;
        }
        // Second try in one session: the voice server may be fine and the audio node the problem.
        // Move the music to another node when there is one.
        if (queue.recoveries >= 2) {
            const from = queue.player?.node;
            if (this.otherNode(from)) {
                this.shun(from?.name, why);
                this.quietly(queue, `${faIcon('warn2')} Still no sound, so I'm moving the music to another music server…`);
                try {
                    await this.rejoin(guildId);
                    return true;
                }
                catch (err) {
                    logger.warn({ guildId, err: err?.message }, 'music could not move to another node');
                }
            }
        }
        const guild = this.client.guilds.cache.get(guildId);
        const voice = guild?.channels.cache.get(queue.voiceChannelId);
        const me = guild?.members.me;
        const canMove = Boolean(voice && me && voice.permissionsFor(me)?.has(PermissionFlagsBits.ManageChannels));
        const target = canMove ? nextRegion(server, voice.rtcRegion, queue.triedRegions) : null;
        logger.warn({ guildId, why, server, from: voice?.rtcRegion ?? 'automatic', to: target, canMove }, 'music voice recovery');
        if (target) {
            queue.triedRegions.add(target);
            const moved = await voice.setRTCRegion(target, `rival music: ${where} could not carry audio`).then(() => true).catch((err) => {
                logger.warn({ guildId, err: err?.message }, 'could not change the voice region');
                return false;
            });
            if (moved) {
                this.quietly(queue, `${faIcon('warn2')} ${sentence(where)} can't carry music right now, so I moved this channel to ${REGION_NAMES[target] ?? target}. You may hear a short reconnect.`);
                // If the new server is still not taking audio after a while, join again from scratch.
                setTimeout(() => {
                    if (this.queues.get(guildId) === queue && queue.connected === false)
                        void this.rejoin(guildId).catch((err) => logger.warn({ guildId, err: err?.message }, 'music could not rejoin voice'));
                }, 12_000).unref?.();
                return true;
            }
        }
        const howToMove = 'set this voice channel\'s **Region Override** to US East (Edit Channel → Overview), or give rival **Manage Channels** so it can switch regions itself';
        this.quietly(queue, canMove
            ? `${faIcon('warn2')} ${sentence(where)} dropped the call, reconnecting…`
            : `${faIcon('warn2')} ${sentence(where)} dropped the call, reconnecting… If it keeps happening, ${howToMove}.`);
        try {
            await this.rejoin(guildId);
            return true;
        }
        catch (err) {
            logger.warn({ guildId, err: err?.message }, 'music could not rejoin voice');
            this.quietly(queue, canMove
                ? `${faIcon('warn2')} Could not reconnect to voice. Play again in a moment.`
                : `${faIcon('warn2')} Could not reconnect: ${where} is not taking calls right now. To fix it, ${howToMove}, then play again.`);
            this.destroy(guildId);
            return false;
        }
    }
    /** Leaves and joins the voice channel again, carrying on from the same spot. */
    async rejoin(guildId) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        const position = queue.position ?? 0;
        queue.leaving = true;
        let player;
        try {
            this.leave(guildId);
            // Give Discord a moment to forget the old call before asking for a new one.
            await new Promise((r) => setTimeout(r, 2_500));
            player = await this.shoukaku.joinVoiceChannel({
                guildId,
                channelId: queue.voiceChannelId,
                shardId: this.client.guilds.cache.get(guildId)?.shardId ?? 0,
                deaf: true,
            });
        }
        finally {
            queue.leaving = false;
        }
        queue.player = player;
        queue.connected = null;
        queue.disconnectedSince = null;
        this.bindPlayer(queue, player);
        if (queue.current)
            await player.playTrack({ track: { encoded: queue.current.encoded }, position, paused: queue.paused, volume: queue.volume });
        else if (queue.volume !== 100)
            await player.setGlobalVolume(queue.volume);
    }
    /**
     * A song would not play (the node reported an error, or sent no audio for ten seconds).
     * In order: the same song from another source on this node, then the same song on another
     * node, then skip it and say so. Each song gets one try of each.
     */
    async trackFailed(guildId, data, stuck = false) {
        const queue = this.queues.get(guildId);
        const failed = queue?.current;
        const reason = String(data?.exception?.message ?? '');
        logger.warn({ guildId, node: queue?.player?.node?.name, source: failed?.info?.sourceName, reason: reason.slice(0, 200), severity: data?.exception?.severity }, 'track could not play');
        if (!queue || !failed || queue.retrying)
            return;
        const title = failed.info?.title ?? 'that track';
        const still = () => this.queues.get(guildId) === queue && queue.current === failed;
        queue.retrying = true;
        try {
            const node = queue.player?.node;
            // 1. Another source, same node.
            if (!failed.resourced && node) {
                const other = await this.alternative(failed, node, reason);
                if (!still())
                    return;
                if (other) {
                    other.requester = failed.requester;
                    other.resourced = true;
                    other.moved = failed.moved;
                    other.cover = failed.cover;
                    queue.current = other;
                    queue.position = 0;
                    queue.positionAt = Date.now();
                    queue.paused = false;
                    await queue.player.playTrack({ track: { encoded: other.encoded }, paused: false });
                    this.say(queue, `${faIcon('loop')} **${title}** would not play from ${sourceName(failed.info?.sourceName)}, so it's playing from ${sourceName(other.info?.sourceName)} instead.`);
                    this.refreshCard(queue);
                    return;
                }
            }
            // 2. Another node, once per song.
            if (!failed.moved && node && this.otherNode(node)) {
                failed.moved = true;
                queue.position = 0;
                queue.positionAt = Date.now();
                // Without leaving the voice channel (2026-11-27, hesis: "it keeps leaving and rejoining vc"): on a
                // morning when the public nodes could not play YouTube, every song that failed made bounty leave
                // and join again. moveOff hands the same call to the other node. When that cannot be done, the
                // song is skipped below; bounty stays where it is.
                if (await this.moveOff(queue, reason.slice(0, 80) || 'a track would not play'))
                    return;
                if (!still())
                    return;
            }
            // 3. Nothing left to try.
            if (!still())
                return;
            this.say(queue, `${faIcon('warn2')} Could not play **${title}**, skipping.`);
            if (stuck)
                await queue.player.stopTrack().catch(() => undefined); // its end event moves the queue on
            else
                await this.playNext(guildId);
        }
        catch (err) {
            logger.warn({ guildId, err: err?.message }, 'could not find another way to play a track');
            if (still()) {
                this.say(queue, `${faIcon('warn2')} Could not play **${title}**, skipping.`);
                await this.playNext(guildId).catch(() => undefined);
            }
        }
        finally {
            queue.retrying = false;
        }
    }
    /**
     * The same song from a different source on `node`: searched by artist and title, and only
     * accepted when its length is close to the one that failed, so a remix or a live cut is not
     * played in its place.
     */
    async alternative(track, node, reason = '') {
        const info = track?.info ?? {};
        const title = cleanTitle(info.title);
        if (!title || info.isStream)
            return null;
        const query = `${cleanAuthor(info.author)} ${title}`.trim();
        const from = String(info.sourceName ?? '').toLowerCase();
        // Spotify, Apple Music and Deezer links are usually played through YouTube on a Lavalink node,
        // so a YouTube-sounding error rules YouTube out for them too.
        const youtubeFailed = from.startsWith('youtube') || /youtube|sign in|not a bot|video (is )?unavailable|this video/i.test(reason);
        const order = (this.cadence.get(node.name) ? ['scsearch', 'dzsearch'] : ['ytmsearch', 'scsearch', 'dzsearch'])
            .filter((p) => !(youtubeFailed && p.startsWith('yt')) && !(from === 'soundcloud' && p === 'scsearch') && !(from === 'deezer' && p === 'dzsearch'));
        const want = Number(info.length) || 0;
        for (const prefix of order) {
            const result = await node.rest.resolve(`${prefix}:${query}`).catch(() => null);
            const found = result?.loadType === 'search' && Array.isArray(result.data) ? result.data.slice(0, 5) : [];
            const match = found.find((t) => t?.encoded && !t.info?.isStream && (!want || Math.abs((Number(t.info?.length) || 0) - want) <= Math.max(8_000, want * 0.08)));
            if (match)
                return match;
        }
        return null;
    }
    /** A line in the music text channel, pinging nobody. */
    say(queue, content) {
        const channel = this.client.channels.cache.get(queue.textChannelId);
        void channel?.send({ content, allowedMentions: { parse: [] } }).catch(() => undefined);
    }
    /**
     * Finds a song or a playlist. `prefer` is the node the session already plays on; without one it
     * is the node a new session would get. That node is asked first, because a song found on one node
     * does not always play on another, then at most two more, so a search with no answer ends quickly.
     */
    async search(query, prefer = null, { limit = 1 } = {}) {
        this.ensureAvailable();
        const now = Date.now();
        const first = (prefer && prefer.state === this.CONNECTED && (this.avoid.get(prefer.name) ?? 0) <= now ? prefer : null) ?? this.pick();
        const nodes = [...this.shoukaku.nodes.values()]
            .filter((n) => n.state === this.CONNECTED && n !== first)
            .sort((a, b) => (Number((this.avoid.get(a.name) ?? 0) > now) - Number((this.avoid.get(b.name) ?? 0) > now))
            || (Number(this.proven.has(b.name)) - Number(this.proven.has(a.name)))
            || ((a.penalties ?? 0) - (b.penalties ?? 0)));
        if (first)
            nodes.unshift(first);
        nodes.length = Math.min(nodes.length, 3);
        if (!nodes.length)
            return null;
        const isUrl = /^https?:\/\//.test(query);
        const host = isUrl ? (() => { try { return new URL(query).hostname; } catch { return ''; } })() : '';
        if (/(^|\.)(youtube\.com|youtu\.be)$/i.test(host) && nodes.every((n) => this.cadence.get(n.name)))
            throw new UsageError('YouTube links are not supported here.', 'Search by the song name, or use a Spotify, Apple Music, Deezer or SoundCloud link.');
        // A URL is loaded directly; anything else tries each node's search prefixes in turn
        // (rank by rank, so YouTube on any node comes before SoundCloud on any node).
        const plan = [];
        if (isUrl) {
            for (const node of nodes)
                plan.push([node, query]);
        }
        else {
            const orders = nodes.map((n) => this.searchOrder(n));
            for (let rank = 0; rank < Math.max(...orders.map((o) => o.length)); rank++) {
                nodes.forEach((node, i) => {
                    const prefix = orders[i][rank];
                    if (prefix)
                        plan.push([node, prefix === 'plain' ? query : `${prefix}:${query}`]);
                });
            }
        }
        let result = null;
        // A node that did not answer is not asked again for the next search words (each try costs 12 s).
        const silent = new Set();
        for (const [node, identifier] of plan) {
            if (silent.has(node.name))
                continue;
            const r = await node.rest.resolve(identifier).catch((err) => {
                if (nodeTrouble(err)) {
                    silent.add(node.name);
                    this.shun(node.name, `search: ${troubleText(err)}`);
                }
                return null;
            });
            if (r && ['playlist', 'search', 'track'].includes(r.loadType) && (!Array.isArray(r.data) || r.data.length)) {
                result = r;
                break;
            }
        }
        if (!result)
            return null;
        if (result.loadType === 'playlist') {
            return { tracks: result.data.tracks, playlist: result.data.info.name };
        }
        if (result.loadType === 'search' || result.loadType === 'track') {
            const tracks = Array.isArray(result.data) ? result.data : [result.data];
            // `play` takes the best match; the search page shows a few.
            return { tracks: tracks.slice(0, Math.max(1, limit)) };
        }
        return null;
    }
    async enqueue(ctx, voice, tracks) {
        const queue = await this.join(ctx, voice);
        queue.tracks.push(...tracks);
        if (!queue.current) {
            await this.playNext(ctx.guild.id);
            return { started: true };
        }
        this.refreshCard(queue);
        return { started: false };
    }
    async playNext(guildId) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        const skipping = queue.skipping;
        const goingBack = queue.goingBack;
        queue.skipping = false;
        queue.goingBack = false;
        // Loop track replays it, unless someone pressed skip or previous.
        if (queue.loop === 'track' && queue.current && !skipping && !goingBack) {
            queue.position = 0;
            queue.positionAt = Date.now();
            const again = queue.current;
            await this.withPlayer(queue, 'replay', (p) => p.playTrack({ track: { encoded: again.encoded } }), { retry: false });
            this.refreshCard(queue);
            return;
        }
        // One player card (hesis, 2026-11-26: "I don't like the repeated embeds in music chat"): the card of the song
        // that just ended becomes the next song's card (postCard). It is only left behind, without its buttons, when
        // nothing follows it.
        const old = this.detachCard(queue);
        // Sleep timer set to the end of the song: stop here instead of going on.
        if (queue.sleepAfterTrack && !skipping && !goingBack) {
            this.clearSleep(queue);
            this.retireCard(queue, null, old);
            const had = queue.current;
            queue.current = null;
            queue.tracks = [];
            this.notify(queue, `${faIcon('sp_timer')} Sleep timer: the music stopped at the end of **${displayOf(had).title}**.`);
            if (this.home(guildId) !== queue.voiceChannelId)
                this.destroy(guildId);
            return;
        }
        if (queue.current && !goingBack) {
            queue.history.push(queue.current);
            if (queue.history.length > 25)
                queue.history.shift();
            if (queue.loop === 'queue')
                queue.tracks.push(queue.current);
        }
        const next = queue.tracks.shift();
        if (!next) {
            this.retireCard(queue, null, old);
            queue.current = null;
            // Leave after a short idle so the bot does not sit in an empty channel.
            // In the 24/7 channel it just waits for the next song.
            if (this.home(guildId) === queue.voiceChannelId)
                return;
            setTimeout(() => {
                const q = this.queues.get(guildId);
                if (q === queue && !q.current)
                    this.destroy(guildId);
            }, 60_000).unref();
            return;
        }
        queue.current = next;
        queue.position = 0;
        queue.positionAt = Date.now();
        queue.paused = false;
        // moveOff plays queue.current (this song) itself, so there is nothing to try again after a move.
        await this.withPlayer(queue, 'play', (p) => p.playTrack({ track: { encoded: next.encoded }, paused: false }), { retry: false });
        if (this.queues.get(guildId) !== queue || queue.current !== next) {
            // The session ended while the song was starting: its old card has nothing to show any more.
            void old?.delete().catch(() => undefined);
            return;
        }
        await this.postCard(queue, old);
    }
    avatar() {
        return brandLogoUrl(this.client);
    }
    /**
     * Shows the now-playing card and keeps its progress line moving (about once a second, see tick).
     *
     * There is one card, not one a song. `old` is the card of the song before (or, at the start of a session, the card
     * left when the music last stopped): while it is still the newest message in the chat it is changed into this
     * song's card where it stands; once people have talked under it, it is deleted and the card is posted afresh at
     * the bottom. Either way only one is ever there.
     */
    async postCard(queue, old = null) {
        const channel = this.client.channels.cache.get(queue.textChannelId);
        const settings = this.playerOf(queue.guildId);
        await primeCover(queue.current);
        if (wantsBanner(settings))
            await primeBanner(queue.current);
        const left = this.lastEnded.get(queue.guildId) ?? null;
        this.lastEnded.delete(queue.guildId);
        const before = old ?? left;
        const body = { ...this.cardFor(queue), files: bannerFile(queue.current, settings) };
        let card = null;
        if (before && channel && before.channelId === channel.id && channel.lastMessageId === before.id)
            card = await before.edit({ ...body, attachments: [] }).catch(() => null);
        if (!card) {
            card = (await channel?.send(body).catch((err) => {
                logger.warn({ guildId: queue.guildId, err: err?.message }, 'could not post the now-playing card');
                return null;
            })) ?? null;
            if (before)
                void before.delete().catch(() => undefined);
        }
        if (left && left.id !== before?.id)
            void left.delete().catch(() => undefined);
        queue.card = card;
        clearInterval(queue.ticker);
        queue.lastEdit = Date.now();
        queue.ticker = setInterval(() => this.tick(queue), 1000);
        queue.ticker.unref?.();
    }
    /**
     * Moves the progress line on. Discord lets a channel take about five message edits every five
     * seconds, so once a second is the most a card can change (60 a second is not possible). With many
     * songs playing at once across servers, cards slow down together so bounty stays well inside
     * Discord's overall limit: up to EDITS_PER_SECOND cards move every second, more than that and each
     * moves every 2, 3… seconds (10 at most). An edit still on its way is never stacked on.
     */
    tick(queue) {
        if (queue.paused || !queue.card || !queue.current || queue.editing || !queue.current.info?.length || queue.current.info?.isStream)
            return;
        let moving = 0;
        for (const q of this.queues.values())
            if (q.card && q.current && !q.paused)
                moving++;
        const every = Math.min(10_000, Math.max(1000, Math.ceil(moving / EDITS_PER_SECOND) * 1000));
        if (Date.now() - (queue.lastEdit ?? 0) < every - 100)
            return;
        // A strict cap across every server, so cards that started together do not all edit in one burst.
        const now = Date.now();
        this.recentEdits = (this.recentEdits ?? []).filter((t) => now - t < 1000);
        if (this.recentEdits.length >= EDITS_PER_SECOND)
            return;
        this.recentEdits.push(now);
        this.refreshCard(queue);
    }
    refreshCard(queue) {
        if (!queue.card || !queue.current)
            return;
        const card = queue.card;
        queue.editing = true;
        queue.lastEdit = Date.now();
        void card.edit(this.cardFor(queue))
            .catch(() => { if (queue.card === card) queue.card = null; })
            .finally(() => { queue.editing = false; });
    }
    /** Takes the card off the queue as it is; its progress line stops. */
    detachCard(queue) {
        clearInterval(queue.ticker);
        queue.ticker = null;
        const card = queue.card ?? null;
        queue.card = null;
        return card;
    }
    /**
     * The card when the music stops: it keeps the last song's details and loses its buttons. It is remembered, so the
     * next card shown in that server takes its place instead of being posted under it.
     */
    retireCard(queue, note = null, card = this.detachCard(queue)) {
        if (!card)
            return;
        this.lastEnded.set(queue.guildId, card);
        if (queue.current)
            void card.edit(this.cardFor(queue, { ended: true, note })).catch(() => undefined);
    }
    async skip(guildId) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        queue.skipping = true;
        await this.withPlayer(queue, 'skip', (p) => p.stopTrack());
    }
    /** Back to the previous track; the one playing now comes after it again. */
    async previous(guildId) {
        const queue = this.queues.get(guildId);
        const prev = queue?.history.pop();
        if (!prev)
            return false;
        if (queue.current)
            queue.tracks.unshift(queue.current);
        queue.tracks.unshift(prev);
        queue.goingBack = true;
        await this.withPlayer(queue, 'previous', (p) => p.stopTrack());
        return true;
    }
    async pause(guildId, paused) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        // Freeze (or restart) the clock the progress bar counts from.
        queue.position = livePosition(queue);
        queue.positionAt = Date.now();
        queue.paused = paused;
        await this.withPlayer(queue, paused ? 'pause' : 'resume', (p) => p.setPaused(paused), { retry: false });
    }
    async setVolume(guildId, volume) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        queue.volume = Math.max(0, Math.min(150, volume));
        await this.withPlayer(queue, 'volume', (p) => p.setGlobalVolume(queue.volume), { retry: false });
    }
    setLoop(guildId, mode) {
        const queue = this.queues.get(guildId);
        if (queue)
            queue.loop = mode;
    }
    shuffle(guildId) {
        const tracks = this.queues.get(guildId)?.tracks;
        if (!tracks)
            return;
        for (let i = tracks.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
        }
    }
    /** Shuffle on (mix the queue, keeping the order to go back to) or off (back to that order). */
    setShuffleMode(guildId, on) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        if (on && !queue.shuffleMode) {
            queue.unshuffled = [...queue.tracks];
            this.shuffle(guildId);
        }
        else if (!on && queue.shuffleMode) {
            const now = new Set(queue.tracks);
            const before = (queue.unshuffled ?? []).filter((t) => now.has(t));
            const kept = new Set(before);
            queue.tracks = [...before, ...queue.tracks.filter((t) => !kept.has(t))];
            queue.unshuffled = null;
        }
        queue.shuffleMode = Boolean(on);
    }
    /** The sleep timer: a number of minutes, 'end' (when this song ends) or null (off). */
    setSleep(guildId, value) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        this.clearSleep(queue);
        if (value === 'end') {
            queue.sleepAfterTrack = true;
        }
        else if (Number(value) > 0) {
            const ms = Math.min(12 * 60, Number(value)) * 60_000;
            queue.sleepAt = Date.now() + ms;
            queue.sleepTimer = setTimeout(() => {
                if (this.queues.get(guildId) !== queue)
                    return;
                const note = 'Sleep timer';
                this.notify(queue, `${faIcon('sp_timer')} Sleep timer: the music stopped.`);
                if (this.home(guildId) === queue.voiceChannelId)
                    void this.stopHere(guildId, note);
                else
                    this.destroy(guildId, note);
            }, ms);
            queue.sleepTimer.unref?.();
        }
    }
    clearSleep(queue) {
        clearTimeout(queue.sleepTimer);
        queue.sleepTimer = null;
        queue.sleepAt = null;
        queue.sleepAfterTrack = false;
    }
    /** A short line in the queue's text channel. */
    notify(queue, content) {
        const channel = this.client.channels.cache.get(queue.textChannelId);
        void channel?.send({ content, allowedMentions: { parse: [] } }).catch(() => undefined);
    }
    destroy(guildId, note = null) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        queue.leaving = true;
        this.clearSleep(queue);
        this.retireCard(queue, note);
        this.leave(guildId);
        this.queues.delete(guildId);
        // A 24/7 channel is never left for long: sit back down once Discord has caught up.
        if (this.home(guildId))
            setTimeout(() => void this.stay(guildId).catch(() => undefined), 5_000).unref?.();
    }
    /** Stops the music and empties the queue without leaving (the 24/7 channel). */
    async stopHere(guildId, note = null) {
        const queue = this.queues.get(guildId);
        if (!queue)
            return;
        queue.tracks = [];
        queue.loop = 'off';
        queue.shuffleMode = false;
        queue.unshuffled = null;
        this.clearSleep(queue);
        this.retireCard(queue, note);
        const had = queue.current;
        queue.current = null;
        if (had)
            await this.withPlayer(queue, 'stop', (p) => p.stopTrack(), { retry: false }).catch(() => undefined);
    }
    /**
     * The buttons on the now-playing card (both styles), the sleep timer's list and the ⋯ menu's buttons.
     * Reading along (lyrics, queue, the ⋯ menu, like) is for anyone; steering needs the voice channel.
     * A press from the ⋯ menu carries `m` and redraws the menu, while the card is redrawn on its own.
     */
    registerButtons() {
        this.client.registerComponent({
            namespace: NS,
            execute: async (interaction, [action, sessionId, from]) => {
                if (!interaction.isButton() && !interaction.isStringSelectMenu())
                    return;
                const guildId = interaction.guildId;
                const queue = guildId ? this.queues.get(guildId) : null;
                const privately = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
                const privatelyV2 = (body) => interaction.reply({ ...body, flags: Number(body.flags) | MessageFlags.Ephemeral });
                if (!queue || queue.sessionId !== sessionId)
                    return privately('This player has finished. Start a new one with `play`.');
                const inMenu = from === 'm';
                if (action === 'lyrics') {
                    if (!queue.current)
                        return privately('Nothing is playing.');
                    const track = queue.current;
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const d = displayOf(track);
                    const lookup = track.catalog?.title ? { artist: d.artist, title: d.title, seconds: track.info?.length ? Math.round(track.info.length / 1000) : null } : songOf(track.info);
                    // Synced lyrics follow the song line by line in this (private) card; the rest get the whole text.
                    const result = await findLyrics(lookup).catch(() => undefined);
                    // The song's cover is the card's picture, on the right of the words.
                    const coverUrl = trackCover(track);
                    if (!canFollow(result)) {
                        // A long song carries on in more (private) messages rather than being cut.
                        const bodies = result ? await lyricsCards(result, { coverUrl }) : await lyricsMessages(lookup);
                        return sendAll((body) => interaction.followUp({ ...body, flags: Number(body.flags) | MessageFlags.Ephemeral }), bodies);
                    }
                    const first = await lyricsFrame(result, lineAt(result.synced, livePosition(queue)), { coverUrl });
                    const sent = await interaction.followUp({ ...first, flags: Number(first.flags) | MessageFlags.Ephemeral });
                    void followLyrics({
                        queue, result,
                        key: `${guildId}:${interaction.user.id}`,
                        alive: () => this.queues.get(guildId) === queue,
                        coverUrl,
                        edit: (body) => interaction.editReply({ ...body, flags: MessageFlags.IsComponentsV2, message: sent.id }),
                    });
                    return;
                }
                if (action === 'queue')
                    return privatelyV2(queueView(queue));
                if (action === 'more') {
                    const liked = queue.current?.info?.uri ? await isLiked(interaction.user.id, queue.current.info.uri).catch(() => false) : false;
                    return privatelyV2(moreMenu(queue, { liked }));
                }
                if (action === 'like') {
                    if (!queue.current?.info?.uri)
                        return privately('This song has no link to save.');
                    const now = await toggleLike(interaction.user.id, queue.current).catch(() => null);
                    if (now === null)
                        return privately('Liked Songs could not be reached right now. Try again in a moment.');
                    if (inMenu)
                        return interaction.update(moreMenu(queue, { liked: now }));
                    const open = new ButtonBuilder().setCustomId(cid.build(LIKED_NS, 'open', interaction.user.id)).setStyle(ButtonStyle.Secondary).setLabel('Liked Songs').setEmoji(faIcon('sp_liked_tile'));
                    return privatelyV2(toast(now ? 'sp_liked' : 'sp_like', now ? `Added to **Liked Songs**: ${displayOf(queue.current).title}` : `Removed from **Liked Songs**: ${displayOf(queue.current).title}`, [open]));
                }
                if (action === 'timer')
                    return privatelyV2(sleepPanel(queue));
                if (interaction.member?.voice?.channelId !== queue.voiceChannelId)
                    return privately(`Join <#${queue.voiceChannelId}> to control the music.`);
                // After an action: the menu redraws itself and the card moves on its own; on the card, the card redraws.
                const card = (note = null) => {
                    if (inMenu) {
                        this.refreshCard(queue);
                        return interaction.deferred ? interaction.editReply(moreMenu(queue)) : interaction.update(moreMenu(queue));
                    }
                    if (interaction.isStringSelectMenu()) {
                        this.refreshCard(queue);
                        return interaction.deferred ? interaction.editReply(sleepPanel(queue)) : interaction.update(sleepPanel(queue));
                    }
                    return interaction.deferred ? interaction.editReply(this.cardFor(queue, { note })) : interaction.update(this.cardFor(queue, { note }));
                };
                /**
                 * Discord wants an answer within 3 s and a node that hangs takes 12 s to give up, so the
                 * press is acknowledged first. A plain reason goes back privately when it fails.
                 */
                const steer = async (fn) => {
                    if (!interaction.deferred && !interaction.replied)
                        await interaction.deferUpdate();
                    try {
                        await fn();
                        return true;
                    }
                    catch (err) {
                        if (!(err instanceof UpstreamError))
                            throw err;
                        await interaction.followUp({ content: err.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => undefined);
                        return false;
                    }
                };
                switch (action) {
                    case 'sleep': {
                        if (!interaction.isStringSelectMenu())
                            return;
                        const value = interaction.values[0];
                        this.setSleep(guildId, value === 'off' ? null : value);
                        return card();
                    }
                    case 'pause':
                    case 'resume':
                        if (!(await steer(() => this.pause(guildId, action === 'pause'))))
                            return;
                        return this.queues.get(guildId) === queue ? card() : undefined;
                    case 'skip':
                    case 'prev': {
                        if (action === 'prev' && !queue.history.length)
                            return privately('Nothing played before this.');
                        // The engine posts the next track's card and retires this one.
                        await steer(() => (action === 'skip' ? this.skip(guildId) : this.previous(guildId)));
                        return;
                    }
                    case 'stop': {
                        const stopper = interaction.user.username;
                        if (inMenu) {
                            await interaction.update(toast('sp_stop', `Stopped. rival ${this.home(guildId) === queue.voiceChannelId ? 'stays in the channel' : 'left the channel'}.`));
                            if (this.home(guildId) === queue.voiceChannelId)
                                await this.stopHere(guildId, `Stopped by ${stopper}`);
                            else
                                this.destroy(guildId, `Stopped by ${stopper}`);
                            return;
                        }
                        queue.card = null; // this interaction updates the card itself
                        clearInterval(queue.ticker);
                        await interaction.update(this.cardFor(queue, { ended: true, note: `Stopped by ${stopper}` }));
                        this.destroy(guildId);
                        return;
                    }
                    case 'loop': {
                        const order = ['off', 'track', 'queue'];
                        this.setLoop(guildId, order[(order.indexOf(queue.loop) + 1) % order.length]);
                        return card();
                    }
                    case 'repeat': {
                        // The app's order: off, the whole queue, this song.
                        const order = ['off', 'queue', 'track'];
                        this.setLoop(guildId, order[(order.indexOf(queue.loop) + 1) % order.length]);
                        return card();
                    }
                    case 'shuffle':
                        this.shuffle(guildId);
                        return card('Queue shuffled');
                    case 'shufflemode':
                        this.setShuffleMode(guildId, !queue.shuffleMode);
                        return card();
                    case 'voldown':
                    case 'volup':
                        if (!(await steer(() => this.setVolume(guildId, queue.volume + (action === 'volup' ? 10 : -10)))))
                            return;
                        return this.queues.get(guildId) === queue ? card() : undefined;
                }
            },
        });
    }
    /**
     * Plays songs picked on a card (search results, Liked Songs) for whoever picked them: in their voice channel,
     * or the 24/7 one when they are in none (whereFor). Returns what happened, or a reason it could not, for the caller to show.
     */
    async playFor(interaction, tracks, from, { next = false } = {}) {
        const guild = interaction.guild;
        const member = interaction.member;
        if (!guild || !member)
            return { error: 'Music plays in a server.' };
        if (!this.available)
            return { error: 'The music server is not connected right now. Try again in a moment.' };
        const { voice, blocked } = this.whereFor(guild, member);
        if (blocked)
            return { error: `rival is playing in <#${blocked}>. Join it, or stop that first.` };
        if (!voice)
            return { error: 'Join a voice channel first.' };
        const playing = this.queue(guild.id);
        if (playing && playing.voiceChannelId !== voice.id)
            this.destroy(guild.id);
        const copies = tracks.map((t) => ({ ...t, info: { ...t.info }, requester: interaction.user.id, from, banner: undefined, coverPrimed: Boolean(t.coverPrimed) }));
        const shim = { guild, channel: interaction.channel, member, author: interaction.user, client: this.client };
        const queue = playing && playing.voiceChannelId === voice.id ? playing : null;
        if (next && queue?.current) {
            queue.tracks.unshift(...copies);
            this.refreshCard(queue);
            return { started: false, queue, position: 1 };
        }
        const { started } = await this.enqueue(shim, voice, copies);
        const q = this.queue(guild.id);
        return { started, queue: q, position: started ? 0 : (q?.tracks.length ?? 1) - copies.length + 1, where: member.voice?.channelId !== voice.id ? ` in ${voice}` : '' };
    }
    /** Loads saved songs again from their links (Liked Songs), a few at a time. Songs that no longer load are left out. */
    async loadLinks(rows, { concurrency = 4 } = {}) {
        this.ensureAvailable();
        const out = new Array(rows.length).fill(null);
        let at = 0;
        const work = async () => {
            while (at < rows.length) {
                const i = at++;
                const row = rows[i];
                const node = this.pick();
                const r = node ? await node.rest.resolve(row.uri).catch(() => null) : null;
                const data = r?.loadType === 'track' ? r.data : r?.loadType === 'search' ? r.data?.[0] : null;
                if (data) {
                    out[i] = { ...data, cover: row.artwork ?? undefined, catalog: { title: row.title, artist: row.artist }, explicit: row.explicit, coverPrimed: Boolean(row.artwork) };
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, work));
        return out.filter(Boolean);
    }
    /** The search page and Liked Songs (browse.js). */
    registerBrowse() {
        const music = this;
        const reply = (interaction, body) => interaction.reply({ ...body, flags: Number(body.flags ?? 0) | MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        const say = (interaction, content) => (interaction.deferred || interaction.replied
            ? interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })
            : interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }));
        /** "Playing Never Gonna Give You Up" / "Added to the queue: …", after a song was picked on a card. */
        const told = (interaction, result, track) => {
            const d = displayOf(track);
            if (result.error)
                return say(interaction, result.error);
            return say(interaction, result.started
                ? `${faIcon('sp_play')} Playing **${d.title}**${result.where ?? ''}.`
                : `${faIcon('sp_queue')} Added **${d.title}** to the queue (#${Math.max(1, result.position ?? 1)})${result.where ?? ''}.`);
        };
        this.client.registerComponent({
            namespace: SEARCH_NS,
            execute: async (interaction, [action, searchId, index]) => {
                if (action === 'ask' && interaction.isButton()) {
                    const kept = searchOf(searchId);
                    return interaction.showModal(searchModal(kept?.query ?? ''));
                }
                if (action === 'q' && interaction.isModalSubmit()) {
                    const query = interaction.fields.getTextInputValue('q').trim();
                    if (interaction.isFromMessage())
                        await interaction.deferUpdate();
                    else
                        await interaction.deferReply();
                    const body = await music.searchPage(query);
                    return interaction.editReply(body);
                }
                const kept = searchOf(searchId);
                if (!kept)
                    return say(interaction, 'These results are old. Search again with the button above.');
                const i = interaction.isStringSelectMenu() ? Number(interaction.values[0]) : Number(index);
                const track = kept.tracks[i];
                if (!track)
                    return say(interaction, 'That song is not in these results any more.');
                if (action === 'like') {
                    const now = await toggleLike(interaction.user.id, track).catch(() => null);
                    if (now === null)
                        return say(interaction, 'Liked Songs could not be reached right now. Try again in a moment.');
                    return reply(interaction, toast(now ? 'sp_liked' : 'sp_like', now ? `Added to **Liked Songs**: ${displayOf(track).title}` : `Removed from **Liked Songs**: ${displayOf(track).title}`));
                }
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                const result = await music.playFor(interaction, [track], { kind: 'search', label: kept.query }).catch((err) => ({ error: err?.message ?? 'That could not be played.' }));
                return told(interaction, result, track);
            },
        });
        this.client.registerComponent({
            namespace: LIKED_NS,
            execute: async (interaction, [action, ownerId, arg]) => {
                if (action === 'open') {
                    return reply(interaction, await music.likedPageFor(interaction.user, 0));
                }
                if (interaction.user.id !== ownerId)
                    return say(interaction, 'These are someone else\'s Liked Songs. See yours with `music liked`.');
                if (action === 'page' && interaction.isButton()) {
                    return interaction.update(await music.likedPageFor(interaction.user, Math.max(0, Number(arg) || 0)));
                }
                if (action === 'pick' && interaction.isStringSelectMenu()) {
                    const rows = await likedPage(ownerId, Math.max(0, Number(arg) || 0), LIKED_PAGE);
                    const row = rows[Number(interaction.values[0])];
                    if (!row)
                        return say(interaction, 'That song is not in your Liked Songs any more.');
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const [track] = await music.loadLinks([row]).catch(() => []);
                    if (!track)
                        return say(interaction, 'That song could not be loaded any more.');
                    const result = await music.playFor(interaction, [track], { kind: 'liked' }).catch((err) => ({ error: err?.message ?? 'That could not be played.' }));
                    return told(interaction, result, track);
                }
                if ((action === 'play' || action === 'shuffle') && interaction.isButton()) {
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    let rows = await likedAll(ownerId, 100);
                    if (!rows.length)
                        return say(interaction, 'Your Liked Songs is empty.');
                    if (action === 'shuffle') {
                        for (let i = rows.length - 1; i > 0; i--) {
                            const j = Math.floor(Math.random() * (i + 1));
                            [rows[i], rows[j]] = [rows[j], rows[i]];
                        }
                    }
                    // The first song starts straight away; the rest load behind it and join the queue as they come.
                    const [first] = await music.loadLinks(rows.slice(0, 1)).catch(() => []);
                    const start = first ? rows.slice(1) : rows;
                    let lead = first;
                    let rest = start;
                    if (!lead) {
                        const more = await music.loadLinks(start.slice(0, 3)).catch(() => []);
                        lead = more[0];
                        rest = start.slice(3);
                        if (!lead)
                            return say(interaction, 'Your Liked Songs could not be loaded right now.');
                    }
                    const result = await music.playFor(interaction, [lead], { kind: 'liked' }).catch((err) => ({ error: err?.message ?? 'That could not be played.' }));
                    if (result.error)
                        return say(interaction, result.error);
                    const queue = result.queue;
                    const session = queue?.sessionId;
                    void (async () => {
                        const tracks = await music.loadLinks(rest).catch(() => []);
                        const q = music.queue(interaction.guildId);
                        if (!q || q.sessionId !== session || !tracks.length)
                            return;
                        q.tracks.push(...tracks.map((t) => ({ ...t, requester: interaction.user.id, from: { kind: 'liked' } })));
                        music.refreshCard(q);
                    })();
                    const count = `${rows.length} ${rows.length === 1 ? 'song' : 'songs'}`;
                    const later = rows.length > 1 ? ' The rest join the queue in a moment.' : '';
                    return say(interaction, result.started
                        ? `${faIcon(action === 'shuffle' ? 'sp_shuffle_on' : 'sp_play')} ${action === 'shuffle' ? 'Shuffling' : 'Playing'} your **Liked Songs** (${count})${result.where ?? ''}.${later}`
                        : `${faIcon('sp_queue')} Added your **Liked Songs** (${count}${action === 'shuffle' ? ', shuffled' : ''}) to the queue${result.where ?? ''}.${later}`);
                }
            },
        });
    }
    /** A search page for some words: up to five songs, each with its album cover. */
    async searchPage(query) {
        if (!query)
            return searchCard({});
        const found = await this.search(query, null, { limit: 8 }).catch(() => null);
        const seen = new Set();
        const tracks = [];
        for (const t of found?.tracks ?? []) {
            await primeCover(t).catch(() => undefined);
            const d = displayOf(t);
            const key = `${d.title}|${d.artist}`.toLowerCase().replace(/[^a-z0-9|]/g, '');
            if (seen.has(key))
                continue;
            seen.add(key);
            tracks.push(t);
            if (tracks.length >= 5)
                break;
        }
        const searchId = keepSearch(query, tracks);
        return searchCard({ query, tracks, searchId });
    }
    async likedPageFor(user, page) {
        const total = await likedCount(user.id).catch(() => 0);
        const pages = Math.max(1, Math.ceil(total / LIKED_PAGE));
        const p = Math.min(page, pages - 1);
        const rows = total ? await likedPage(user.id, p, LIKED_PAGE).catch(() => []) : [];
        return likedCard(user, rows, p, total);
    }
    /** The `music player` panel's selects, buttons and colour box. */
    registerPanel() {
        const music = this;
        this.client.registerComponent({
            namespace: PANEL_NS,
            execute: async (interaction, [action, guildId]) => {
                if (action === 'noop')
                    return interaction.deferUpdate();
                if (!interaction.guild || interaction.guildId !== guildId)
                    return interaction.reply({ content: 'This panel belongs to another server.', flags: MessageFlags.Ephemeral });
                if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
                    return interaction.reply({ content: 'You need **Manage Server** to change the music player.', flags: MessageFlags.Ephemeral });
                const current = music.playerOf(guildId);
                if (action === 'colour' && interaction.isStringSelectMenu() && interaction.values[0] === 'custom')
                    return interaction.showModal(colourModal(guildId, /^#/.test(current.colour) ? current.colour : ''));
                const value = interaction.isStringSelectMenu() ? interaction.values[0] : interaction.isModalSubmit() ? interaction.fields.getTextInputValue('hex') : null;
                const next = applyChange(current, action, value);
                if (!next)
                    return interaction.reply({ content: action === 'hex' ? 'That is not a hex colour. Use six digits, like `#1ed760`.' : 'That option is not available.', flags: MessageFlags.Ephemeral });
                const serverColour = (await getGuildConfig(guildId).catch(() => null))?.embedColor ?? null;
                await interaction.deferUpdate();
                const saved = await music.setPlayer(interaction.guild, next, serverColour);
                // attachments: [] drops the old preview picture; files adds the new one.
                return interaction.editReply({ ...(await music.panelFor(interaction.guild, interaction.user.id, saved, { note: action === 'reset' ? 'Back to the defaults.' : 'Saved.' })), attachments: [] });
            },
        });
    }
    /** The panel, with the playing song (or the sample songs) as its preview. */
    async panelFor(guild, userId, settings = this.playerOf(guild.id), opts = {}) {
        const real = this.queue(guild.id);
        let samples = [];
        if (!real?.current) {
            samples = await Promise.all(SAMPLE_SONGS.map(async (s) => {
                const track = { info: { title: s.title, author: s.author, length: s.length, uri: null, sourceName: 'youtube' } };
                await primeCover(track).catch(() => undefined);
                return track;
            }));
        }
        const queue = previewQueue(real, samples, userId);
        // The compact card's drawn picture goes on the panel as a file of its own (the card's is on the card).
        const picture = wantsBanner(settings) && queue.current ? await primeBanner(queue.current).catch(() => null) : null;
        const body = playerPanel(guild.id, settings, queue, { ...opts, banner: picture ? `attachment://${BANNER_NAME}` : null });
        return { ...body, files: picture ? [new AttachmentBuilder(picture, { name: BANNER_NAME })] : [] };
    }
}
/**
 * LAVALINK_NODES = host:port:password:secure, comma separated.
 *
 * A malformed entry (missing the port — often because only a password got
 * pasted in, with no host:port at all) used to be handed straight to
 * Shoukaku as e.g. `url: "somepassword:undefined"`, which failed deep inside
 * its websocket client with a bare `TypeError: Invalid URL` and a stack
 * trace pointing at a dependency, not at the setting that's actually wrong.
 * Validating here means the console instead names the exact entry and what's
 * missing from it, and skips just that node rather than letting Shoukaku
 * choke on the whole list.
 */
/**
 * Free public Lavalink v4 servers, from the community list at
 * https://lavalink.darrennathanael.com (read 2026-11-17; the first two were also checked by hand on
 * 2026-10-16). Public servers come and go and none of them is ours, so there are ten instead of two:
 * bounty connects to whichever answer, asks each for its version, and only plays on ones running
 * Lavalink 4.2.0 or newer (Discord has required DAVE, end-to-end voice encryption, since March 2026).
 * A dead entry costs one quiet retry every few minutes. NodeLink servers and anything older than 4.2
 * are left out. For music that does not depend on strangers' servers, set LAVALINK_NODES to your own.
 */
const PUBLIC_NODES = [
    { name: "public-nazha", url: "lavalink.nazha.online:443", auth: "nazhafreelava", secure: true },
    { name: "public-kasawa", url: "lava2.kasawa.pro:2334", auth: "youshallnotpass", secure: false },
    { name: "public-g3v", url: "lava.g3v.co.uk:9008", auth: "lavalinklol", secure: false },
    { name: "public-vinster", url: "freelavalinkvinster.in:443", auth: "youshallnotpass", secure: true },
    { name: "public-nexcloud", url: "n3.nexcloud.in:2026", auth: "nexcloud", secure: false },
    { name: "public-serenetia", url: "lavalinkv4.serenetia.com:443", auth: "https://seretia.link/discord", secure: true },
    { name: "public-trinium", url: "lavalink-v4.triniumhost.com:443", auth: "free", secure: true },
    { name: "public-millohost", url: "lava-v4.millohost.my.id:443", auth: "https://discord.gg/mjS5J2K3ep", secure: true },
    { name: "public-vexanode", url: "omega.vexanode.cloud:2031", auth: "https://discord.vexanode.cloud", secure: false },
    { name: "public-minecuta", url: "lavav4.minecuta.com:2333", auth: "discord.gg/gKuXdHs", secure: false },
];
/** "(Official Video)", "[Lyrics]", "| 4K" and the like say nothing about which song it is. */
const cleanTitle = (title) => String(title ?? '')
    .replace(/[([{][^)\]}]*(official|video|audio|lyrics?|visuali[sz]er|remaster(ed)?|hd|hq|4k|mv|explicit|clean)[^)\]}]*[)\]}]/gi, ' ')
    .replace(/\|.*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
/** "Artist - Topic" and "ArtistVEVO" are YouTube's names for a channel, not the artist's. */
const cleanAuthor = (author) => String(author ?? '').replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim().slice(0, 80);
const SOURCE_NAMES = { youtube: 'YouTube', youtubemusic: 'YouTube Music', soundcloud: 'SoundCloud', deezer: 'Deezer', spotify: 'Spotify', applemusic: 'Apple Music', bandcamp: 'Bandcamp', twitch: 'Twitch', vimeo: 'Vimeo' };
const sourceName = (source) => SOURCE_NAMES[String(source ?? '').toLowerCase()] ?? 'that source';
/** True when a node's /v4/info shows a Lavalink release with DAVE (4.2.0 or newer). */
const hasDave = (info) => {
    const v = info?.version;
    return Boolean(v && /^\d+\.\d+\.\d+/.test(v.semver ?? '') && (v.major > 4 || (v.major === 4 && v.minor >= 2)));
};
function parseNodes() {
    return (process.env.LAVALINK_NODES ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry, i) => {
        // host:port:password:secure, where the password itself may contain ':'
        const parts = entry.split(':');
        const host = parts[0];
        const port = parts[1];
        const last = parts.at(-1);
        const hasSecure = parts.length > 3 && (last === 'true' || last === 'false');
        const secure = hasSecure ? last : 'false';
        const auth = parts.slice(2, hasSecure ? -1 : undefined).join(':') || undefined;
        if (!host || !port || Number.isNaN(Number(port))) {
            logger.warn({ entry }, 'LAVALINK_NODES entry is not "host:port:password:secure" — skipping this node');
            return null;
        }
        return {
            name: `node-${i}`,
            url: `${host}:${port}`,
            auth: auth ?? 'youshallnotpass',
            secure: secure === 'true',
        };
    })
        .filter((node) => node !== null);
}
/* -------------------------------------------------------------- commands */
function callerVoice(ctx) {
    const channel = ctx.member.voice.channel;
    if (!channel)
        throw new UsageError('Join a voice channel first.');
    return channel;
}
const music = (ctx) => ctx.client.music;
/** "public-nazha" → "nazha": the node's name without where it came from. */
const label = (name) => String(name).replace(/^public-/, '');
/** Playback controls need the caller in the same voice channel as bounty. */
function sameVoice(ctx) {
    const q = music(ctx).queue(ctx.guild.id);
    if (!q)
        throw new UsageError('Nothing is playing.');
    if (ctx.member.voice.channelId !== q.voiceChannelId)
        throw new UsageError(`Join <#${q.voiceChannelId}> to control the music.`);
    return q;
}
export const play = defineCommand({
    name: 'play',
    // The now-playing card has the controls everyone in the call uses, so it stays public.
    publicReply: true,
    aliases: ['p'],
    module: 'Utility',
    description: 'Play a track or add it to the queue',
    usage: 'play <song or url>',
    examples: ['play never gonna give you up'],
    botPermissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak],
    execute: async (ctx) => {
        const query = ctx.rest();
        const settings = music(ctx).playerOf(ctx.guild.id);
        // With nothing to look for, the search page opens.
        if (!query)
            return ctx.send(searchCard({}));
        // It plays where the person asking is; the 24/7 channel is where bounty waits (see whereFor).
        const { voice: chosen, blocked } = music(ctx).whereFor(ctx.guild, ctx.member);
        if (blocked)
            throw new UsageError(`rival is playing in <#${blocked}>. Join it, or stop that first.`);
        const voice = chosen ?? callerVoice(ctx);
        const playing = music(ctx).queue(ctx.guild.id);
        if (playing && playing.voiceChannelId !== voice.id)
            music(ctx).destroy(ctx.guild.id);
        const elsewhere = ctx.member.voice.channelId !== voice.id;
        const soon = elsewhere ? ` in ${voice}` : '';
        const reply = await ctx.send(searchingCard(query, { where: soon, settings }));
        let result;
        try {
            result = await music(ctx).search(query, playing?.player?.node ?? null);
        }
        catch (err) {
            // The error gets its own reply; the searching card must not stay up as if it were still looking.
            await reply?.delete?.().catch(() => undefined);
            throw err;
        }
        if (!result?.tracks.length) {
            return reply.edit(notFoundCard(query, { settings }));
        }
        const isLink = /^https?:\/\//i.test(query);
        const from = result.playlist ? { kind: 'playlist', label: result.playlist } : isLink ? { kind: 'link' } : { kind: 'search', label: query };
        for (const track of result.tracks) {
            track.requester = ctx.author.id;
            track.from = from;
        }
        const { started } = await music(ctx).enqueue(ctx, voice, result.tracks);
        const where = elsewhere ? ` in ${voice}, hop in to listen` : '';
        const q = music(ctx).queue(ctx.guild.id);
        if (result.playlist || !started) {
            await primeCover(result.tracks[0]).catch(() => undefined);
            const body = queuedCard(q, result.tracks, { playlist: result.playlist ?? null, where, started, settings });
            const sent = await ctx.send(body);
            await reply.delete?.().catch(() => undefined);
            return sent;
        }
        const track = result.tracks[0];
        // When it starts straight away, the now-playing card says it all.
        if (started && where)
            return reply.edit(`${faIcon('music2')} Playing **${track.info.title}**${where}.`);
        if (started) {
            const fallback = () => reply.edit(`${faIcon('music2')} Playing **${track.info.title}**.`);
            return typeof reply?.delete === 'function' ? reply.delete().catch(fallback) : fallback();
        }
        return reply.edit(`${faIcon('queue')} Added **${track.info.title}** to the queue${where}.`);
    },
});
/**
 * Playback controls under one parent, so they load (the loader takes exported
 * command objects, not arrays) and stay within the 100 top-level slash cap.
 * `,music skip`, `,music queue`, and so on — with the common ones aliased.
 */
export const musicControl = defineCommand({
    name: 'music',
    aliases: ['m'],
    module: 'Utility',
    description: 'Playback controls',
    subcommands: Object.fromEntries([
        {
            name: 'skip', aliases: ['s', 'next'], module: 'Utility',
            description: 'Skip the current track',
            execute: async (ctx) => {
                const q = sameVoice(ctx);
                if (!q.current)
                    throw new UsageError('Nothing is playing.');
                await music(ctx).skip(ctx.guild.id);
                return ctx.reply(`${faIcon('skip')} Skipped.`);
            },
        },
        {
            name: 'previous', aliases: ['prev', 'back'], module: 'Utility',
            description: 'Play the previous track again',
            execute: async (ctx) => {
                sameVoice(ctx);
                if (!(await music(ctx).previous(ctx.guild.id)))
                    throw new UsageError('Nothing played before this.');
                return ctx.reply(`${faIcon('previous')} Back to the previous track.`);
            },
        },
        {
            name: 'stop', aliases: ['leave', 'disconnect', 'dc'], module: 'Utility',
            description: 'Stop and leave the voice channel (in the 24/7 channel it stops but stays)',
            execute: async (ctx) => {
                const q = sameVoice(ctx);
                if (music(ctx).home(ctx.guild.id) === q.voiceChannelId) {
                    await music(ctx).stopHere(ctx.guild.id, `Stopped by ${ctx.author.username}`);
                    return ctx.reply(`${faIcon('stop')} Stopped and cleared the queue. I'm staying in <#${q.voiceChannelId}>.`);
                }
                music(ctx).destroy(ctx.guild.id, `Stopped by ${ctx.author.username}`);
                return ctx.reply(`${faIcon('stop')} Stopped and left.`);
            },
        },
        {
            name: 'pause', module: 'Utility',
            description: 'Pause playback',
            execute: async (ctx) => {
                const q = sameVoice(ctx);
                if (!q.current)
                    throw new UsageError('Nothing is playing.');
                await music(ctx).pause(ctx.guild.id, true);
                music(ctx).refreshCard(q);
                return ctx.reply(`${faIcon('pause')} Paused.`);
            },
        },
        {
            name: 'resume', aliases: ['unpause'], module: 'Utility',
            description: 'Resume playback',
            execute: async (ctx) => {
                const q = sameVoice(ctx);
                await music(ctx).pause(ctx.guild.id, false);
                music(ctx).refreshCard(q);
                return ctx.reply(`${faIcon('play')} Resumed.`);
            },
        },
        {
            name: 'queue', aliases: ['q'], module: 'Utility',
            description: 'Show the queue',
            execute: async (ctx) => {
                const q = music(ctx).queue(ctx.guild.id);
                if (!q?.current && !q?.tracks.length)
                    return warnCard(ctx, 'The queue is empty.');
                return ctx.send(queueView(q));
            },
        },
        {
            name: 'shuffle', aliases: ['mix'], module: 'Utility',
            description: 'Shuffle the queue',
            execute: async (ctx) => {
                const q = sameVoice(ctx);
                if (q.tracks.length < 2)
                    throw new UsageError('Queue at least two tracks to shuffle.');
                music(ctx).shuffle(ctx.guild.id);
                music(ctx).refreshCard(q);
                return ctx.reply(`${faIcon('shuffle')} Shuffled ${q.tracks.length} tracks.`);
            },
        },
        {
            name: 'search', aliases: ['find', 'browse', 'lookup'], module: 'Utility',
            description: 'Search for songs, Spotify-style: covers, the top result and a list to play from',
            usage: 'music search [song or artist]',
            examples: ['music search', 'music search the weeknd'],
            execute: async (ctx) => {
                const query = ctx.rest().trim();
                if (!query)
                    return ctx.send(searchCard({}));
                const reply = await ctx.send(searchingCard(query, { settings: { style: 'spotify' } }));
                const body = await music(ctx).searchPage(query);
                return reply?.edit ? reply.edit(body) : ctx.send(body);
            },
        },
        {
            name: 'liked', aliases: ['likes', 'favourites', 'favorites', 'favs', 'saved', 'library'], module: 'Utility', dmSafe: true,
            description: 'Your Liked Songs: the songs you saved with + on the player, to play or shuffle',
            usage: 'music liked',
            execute: async (ctx) => ctx.send(await music(ctx).likedPageFor(ctx.author, 0)),
        },
        {
            name: 'player', aliases: ['config', 'style', 'customize', 'customise', 'look', 'card', 'theme'], module: 'Utility',
            description: 'How the now-playing card looks here: Spotify or classic, cover, colour, buttons',
            usage: 'music player',
            execute: async (ctx) => {
                const canEdit = ctx.member.permissions.has(PermissionFlagsBits.ManageGuild);
                return ctx.send(await music(ctx).panelFor(ctx.guild, ctx.author.id, undefined, { canEdit }));
            },
        },
        {
            name: 'sleep', aliases: ['timer', 'sleeptimer'], module: 'Utility',
            description: 'Stop the music after some minutes, or when this song ends',
            usage: 'music sleep <minutes | end | off>',
            examples: ['music sleep 30', 'music sleep end', 'music sleep off'],
            execute: async (ctx) => {
                const q = sameVoice(ctx);
                const arg = (ctx.args[0] ?? '').toLowerCase();
                if (!arg)
                    return ctx.send(sleepPanel(q));
                if (['off', 'cancel', 'stop', 'none'].includes(arg)) {
                    music(ctx).setSleep(ctx.guild.id, null);
                    music(ctx).refreshCard(q);
                    return okCard(ctx, 'Sleep timer off.');
                }
                if (['end', 'song', 'track', 'eot'].includes(arg)) {
                    music(ctx).setSleep(ctx.guild.id, 'end');
                    music(ctx).refreshCard(q);
                    return okCard(ctx, 'The music stops when this song ends.');
                }
                const minutes = Number.parseInt(arg, 10);
                if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720)
                    throw new UsageError('Give the minutes (1 to 720), `end` or `off`.', 'Example: `music sleep 30`');
                music(ctx).setSleep(ctx.guild.id, minutes);
                music(ctx).refreshCard(q);
                return okCard(ctx, `The music stops in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
            },
        },
        {
            name: 'nowplaying', aliases: ['np'], module: 'Utility',
            description: 'Show the player with its controls',
            execute: async (ctx) => {
                const q = music(ctx).queue(ctx.guild.id);
                if (!q?.current)
                    throw new UsageError('Nothing is playing.');
                // The card comes to the bottom of this chat; the old one goes, so there is still only one.
                const old = music(ctx).detachCard(q);
                q.textChannelId = ctx.channel.id;
                await music(ctx).postCard(q, old);
                // A slash command has to answer, or Discord says it did not respond.
                if (ctx.interaction)
                    await ctx.reply(`${faIcon('music2')} Here are the controls.`);
            },
        },
        {
            name: 'lyrics', aliases: ['ly'], module: 'Utility',
            description: 'Lyrics for the song playing, or any song you name',
            usage: 'lyrics [song]',
            optionHints: { song: 'Artist and title. Leave empty for the song playing now' },
            examples: ['lyrics', 'lyrics the weeknd blinding lights'],
            execute: async (ctx) => {
                const query = ctx.rest();
                const q = music(ctx).queue(ctx.guild.id);
                if (!query && !q?.current)
                    throw new UsageError('Nothing is playing. Name a song, like `music lyrics the weeknd blinding lights`.');
                const lookup = query ? { query } : songOf(q.current.info);
                // A song someone names: the card says which song was found, with its album cover.
                // A long song carries on in the next message rather than being cut (sendAll).
                if (query)
                    return sendAll((body) => ctx.send(body), await lyricsMessages(lookup, { named: true }));
                // The song playing: when LRCLIB has the timing, the card follows along line by line.
                const result = await findLyrics(lookup).catch(() => undefined);
                const coverUrl = trackCover(q.current);
                if (!canFollow(result))
                    return sendAll((body) => ctx.send(body), result ? await lyricsCards(result, { coverUrl }) : await lyricsMessages(lookup));
                const reply = await ctx.send(await lyricsFrame(result, lineAt(result.synced, livePosition(q)), { coverUrl }));
                if (reply?.edit) {
                    void followLyrics({
                        queue: q, result,
                        key: `${ctx.guild.id}:channel`,
                        alive: () => music(ctx).queue(ctx.guild.id) === q,
                        coverUrl,
                        // A slash reply can be edited for 15 minutes; a message in the channel for the whole song.
                        maxMs: ctx.message ? Math.max(14 * 60_000, (q.current.info?.length ?? 0) + 60_000) : 14 * 60_000,
                        edit: (body) => reply.edit(body),
                    });
                }
                return reply;
            },
        },
        {
            name: 'volume', aliases: ['vol'], module: 'Utility',
            description: 'Set playback volume, 0 to 150',
            usage: 'volume <0-150>',
            execute: async (ctx) => {
                const v = Number.parseInt(ctx.args[0] ?? '', 10);
                if (Number.isNaN(v) || v < 0 || v > 150)
                    throw new UsageError('Give a number from 0 to 150.');
                const q = sameVoice(ctx);
                await music(ctx).setVolume(ctx.guild.id, v);
                music(ctx).refreshCard(q);
                return ctx.reply(`${faIcon('volume')} Volume set to ${v}%.`);
            },
        },
        {
            name: 'loop', aliases: ['repeat'], module: 'Utility',
            description: 'Loop the track, the queue, or off',
            usage: 'loop <off|track|queue>',
            execute: async (ctx) => {
                const mode = (ctx.args[0] ?? '').toLowerCase();
                if (!['off', 'track', 'queue'].includes(mode))
                    throw new UsageError('Pick `off`, `track` or `queue`.');
                const q = sameVoice(ctx);
                music(ctx).setLoop(ctx.guild.id, mode);
                music(ctx).refreshCard(q);
                return ctx.reply(mode === 'off' ? `${faIcon('arrow')} Looping off.` : `${faIcon('loop')} Looping the ${mode}.`);
            },
        },
        {
            name: 'home', aliases: ['247', '24/7', 'stay', 'channel', 'setup', 'create'], module: 'Utility',
            description: 'Make a music channel rival waits in 24/7. It still plays wherever you are',
            usage: 'music home [voice channel | create | off]',
            examples: ['music home create', 'music home #Music', 'music home off'],
            execute: async (ctx) => {
                if (!ctx.member.permissions.has(PermissionFlagsBits.ManageGuild))
                    throw new UsageError('You need **Manage Server** to set the music channel.');
                const arg = (ctx.args[0] ?? '').toLowerCase();
                const current = music(ctx).home(ctx.guild.id);
                if (['off', 'remove', 'disable', 'none'].includes(arg)) {
                    if (!current)
                        return warnCard(ctx, 'There is no 24/7 music channel set.');
                    await music(ctx).setHome(ctx.guild, null);
                    const q = music(ctx).queue(ctx.guild.id);
                    if (q && !q.current)
                        music(ctx).destroy(ctx.guild.id);
                    return okCard(ctx, '24/7 music is off. rival joins whoever asks for a song again, and leaves when it is done.');
                }
                if (!arg && current)
                    return okCard(ctx, `rival waits in <#${current}> around the clock, and plays where you are when you ask for a song. Change it with \`music home #channel\`, or \`music home off\`.`);
                let channel = null;
                if (arg && arg !== 'create' && arg !== 'new') {
                    const id = (ctx.args[0].match(/\d{17,20}/) ?? [])[0];
                    channel = id ? ctx.guild.channels.cache.get(id) : ctx.guild.channels.cache.find((c) => c.isVoiceBased?.() && c.name.toLowerCase() === ctx.rest().toLowerCase());
                    if (!channel?.isVoiceBased?.())
                        throw new UsageError('That is not a voice channel.', 'Mention one, give its ID, or use `music home create` and rival makes one.');
                }
                if (!channel) {
                    if (!ctx.guild.members.me.permissions.has(PermissionFlagsBits.ManageChannels))
                        throw new UsageError('rival needs **Manage Channels** to make the music channel.', 'Or make one yourself and run `music home #channel`.');
                    channel = await ctx.guild.channels.create({
                        name: '🎵 Music',
                        type: ChannelType.GuildVoice,
                        bitrate: Math.min(ctx.guild.maximumBitrate ?? 96_000, 96_000),
                        permissionOverwrites: [{ id: ctx.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak, PermissionFlagsBits.PrioritySpeaker] }],
                        reason: `24/7 music channel set up by ${ctx.author.tag}`,
                    });
                }
                const perms = channel.permissionsFor(ctx.guild.members.me);
                if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]))
                    throw new UsageError(`rival cannot connect and speak in ${channel}.`, 'Give it View Channel, Connect and Speak there.');
                const busy = music(ctx).queue(ctx.guild.id);
                await music(ctx).setHome(ctx.guild, channel.id);
                return plainCard(ctx, [
                    `${faIcon('music2')} ${channel} is now rival's music channel. It waits there 24/7, even when nothing is playing.`,
                    `-# Ask for a song from a voice channel and rival plays it where you are, then comes back here. Ask from outside one and it plays here. \`music stop\` clears the queue but rival stays.${busy?.current && busy.voiceChannelId !== channel.id ? ' It moves over once the current song finishes and the queue is stopped.' : ''}`,
                    music(ctx).available ? '' : `-# The music server is not connected right now; rival joins as soon as it is.`,
                ].filter(Boolean).join('\n'));
            },
        },
        {
            name: 'status', aliases: ['servers', 'nodes', 'health'], module: 'Utility',
            description: 'Whether the music servers are up, and which one this server is playing on',
            execute: async (ctx) => {
                const engine = music(ctx);
                const rows = engine.status();
                if (!rows.length)
                    return warnCard(ctx, 'Music isn\'t available right now.');
                const here = engine.queue(ctx.guild.id)?.player?.node?.name;
                const up = rows.filter((r) => r.connected);
                const usable = up.filter((r) => r.dave !== false && !r.avoided);
                return plainCard(ctx, [
                        `### ${faIcon('music2')}  Music servers`,
                        usable.length
                            ? `**${usable.length}** of ${rows.length} ready to play${here ? `, and this server is on **${label(here)}**` : ''}.`
                            : up.length
                                ? `${faIcon('warn2')} ${up.length} connected, but none can play right now. rival keeps retrying by itself.`
                                : `${faIcon('warn2')} None of the ${rows.length} music servers is connected right now. rival keeps retrying by itself.`,
                        '',
                        ...rows.map((r) => `${r.connected ? (r.dave === false || r.avoided ? '🟡' : '🟢') : '⚫'} **${label(r.name)}** · ${[
                            r.connected ? 'connected' : 'not connected',
                            r.version ? `v${r.version}` : null,
                            r.connected && r.dave === false ? 'no encrypted voice, so Discord refuses it' : null,
                            r.avoided ? 'resting after a failure' : null,
                            r.proven ? 'has played here' : null,
                            r.connected && typeof r.players === 'number' ? `${r.players} playing` : null,
                        ].filter(Boolean).join(' · ')}`),
                        '-# A song that fails is retried from another source, then on another server, before it is skipped. Music on a server that stops answering moves to another one.',
                    ].join('\n'));
            },
        },
        {
            name: 'reconnect', aliases: ['fix', 'unstuck'], module: 'Utility',
            description: 'Reconnect voice when music plays but nobody hears it',
            execute: async (ctx) => {
                sameVoice(ctx);
                await ctx.reply(`${faIcon('loop')} Reconnecting voice…`);
                await music(ctx).recover(ctx.guild.id, 'asked by a member');
            },
        },
    ].map((c) => [c.name, c])),
});
//# sourceMappingURL=music.js.map
