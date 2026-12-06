import './core/env.js';
import { installComponentsV2 } from './core/v2.js';
// Every reply leaves as a Components V2 card. See core/v2.js.
installComponentsV2();
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BountyClient } from './core/client.js';
import { registerMessageDispatcher } from './events/messageCreate.js';
import { registerInteractionRouter } from './events/interactionCreate.js';
import { registerHiddenNotes } from './core/peek.js';
import { registerGuildCreate } from './events/guildCreate.js';
import { startWebhookEvents } from './modules/onboarding/webhookEvents.js';
import { startDashboard } from './modules/dashboard/server.js';
import { HardbanEngine, registerNuke } from './modules/moderation/hardban.js';
import { registerRoleRestore } from './modules/moderation/rolerestore.js';
import { ChannelAccessEngine } from './modules/moderation/commands/channelaccess.js';
import { registerDropdownRoles } from './modules/aesthetic/commands/dropdownrole.js';
import { SportsEngine } from './modules/sports/engine.js';
import { registerRoleplay } from './modules/fun/roleplay.js';
import { VoiceMasterEngine } from './modules/voicemaster/engine.js';
import { LoggingEngine } from './modules/logging/engine.js';
import { GreetingEngine } from './modules/greetings/engine.js';
import { attachJoinPings } from './modules/greetings/joinping.js';
import { InviteEngine } from './modules/invites/engine.js';
import { startCounters } from './modules/stats/commands/stats.js';
import { startBotStats } from './modules/utility/commands/botstats.js';
import { WizardRunner, registerWizards } from './core/wizard.js';
import { StickyEngine } from './modules/sticky/commands/sticky.js';
import { registerCommandBrowser } from './modules/utility/commands/browser.js';
import { registerGames } from './modules/fun/commands/games.js';
import { refundStranded } from './modules/arcade/core.js';
import { startWorld } from './modules/economy/world.js';
import { registerMore } from './modules/economy/more.js';
import { registerGenerate } from './modules/fun/gencustomize.js';
import { registerTrivia } from './modules/fun/commands/trivia.js';
import { registerPremiumShop } from './modules/premium/shop.js';
import { AutopostEngine } from './modules/autopost/engine.js';
import { registerEmbedBuilder } from './modules/utility/commands/embedbuilder.js';
import { registerSettings } from './modules/utility/commands/settings.js';
import { registerQuote } from './modules/fun/quote.js';
import { registerAiModels } from './modules/ai/models.js';
import { registerAiChat } from './modules/ai/jobs.js';
import { registerAiKeys } from './modules/ai/keys.js';
import { registerBuild } from './modules/ai/build.js';
import { CharacterEngine, registerCharacters } from './modules/ai/characters.js';
import { registerBiolink } from './modules/lookups/commands/biolink.js';
import { registerRoleMenus } from './modules/aesthetic/rolemenus.js';
import { VanityEngine } from './modules/aesthetic/vanity.js';
import { registerWebSecurity } from './modules/lookups/commands/web.js';
import { registerRobloxPicker } from './modules/lookups/commands/roblox.js';
import { registerValorantCard } from './modules/lookups/valorantcard.js';
import { registerSpotifyPlay } from './modules/lookups/spotifyplay.js';
import { registerPictures } from './modules/lookups/commands/lookups.js';
import { registerConfigHints } from './core/confighint.js';
import { registerBotInfo } from './modules/utility/botinfo.js';
import { registerNameStyle } from './modules/utility/commands/customise.js';
import { registerCasino } from './modules/economy/commands/games.js';
import { registerChangelog } from './modules/utility/commands/changelog.js';
import { registerDiscordUserNav } from './modules/lookups/commands/discorduser.js';
import { registerActivityNav } from './modules/stats/commands/activity.js';
import { LOOKUP_KEYS } from './core/lookup/keys.js';
import { registerBackups } from './modules/moderation/commands/backup.js';
import { registerGiveaways, sweepGiveaways } from './modules/giveaways/commands/giveaway.js';
import { registerPolls, sweepPolls } from './modules/polls/engine.js';
import { registerApplications, sweepApplications } from './modules/applications/engine.js';
import { registerTickets } from './modules/tickets/commands/ticket.js';
import { registerModmail } from './modules/tickets/modmail.js';
import { registerAskRival } from './modules/onboarding/askrival.js';
import { registerHex } from './modules/utility/commands/hex.js';
import { registerReposter } from './modules/utility/commands/reposter.js';
import { registerBoards } from './modules/leveling/commands/boards.js';
import { HelperEngine } from './modules/helper/engine.js';
import { registerHelperPanel } from './modules/helper/panel.js';
import { AntinukeEngine } from './modules/moderation/commands/antinuke.js';
import { registerAntinukePanel } from './modules/moderation/antinuke/panel.js';
import { registerLogLook } from './modules/logging/look.js';
import { ClownboardEngine, StarboardEngine } from './modules/utility/commands/starboard.js';
import { FeedEngine } from './modules/feeds/commands/feeds.js';
import { LevelEngine } from './modules/leveling/commands/leveling.js';
import { ReactionRoleEngine } from './modules/aesthetic/commands/reactionrole.js';
import { MusicEngine } from './modules/music/commands/music.js';
import { HoneypotEngine, registerHoneypotButtons } from './modules/moderation/commands/honeypot.js';
import { AutomodEngine } from './modules/moderation/automod.js';
import { AutoresponderEngine } from './modules/utility/autoresponder.js';
import { SnipeEngine } from './modules/utility/snipes.js';
import { AiEngine } from './modules/ai/engine.js';
import { BirthdayEngine } from './modules/community/commands/birthdays.js';
import { ReminderEngine, registerReminders, remindMenu } from './modules/utility/reminders.js';
import { UsageEngine, registerUsage } from './modules/utility/usage.js';
import { registerAiConfig } from './modules/ai/config.js';
import { registerKeep, saveFromMenu } from './modules/utility/keep.js';
import { registerWeather } from './modules/lookups/weather.js';
import { addContextMenu, registerContextMenus } from './core/contextmenu.js';
import { BumpEngine } from './modules/community/commands/bump.js';
import { registerSuggestionButtons } from './modules/community/commands/suggestions.js';
import { registerConfessionButtons } from './modules/community/commands/confessions.js';
import { registerSwearJar } from './modules/fun/commands/swearjar.js';
import { registerCinema } from './modules/cinema/commands/cinema.js';
import { registerRoVerify } from './modules/roverify/commands/roverify.js';
import { registerShop } from './modules/utility/commands/shop.js';
import { registerDropLookup } from './modules/lookups/droplookup.js';
import { mergeOldDatabase } from './db/mergeold.js';
import { rawPool } from './db/index.js';
import { AntiraidEngine } from './modules/moderation/commands/antiraid.js';
import { BoosterRoleEngine } from './modules/aesthetic/commands/boosterrole.js';
import { ForceNickEngine } from './modules/moderation/commands/restrict.js';
import { RoleGuardEngine, registerRoleGuard } from './modules/moderation/roleguard.js';
import { CountingEngine } from './modules/fun/commands/counting.js';
import { ActivityEngine } from './modules/stats/commands/activity-engine.js';
import { registerSlashCommands, registerSlashHandler } from './core/slash.js';
import { verificationWizard, registerVerification } from './modules/verification/commands/verification.js';
import { registerVoiceInterface } from './modules/voicemaster/interface.js';
import { runMigrations, shutdownDb } from './db/index.js';
import { loadCardStyles } from './modules/utility/cardstyle-store.js';
import { shutdownCache } from './core/cache.js';
import { logger } from './core/logger.js';
import { loadApplicationEmoji } from './core/emoji.js';
import { setBrandIcon } from './core/branding.js';
import { startPresenceLoop } from './core/presence.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const client = new BountyClient();
/**
 * Fail loud, fail first, fail clear.
 *
 * On a brand new host this is almost always what "the bot doesn't work"
 * turns out to be: a variable that was never set, or was set to something
 * that only looks right. Checking it before touching the database or
 * Discord means the very first line in the console tells you what to fix,
 * instead of a stack trace from deep inside `pg` or `discord.js`.
 */
