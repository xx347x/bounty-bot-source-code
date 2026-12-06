/**
 * Bounty — PostgreSQL schema (Drizzle ORM)
 *
 * Conventions
 *  - Discord snowflakes are stored as `varchar(20)`, never bigint. JS numbers
 *    cannot hold a snowflake and `bigint` mode in node-postgres returns strings
 *    anyway, so we skip the round trip.
 *  - Every table that is read on a hot path (voice joins, message dispatch)
 *    has an explicit covering index. Nothing here relies on a sequential scan.
 *  - Deletes cascade from guild → child rows, so a guild removal cleans itself.
 *
 * Generate SQL with:  npx drizzle-kit generate
 */
import { pgTable, pgEnum, varchar, text, integer, smallint, boolean, timestamp, jsonb, index, uniqueIndex, primaryKey, serial, bigserial, date, } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
/* ------------------------------------------------------------------ enums */
export const nameChangeType = pgEnum('name_change_type', ['username', 'global_name', 'nickname']);
export const assetType = pgEnum('asset_type', ['avatar', 'banner', 'guild_avatar']);
export const ticketStatus = pgEnum('ticket_status', ['open', 'claimed', 'closed', 'deleted']);
export const giveawayStatus = pgEnum('giveaway_status', ['running', 'ended', 'cancelled']);
export const customBotStatus = pgEnum('custom_bot_status', ['offline', 'starting', 'online', 'invalid_token', 'suspended']);
export const activityType = pgEnum('activity_type', ['playing', 'listening', 'watching', 'competing', 'streaming']);
export const presenceStatus = pgEnum('presence_status', ['online', 'idle', 'dnd', 'invisible']);
/* ----------------------------------------------------------------- guilds */
export const guilds = pgTable('guilds', {
    id: varchar('id', { length: 20 }).primaryKey(),
    prefix: varchar('prefix', { length: 8 }).notNull().default(','),
    /** Hex without the leading '#'. Drives every embed the bot sends here. */
    embedColor: varchar('embed_color', { length: 6 }).notNull().default('2B2D31'),
    footerText: varchar('footer_text', { length: 128 }),
    footerIconUrl: text('footer_icon_url'),
    /** 'relative' | 'short' | 'long' | 'none' — how command footers render time. */
    timestampStyle: varchar('timestamp_style', { length: 16 }).notNull().default('relative'),
    /** 'cards' (Components V2, the default) | 'embeds' (classic Discord embeds). See core/cardstyle.js. */
    cardStyle: varchar('card_style', { length: 8 }).notNull().default('cards'),
    /** TikTok links posted here are reposted as the video (utility/tiktok.js, 0072). */
    tiktokRepost: boolean('tiktok_repost').notNull().default(true),
    /** Roles the owner lets into the dashboard besides Manage Server (customise dashboard; 0064). */
    dashboardRoles: jsonb('dashboard_roles').$type().notNull().default(sql `'[]'::jsonb`),
    /** Whether the swear jar counts here (swearjar; 0064). */
    swearJar: boolean('swear_jar').notNull().default(true),
    locale: varchar('locale', { length: 8 }).notNull().default('en-GB'),
    premiumUntil: timestamp('premium_until', { withTimezone: true }),
    /** Listed on the website's community wall. Servers can opt out from the dashboard. */
    showOnSite: boolean('show_on_site').notNull().default(true),
    /** A channel where bounty answers every message with AI. Null = off. */
    aiChannelId: varchar('ai_channel_id', { length: 20 }),
    blacklisted: boolean('blacklisted').notNull().default(false),
    blacklistReason: text('blacklist_reason'),
    /** Module kill switches: { voicemaster: true, tickets: false, ... } */
    disabledModules: jsonb('disabled_modules').$type().notNull().default(sql `'[]'::jsonb`),
    /** Per-command disables, and per-channel command locks. */
    commandOverrides: jsonb('command_overrides')
        .$type()
        .notNull().default(sql `'{}'::jsonb`),
    /** Fake permissions for bounty's commands only: { [roleId]: ['BanMembers', …] }. See core/fakeperms.js. */
    /** The voice channel bounty waits in 24/7 (,music home). A request still plays where the person asking is. */
    musicHomeChannelId: varchar('music_home_channel_id', { length: 20 }),
    /** /server stats config: { layout: 'bounty' | 'compact' | 'avatars' | 'podium' | 'bars' | 'midnight' | 'light', period: '7d' | … }. Null = defaults. */
    statsCard: jsonb('stats_card').$type(),
    /** The now-playing card's look (,music player): { style, cover, colour, progress, upNext, requester, controls, header }. Null = defaults. */
    musicPlayer: jsonb('music_player').$type(),
    fakePermissions: jsonb('fake_permissions').$type().notNull().default(sql `'{}'::jsonb`),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ------------------------------------------------------------------ users */
export const users = pgTable('users', {
    id: varchar('id', { length: 20 }).primaryKey(),
    /** Personal embed accent, overrides the guild colour when set. */
    embedColor: varchar('embed_color', { length: 6 }),
    lastfmUsername: varchar('lastfm_username', { length: 64 }),
    lastfmSessionKey: text('lastfm_session_key'),
    /** A short profile slug, reserved for future use. */
    bioSlug: varchar('bio_slug', { length: 32 }),
    timezone: varchar('timezone', { length: 48 }),
    blacklisted: boolean('blacklisted').notNull().default(false),
    blacklistReason: text('blacklist_reason'),
    /** Opt out of avatar/name history collection entirely. */
    historyOptOut: boolean('history_opt_out').notNull().default(false),
    /** Slash replies shown only to the person who ran them. */
    ghostMode: boolean('ghost_mode').notNull().default(false),
    /**
     * Whether others may use quote and fake-message commands on this person.
     * Those put words in someone's mouth with their real name and avatar, so
     * being a target has to be opt-out-able by the person themselves.
     */
    mediaConsent: boolean('media_consent').notNull().default(true),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    bioSlugIdx: uniqueIndex('users_bio_slug_idx').on(t.bioSlug),
    lastfmIdx: index('users_lastfm_idx').on(t.lastfmUsername),
}));
/* --------------------------------------------------- asset & name history */
/**
 * One row per distinct asset a user has worn. `hash` is Discord's CDN hash, so
 * re-uploading the same image does not create a duplicate row — the unique
 * index absorbs it and we only bump `lastSeenAt`.
 */
export const assetHistory = pgTable('asset_history', {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull()
        .references(() => users.id, { onDelete: 'cascade' }),
    type: assetType('type').notNull(),
    /** Null for guild-scoped assets that belong to every guild. */
    guildId: varchar('guild_id', { length: 20 }),
    hash: varchar('hash', { length: 64 }).notNull(),
    /** Our own mirrored copy — Discord purges old CDN objects. */
    storedUrl: text('stored_url').notNull(),
    animated: boolean('animated').notNull().default(false),
    /** Dominant colour of the image, used to tint the history embed. */
    accentColor: varchar('accent_color', { length: 6 }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    uniq: uniqueIndex('asset_history_uniq').on(t.userId, t.type, t.hash),
    // The exact shape of `,avatarhistory` — newest first, one user, one type.
    lookupIdx: index('asset_history_lookup_idx').on(t.userId, t.type, t.firstSeenAt.desc()),
}));
export const nameHistory = pgTable('name_history', {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull()
        .references(() => users.id, { onDelete: 'cascade' }),
    type: nameChangeType('type').notNull(),
    /** Set for nickname changes only. */
    guildId: varchar('guild_id', { length: 20 }),
    previousValue: varchar('previous_value', { length: 64 }),
    newValue: varchar('new_value', { length: 64 }),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    lookupIdx: index('name_history_lookup_idx').on(t.userId, t.changedAt.desc()),
    guildIdx: index('name_history_guild_idx').on(t.guildId, t.userId),
}));
/* ------------------------------------------------------------ voicemaster */
export const vmConfigs = pgTable('vm_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    /** The "Join to Create" channel. */
    generatorChannelId: varchar('generator_channel_id', { length: 20 }).notNull(),
    categoryId: varchar('category_id', { length: 20 }).notNull(),
    interfaceChannelId: varchar('interface_channel_id', { length: 20 }),
    interfaceMessageId: varchar('interface_message_id', { length: 20 }),
    /** Supports {user}, {user.name}, {count}, {game}. */
    nameTemplate: varchar('name_template', { length: 64 }).notNull().default("{user}'s channel"),
    defaultLimit: smallint('default_limit').notNull().default(0),
    defaultBitrate: integer('default_bitrate').notNull().default(64000),
    defaultRegion: varchar('default_region', { length: 24 }),
    /** Grace period before an empty channel is destroyed. Stops join flicker. */
    emptyGraceSeconds: smallint('empty_grace_seconds').notNull().default(5),
    /** Hand the channel to the longest-present member instead of leaving it claimable. */
    autoTransferOwner: boolean('auto_transfer_owner').notNull().default(false),
    /** Restore each user's lock/hide/limit next time they spawn a channel. */
    persistUserSettings: boolean('persist_user_settings').notNull().default(true),
    /** Panel look and the live voice leaderboard, set in ,voicemaster config. Null = defaults. */
    interfaceLayout: jsonb('interface'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    generatorIdx: uniqueIndex('vm_configs_generator_idx').on(t.generatorChannelId),
}));
/** Live temporary channels. Rows are deleted the moment the channel dies. */
export const vmChannels = pgTable('vm_channels', {
    channelId: varchar('channel_id', { length: 20 }).primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    ownerId: varchar('owner_id', { length: 20 }).notNull(),
    /** True once the owner has left — enables `,vc claim`. */
    claimable: boolean('claimable').notNull().default(false),
    locked: boolean('locked').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    trustedIds: jsonb('trusted_ids').$type().notNull().default(sql `'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastEmptyAt: timestamp('last_empty_at', { withTimezone: true }),
}, (t) => ({
    guildIdx: index('vm_channels_guild_idx').on(t.guildId),
    ownerIdx: index('vm_channels_owner_idx').on(t.guildId, t.ownerId),
}));
/** Remembered preferences so a user's next channel comes back the way they left it. */
export const vmUserSettings = pgTable('vm_user_settings', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    name: varchar('name', { length: 100 }),
    userLimit: smallint('user_limit'),
    bitrate: integer('bitrate'),
    region: varchar('region', { length: 24 }),
    locked: boolean('locked').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    permittedIds: jsonb('permitted_ids').$type().notNull().default(sql `'[]'::jsonb`),
    rejectedIds: jsonb('rejected_ids').$type().notNull().default(sql `'[]'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
}));
/* ---------------------------------------------------------------- tickets */
export const ticketPanels = pgTable('ticket_panels', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    messageId: varchar('message_id', { length: 20 }),
    title: varchar('title', { length: 256 }).notNull().default('Support'),
    description: text('description'),
    color: varchar('color', { length: 6 }),
    /** Where opened tickets are created. */
    categoryId: varchar('category_id', { length: 20 }),
    transcriptChannelId: varchar('transcript_channel_id', { length: 20 }),
    supportRoleIds: jsonb('support_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** Supports {user}, {number}, {topic}. */
    channelNameTemplate: varchar('channel_name_template', { length: 64 }).notNull().default('ticket-{number}'),
    /** One dropdown entry per topic, each with its own greeting and modal fields. */
    options: jsonb('options').$type().notNull().default(sql `'[]'::jsonb`),
    /** Tickets open per user at once, across this panel. */
    perUserLimit: smallint('per_user_limit').notNull().default(1),
    /** Link buttons shown under the panel, like Documentation or Premium. */
    links: jsonb('links').$type()
        .notNull().default(sql `'[]'::jsonb`),
    /** How the panel looks: layout, images, button style, welcome message. See ticketLook(). */
    appearance: jsonb('appearance').$type().notNull().default(sql `'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('ticket_panels_guild_idx').on(t.guildId),
    messageIdx: uniqueIndex('ticket_panels_message_idx').on(t.messageId),
}));
export const tickets = pgTable('tickets', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    panelId: integer('panel_id').references(() => ticketPanels.id, { onDelete: 'set null' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    /** Per-guild incrementing display number, not the serial id. */
    number: integer('number').notNull(),
    ownerId: varchar('owner_id', { length: 20 }).notNull(),
    claimedBy: varchar('claimed_by', { length: 20 }),
    topic: varchar('topic', { length: 64 }),
    /** Answers to the panel's modal, keyed by field id. */
    formResponses: jsonb('form_responses').$type(),
    addedUserIds: jsonb('added_user_ids').$type().notNull().default(sql `'[]'::jsonb`),
    status: ticketStatus('status').notNull().default('open'),
    transcriptUrl: text('transcript_url'),
    messageCount: integer('message_count').notNull().default(0),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: varchar('closed_by', { length: 20 }),
    closeReason: text('close_reason'),
}, (t) => ({
    channelIdx: uniqueIndex('tickets_channel_idx').on(t.channelId),
    numberIdx: uniqueIndex('tickets_number_idx').on(t.guildId, t.number),
    openByUserIdx: index('tickets_open_by_user_idx').on(t.guildId, t.ownerId, t.status),
}));
/* -------------------------------------------------------------- giveaways */
export const giveaways = pgTable('giveaways', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    messageId: varchar('message_id', { length: 20 }).notNull(),
    hostId: varchar('host_id', { length: 20 }).notNull(),
    prize: varchar('prize', { length: 256 }).notNull(),
    description: text('description'),
    winnerCount: smallint('winner_count').notNull().default(1),
    /**
     * Entry gates. Everything is optional and evaluated on button press:
     * roles the member must hold, roles that block entry, bonus entries per
     * role, minimum account/join age, boost requirement.
     */
    requirements: jsonb('requirements').$type().notNull().default(sql `'{}'::jsonb`),
    status: giveawayStatus('status').notNull().default('running'),
    winnerIds: jsonb('winner_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** Banner shown on the giveaway card. */
    imageUrl: text('image_url'),
    entryCount: integer('entry_count').notNull().default(0),
    /** 'button', 'reaction' or 'both'. */
    entryMode: varchar('entry_mode', { length: 12 }).notNull().default('button'),
    /** How the result is announced: 'message', 'thread' or 'both'. */
    resultMode: varchar('result_mode', { length: 12 }).notNull().default('message'),
    /** The reaction people use to enter (reaction and both modes). */
    emoji: varchar('emoji', { length: 80 }).notNull().default('🎉'),
    /** A giveaway on someone's own message: the bot watches reactions and never edits it. */
    onExistingMessage: boolean('on_existing_message').notNull().default(false),
    /** The settings this giveaway was started with (announce channel, DMs, ping role, text). */
    settings: jsonb('settings').$type().notNull().default(sql `'{}'::jsonb`),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    messageIdx: uniqueIndex('giveaways_message_idx').on(t.messageId),
    // The scheduler's only query: what is due, soonest first.
    dueIdx: index('giveaways_due_idx').on(t.status, t.endsAt),
    guildIdx: index('giveaways_guild_idx').on(t.guildId, t.status),
}));
export const giveawayEntries = pgTable('giveaway_entries', {
    giveawayId: integer('giveaway_id').notNull()
        .references(() => giveaways.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** Weight from bonus roles — a 3-entry member appears three times in the draw. */
    weight: smallint('weight').notNull().default(1),
    enteredAt: timestamp('entered_at', { withTimezone: true }).notNull().defaultNow(),
    /** 'button' or 'reaction': taking a reaction back only undoes a reaction entry. */
    source: varchar('source', { length: 10 }).notNull().default('button'),
}, (t) => ({
    pk: primaryKey({ columns: [t.giveawayId, t.userId] }),
}));
/**
 * Discord gift links a host hands out through a giveaway (`giveaway gift`): each winner is sent one, by DM, a private
 * thread or a private channel. Kept in their own table, never in the giveaway's settings, so nothing that reads a
 * giveaway (the card, the dashboard) can ever carry a code. Only the code is stored; the link is rebuilt when sent.
 */
export const giveawayGifts = pgTable('giveaway_gifts', {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    giveawayId: integer('giveaway_id').notNull()
        .references(() => giveaways.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 40 }).notNull(),
    addedBy: varchar('added_by', { length: 20 }).notNull(),
    /** The winner it was sent to, and how ('dm', 'thread' or 'channel'). */
    userId: varchar('user_id', { length: 20 }),
    via: varchar('via', { length: 10 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Handed back to the host (more links than winners, a winner nobody could reach, or a cancelled giveaway). */
    returnedAt: timestamp('returned_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    byGiveaway: index('giveaway_gifts_giveaway_idx').on(t.giveawayId),
    once: uniqueIndex('giveaway_gifts_code_idx').on(t.giveawayId, t.code),
}));
/* ------------------------------------------------------------------ polls */
/**
 * bounty's own polls (`/poll`): drawn as a card like Discord's poll, with buttons to vote.
 * Discord's native polls (`/poll create type:discord`) are Discord's and are not stored here.
 */
export const polls = pgTable('polls', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    /** '0' until the card is posted. */
    messageId: varchar('message_id', { length: 20 }).notNull().default('0'),
    hostId: varchar('host_id', { length: 20 }).notNull(),
    question: varchar('question', { length: 300 }).notNull(),
    /** [{ label, emoji? }] in order, 2 to 10 of them. */
    options: jsonb('options').$type().notNull(),
    /** 'single' | 'multi' | 'yesno' | 'rating' | 'quiz'. */
    kind: varchar('kind', { length: 12 }).notNull().default('single'),
    /** anonymous, hideResults, allowChange, maxChoices, roleId, pingRoleId, thread, announce, answer. */
    settings: jsonb('settings').$type().notNull().default(sql `'{}'::jsonb`),
    /** 'open' | 'closed'. */
    status: varchar('status', { length: 8 }).notNull().default('open'),
    /** No end time: open until someone ends it. */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    messageIdx: index('polls_message_idx').on(t.messageId),
    dueIdx: index('polls_due_idx').on(t.status, t.endsAt),
    guildIdx: index('polls_guild_idx').on(t.guildId, t.status),
}));
export const pollVotes = pgTable('poll_votes', {
    pollId: integer('poll_id').notNull()
        .references(() => polls.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** Option indexes picked (one for single choice). */
    choices: jsonb('choices').$type().notNull().default(sql `'[]'::jsonb`),
    votedAt: timestamp('voted_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.pollId, t.userId] }),
}));
/* ------------------------------------------------------------ custom bots */
export const customBots = pgTable('custom_bots', {
    id: serial('id').primaryKey(),
    ownerId: varchar('owner_id', { length: 20 }).notNull()
        .references(() => users.id, { onDelete: 'cascade' }),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    /**
     * AES-256-GCM ciphertext. The plaintext token never touches this table, the
     * logs, or an embed — `,bot host` deletes the invoking message on sight.
     */
    tokenCiphertext: text('token_ciphertext').notNull(),
    tokenIv: varchar('token_iv', { length: 32 }).notNull(),
    tokenAuthTag: varchar('token_auth_tag', { length: 32 }).notNull(),
    /** Fingerprint for dedupe without decrypting: sha256(token). */
    tokenFingerprint: varchar('token_fingerprint', { length: 64 }).notNull(),
    applicationId: varchar('application_id', { length: 20 }),
    botUserId: varchar('bot_user_id', { length: 20 }),
    botUsername: varchar('bot_username', { length: 32 }),
    prefix: varchar('prefix', { length: 8 }).notNull().default(','),
    status: customBotStatus('status').notNull().default('offline'),
    activityKind: activityType('activity_kind'),
    activityText: varchar('activity_text', { length: 128 }),
    streamUrl: text('stream_url'),
    presence: presenceStatus('presence').notNull().default('online'),
    /** Which worker process currently owns this instance. */
    workerId: varchar('worker_id', { length: 64 }),
    lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
    lastError: text('last_error'),
    restartCount: integer('restart_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    fingerprintIdx: uniqueIndex('custom_bots_fingerprint_idx').on(t.tokenFingerprint),
    guildIdx: uniqueIndex('custom_bots_guild_idx').on(t.guildId),
    workerIdx: index('custom_bots_worker_idx').on(t.workerId, t.status),
}));
/* --------------------------------------------------------- booster roles */
export const boosterRoles = pgTable('booster_roles', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    roleId: varchar('role_id', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
    roleIdx: uniqueIndex('booster_roles_role_idx').on(t.roleId),
}));
/* ------------------------------------------------------- command aliases */
/** Backs `,alias add avh avatarhistory` — merged into the resolver at dispatch. */
export const commandAliases = pgTable('command_aliases', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    alias: varchar('alias', { length: 32 }).notNull(),
    /** Full command path plus any baked-in arguments: "purge bots 50". */
    target: varchar('target', { length: 128 }).notNull(),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.alias] }),
}));
/* ================================================================ logging */
export const logCategory = pgEnum('log_category', [
    'messages', 'images', 'members', 'moderation', 'roles', 'channels',
    'voice', 'invites', 'server', 'emojis', 'threads', 'webhooks',
    'boosts', 'automod', 'bots', 'nicknames', 'avatars', 'reactions',
]);
/** One row per category a guild logs. Absent row means that category is off. */
export const logChannels = pgTable('log_channels', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    category: logCategory('category').notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    /** Webhook used instead of the bot user, so logs keep posting under load. */
    webhookId: varchar('webhook_id', { length: 20 }),
    webhookToken: text('webhook_token'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.category] }),
    guildIdx: index('log_channels_guild_idx').on(t.guildId),
}));
export const logSettings = pgTable('log_settings', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    ignoredChannelIds: jsonb('ignored_channel_ids').$type().notNull().default(sql `'[]'::jsonb`),
    ignoredUserIds: jsonb('ignored_user_ids').$type().notNull().default(sql `'[]'::jsonb`),
    ignoredRoleIds: jsonb('ignored_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** Bots are noisy; most servers want them out of the message log. */
    ignoreBots: boolean('ignore_bots').notNull().default(true),
    /** Re-upload deleted attachments so the log survives the CDN purge. */
    mirrorAttachments: boolean('mirror_attachments').notNull().default(true),
    /** How the logs look: { style, colour, hex, avatars, time, footer, footerText }. See modules/logging/look.js. */
    look: jsonb('look').$type(),
});
/* ============================================================== greetings */
export const greetKind = pgEnum('greet_kind', ['welcome', 'goodbye', 'boost']);
/** Welcome, goodbye and boost cards share a shape, so they share a table. */
export const greetConfigs = pgTable('greet_configs', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    kind: greetKind('kind').notNull(),
    channelId: varchar('channel_id', { length: 20 }),
    /** Plain text above the embed. Supports every {variable}. */
    content: text('content'),
    /** Raw embed JSON from the builder, rendered after variable substitution. */
    embedJson: jsonb('embed_json').$type(),
    /** A Components V2 card built on the dashboard (see core/layout.js). Wins over content and embed. */
    layout: jsonb('layout').$type(),
    /** Picture card sent with the greeting: { enabled, color, background }. See core/welcomecard.js. */
    imageCard: jsonb('image_card').$type(),
    /** Delete the card after N seconds. 0 keeps it. */
    deleteAfter: smallint('delete_after').notNull().default(0),
    dmEnabled: boolean('dm_enabled').notNull().default(false),
    dmContent: text('dm_content'),
    /** Roles handed out on join. Ignored for goodbye. */
    autoRoleIds: jsonb('auto_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.kind] }),
}));
/**
 * Ping on join (`,pingonjoin`): each new member is mentioned in these channels and the mention is deleted
 * a few seconds later, so they get the notification and the channel stays clean. See modules/greetings/joinping.js.
 */
export const joinPings = pgTable('join_pings', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    /** Where the mention is posted. */
    channelIds: jsonb('channel_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** What is posted. Empty means just the mention. Supports the greeting variables. */
    content: text('content'),
    /** Seconds before the mention is deleted. 0 keeps it. */
    deleteAfter: smallint('delete_after').notNull().default(3),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ================================================================ invites */
/** Mirror of the guild's invite list, refreshed on boot and on every change. */
export const inviteCodes = pgTable('invite_codes', {
    // 100, not 32: Discord hands out longer codes now (drizzle/0050_long_invite_codes.sql).
    code: varchar('code', { length: 100 }).primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    inviterId: varchar('inviter_id', { length: 20 }),
    channelId: varchar('channel_id', { length: 20 }),
    uses: integer('uses').notNull().default(0),
    maxUses: integer('max_uses').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('invite_codes_guild_idx').on(t.guildId),
    inviterIdx: index('invite_codes_inviter_idx').on(t.guildId, t.inviterId),
}));
/**
 * Who invited whom. `valid` goes false when the member leaves, which is how
 * the leaderboard separates real invites from a revolving door.
 */
export const inviteAttribution = pgTable('invite_attribution', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    inviterId: varchar('inviter_id', { length: 20 }),
    code: varchar('code', { length: 100 }),
    /** Account younger than the guild's threshold when it joined. */
    fake: boolean('fake').notNull().default(false),
    valid: boolean('valid').notNull().default(true),
    /** Counts rejoins, so leaving and returning does not farm the leaderboard. */
    rejoins: smallint('rejoins').notNull().default(0),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp('left_at', { withTimezone: true }),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
    // The leaderboard query: one guild, grouped by inviter.
    leaderboardIdx: index('invite_attribution_leaderboard_idx').on(t.guildId, t.inviterId, t.valid),
}));
/** Manual adjustments from `,invites add` and `,invites remove`. */
export const inviteAdjustments = pgTable('invite_adjustments', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    bonus: integer('bonus').notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.guildId, t.userId] }) }));
export const inviteRewards = pgTable('invite_rewards', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    threshold: integer('threshold').notNull(),
    roleId: varchar('role_id', { length: 20 }).notNull(),
}, (t) => ({
    guildIdx: index('invite_rewards_guild_idx').on(t.guildId, t.threshold),
}));
/* ================================================================== stats */
export const memberEventKind = pgEnum('member_event_kind', ['join', 'leave']);
/**
 * Append-only join/leave ledger. Everything `,joins today`, `,growth` and the
 * member graph need comes from counting rows in a time window.
 */
export const memberEvents = pgTable('member_events', {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    kind: memberEventKind('kind').notNull(),
    /** Member count immediately after the event, for the growth line. */
    memberCount: integer('member_count'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    windowIdx: index('member_events_window_idx').on(t.guildId, t.at),
}));
export const counterKind = pgEnum('counter_kind', [
    'members', 'humans', 'bots', 'boosters', 'online', 'channels', 'roles', 'joins_today', 'voice',
    'messages_today', 'joins_week', 'leaves_today', 'emojis',
]);
/** Voice or category channels renamed on a schedule to show a live number. */
export const counterChannels = pgTable('counter_channels', {
    channelId: varchar('channel_id', { length: 20 }).primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    kind: counterKind('kind').notNull(),
    /** Supports {count}. Renames are throttled to Discord's 2 per 10 minutes. */
    template: varchar('template', { length: 64 }).notNull().default('Members: {count}'),
    lastValue: integer('last_value'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ guildIdx: index('counter_channels_guild_idx').on(t.guildId) }));
/* ============================================================ moderation */
export const caseKind = pgEnum('case_kind', [
    'ban', 'unban', 'softban', 'kick', 'timeout', 'untimeout',
    'jail', 'unjail', 'warn', 'unwarn', 'purge', 'lockdown', 'hardban',
]);
/** Every moderation action gets a numbered case, per guild. */
export const modCases = pgTable('mod_cases', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    caseNumber: integer('case_number').notNull(),
    kind: caseKind('kind').notNull(),
    targetId: varchar('target_id', { length: 20 }).notNull(),
    moderatorId: varchar('moderator_id', { length: 20 }).notNull(),
    reason: text('reason'),
    /** Roles stripped by jail, so unjail can put them back. */
    restoreRoleIds: jsonb('restore_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** Set for timeouts, jails and temp bans. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    active: boolean('active').notNull().default(true),
    logMessageId: varchar('log_message_id', { length: 20 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    numberIdx: uniqueIndex('mod_cases_number_idx').on(t.guildId, t.caseNumber),
    targetIdx: index('mod_cases_target_idx').on(t.guildId, t.targetId),
    // The unjail/untimeout scheduler reads exactly this.
    dueIdx: index('mod_cases_due_idx').on(t.active, t.expiresAt),
}));
export const guildModeration = pgTable('guild_moderation', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    jailRoleId: varchar('jail_role_id', { length: 20 }),
    jailChannelId: varchar('jail_channel_id', { length: 20 }),
    muteRoleId: varchar('mute_role_id', { length: 20 }),
    /** Accounts newer than this many days count as fake invites and raid risk. */
    minAccountAgeDays: smallint('min_account_age_days').notNull().default(7),
    dmOnPunish: boolean('dm_on_punish').notNull().default(true),
    /**
     * The server's own message for someone who is banned or kicked (`punishmessage`): per action,
     * `{ kind: 'text' | 'embed', text?, embed? }`, with greeting-style variables filled in.
     */
    punishMessages: jsonb('punish_messages').$type(),
    deleteInvokeMessage: boolean('delete_invoke_message').notNull().default(false),
    nextCaseNumber: integer('next_case_number').notNull().default(1),
});
/* =========================================================== verification */
export const verifyStyle = pgEnum('verify_style', ['button', 'question', 'age_gate']);
export const verificationConfigs = pgTable('verification_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    messageId: varchar('message_id', { length: 20 }),
    roleId: varchar('role_id', { length: 20 }).notNull(),
    style: verifyStyle('style').notNull().default('button'),
    title: varchar('title', { length: 256 }).notNull().default('Verify yourself'),
    description: text('description'),
    buttonLabel: varchar('button_label', { length: 64 }).notNull().default('Verify'),
    /** For the question style: one question, one accepted answer. */
    question: varchar('question', { length: 256 }),
    answer: varchar('answer', { length: 128 }),
    /** Accounts younger than this are refused, which stops most raid alts. */
    minAccountAgeDays: smallint('min_account_age_days').notNull().default(0),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    verifiedCount: integer('verified_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ========================================================== saved embeds */
/** Backs the embed builder: named, re-sendable, fully editable embeds. */
export const savedEmbeds = pgTable('saved_embeds', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 48 }).notNull(),
    /** Raw embed JSON, exactly as Discord accepts it. */
    payload: jsonb('payload').$type().notNull(),
    /** Link buttons attached under the embed. */
    buttons: jsonb('buttons').$type()
        .notNull().default(sql `'[]'::jsonb`),
    content: text('content'),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.name] }),
}));
/* ======================================================= sticky messages */
export const stickyMessages = pgTable('sticky_messages', {
    channelId: varchar('channel_id', { length: 20 }).primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    title: varchar('title', { length: 200 }),
    color: varchar('color', { length: 6 }),
    useEmbed: boolean('use_embed').notNull().default(true),
    /** The copy currently at the bottom, deleted before the next one is posted. */
    messageId: varchar('message_id', { length: 20 }),
    enabled: boolean('enabled').notNull().default(true),
    postCount: integer('post_count').notNull().default(0),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('sticky_messages_guild_idx').on(t.guildId),
}));
/* =============================================================== antinuke */
export const antinukeConfigs = pgTable('antinuke_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** Rule id → how many actions inside the window trips it. */
    thresholds: jsonb('thresholds').$type().notNull().default(sql `'{}'::jsonb`),
    /** 'ban' | 'kick' | 'strip' | 'log' */
    punishment: varchar('punishment', { length: 16 }).notNull().default('ban'),
    windowSeconds: smallint('window_seconds').notNull().default(30),
    /** User and role ids that are never punished. */
    whitelistIds: jsonb('whitelist_ids').$type().notNull().default(sql `'[]'::jsonb`),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    pingRoleId: varchar('ping_role_id', { length: 20 }),
    /** Trusted admins: never punished, and may change antinuke (only the owner changes this list). */
    adminIds: jsonb('admin_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** Given to someone quarantined (punishment 'quarantine'); made by bounty when missing. */
    quarantineRoleId: varchar('quarantine_role_id', { length: 20 }),
    /** The nuke shield: spots a nuke even with the per-action limits off, and stops it. On for every server. */
    shield: boolean('shield').notNull().default(true),
    /** After a nuke, put back what was deleted (channels, roles, members' roles). */
    autoRestore: boolean('auto_restore').notNull().default(true),
    /** @everyone/@here pings in one channel within a minute that count as a nuke. */
    pingLimit: smallint('ping_limit').notNull().default(10),
});
/**
 * The last few copies of each server's layout (roles, channels, permissions), taken when bounty joins and
 * every few hours after when something changed. The nuke shield rebuilds from these
 * (modules/moderation/antinuke/snapshots.js). No foreign key: they must outlive bounty being kicked.
 */
export const guildSnapshots = pgTable('guild_snapshots', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    hash: varchar('hash', { length: 40 }).notNull(),
    payload: jsonb('payload').$type().notNull(),
    channelCount: smallint('channel_count').notNull().default(0),
    roleCount: smallint('role_count').notNull().default(0),
    reason: varchar('reason', { length: 20 }).notNull().default('scheduled'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ byGuild: index('guild_snapshots_guild_idx').on(t.guildId, t.createdAt) }));
/**
 * A closed ticket, kept so its opener can read it back at rival.cx/transcripts/<token>. The token is
 * random and long: the link is the only way in. Only the premium shop's tickets are kept for now.
 */
export const ticketTranscripts = pgTable('ticket_transcripts', {
    token: varchar('token', { length: 40 }).primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    guildName: varchar('guild_name', { length: 100 }).notNull(),
    guildIcon: text('guild_icon'),
    channelName: varchar('channel_name', { length: 100 }).notNull(),
    number: integer('number'),
    kind: varchar('kind', { length: 20 }),
    ownerId: varchar('owner_id', { length: 20 }).notNull(),
    closedBy: varchar('closed_by', { length: 20 }),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
    /** [{ id, author: { id, name, avatar, bot }, at, content, attachments: [{ name, url, size, image }], embeds: [{ title, description }] }] */
    messages: jsonb('messages').$type().notNull().default(sql `'[]'::jsonb`),
}, (t) => ({ byGuild: index('ticket_transcripts_guild_idx').on(t.guildId, t.closedAt) }));
/**
 * Role guard (,roleguard; modules/moderation/roleguard.js): roles only some people may hand out, and
 * roles nobody may be given. One row per server.
 */
export const roleGuards = pgTable('role_guards', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    /** Roles only the owner and the allowances may give. */
    protectedRoleIds: jsonb('protected_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** Roles bounty takes straight back from anyone given them (unless the owner gave it). */
    quarantinedRoleIds: jsonb('quarantined_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** Protected role id, or '*' for every protected role → [{ id, type: 'user' | 'role' }] who may give it. */
    allowances: jsonb('allowances').$type().notNull().default(sql `'{}'::jsonb`),
    /** Where a role taken back is reported. Null: the server's moderation log, if it has one. */
    logChannelId: varchar('log_channel_id', { length: 20 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ================================================================ economy */
export const economyUsers = pgTable('economy_users', {
    // A server's ID, or "dm-<user id>" outside a server, so it is not tied to the guilds table and is a
    // little wider than an ID (drizzle/0051_economy_outside_servers.sql).
    guildId: varchar('guild_id', { length: 24 }).notNull(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** Spendable. Gambling and shops touch this. */
    wallet: integer('wallet').notNull().default(0),
    /** Safe from robbery. */
    bank: integer('bank').notNull().default(0),
    bankLimit: integer('bank_limit').notNull().default(25_000),
    /** Inventory as item id → quantity. */
    items: jsonb('items').$type().notNull().default(sql `'{}'::jsonb`),
    streak: integer('streak').notNull().default(0),
    totalEarned: integer('total_earned').notNull().default(0),
    totalGambled: integer('total_gambled').notNull().default(0),
    lastDaily: timestamp('last_daily', { withTimezone: true }),
    lastWork: timestamp('last_work', { withTimezone: true }),
    lastRob: timestamp('last_rob', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
    // The leaderboard's only query.
    richIdx: index('economy_rich_idx').on(t.guildId, t.wallet),
}));
/* ============================================================= starboard */
export const starboardConfigs = pgTable('starboard_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    emoji: varchar('emoji', { length: 64 }).notNull().default('⭐'),
    threshold: smallint('threshold').notNull().default(3),
    /** Let a message reach its own starboard entry. Usually off. */
    allowSelfStar: boolean('allow_self_star').notNull().default(false),
    /** Star messages from NSFW channels. Off by default. */
    allowNsfw: boolean('allow_nsfw').notNull().default(false),
    enabled: boolean('enabled').notNull().default(true),
    /** Channels whose messages never go on the board. */
    ignoredChannelIds: jsonb('ignored_channel_ids').$type().notNull().default(sql `'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
/** One row per message that reached the starboard, so counts stay in sync. */
export const starboardEntries = pgTable('starboard_entries', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    /** The original message. */
    messageId: varchar('message_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    authorId: varchar('author_id', { length: 20 }).notNull(),
    /** The message posted in the starboard channel. */
    starMessageId: varchar('star_message_id', { length: 20 }),
    starCount: smallint('star_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.messageId] }),
    topIdx: index('starboard_top_idx').on(t.guildId, t.starCount),
}));
/* ============================================================= clownboard */
/** The starboard's twin for the worst messages, voted with 🤡. Same columns. */
export const clownboardConfigs = pgTable('clownboard_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey().references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    emoji: varchar('emoji', { length: 64 }).notNull().default('🤡'),
    threshold: smallint('threshold').notNull().default(3),
    allowSelfStar: boolean('allow_self_star').notNull().default(false),
    allowNsfw: boolean('allow_nsfw').notNull().default(false),
    enabled: boolean('enabled').notNull().default(true),
    ignoredChannelIds: jsonb('ignored_channel_ids').$type().notNull().default(sql `'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
export const clownboardEntries = pgTable('clownboard_entries', {
    guildId: varchar('guild_id', { length: 20 }).notNull().references(() => guilds.id, { onDelete: 'cascade' }),
    messageId: varchar('message_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    authorId: varchar('author_id', { length: 20 }).notNull(),
    starMessageId: varchar('star_message_id', { length: 20 }),
    starCount: smallint('star_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.messageId] }),
    topIdx: index('clownboard_top_idx').on(t.guildId, t.starCount),
}));
/* ============================================================ live feeds */
export const feedPlatform = pgEnum('feed_platform', [
    'youtube', 'twitch', 'twitter', 'tiktok', 'instagram', 'reddit', 'pinterest',
]);
/** One row per followed account per channel. */
export const feeds = pgTable('feeds', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    platform: feedPlatform('platform').notNull(),
    /** The handle/username as the user typed it. */
    handle: varchar('handle', { length: 128 }).notNull(),
    /** Resolved id where the platform needs one (YouTube channel id, etc). */
    resolvedId: varchar('resolved_id', { length: 128 }),
    /** Custom text posted above the link. Null uses the default template. */
    message: text('message'),
    /** Ping a role on each new post. */
    pingRoleId: varchar('ping_role_id', { length: 20 }),
    /** Post as a rich embed rather than plain text. */
    useEmbed: boolean('use_embed').notNull().default(true),
    /** Newest post id we have already announced, so we never repeat. */
    lastPostId: varchar('last_post_id', { length: 256 }),
    lastChecked: timestamp('last_checked', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('feeds_guild_idx').on(t.guildId),
    // The poller groups by platform+handle so many channels share one fetch.
    pollIdx: index('feeds_poll_idx').on(t.platform, t.handle),
    uniqueIdx: uniqueIndex('feeds_unique_idx').on(t.channelId, t.platform, t.handle),
}));
/* =============================================================== leveling */
export const levelConfigs = pgTable('level_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** XP per message, before the random spread. */
    xpPerMessage: smallint('xp_per_message').notNull().default(15),
    /** Seconds between messages that earn XP, to blunt spam. */
    cooldownSeconds: smallint('cooldown_seconds').notNull().default(60),
    /** Where level-up announcements go. Null = the channel they levelled in. */
    announceChannelId: varchar('announce_channel_id', { length: 20 }),
    /** '{user} reached level {level}!' */
    announceMessage: text('announce_message').notNull().default('{user} reached level **{level}**!'),
    /** Optional Components V2 card, used in place of announceMessage. */
    announceLayout: jsonb('announce_layout').$type(),
    announce: boolean('announce').notNull().default(true),
    /** Roles that stack or replace at thresholds. */
    stackRoles: boolean('stack_roles').notNull().default(false),
    noXpChannelIds: jsonb('no_xp_channel_ids').$type().notNull().default(sql `'[]'::jsonb`),
    noXpRoleIds: jsonb('no_xp_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
});
export const levelUsers = pgTable('level_users', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    xp: integer('xp').notNull().default(0),
    level: integer('level').notNull().default(0),
    messages: integer('messages').notNull().default(0),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
    rankIdx: index('level_rank_idx').on(t.guildId, t.xp),
    userIdx: index('level_users_user_idx').on(t.userId),
}));
export const levelRoles = pgTable('level_roles', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    level: integer('level').notNull(),
    roleId: varchar('role_id', { length: 20 }).notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.guildId, t.level] }) }));
/* ========================================================= reaction roles */
export const reactionRoles = pgTable('reaction_roles', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    messageId: varchar('message_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    emoji: varchar('emoji', { length: 64 }).notNull(),
    roleId: varchar('role_id', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.messageId, t.emoji] }),
    guildIdx: index('reaction_roles_guild_idx').on(t.guildId),
}));
/* ============================================================= honeypot */
export const honeypotConfigs = pgTable('honeypot_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    /** ban | kick | timeout — what happens to anyone who posts in the trap. */
    action: varchar('action', { length: 16 }).notNull().default('ban'),
    /** Delete the offending message. Almost always yes. */
    deleteMessage: boolean('delete_message').notNull().default(true),
    /** Only punish accounts newer than this many days. 0 = everyone who posts. */
    minAccountAgeDays: smallint('min_account_age_days').notNull().default(0),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    /** Running total of how many the trap has caught. */
    caught: integer('caught').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ============================================================== automod */
/** bounty's own message filter: invites, links, words, mentions, caps, spam. */
export const automodConfigs = pgTable('automod_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** Delete Discord invite links to other servers. */
    invites: boolean('invites').notNull().default(true),
    /** Delete every link except allowedDomains. */
    links: boolean('links').notNull().default(false),
    allowedDomains: jsonb('allowed_domains').$type().notNull().default(sql `'[]'::jsonb`),
    /** Blocked words and phrases, lower case. */
    words: jsonb('words').$type().notNull().default(sql `'[]'::jsonb`),
    /** Most user/role mentions allowed in one message. 0 = off. */
    maxMentions: smallint('max_mentions').notNull().default(0),
    /** Share of capital letters that counts as shouting, on longer messages. 0 = off. */
    capsPercent: smallint('caps_percent').notNull().default(0),
    /** More than this many messages within spamSeconds is spam. 0 = off. */
    spamMessages: smallint('spam_messages').notNull().default(0),
    spamSeconds: smallint('spam_seconds').notNull().default(5),
    /** Premium: delete messages from accounts younger than this many days. 0 = off. */
    minAccountAgeDays: smallint('min_account_age_days').notNull().default(0),
    /** Premium: most emojis allowed in one message. 0 = off. */
    maxEmojis: smallint('max_emojis').notNull().default(0),
    /** Premium: most lines allowed in one message (walls of text). 0 = off. */
    maxLines: smallint('max_lines').notNull().default(0),
    /** delete | warn | timeout — the message is always deleted. */
    action: varchar('action', { length: 16 }).notNull().default('delete'),
    timeoutMinutes: smallint('timeout_minutes').notNull().default(10),
    exemptRoleIds: jsonb('exempt_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    exemptChannelIds: jsonb('exempt_channel_ids').$type().notNull().default(sql `'[]'::jsonb`),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    /** Running total of messages caught. */
    caught: integer('caught').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ============================================================== birthdays */
export const birthdayConfigs = pgTable('birthday_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey().references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    channelId: varchar('channel_id', { length: 20 }),
    /** Given for the day, then taken back. */
    roleId: varchar('role_id', { length: 20 }),
    message: text('message').notNull().default('Happy birthday {user}! 🎂'),
    /** Hours from UTC when the server's day starts, -12 to 14. */
    timezoneOffset: smallint('timezone_offset').notNull().default(0),
    /** YYYY-MM-DD of the last day announced, so a restart never announces twice. */
    lastRun: varchar('last_run', { length: 10 }),
});
export const birthdays = pgTable('birthdays', {
    guildId: varchar('guild_id', { length: 20 }).notNull().references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    month: smallint('month').notNull(),
    day: smallint('day').notNull(),
    year: smallint('year'),
    /** While set, the member holds the birthday role until this time. */
    roleUntil: timestamp('role_until', { withTimezone: true }),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
    dateIdx: index('birthdays_date_idx').on(t.month, t.day),
}));
/* ============================================================ suggestions */
export const suggestionConfigs = pgTable('suggestion_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey().references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    channelId: varchar('channel_id', { length: 20 }),
    anonymous: boolean('anonymous').notNull().default(false),
    /** Open a discussion thread under every suggestion. */
    threads: boolean('threads').notNull().default(true),
    dmAuthor: boolean('dm_author').notNull().default(true),
    nextNumber: integer('next_number').notNull().default(1),
});
export const suggestions = pgTable('suggestions', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull().references(() => guilds.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    content: text('content').notNull(),
    /** open | approved | denied | considered | implemented */
    status: varchar('status', { length: 12 }).notNull().default('open'),
    reason: text('reason'),
    decidedBy: varchar('decided_by', { length: 20 }),
    channelId: varchar('channel_id', { length: 20 }),
    messageId: varchar('message_id', { length: 20 }),
    upvotes: integer('upvotes').notNull().default(0),
    downvotes: integer('downvotes').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    numberIdx: uniqueIndex('suggestions_guild_number_idx').on(t.guildId, t.number),
}));
export const suggestionVotes = pgTable('suggestion_votes', {
    suggestionId: integer('suggestion_id').notNull().references(() => suggestions.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** 1 up, -1 down */
    vote: smallint('vote').notNull(),
}, (t) => ({
    pk: primaryKey({ columns: [t.suggestionId, t.userId] }),
}));
/* ================================================================== bumps */
export const bumpConfigs = pgTable('bump_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey().references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    /** Where the reminder goes. Null = the channel the bump happened in. */
    channelId: varchar('channel_id', { length: 20 }),
    roleId: varchar('role_id', { length: 20 }),
    thankMessage: text('thank_message').notNull().default('Thanks for bumping, {user}! I will remind everyone in 2 hours.'),
    remindMessage: text('remind_message').notNull().default('The server can be bumped again! Use </bump:947088344167366698>.'),
    nextBumpAt: timestamp('next_bump_at', { withTimezone: true }),
    reminded: boolean('reminded').notNull().default(true),
    lastBumperId: varchar('last_bumper_id', { length: 20 }),
    bumps: integer('bumps').notNull().default(0),
});
/* ============================================================ confessions */
export const confessionConfigs = pgTable('confession_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey().references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    channelId: varchar('channel_id', { length: 20 }),
    /** Private staff log of who sent each confession, for safety. */
    logChannelId: varchar('log_channel_id', { length: 20 }),
    nextNumber: integer('next_number').notNull().default(1),
    bannedUserIds: jsonb('banned_user_ids').$type().notNull().default(sql `'[]'::jsonb`),
});
/* =============================================================== antiraid */
export const antiraidConfigs = pgTable('antiraid_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey().references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** This many joins inside joinSeconds counts as a raid. */
    joinThreshold: smallint('join_threshold').notNull().default(10),
    joinSeconds: smallint('join_seconds').notNull().default(10),
    /** kick | ban | timeout, used on raiders and on filtered joins */
    action: varchar('action', { length: 12 }).notNull().default('kick'),
    /** Remove accounts younger than this many days on join. 0 = off. */
    minAccountAgeDays: smallint('min_account_age_days').notNull().default(0),
    /** Remove accounts with no profile picture on join. */
    noAvatar: boolean('no_avatar').notNull().default(false),
    /** During a raid, every join gets the action until it calms down. */
    lockdown: boolean('lockdown').notNull().default(true),
    raidMinutes: smallint('raid_minutes').notNull().default(10),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    raidUntil: timestamp('raid_until', { withTimezone: true }),
    caught: integer('caught').notNull().default(0),
});
/* ========================================================== booster roles */
export const boosterRoleConfigs = pgTable('booster_role_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey().references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    /** New booster roles are placed just above this role. */
    baseRoleId: varchar('base_role_id', { length: 20 }),
});
/* boosterRoles (the per-member roles) is defined further up, from the first migration. */
/* ======================================================= forced nicknames */
export const forcedNicknames = pgTable('forced_nicknames', {
    guildId: varchar('guild_id', { length: 20 }).notNull().references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    nickname: varchar('nickname', { length: 32 }).notNull(),
    setBy: varchar('set_by', { length: 20 }),
}, (t) => ({ pk: primaryKey({ columns: [t.guildId, t.userId] }) }));
/* ================================================================ premium */
/**
 * One row per purchase or grant. A user is premium while any row is active and
 * not past its period end (null = forever: lifetime and permanent grants).
 */
export const premiumSubscriptions = pgTable('premium_subscriptions', {
    id: serial('id').primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** monthly | lifetime | granted */
    plan: varchar('plan', { length: 12 }).notNull(),
    /** active | past_due | canceled | revoked */
    status: varchar('status', { length: 16 }).notNull().default('active'),
    /** How many servers this purchase can switch premium on for. */
    slots: smallint('slots').notNull().default(1),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    stripeCustomerId: varchar('stripe_customer_id', { length: 64 }),
    stripeSubscriptionId: varchar('stripe_subscription_id', { length: 64 }),
    stripeSessionId: varchar('stripe_session_id', { length: 96 }),
    grantedBy: varchar('granted_by', { length: 20 }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    userIdx: index('premium_subscriptions_user_idx').on(t.userId),
    sessionIdx: uniqueIndex('premium_subscriptions_session_idx').on(t.stripeSessionId),
    subIdx: uniqueIndex('premium_subscriptions_sub_idx').on(t.stripeSubscriptionId),
}));
/**
 * Servers with premium switched on: by a premium user (uses one of their
 * slots) or granted directly by a bounty admin (grantedBy, optional expiry).
 */
export const premiumGuilds = pgTable('premium_guilds', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey(),
    userId: varchar('user_id', { length: 20 }),
    grantedBy: varchar('granted_by', { length: 20 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    userIdx: index('premium_guilds_user_idx').on(t.userId),
}));
/**
 * Premium gifts: Premium bought (a gift payment link) or won (a bounty giveaway, an admin) to give away.
 * One row per gift of one month or one year; `ref` makes each purchase or prize land once.
 */
export const premiumGifts = pgTable('premium_gifts', {
    id: serial('id').primaryKey(),
    ownerId: varchar('owner_id', { length: 20 }).notNull(),
    /** monthly | yearly */
    plan: varchar('plan', { length: 12 }).notNull(),
    /** ready | given | revoked */
    status: varchar('status', { length: 12 }).notNull().default('ready'),
    /** purchase | giveaway | admin */
    source: varchar('source', { length: 16 }).notNull(),
    ref: varchar('ref', { length: 120 }),
    stripePaymentIntent: varchar('stripe_payment_intent', { length: 64 }),
    givenBy: varchar('given_by', { length: 20 }),
    redeemedBy: varchar('redeemed_by', { length: 20 }),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
    /** The premium_subscriptions row giving it made, so a refund can end it. */
    subscriptionId: integer('subscription_id'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    ownerIdx: index('premium_gifts_owner_idx').on(t.ownerId),
    refIdx: uniqueIndex('premium_gifts_ref_idx').on(t.ref),
    piIdx: index('premium_gifts_pi_idx').on(t.stripePaymentIntent),
}));
/* ======================================================== autoresponders */
/** "When someone says X, reply Y." */
export const autoresponders = pgTable('autoresponders', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    /** Lower case. */
    trigger: varchar('trigger', { length: 100 }).notNull(),
    /** exact | contains | starts */
    match: varchar('match', { length: 12 }).notNull().default('contains'),
    response: text('response').notNull(),
    /** Optional Components V2 card, used in place of response. */
    layout: jsonb('layout').$type(),
    cooldownSeconds: smallint('cooldown_seconds').notNull().default(5),
    uses: integer('uses').notNull().default(0),
    createdBy: varchar('created_by', { length: 20 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildTriggerIdx: uniqueIndex('autoresponders_guild_trigger_idx').on(t.guildId, t.trigger),
}));
/* ============================================================== counting */
export const countingConfigs = pgTable('counting_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    /** The number the next message must be. */
    current: integer('current').notNull().default(0),
    /** Who posted the last number, so one person cannot count twice in a row. */
    lastUserId: varchar('last_user_id', { length: 20 }),
    /** Best run this server has ever managed. */
    record: integer('record').notNull().default(0),
    recordHolderId: varchar('record_holder_id', { length: 20 }),
    /** Reset to zero when someone gets it wrong. Off keeps the count. */
    resetOnFail: boolean('reset_on_fail').notNull().default(true),
    /** Require alternating people. */
    alternate: boolean('alternate').notNull().default(true),
    enabled: boolean('enabled').notNull().default(true),
});
/** Per-member counting tallies, for the leaderboard. */
export const countingUsers = pgTable('counting_users', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    counted: integer('counted').notNull().default(0),
    ruined: integer('ruined').notNull().default(0),
    highest: integer('highest').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
    topIdx: index('counting_top_idx').on(t.guildId, t.counted),
}));
/* =============================================================== backups */
/**
 * A snapshot of a server's structure. Stored as JSON because the shape is
 * only ever read back whole, and a normalised schema for something restored
 * once in a blue moon would be ceremony for nothing.
 */
export const serverBackups = pgTable('server_backups', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    /** Short code people actually type, unique per guild. */
    code: varchar('code', { length: 12 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    /** Roles, channels, categories and their overwrites. */
    payload: jsonb('payload').$type().notNull(),
    channelCount: smallint('channel_count').notNull().default(0),
    roleCount: smallint('role_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('server_backups_guild_idx').on(t.guildId),
    codeIdx: uniqueIndex('server_backups_code_idx').on(t.guildId, t.code),
}));
/* =============================================================== activity */
/**
 * Per-day counters rather than a row per event.
 *
 * A busy server produces hundreds of thousands of messages a week; storing
 * one row each would be unusable within a month. Aggregating by day keeps a
 * year of history in a few thousand rows and makes every chart a single
 * grouped query.
 */
export const activityMessages = pgTable('activity_messages', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    day: date('day').notNull(),
    count: integer('count').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.channelId, t.userId, t.day] }),
    guildDayIdx: index('activity_messages_guild_day_idx').on(t.guildId, t.day),
    // One person across every server, for their recap on the website (drizzle/0068_story_indexes.sql).
    userIdx: index('activity_messages_user_idx').on(t.userId),
}));
export const activityReactions = pgTable('activity_reactions', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    day: date('day').notNull(),
    count: integer('count').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId, t.day] }),
    guildDayIdx: index('activity_reactions_guild_day_idx').on(t.guildId, t.day),
}));
export const activityVoice = pgTable('activity_voice', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    day: date('day').notNull(),
    seconds: integer('seconds').notNull().default(0),
    /** The longest single stretch in voice that day, in seconds (since 0059; 0 for days before it). */
    longest: integer('longest').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId, t.day] }),
    guildDayIdx: index('activity_voice_guild_day_idx').on(t.guildId, t.day),
    userIdx: index('activity_voice_user_idx').on(t.userId),
}));
/** Messages per server, day and hour of the day (UTC), for the busiest and quietest hour on the stats boards. */
export const activityHours = pgTable('activity_hours', {
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    day: date('day').notNull(),
    hour: smallint('hour').notNull(),
    count: integer('count').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.day, t.hour] }),
}));
/** Voice time per channel and day (the people table above has no channel), for the top voice channels. */
export const activityVoiceChannels = pgTable('activity_voice_channels', {
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    day: date('day').notNull(),
    seconds: integer('seconds').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.channelId, t.day] }),
    guildDayIdx: index('activity_voice_channels_guild_day_idx').on(t.guildId, t.day),
}));
/** Joins and leaves, kept as events so growth can be charted either way. */
export const activityMembers = pgTable('activity_members', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** join | leave */
    eventType: varchar('event_type', { length: 8 }).notNull(),
    day: date('day').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildDayIdx: index('activity_members_guild_day_idx').on(t.guildId, t.day),
}));
/* ============================================================== hardbans */
/** Bans that stick: reversed if lifted, re-applied on rejoin. Only unhardban clears one. */
export const hardBans = pgTable('hard_bans', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    moderatorId: varchar('moderator_id', { length: 20 }).notNull(),
    reason: text('reason'),
    /** A `myban`: only `moderatorId` can lift it (not other admins, not unhardban). */
    personal: boolean('personal').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
}));
/** The roles someone had when they were banned or left, for `role restore` (modules/moderation/rolerestore.js). */
export const savedRoles = pgTable('saved_roles', {
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    roleIds: jsonb('role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    /** 'ban' when bounty banned them, otherwise 'left' (a leave, a kick, or a ban by someone else). */
    why: varchar('why', { length: 8 }).notNull().default('left'),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
}));
/* ============================================================== timed channel access */
/** `access … <duration>`: what was granted, what the overwrite said before, and when to put it back. */
export const channelAccessGrants = pgTable('channel_access_grants', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    targetId: varchar('target_id', { length: 20 }).notNull(),
    targetType: varchar('target_type', { length: 8 }).notNull(),
    grantedBy: varchar('granted_by', { length: 20 }).notNull(),
    before: jsonb('before').notNull().default({}),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    dueIdx: index('channel_access_grants_due').on(t.expiresAt),
}));
/* ============================================================== dropdown role menus */
export const dropdownRoleMenus = pgTable('dropdown_role_menus', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    messageId: varchar('message_id', { length: 20 }),
    title: varchar('title', { length: 100 }).notNull(),
    roles: jsonb('roles').notNull().default([]),
    maxPicks: integer('max_picks').notNull().default(25),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('dropdown_role_menus_guild').on(t.guildId),
}));
/* ============================================================== sports alerts */
export const sportsFollows = pgTable('sports_follows', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    league: varchar('league', { length: 24 }).notNull(),
    teamId: varchar('team_id', { length: 16 }),
    teamName: varchar('team_name', { length: 80 }),
    alerts: jsonb('alerts').notNull().default(['score', 'upset', 'final']),
    roleId: varchar('role_id', { length: 20 }),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    uniq: uniqueIndex('sports_follows_unique').on(t.guildId, t.channelId, t.league, t.teamId),
}));
/* ============================================================== reminders */
/** One row per pending reminder; deleted once sent or cancelled. No guild FK: reminders work in DMs too. */
export const reminders = pgTable('reminders', {
    id: serial('id').primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    guildId: varchar('guild_id', { length: 20 }),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    text: text('text').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    userIdx: index('reminders_user_idx').on(t.userId, t.dueAt),
    dueIdx: index('reminders_due_idx').on(t.dueAt),
}));
/* ======================================================= quote and giveaway settings */
/** A saved look for the quote card; the `active` one is what `/quote` draws with. */
export const quotePresets = pgTable('quote_presets', {
    id: serial('id').primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    name: varchar('name', { length: 32 }).notNull(),
    config: jsonb('config').$type().notNull().default(sql `'{}'::jsonb`),
    active: boolean('active').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    userNameIdx: uniqueIndex('quote_presets_user_name_idx').on(t.userId, t.name),
}));
/** One row per server: what `/giveaway config` edits. */
/**
 * What each winner sent in a giveaway's winner form (modules/giveaways/design.js): one row per winner,
 * replaced when they send it again. `answers` is [{ label, answer }] in the form's order.
 */
export const giveawayClaims = pgTable('giveaway_claims', {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    giveawayId: integer('giveaway_id').notNull().references(() => giveaways.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    answers: jsonb('answers').$type().notNull().default(sql `'[]'::jsonb`),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    one: uniqueIndex('giveaway_claims_one_idx').on(t.giveawayId, t.userId),
}));
/**
 * A person's own AI key (`/ai key`), so `/ai ask` and `/ai build` answer with their model on their account.
 * `key_enc` is AES-256-GCM (core/byok.js); the key itself is never stored or logged in the clear. `key_tail`
 * is its last four characters, to tell keys apart. `models` is what the provider listed for the key.
 */
export const aiUserKeys = pgTable('ai_user_keys', {
    userId: varchar('user_id', { length: 20 }).primaryKey(),
    provider: varchar('provider', { length: 20 }).notNull(),
    keyEnc: text('key_enc').notNull(),
    keyTail: varchar('key_tail', { length: 8 }).notNull(),
    model: varchar('model', { length: 160 }).notNull(),
    models: jsonb('models').$type().notNull().default(sql `'[]'::jsonb`),
    useOwn: boolean('use_own').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/**
 * AI characters (`/ai character`): a named personality a server's staff set up, which answers in the channels
 * they pick, under its own name and picture. `channels` maps a channel's ID to the ID of the webhook bounty
 * made for the character there (never the webhook's token: Discord hands that to bounty when it asks).
 * `avatar` is the picture as base64, already cut to 256×256, so it outlives the link it came from.
 */
export const aiCharacters = pgTable('ai_characters', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    name: varchar('name', { length: 32 }).notNull(),
    /** The name in lower case: one character per name in a server. */
    nameKey: varchar('name_key', { length: 32 }).notNull(),
    persona: text('persona').notNull(),
    avatar: text('avatar'),
    avatarType: varchar('avatar_type', { length: 16 }),
    channels: jsonb('channels').$type().notNull().default(sql `'{}'::jsonb`),
    /** 'named': answers when someone says its name or replies to it. 'all': every message in its channels. */
    mode: varchar('mode', { length: 8 }).notNull().default('named'),
    enabled: boolean('enabled').notNull().default(true),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    byName: uniqueIndex('ai_characters_guild_name').on(t.guildId, t.nameKey),
}));
export const giveawaySettings = pgTable('giveaway_settings', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey(),
    config: jsonb('config').$type().notNull().default(sql `'{}'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/** One row per person: the models they picked in `/ai models`. Null means "use the bot's default". */
export const aiModelPrefs = pgTable('ai_model_prefs', {
    userId: varchar('user_id', { length: 20 }).primaryKey(),
    model: varchar('model', { length: 100 }),
    imageModel: varchar('image_model', { length: 100 }),
    /** `/ai config`: answer length, tone, language and the person's own standing instructions. Null means the default. */
    style: varchar('style', { length: 16 }),
    tone: varchar('tone', { length: 16 }),
    language: varchar('language', { length: 24 }),
    instructions: text('instructions'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ================================================================ personal */
/** `/settings usage`: how many commands a person has run, all time. */
export const usageTotals = pgTable('usage_totals', {
    userId: varchar('user_id', { length: 20 }).primaryKey(),
    commands: integer('commands').notNull().default(0),
    firstUsedAt: timestamp('first_used_at', { withTimezone: true }).notNull().defaultNow(),
});
/** Commands per person per day (UTC), for today, this month, the streak and the 7-day chart. */
export const usageDaily = pgTable('usage_daily', {
    userId: varchar('user_id', { length: 20 }).notNull(),
    day: date('day').notNull(),
    commands: integer('commands').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.userId, t.day] }),
}));
/** How often a person has run each command, for their most-used list. */
export const usageCommands = pgTable('usage_commands', {
    userId: varchar('user_id', { length: 20 }).notNull(),
    command: varchar('command', { length: 64 }).notNull(),
    uses: integer('uses').notNull().default(0),
}, (t) => ({
    pk: primaryKey({ columns: [t.userId, t.command] }),
}));
/** Messages a person saved with the right-click "Save Message" (a copy of the text, so it survives deletion). */
export const savedMessages = pgTable('saved_messages', {
    id: serial('id').primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    messageUrl: text('message_url').notNull(),
    author: varchar('author', { length: 64 }).notNull(),
    content: text('content').notNull().default(''),
    attachment: text('attachment'),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    userUrlIdx: uniqueIndex('saved_messages_user_url_idx').on(t.userId, t.messageUrl),
}));
/** A person's own to-do list. */
export const todos = pgTable('todos', {
    id: serial('id').primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    task: text('task').notNull(),
    done: boolean('done').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    userIdx: index('todos_user_idx').on(t.userId, t.done, t.id),
}));
/** A server's saved text, posted when someone types `,<name>` or `,tag <name>`. */
export const tags = pgTable('tags', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    name: varchar('name', { length: 32 }).notNull(),
    content: text('content').notNull(),
    ownerId: varchar('owner_id', { length: 20 }).notNull(),
    uses: integer('uses').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildNameIdx: uniqueIndex('tags_guild_name_idx').on(t.guildId, t.name),
}));
/** A posted card with a button (or a dropdown) per role. `roles` is [{ roleId, emoji }]. */
export const roleMenus = pgTable('role_menus', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    messageId: varchar('message_id', { length: 20 }),
    title: varchar('title', { length: 100 }).notNull(),
    description: varchar('description', { length: 1000 }),
    style: varchar('style', { length: 10 }).notNull().default('buttons'),
    single: boolean('single').notNull().default(false),
    roles: jsonb('roles').$type().notNull().default(sql `'[]'::jsonb`),
    createdBy: varchar('created_by', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('role_menus_guild_idx').on(t.guildId),
}));
/** Vanity roles: who puts the server's vanity in their status gets `roleId`. One row per server. */
export const vanityConfigs = pgTable('vanity_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey(),
    enabled: boolean('enabled').notNull().default(true),
    text: varchar('text', { length: 100 }).notNull(),
    roleId: varchar('role_id', { length: 20 }),
    channelId: varchar('channel_id', { length: 20 }),
    message: text('message'),
    leaveMessage: text('leave_message'),
    dm: boolean('dm').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/* ------------------------------------------------------------- helper */
/**
 * The support/suggestions helper (`,helper`, developers only). One config row per
 * server, one state row per forum post it looks after, one vote row per person per
 * suggestion.
 */
export const helperConfigs = pgTable('helper_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey(),
    config: jsonb('config').notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const helperThreads = pgTable('helper_threads', {
    threadId: varchar('thread_id', { length: 20 }).primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    kind: varchar('kind', { length: 16 }).notNull().default('support'),
    mode: varchar('mode', { length: 8 }).notNull().default('bot'),
    turns: integer('turns').notNull().default(0),
    broken: integer('broken').notNull().default(0),
    solved: boolean('solved').notNull().default(false),
    claimedBy: varchar('claimed_by', { length: 20 }),
    uid: integer('uid'),
    status: varchar('status', { length: 24 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    guildIdx: index('helper_threads_guild_idx').on(t.guildId),
}));
export const helperVotes = pgTable('helper_votes', {
    threadId: varchar('thread_id', { length: 20 }).notNull(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    vote: smallint('vote').notNull(),
}, (t) => ({
    pk: primaryKey({ columns: [t.threadId, t.userId] }),
}));
/* ------------------------------------------------------------- auto-post feeds */
/**
 * Channels bounty posts into on its own: `/pfps channel` and `/banners channel` (kind 'pfp' / 'banner',
 * category 'girl', 'boy', 'anime'…) and `/username drop` (kind 'drops', category 'usernames',
 * 'vanities' or 'both'). One row per server, kind and category.
 */
export const autopostFeeds = pgTable('autopost_feeds', {
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    kind: varchar('kind', { length: 16 }).notNull(),
    category: varchar('category', { length: 24 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    intervalMinutes: integer('interval_minutes').notNull().default(2),
    createdBy: varchar('created_by', { length: 20 }),
    lastPostAt: timestamp('last_post_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.kind, t.category] }),
    kindIdx: index('autopost_feeds_kind_idx').on(t.kind),
}));
/** The dashboard assistant: credits a person has used in `period` (a UTC month, 2026-11). */
export const assistantCredits = pgTable('assistant_credits', {
    userId: varchar('user_id', { length: 20 }).primaryKey(),
    period: varchar('period', { length: 7 }).notNull(),
    used: integer('used').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/**
 * Staff applications (modules/applications). A server's forms, each with its questions and how it
 * is filled in, and every application made with them.
 */
export const applicationForms = pgTable('application_forms', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    /** What people type: `,apply staff`. Lowercase letters, numbers and dashes. */
    name: varchar('name', { length: 32 }).notNull(),
    title: varchar('title', { length: 80 }).notNull(),
    description: varchar('description', { length: 1000 }),
    /** 'form' (Discord's pop-up form) | 'dm' (bounty asks in DMs) | 'ticket' (a private channel). */
    mode: varchar('mode', { length: 10 }).notNull().default('form'),
    /** [{ text, optional }], 1 to 25 of them. */
    questions: jsonb('questions').$type().notNull().default(sql `'[]'::jsonb`),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    reviewerRoleIds: jsonb('reviewer_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    acceptRoleIds: jsonb('accept_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    requiredRoleId: varchar('required_role_id', { length: 20 }),
    ticketCategoryId: varchar('ticket_category_id', { length: 20 }),
    open: boolean('open').notNull().default(true),
    dmResult: boolean('dm_result').notNull().default(true),
    pingReviewers: boolean('ping_reviewers').notNull().default(true),
    cooldownHours: integer('cooldown_hours').notNull().default(24),
    minAccountDays: integer('min_account_days').notNull().default(0),
    minMemberDays: integer('min_member_days').notNull().default(0),
    questionMinutes: integer('question_minutes').notNull().default(10),
    createdBy: varchar('created_by', { length: 20 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    nameIdx: uniqueIndex('application_forms_guild_name_idx').on(t.guildId, t.name),
}));
export const applications = pgTable('applications', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    formId: integer('form_id').notNull()
        .references(() => applicationForms.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** 'in_progress' | 'pending' | 'accepted' | 'denied' | 'cancelled' | 'expired'. */
    status: varchar('status', { length: 12 }).notNull().default('in_progress'),
    mode: varchar('mode', { length: 10 }).notNull(),
    /** The next question to ask (DMs and tickets) or the next page (forms). */
    step: integer('step').notNull().default(0),
    /** [{ q, a }] in question order, the question as it was asked. */
    answers: jsonb('answers').$type().notNull().default(sql `'[]'::jsonb`),
    ticketChannelId: varchar('ticket_channel_id', { length: 20 }),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    logMessageId: varchar('log_message_id', { length: 20 }),
    reviewerId: varchar('reviewer_id', { length: 20 }),
    reason: varchar('reason', { length: 1000 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
}, (t) => ({
    userIdx: index('applications_user_idx').on(t.guildId, t.userId),
    formIdx: index('applications_form_idx').on(t.formId, t.status),
    statusIdx: index('applications_status_idx').on(t.status, t.lastActivityAt),
    ticketIdx: index('applications_ticket_idx').on(t.ticketChannelId),
}));
/** Songs a person saved with the player's like button (,music liked). One row per person and song link. */
export const musicLikes = pgTable('music_likes', {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    /** The link the song was played from; loading it again plays the same song. */
    uri: text('uri').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    artist: varchar('artist', { length: 200 }).notNull(),
    /** The album cover (or the source's picture), for the list. */
    artwork: text('artwork'),
    lengthMs: integer('length_ms'),
    explicit: boolean('explicit').notNull().default(false),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    userUriIdx: uniqueIndex('music_likes_user_uri_idx').on(t.userId, t.uri),
    userAddedIdx: index('music_likes_user_added_idx').on(t.userId, t.addedAt),
}));
//# sourceMappingURL=schema.js.map

/** One-off copies between databases (db/mergeold.js), so each runs once. */
export const dbMerges = pgTable('db_merges', {
    name: text('name').primaryKey(),
    doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
    report: jsonb('report'),
});
/** The swear jar: swears per member per server (modules/fun/commands/swearjar.js). */
export const swearCounts = pgTable('swear_counts', {
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    userId: varchar('user_id', { length: 20 }).notNull(),
    count: integer('count').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    pk: primaryKey({ columns: [t.guildId, t.userId] }),
    rankIdx: index('swear_counts_rank_idx').on(t.guildId, t.count),
}));

/* ============================================================= shops (0065) */
export const shopSettings = pgTable('shop_settings', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey(),
    title: varchar('title', { length: 100 }).notNull().default('Shop'),
    description: text('description'),
    queueChannelId: varchar('queue_channel_id', { length: 20 }),
    staffRoleId: varchar('staff_role_id', { length: 20 }),
    ticketPanelId: integer('ticket_panel_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const shopItems = pgTable('shop_items', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    price: varchar('price', { length: 60 }).notNull(),
    tagline: varchar('tagline', { length: 120 }),
    includes: jsonb('includes').$type().notNull().default(sql `'[]'::jsonb`),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ guildIdx: index('shop_items_guild_idx').on(t.guildId, t.position) }));
export const shopOrders = pgTable('shop_orders', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    number: integer('number').notNull(),
    itemName: varchar('item_name', { length: 80 }).notNull(),
    customerId: varchar('customer_id', { length: 20 }).notNull(),
    quantity: varchar('quantity', { length: 60 }).notNull().default('1'),
    paid: boolean('paid').notNull().default(false),
    fastpass: boolean('fastpass').notNull().default(false),
    note: text('note'),
    status: varchar('status', { length: 16 }).notNull().default('new'),
    channelId: varchar('channel_id', { length: 20 }),
    messageId: varchar('message_id', { length: 20 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ guildIdx: index('shop_orders_guild_idx').on(t.guildId, t.status) }));

/* Who has opened the website's recap (modules/dashboard/story.js, migration 0069): one row per person, a Discord ID or a browser's random id. */
export const recapOpens = pgTable('recap_opens', {
    viewer: varchar('viewer', { length: 20 }).primaryKey(),
    opens: integer('opens').notNull().default(1),
    firstAt: timestamp('first_at', { withTimezone: true }).notNull().defaultNow(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
});

/* Roblox verification (modules/roverify, migration 0066). */
export const robloxLinks = pgTable('roblox_links', {
    discordId: varchar('discord_id', { length: 20 }).notNull(),
    robloxId: varchar('roblox_id', { length: 20 }).notNull(),
    robloxName: varchar('roblox_name', { length: 40 }).notNull(),
    displayName: varchar('display_name', { length: 60 }),
    isDefault: boolean('is_default').notNull().default(false),
    method: varchar('method', { length: 10 }).notNull().default('oauth'),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ name: 'roblox_links_pk', columns: [t.discordId, t.robloxId] }), robloxIdx: index('roblox_links_roblox_idx').on(t.robloxId) }));
export const robloxServerLinks = pgTable('roblox_server_links', {
    guildId: varchar('guild_id', { length: 20 }).notNull(),
    discordId: varchar('discord_id', { length: 20 }).notNull(),
    robloxId: varchar('roblox_id', { length: 20 }).notNull(),
}, (t) => ({ pk: primaryKey({ name: 'roblox_server_links_pk', columns: [t.guildId, t.discordId] }) }));
export const robloxSettings = pgTable('roblox_settings', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey(),
    verifiedRoleId: varchar('verified_role_id', { length: 20 }),
    unverifiedRoleId: varchar('unverified_role_id', { length: 20 }),
    nickname: varchar('nickname', { length: 100 }).notNull().default('{roblox-username}'),
    autoUpdate: boolean('auto_update').notNull().default(true),
    bypassRoleIds: jsonb('bypass_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    binds: jsonb('binds').$type().notNull().default(sql `'[]'::jsonb`),
    denylists: jsonb('denylists').$type().notNull().default(sql `'[]'::jsonb`),
    denyAction: varchar('deny_action', { length: 8 }).notNull().default('none'),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    /** The verify panel (roverify/panel.js): { title, text, color, image, helpUrl, channelId, messageId }. */
    panel: jsonb('panel').$type().notNull().default(sql `'{}'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ModMail (modules/tickets/modmail.js, migration 0070): members DM rival and a private staff channel opens. */
export const modmailConfigs = pgTable('modmail_configs', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** Where new threads open. */
    categoryId: varchar('category_id', { length: 20 }),
    staffRoleIds: jsonb('staff_role_ids').$type().notNull().default(sql `'[]'::jsonb`),
    logChannelId: varchar('log_channel_id', { length: 20 }),
    /** Replies show "Staff" instead of the person's name. */
    anonymous: boolean('anonymous').notNull().default(false),
    /** Staff's plain messages in a thread go to the member. Off: only `modmail reply` does. Lines starting // never go. */
    relayPlain: boolean('relay_plain').notNull().default(true),
    pingStaff: boolean('ping_staff').notNull().default(true),
    greeting: text('greeting'),
    closing: text('closing'),
    /** Supports {user}, {number}. */
    channelName: varchar('channel_name', { length: 64 }).notNull().default('{user}'),
    minAccountAgeDays: integer('min_account_age_days').notNull().default(0),
    minMemberDays: integer('min_member_days').notNull().default(0),
    /** Saved replies: { name: text }. */
    snippets: jsonb('snippets').$type().notNull().default(sql `'{}'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const modmailThreads = pgTable('modmail_threads', {
    id: serial('id').primaryKey(),
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    channelId: varchar('channel_id', { length: 20 }).notNull(),
    number: integer('number').notNull(),
    /** open | closed */
    status: varchar('status', { length: 10 }).notNull().default('open'),
    /** Set when staff started it with `modmail contact`. */
    openedBy: varchar('opened_by', { length: 20 }),
    claimedBy: varchar('claimed_by', { length: 20 }),
    /** Staff pinged on each new message from the member. */
    subscribers: jsonb('subscribers').$type().notNull().default(sql `'[]'::jsonb`),
    /** The last reply sent: { dmId, channelMessageId, by }, for `modmail edit` and `modmail delete`. */
    lastReply: jsonb('last_reply').$type(),
    messageCount: integer('message_count').notNull().default(0),
    /** A timed close (`modmail close in 2h`): cancelled when the member writes again. */
    closeAt: timestamp('close_at', { withTimezone: true }),
    closePlan: jsonb('close_plan').$type(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: varchar('closed_by', { length: 20 }),
    closeReason: text('close_reason'),
    transcriptToken: varchar('transcript_token', { length: 40 }),
}, (t) => ({
    userIdx: index('modmail_threads_user_idx').on(t.userId, t.status),
    channelIdx: index('modmail_threads_channel_idx').on(t.channelId),
    guildIdx: index('modmail_threads_guild_idx').on(t.guildId, t.userId),
}));
export const modmailBlocks = pgTable('modmail_blocks', {
    guildId: varchar('guild_id', { length: 20 }).notNull()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    userId: varchar('user_id', { length: 20 }).notNull(),
    reason: text('reason'),
    blockedBy: varchar('blocked_by', { length: 20 }),
    /** Null: until unblocked. */
    until: timestamp('until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ name: 'modmail_blocks_pk', columns: [t.guildId, t.userId] }) }));

/* Leaderboard boards (leveling/commands/boards.js, migration 0073): pictures of the top members kept in one channel. */
export const boardChannels = pgTable('board_channels', {
    guildId: varchar('guild_id', { length: 20 }).primaryKey()
        .references(() => guilds.id, { onDelete: 'cascade' }),
    channelId: varchar('channel_id', { length: 20 }),
    enabled: boolean('enabled').notNull().default(true),
    /** Which boards: xp, messages, voice, weekly_messages, weekly_voice. */
    kinds: jsonb('kinds').$type().notNull().default(sql `'["xp","messages","voice"]'::jsonb`),
    /** { kind: messageId } for the posted pictures, edited in place. */
    messages: jsonb('messages').$type().notNull().default(sql `'{}'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