/** Hostname a connection string resolves to, or null if it doesn't parse as a URL at all. */
function hostnameOf(connectionString) {
    try {
        return new URL(connectionString).hostname;
    }
    catch {
        return null;
    }
}
const LOCAL_HOSTS = new Set(['', 'localhost', '127.0.0.1', '::1']);
function checkRequiredEnv() {
    const problems = [];
    if (!process.env.DISCORD_TOKEN) {
        problems.push('DISCORD_TOKEN is not set. Get it from the Discord Developer Portal → your application → Bot → Reset Token, ' +
            'then add it as a variable on your host (not just in a local .env file it might not be reading).');
    }
    // DATABASE_URL problems are named loudly but don't stop bounty: since
    // 2026-10-18 it runs on default settings without a database (see
    // db/index.js), and staying online beats a restart loop over a typo.
    const databaseProblems = [];
    if (!process.env.DATABASE_URL) {
        databaseProblems.push('DATABASE_URL is not set. This needs a Postgres connection string (postgres://user:pass@host:port/db). ' +
            'Most game/bot-hosting panels only give you MySQL/MariaDB by default — a free Postgres instance from a host ' +
            'like Neon or Supabase works and takes a couple of minutes to set up.');
    }
    else if (!/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL)) {
        databaseProblems.push(`DATABASE_URL is set but does not look like a Postgres URL (it should start with postgres:// or ` +
            `postgresql://). If your host gave you a MySQL/MariaDB database, that will not work here — this bot needs Postgres specifically.`);
    }
    // `npm run local` runs its own Postgres on this machine, so localhost is right there.
    else if (!process.env.LOCAL_DEV && LOCAL_HOSTS.has(hostnameOf(process.env.DATABASE_URL) ?? '')) {
        // This is what a blank/placeholder/corrupted value actually looks like in
        // practice: it still starts with postgres:// so the check above passes,
        // but there's no real host in it, and pg quietly falls back to localhost
        // — which nothing runs on this kind of host — instead of naming the
        // problem.
        databaseProblems.push(`DATABASE_URL points at "${hostnameOf(process.env.DATABASE_URL) || '(no host)'}" — this host doesn't run its ` +
            `own Postgres, so that will never connect. Paste the real connection string from your Neon/Supabase dashboard ` +
            `(it looks like postgres://user:pass@ep-xxx.neon.tech/neondb) into DATABASE_URL and restart.`);
    }
    for (const problem of databaseProblems)
        logger.error(`${problem} Starting anyway, on default settings, until this is fixed in bounty/.env.`);
    logger.info(describeDatabaseUrl(process.env.DATABASE_URL));
    if (!process.env.REDIS_URL) {
        // Not pushed to `problems`: the bot is built to degrade to "cache miss"
        // without Redis rather than crash, so this is a warning, not a hard stop.
        logger.warn('REDIS_URL is not set. The bot will still start, but caching, cooldowns and rate-limiting will not work well. ' +
            'A free instance from a host like Upstash is enough.');
    }
    else if (!process.env.LOCAL_DEV && LOCAL_HOSTS.has(hostnameOf(process.env.REDIS_URL) ?? '')) {
        // Same non-fatal treatment as a missing REDIS_URL — but named specifically,
        // since "not set" and "set to somewhere that doesn't exist" look identical
        // from the resulting ECONNREFUSED otherwise.
        logger.warn(`REDIS_URL points at "${hostnameOf(process.env.REDIS_URL) || '(no host)'}", which doesn't run Redis on this host. ` +
            'The bot will still start and degrade to "cache miss," but paste the real rediss://... string from Upstash to fix this properly.');
    }
    if (problems.length) {
        logger.fatal(`Cannot start — ${problems.length} required setting${problems.length === 1 ? ' is' : 's are'} missing or wrong:\n` +
            problems.map((p, i) => `  ${i + 1}. ${p}`).join('\n'));
        process.exit(1);
    }
}
/**
 * Where DATABASE_URL points, without the password, so the log shows which
 * database bounty is using after someone edits bounty/.env by hand.
 */
function describeDatabaseUrl(value) {
    if (!value)
        return 'DATABASE_URL: not set';
    try {
        const url = new URL(value);
        const password = !url.password ? 'missing' : /YOUR-PASSWORD/i.test(decodeURIComponent(url.password)) ? 'still the [YOUR-PASSWORD] placeholder' : 'set';
        return `DATABASE_URL: host ${url.hostname || '(none)'}, port ${url.port || '(default)'}, user ${decodeURIComponent(url.username) || '(none)'}, password ${password}`;
    }
    catch {
        return `DATABASE_URL: not a valid address (${value.length} characters)`;
    }
}
/**
 * Masked preview of the optional keys people most often re-paste and then
 * ask "why didn't that take effect?" about.
 *
 * The usual reason: `dotenv` only fills in a variable that isn't already
 * present in `process.env` — it never overwrites one. Most panels (this
 * one included) inject variables you set in their Variables/Environment tab
 * as real process env vars *before* Node even starts, so if a key was set
 * there once, re-editing the value in this `.env` file and re-uploading
 * does nothing at all; the panel's older value keeps winning silently.
 * There is no exception thrown for that — it just looks like the bot is
 * ignoring you. Printing the last 4 characters of what's actually live
 * (never the full key) turns that into something you can check by eye
 * against what you meant to paste, without exposing the key in the log.
 */
function logOptionalKeys() {
    const preview = (name) => {
        const value = process.env[name];
        if (!value)
            return `${name}: not set`;
        const tail = value.length > 4 ? value.slice(-4) : value;
        return `${name}: set, ending in "${tail}" (${value.length} chars)`;
    };
    logger.info(['LASTFM_API_KEY', 'AI_API_KEY', 'FORTNITE_API_KEY']
        .map(preview)
        .join(' | '));
    // Lookup keys (core/lookup, LOOKUPS.md): which platforms have what they need.
    const has = (name) => Boolean(process.env[name]?.trim());
    const set = (name) => has(name) || (name === 'YOUTUBE_API_KEY' && has('GOOGLE_API_KEY'));
    const missing = [...new Set(LOOKUP_KEYS.filter(([name, what]) => !set(name) && !/optional/.test(what)).map(([, what]) => what.replace(/ \(.*\)$/, '')))];
    logger.info(`Lookups: ${LOOKUP_KEYS.filter(([name]) => set(name)).map(([name]) => name).join(', ') || 'no keys set'}${missing.length ? ` | not set up yet: ${missing.join(', ')}` : ''}`);
}
async function main() {
    checkRequiredEnv();
    logOptionalKeys();
    // Before anything touches the database.
    await runMigrations();
    // Which servers chose classic embeds over cards (core/cardstyle.js); the message hook reads it synchronously.
    await loadCardStyles();
    await client.commands.loadAll(path.join(here, 'modules'));
    // A quick update (updater.js): this copy was started while the old one still runs. It gets this far (the slow
    // part: every module loaded, migrations run), then waits for the old copy to stop before it attaches anything,
    // starts a timer or logs in, so the two never answer the same thing.
    await waitForTurn();
    client.voicemaster = new VoiceMasterEngine(client);
    client.voicemaster.attach();
    registerVoiceInterface(client, client.voicemaster);
    client.logging = new LoggingEngine(client);
    client.logging.attach();
    // Order matters. Invite tracking must register its member listener first so
    // the greeting engine can wait on the attribution it starts.
    client.inviteTracking = new InviteEngine(client);
    client.inviteTracking.attach();
    client.greetings = new GreetingEngine(client);
    client.greetings.attach();
    // Ping on join: its own listener, so the mention goes out at once and never waits on the welcome card.
    attachJoinPings(client);
    // Counter channels refresh on a timer; Discord caps renames at 2 per 10 min.
    startCounters(client);
    // Bounty's own live member/server stage channels (owner-only ,botstats).
    startBotStats(client);
    // Wizards power every `setup` command, so they register before the modules
    // that declare one.
    client.sticky = new StickyEngine(client);
    client.sticky.attach();
    // Vanity roles: a role for members with the server's vanity in their status.
    client.vanity = new VanityEngine(client);
    client.vanity.attach();
    client.wizards = new WizardRunner(client);
    registerWizards(client, client.wizards);
    client.wizards.register(verificationWizard);
    registerVerification(client);
    registerMessageDispatcher(client);
    registerInteractionRouter(client);
    // The "Show me" button on hidden notes for typed commands (core/peek.js).
    registerHiddenNotes(client);
    // Same command tree, invoked a second way.
    registerSlashHandler(client);
    // Right-click commands (Apps › Save Message, Apps › Remind Me). They register with the slash commands.
    addContextMenu({ name: 'Save Message', type: 'message', execute: saveFromMenu });
    addContextMenu(remindMenu);
    registerContextMenus(client);
    // Counts finished commands for `/settings usage`; written out in batches.
    client.usage = new UsageEngine(client);
    registerUsage(client);
    registerAiConfig(client);
    registerKeep(client);
    registerReminders(client);
    registerWeather(client);
    registerGuildCreate(client);
    registerCommandBrowser(client);
    registerGames(client);
    // Stakes from arcade games a restart ended go back to their owners; the extra economy's reminder DMs start.
    void refundStranded();
    startWorld(client);
    registerMore(client);
    registerGenerate(client);
    registerTrivia(client);
    registerPremiumShop(client);
    registerEmbedBuilder(client);
    registerSettings(client);
    registerQuote(client);
    registerAiModels(client);
    registerAiChat(client);
    registerAiKeys(client);
    registerBuild(client);
    registerCharacters(client);
    registerBiolink(client);
    registerRoleMenus(client);
    registerWebSecurity(client);
    registerRobloxPicker(client);
    registerValorantCard(client);
    registerSpotifyPlay(client);
    // Global / Server on avatar and banner.
    registerPictures(client);
    registerConfigHints(client);
    registerBotInfo(client);
    registerNameStyle(client);
    registerCasino(client);
    registerChangelog(client);
    registerDiscordUserNav(client);
    registerActivityNav(client);
    registerBackups(client);
    registerGiveaways(client);
    registerPolls(client);
    registerApplications(client);
    registerTickets(client);
    registerModmail(client);
    registerAskRival(client);
    registerHex(client);
    registerReposter(client);
    registerBoards(client);
    client.antinuke = new AntinukeEngine(client);
    client.antinuke.attach();
    registerAntinukePanel(client);
    registerLogLook(client);
    client.roleGuard = new RoleGuardEngine(client);
    client.roleGuard.attach();
    registerRoleGuard(client);
    client.starboard = new StarboardEngine(client);
    client.starboard.attach();
    client.clownboard = new ClownboardEngine(client);
    client.clownboard.attach();
    client.feeds = new FeedEngine(client);
    client.feeds.attach();
    client.leveling = new LevelEngine(client);
    client.leveling.attach();
    client.reactionRoles = new ReactionRoleEngine(client);
    client.reactionRoles.attach();
    client.music = new MusicEngine(client);
    client.music.attach();
    client.hardbans = new HardbanEngine(client);
    client.hardbans.attach();
    registerRoleRestore(client);
    // 2026-11-27: timed channel access (access … 2h), dropdown role menus and sports alerts.
    client.channelAccess = new ChannelAccessEngine(client);
    client.channelAccess.attach();
    registerDropdownRoles(client);
    client.sports = new SportsEngine(client);
    client.sports.attach();
    registerNuke(client);
    registerRoleplay(client);
    client.honeypot = new HoneypotEngine(client);
    client.honeypot.attach();
    client.automod = new AutomodEngine(client);
    client.automod.attach();
    client.autoresponders = new AutoresponderEngine(client);
    client.autoresponders.attach();
    client.snipes = new SnipeEngine(client);
    client.snipes.attach();
    client.ai = new AiEngine(client);
    client.ai.attach();
    client.characters = new CharacterEngine(client);
    client.characters.attach();
    for (const [name, Engine] of [['birthdays', BirthdayEngine], ['bumps', BumpEngine], ['antiraid', AntiraidEngine], ['boosterRoles', BoosterRoleEngine], ['forceNick', ForceNickEngine], ['reminders', ReminderEngine], ['autopost', AutopostEngine]]) {
        client[name] = new Engine(client);
        client[name].attach();
    }
    registerSuggestionButtons(client);
    registerConfessionButtons(client);
    registerSwearJar(client);
    registerCinema(client);
    registerRoVerify(client);
    registerShop(client);
    registerDropLookup(client);
    // The one-off copy from the old database, when OLD_DATABASE_URL is in .env (db/mergeold.js).
    if (process.env.OLD_DATABASE_URL)
        setTimeout(() => void mergeOldDatabase(rawPool).catch((err) => logger.error({ err: err?.message }, 'old database copy failed')), 60_000).unref?.();
    registerHoneypotButtons(client);
    client.counting = new CountingEngine(client);
    client.counting.attach();
    client.activity = new ActivityEngine(client);
    client.activity.attach();
    // Giveaways end on a timer rather than one setTimeout each, so a restart
    // never loses one that was due while the bot was down.
    setInterval(() => void sweepGiveaways(client).catch(() => undefined), 20_000).unref();
    // Polls end on the same kind of sweep, and their "20h left" is redrawn when it changes.
    setInterval(() => void sweepPolls(client).catch(() => undefined), 20_000).unref();
    // Applications in DMs and tickets that nobody answered in time are stopped, and the person told.
    setInterval(() => void sweepApplications(client).catch(() => undefined), 30_000).unref();
    // Account installs arrive over HTTP, not the gateway.
    startWebhookEvents(client);
    // The website and the server dashboard, on DASHBOARD_PORT.
    startDashboard(client);
    // Gateway trouble was previously invisible: no log, no recovery, and with
    // every timer unref'd the process could simply end.
    client.on('shardDisconnect', (event, id) => logger.warn({ shard: id, code: event.code }, 'shard disconnected'));
    client.on('shardReconnecting', (id) => logger.info({ shard: id }, 'shard reconnecting'));
    client.on('shardResume', (id) => logger.info({ shard: id }, 'shard resumed'));
    client.on('shardError', (err, id) => logger.error({ err, shard: id }, 'shard error'));
    client.on('invalidated', () => {
        // The session cannot be resumed — only a fresh login fixes this, so exit
        // and let the host restart us rather than linger in a dead state.
        logger.fatal('session invalidated by Discord; exiting so the host restarts');
        process.exit(1);
    });
    client.once('clientReady', (ready) => {
        started = true;
        /**
         * Check the banner once at boot.
         *
         * A bad BRAND_BANNER_URL fails silently — the image simply does not
         * appear and there is nothing to debug from. The usual cause is a Discord
         * CDN link, which now expires after about a day unless it keeps its
         * signature, or a link to a web page rather than the image itself.
         */
        void (async () => {
            const banner = process.env.BRAND_BANNER_URL;
            if (!banner)
                return;
            if (!/^https?:\/\//i.test(banner)) {
                logger.warn({ banner }, 'BRAND_BANNER_URL must start with http:// or https://');
                return;
            }
            const response = await fetch(banner, { method: 'GET', signal: AbortSignal.timeout(8000) })
                .catch(() => null);
            if (!response?.ok) {
                logger.warn({ banner, status: response?.status ?? 'no response' }, 'BRAND_BANNER_URL is not reachable — the banner will not render');
                return;
            }
            const type = response.headers.get('content-type') ?? '';
            if (!type.startsWith('image/')) {
                logger.warn({ banner, type }, 'BRAND_BANNER_URL is not an image — link directly to the file, not the page it sits on');
                return;
            }
            logger.info({ type }, 'banner image is reachable');
        })();
        /**
         * Hold the event loop open.
         *
         * Every background timer in this bot is unref'd, so none of them keep
         * Node alive. If the gateway socket drops, there is briefly nothing
         * referenced, the loop drains, and Node exits with code 0 — which looks
         * exactly like the bot switching itself off for no reason. This handle is
         * deliberately not unref'd.
         */
        setInterval(() => { }, 60_000);
        // Memory is the other silent killer on a small host.
        setInterval(() => {
            const mb = Math.round(process.memoryUsage().rss / 1048576);
            if (mb > 700)
                logger.warn({ rssMb: mb }, 'memory is high');
        }, 60_000).unref();
        // Once the icons are up, posted VoiceMaster panels are redrawn if their look changed since.
        const iconsUp = loadApplicationEmoji(ready).catch(() => undefined);
        void iconsUp.then(() => import('./modules/voicemaster/interface.js')).then((m) => m.refreshPanelsForNewLook(client)).catch(() => undefined);
        setBrandIcon(ready.user.displayAvatarURL({ size: 64, extension: 'png' }));
        // The profile, one change after another (Discord allows only a few an hour, and each is its own request):
        // the username (core/profilename.js: rival since 2026-12-04), then the picture from
        // assets/brand/profile-avatar.png and the banner from assets/brand/profile-banner.jpg, each set once when
        // its file changes.
        void (async () => {
            await import('./core/profilename.js').then((m) => m.syncProfileName(ready)).catch(() => undefined);
            await import('./core/profileavatar.js').then((m) => m.syncProfileAvatar(ready)).catch(() => undefined);
            await import('./core/profilebanner.js').then((m) => m.syncProfileBanner(ready)).catch(() => undefined);
        })();
        // "🔗 join .gg/rivalbot for support", kept current by a background loop (core/presence.js).
        startPresenceLoop(client);
        // bounty's own server: "online" in the status channel, and the newest update in the updates channel.
        // After the icons are known, so the posts carry bounty's own icons (they posted the plain emoji
        // stand-ins when they went out before the icons had loaded). At most a minute's wait.
        void Promise.race([iconsUp, new Promise((r) => setTimeout(r, 60_000))]).then(() => import('./core/feeds.js')).then(async (feeds) => {
            const { UPDATE_LOG } = await import('./modules/utility/update-log.js');
            await feeds.startStatusFeed(client, UPDATE_LOG?.version ?? null);
            setTimeout(() => void feeds.postNewUpdate(client).catch(() => undefined), 60_000).unref?.();
        }).catch((err) => logger.warn({ err }, 'status and update feeds failed to start'));
        // Warm the image generator (fonts, canvas) so the first /generate is fast, and so a
        // host that has not installed @napi-rs/canvas yet says so in the log at startup.
        void import('./core/canvaskit.js').then((m) => m.canvasLib()).then(() => logger.info('image generator ready'), () => undefined);
        logger.info({ user: ready.user.tag, guilds: ready.guilds.cache.size }, 'rival online');
        void registerSlashCommands(client);
    });
    // The support/suggestions helper now runs as bounty itself (no second bot): it answers posts in
    // the forums picked with `,helper settings` (bounty developers only). A failure here never stops bounty.
    try {
        const helper = new HelperEngine(client, client);
        helper.attach();
        client.helper = helper;
        registerHelperPanel(client, client);
        if (process.env.HELPER_TOKEN?.trim())
            logger.info('HELPER_TOKEN is set but no longer used: the support helper runs as rival now. You can remove it from .env.');
    }
    catch (err) {
        logger.error({ err }, 'support helper failed to start');
    }
    await client.login(process.env.DISCORD_TOKEN);
}
/**
 * The updater (updater.js) runs the bot as a child with a message channel. A new copy is started with
 * BOUNTY_STANDBY=1: it says "standby" once it is ready and waits for "go". The copy being replaced is told
 * "handover" before it is stopped, so it skips the "Restarting" post (the new copy is already there).
 */
let handingOver = false;
if (typeof process.send === 'function') {
    process.on('message', (m) => {
        if (m?.bounty === 'handover')
            handingOver = true;
    });
}
async function waitForTurn() {
    if (process.env.BOUNTY_STANDBY !== '1' || typeof process.send !== 'function')
        return;
    logger.info('new version loaded; waiting for the running copy to hand over');
    await new Promise((resolve) => {
        const on = (m) => {
            if (m?.bounty !== 'go')
                return;
            process.off('message', on);
            resolve();
        };
        process.on('message', on);
        process.send({ bounty: 'standby' });
    });
    logger.info('taking over from the previous copy');
}
/* Nothing here should ever take the process down silently. */
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));
/**
 * Stay up.
 *
 * Node's default is to exit on an uncaught exception, and this used to call
 * shutdown(1) — which meant one unhandled edge case anywhere (a failed fetch,
 * a Discord hiccup, a malformed attachment) took the entire bot down and
 * needed a manual restart. On a bot serving many servers that is a guaranteed
 * outage several times a day.
 *
 * An exception is logged loudly and the process carries on. Only a failure
 * during startup, where nothing is wired up yet, is genuinely fatal.
 */
let started = false;
process.on('uncaughtException', (err) => {
    if (!started) {
        logger.fatal({ err }, 'uncaught exception during startup');
        void shutdown(1);
        return;
    }
    logger.error({ err }, 'uncaught exception — staying up');
});
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => void shutdown(0));
}
async function shutdown(code) {
    logger.info('shutting down');
    // "Restarting" in bounty's status channel, waiting at most 2.5 seconds.
    if (client.isReady() && !handingOver)
        await import('./core/feeds.js').then((f) => f.postRestarting(client)).catch(() => undefined);
    // Destroy the gateway first so no new work arrives mid-teardown.
    client.destroy();
    // Write out the last few seconds of buffered activity before the database
    // connection closes, or every restart silently loses them.
    await client.activity?.drain().catch(() => undefined);
    await client.usage?.flush().catch(() => undefined);
    await Promise.allSettled([shutdownDb(), shutdownCache()]);
    process.exit(code);
}
void main().catch((err) => {
    logger.fatal({ err }, 'startup failed');
    process.exit(1);
});
//# sourceMappingURL=index.js.map