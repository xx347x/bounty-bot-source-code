# Update notes (2026-12-03h): more of "My server"

No migration. No changelog entry (dashboard only).

hesis (20:33): build the rest of Discord's server screens in "My server".

- **dashboard/channelview.js**: `searchChannel` (Discord's channel search tabs: Messages, Media, Links and Files from the newest 200 messages, Pins, Threads; same read rules as the messages), `voiceNow` (who is in each voice channel the person can see, with mute, deafen, stream and camera), `lastMessages` (the newest message ID of each text channel the person can see, for unread marks the site keeps in the browser), `boostersOf` (boosting members from the member cache, newest first, with the count and level).
- **dashboard/server.js**: routes `channels/:id/search`, `voice`, `channels/last`, `boosters`.

# Update notes (2026-12-03g): the dashboard knows the new features

No migration. No changelog entry of its own (it goes with the site's redesign).

hesis (19:35): "update the dashboard to include all our new features".

- **dashboard/server.js**: two new modules for the generic GET/PUT `modules/<name>` route: `swearjar` (guilds.swear_jar) and `shop` (shop_settings: title, description, queue channel, staff role). New routes: `shop/items` (GET list with the limit, POST add with the same limits as `shop add`), `shop/items/:id` (DELETE), `shop/orders` (GET the newest 30), `swearjar/top` (GET the top 10 with names and pictures), `access` (GET the dashboard roles and whether you are the owner; PUT, owner only, up to 10 real roles, the same as `customise dashboard`).
- **utility/commands/shop.js**: exports `itemsOf`, `splitList` and `MAX_ITEMS` for the dashboard.
- **dashboard/assistant.js**: labels for the two new modules, so the assistant can name them.

# Update notes (2026-12-03f): `lookup <length>`, free usernames

No migration. Changelog #105 (quiet).

hesis (19:21), with a screenshot of another bot's "dropped usernames (4 chars)": "add the lookup cmd shown".

- **lookups/droplookup.js** (new): `recordDrop(name)` keeps every free username the drop scanner finds in a Redis sorted set per length (`bounty:drops:log:u:<len>`, scored by when it was found, 30 days, at most 5,000 per length). `lookup usernames <length>` (aliases drops, dropped, names, free) shows them newest first, ten a page with ‹ / › buttons (namespace `droplook`, only the person who ran it can turn pages), each with Discord timestamps of when it was found. The card says a name was free when bounty checked and may have been taken since.
- **lookups/commands/bounty-lookup.js**: the `lookup` root now has an `execute`: `lookup 4` (a number first) runs the list; anything else lists the platforms as before.
- **autopost/engine.js**: the username scanner runs whether or not any server has a drops channel (`usernames: true`), so the list keeps filling, and only queues names for posting when a server has a channel for them. It still paces itself on Discord's rate limits (it was waiting on a 429 earlier today), so the list fills slowly.
- **index.js**: `registerDropLookup(client)`.

# Update notes (2026-12-03e): unlimited AI and no assistant credits

No migration. Changelog #104 (quiet).

hesis (08:11): "remove the credits from the assistant, we have a maximum usage API key, so just make it infinite", then (08:12) "can we have unlimited responses on AI commands too".

- **dashboard/assistant.js**: `UNLIMITED = true`. COST is all zero, `planOf` gives everyone the top plan (no 10-second wait, nothing locked), and `creditsOf` returns `{ unlimited: true, left: 1e9 }` without reading the table. Set UNLIMITED to false to bring credits back; the credit code is untouched.
- **ai/shared.js**: `AI_UNLIMITED = true`. `useQuota` and `quotaLeft` treat everyone like a bounty admin, so `/ai ask`, images and the other `/ai` commands have no daily limit, and `/ai limits` / `/ai config` show Unlimited. The per-minute command cooldowns stay as a spam guard.
- **ai/characters.js**: character replies skip the per-person and per-server daily allowance while AI_UNLIMITED is on; the card says "unlimited replies".

# Update notes (2026-12-03d): pick the AI model in the dashboard's assistant

No migration. No changelog entry (dashboard only).

hesis (02:57): "use the best AI model from bounty's AI, or just use all of them and add a model select, clean, with logos, in the assistant tab in the dashboard".

- **dashboard/assistant.js**: `about()` (GET guilds/:id/assistant) now sends `models`: every chat model the bot's AI key can call, grouped by company (`assistantModels()`, from core/aimodels.js `menuCompanies()`, the same list `/ai models` shows), with tidy names ("Claude Sonnet 5.5", "GPT-6.1 Sol"). `ask()` takes `model` from the page and uses it only if `findModel` says it is an available chat model; anything else is Auto (the usual chain). A picked model that doesn't answer falls back to the chain by itself (core/ai.js chat). Answers carry `usedModel` / `usedName`, the model that really answered, shown under the reply on the dashboard.

# Update notes (2026-12-03c): shops, order queues and ticket buttons on embeds

Migration 0065 (shop_settings, shop_items, shop_orders). Changelog #103 (announced).

hesis (02:29), passing on what people asked for with screenshots of a server's "bot bundles" price list and its "queue" channel: ticket buttons on embeds, and a shop system with queues.

- **Ticket buttons on embeds** (utility/commands/embedbuilder.js): the "Buttons" row's modal takes a link as before, or `ticket` (the server's first panel), `ticket 3` (panel 3), `ticket Orders` (a panel titled Orders, or a topic called Orders). The button carries the panel's own Open id (`bounty:tkt:open:<panel>[:<topic>]`), so pressing it opens a ticket from that panel; buttons are read back off the preview like link buttons and saved with the embed. tickets/commands/ticket.js openTicket now refuses a panel from another server (a button could name any panel id).
- **Shops** (utility/commands/shop.js; `shop`, `store`; slash `/community shop …`): `shop add name | price | includes, …` (price is free text; bounty never takes payment), `shop remove`, `shop list`, `shop title heading | line`, `shop post #channel` (one card listing every item with "what does it include?" and a menu to order from; picking one asks how many and anything to add), `shop ticket <panel>` (an "Open a ticket" button under the shop).
- **Order queue**: `shop queue #channel`. Each order is a message: "new order! #N", customer, item, quantity, payment, fastpass, note, status, with buttons noted / working on / completed / mark paid for staff (Manage Server, Manage Messages, or `shop staff @role`). `shop order @customer item --quantity --paid --fastpass --note` adds one by hand; `shop orders` lists open ones, fastpass first.

# Update notes (2026-12-03b): second pass of the old database copy

No migration, no changelog entry.

The first copy ran at 02:19 (117 tables in 89 s; logs "old database copy: table done" per table). It skipped 210 rows of `guilds`, because ensureGuildRows (2026-11-30d) had already made blank default rows for those servers, and "new rows win" kept the blanks: their prefixes, colours and other server settings stayed on defaults. `fillDefaultsFromOld` (db/mergeold.js) runs once after the first copy (db_merges "old-neon-2026-11-30-fill"): for every table without counters or running numbers, where a row exists in both, each column the new row still has at its default takes the old value; a value changed since the switch stays. Counters and numbered rows are not touched, so nothing is added twice. Logs "old database fill: table done" and "old database fill finished".

# Update notes (2026-12-03a): swear jar, staff on the dashboard, help with the QR code, the old database copy

Migration 0064 (db_merges, swear_counts, guilds.dashboard_roles, guilds.swear_jar). Changelog #102 (quiet).

hesis (01:58): the dashboard for server admins, greed's "Swear jar leaderboard", the support QR code on help, and how to get the live stats back.

- **Dashboard access** (`customise dashboard add|remove|list|clear`, owner only, up to 10 roles): roles the owner lets into bounty's dashboard on top of Manage Server (Administrator already includes Manage Server, so admins were already let in; this is for staff roles without it). modules/dashboard/server.js: `mayUseDashboard` is the check in requireGuild, and GET /api/guilds for a site login also lists servers where one of the person's roles is let in, marked `staff: true`. The website asks for that list and lets those servers through its own checks.
- **Swear jar** (modules/fun/commands/swearjar.js; `swear`, `swearjar`, `jar`; slash `/community swear …`): counts swear words per member, quietly (no message, nothing deleted), up to 5 a message, with dodges like f*ck, sh1t and fuuuck. Written every 30 s in one upsert per person. `swear leaderboard` is a card like the screenshot: medals for the top three, then 04, 05…, "N swears", 10 a page, ‹ 1/2 › and a 🔍 that asks for a name and answers privately with their place. `swear count [@user]`, `swear toggle [on|off]` and `swear reset [@user]` (Manage Server). On by default.
- **Help**: plain `help` is still the one line of text, now with the support server's QR code attached as a picture (assets/brand/support-qr.png; it opens discord.gg/bountys). A sticker isn't possible: a bot can only send stickers that belong to the server it is sending in.
- **The old database copy** (db/mergeold.js): with OLD_DATABASE_URL in .env, a minute after start bounty copies the old Neon project into this one, once, table by table, each in one transaction marked in db_merges (a restart part-way never adds a counter twice). Counters add together (commands run, messages, reactions, voice, busy hours, XP and messages per member, coins); everything else keeps what is already here and only fills what is missing; rows with running numbers get numbers after the new ones, with every row pointing at them moved too. Rows that can't go in are skipped and counted. Logs "old database copy: table done" per table and "finished" at the end. The old project is only read.

# Update notes (2026-12-02e): Roblox generators skip Roblox's "unavailable" picture

No migration, no changelog entry.

hesis, with a screenshot of `/generate fake-roblox-profile` for the account "lol": the avatar and headshot were Roblox's grey "unavailable" placeholder. Roblox's thumbnails API answers with a state per user: "Completed", "Pending" while it is still drawing, or "Blocked"/"Error" with that placeholder as the picture. bounty used any imageUrl it got.

- `robloxThumbs(kind, ids, size)` in modules/fun/fakegen.js: keeps only Completed pictures and asks again for Pending ones (up to three more times, 1.5 s apart). Anything else is left out, so the card draws its own default (the person silhouette in the headshot, an empty stage for the body). Used by robloxAccounts (switcher, players, chat) and robloxProfile.
- Every renderer in core/fake*.js was drawn offline with sample input: all finish (the only failures were my sample input not matching three of them).

# Update notes (2026-12-02d): unlimited AI chat in servers

No migration. Changelog #101 (quiet).

hesis: "The /ai chat bot thing keeps cutting off or not responding, make sure it has infinite responses in a server and not just a limit."

- modules/ai/engine.js (the AI channel, mentions and replies to bounty's AI answers): no daily allowance any more. It used `useQuota` like /ai ask (40 a day by default, AI_DAILY_LIMIT), and after the first "you have used your N messages" bounty went quiet for that person for the rest of the hour, which read as not responding. /ai ask, images and the other /ai commands keep the daily allowance.
- A second message within the per-person gap used to be dropped silently. The gap is 2.5 s (was 4 s) and a message sent sooner now waits its turn; if several arrive, only the newest is answered.
- Room for an answer: 2,500 tokens in the AI channel, 3,000 for mentions (were 1,200 and 1,500). It is a ceiling, not a length: thinking models spend part of it before answering, which is what cut replies off. core/ai.js still asks the model to carry on when an answer is cut.
- The AI characters keep their own per-server daily allowance (characters.js), unchanged.

# Update notes (2026-12-02c): bounty's picture is the Santa cat

No migration, no changelog entry.

hesis: "the actual bounty pfp is the one with the Santa hat". `assets/brand/profile-avatar.png` is now the Santa cat with the camera (white sticker edge, centred on black, 1024 square). core/profileavatar.js sees the file changed on the next start and sets it on bounty's Discord profile once (Discord allows only a few changes an hour; a refusal is tried again on the next start).

# Update notes (2026-12-02b): restarts leave VoiceMaster alone

No migration, no changelog entry.

hesis: "Every update kinda screws up servers' voicemaster and things already set up, so fix that."

- `sweepOrphans` (modules/voicemaster/engine.js) ran the moment bounty was ready after a restart and trusted the cache. A temp channel in a server Discord hadn't sent yet looked missing, so its record (owner, lock, trusted people) was forgotten and its buttons stopped working; one whose voice list hadn't arrived looked empty and was deleted. Now it waits 45 seconds, skips servers that aren't available, asks Discord about a channel the cache doesn't have and forgets it only on "Unknown Channel" (10003), and deletes only channels that are empty in both the channel's member list and the server's voice states. It goes one channel every quarter second. Log line: "voicemaster channels tidied after a restart".
- Checked while looking: leaving or losing a server never deletes its rows (events/guildCreate.js), a VoiceMaster setup is only deleted by `voicemaster reset`, and a panel redraw for a new look edits the posted message in place with the server's own layout.
- Wispbyte's deploy of 1fa1814 (the new cats) hung on its node for 27 minutes and rolled back to a45a018; this push deploys main again with the cats.

# Update notes (2026-12-02a): the new cats

No migration, no changelog entry.

hesis sent three commissioned drawings of bounty's cat (Santa hat with a camera, half-body with a tie, arms out) to replace the earlier ones on the bot and the site, with the site going black and white.

- Cut out on see-through squares with a thin white edge so they show on Discord's dark theme: `assets/brand/cat-santa.png` (VoiceMaster panel thumbnail, attachment `bounty-cat-santa.png`, LOOK vmr2 → vmr3 so posted panels redraw once), `assets/brand/cat-wave.png` (beside the help menu intro) and `assets/botinfo-pfp.png` (the arms-out cat too). The wine and rope cats were removed.
- The site's half-body cat is the logo and the docs' thinking cat; see AGENTS.md there.

# Update notes (2026-12-01d): slash groups named by theme, never by letters

No migration. Changelog #100 (quiet).

hesis: "Fix the names of commands. Make them all individual if that is possible. If not at least don't put shi like a-j after fun… for all, not just what I mention."

- Every command as its own slash command is not possible: Discord allows 100 top-level slash commands and bounty is at 100 (2,300+ commands sit under them). So the groups get real names instead.
- SPLITS in core/slash.js: `/fun` is jokes, party, meters, fortune and names (was a-j, k-s, s-w); `/rate` is praise and roast (was a-s, s-w); `/roleplay` is love, fight, mood and do (was a-k, l-t, t-y); `generate-more` is `generate-cards` (wanted, trading card, award).
- The fallback for a split nobody named is now "more", "more2"…, never letters. With the themes above nothing uses it; the whole list was built offline and has no letter names, no "more" and no duplicate names.
- Fixed in themedParts: a root's own "run" was put in the first theme even when a theme already held an item called run (roleplay's run action), which would have shown it twice.
- The prefix commands are unchanged (,joke ,hug ,rate chad).

# Update notes (2026-12-01c): simple replies as text with icons; no developer wording in replies

No migration, no changelog entry.

hesis, with a screenshot of heist's `roblox devex` ("**Amount**: `250,000` robux / **DevEx value**: `$949.38` 💵"): "Make all simple commands like shown look like shown, no crazy embeds… Not everything has to be an embed. Make simple things just text with icons and remove anything regarding devs, like anything that says the dev needs to put this in the .env, it looks AI made."

- `ctx.ok()` and `ctx.warn()` (core/command.js): a short one (up to 400 characters and 4 lines, with nothing else passed) is sent as plain text with its icon (check2 / warn2) through `ctx.say()`, not as a green or amber card. Anything with a title, fields, picture or buttons, anything longer, and every reply in a server on classic embeds, stays a card. The two places that reuse the reply were checked (purge deletes it; role-all edits it, now as text or as an embed to match).
- `roblox devex`, `roblox tax` and `ping` are plain lines: bold label, the value in code, an icon.
- Errors (core/errors.js): `BountyError` drops a hint that talks to whoever runs the bot (.env, SETTING_NAMES like LASTFM_API_KEY, "the host adds…", "the bot owner…", "this instance", npm install, Developer Portal), and "X is not set up on this instance/bot" reads "X isn't available right now". The cause is still in the console log.
- Reworded by hand: Fortnite stats, Roblox clothing templates, saving your own AI key, the feed note about a platform the bot can't fetch yet, music status with no music servers, and /helper for people outside the team ("Only the bounty team can use /helper."). The DevEx reply no longer mentions DEVEX_RATE.
- Developer-only tools (`ai status`, `premium stripe`, the helper panel in bounty's own server) keep their setup wording, as only the team sees them.

# Update notes (2026-12-01b): short forms people type in other bots

No migration. Changelog #99 (quiet).

hesis: more short prefixes, "typical shi that edgy servers might use", because a command bounty doesn't answer makes it look broken. They go in SHORTCUTS in core/registry.js, which only work where no real command or alias owns the word (and a server's own `,alias` still wins).

- Music without "music": skip/sk/next, prev, stop/dc, pause, resume, queue/q, shuffle, loop/repeat, vol, lyrics/ly, nowplaying, 247. Before this ,skip and ,q did nothing.
- Last.fm: np, wk/whoknows, wka, ta, tal, crowns, collage.
- Snipe: es/esnipe/editsnipe, rs/rsnipe, cs/csnipe (,s was already snipe).
- Roles: rr/restore/rrestore → role restore (hesis asked for ,rr). `rr` was reactionrole's alias, so reactionrole is now reactrole, rrole or reactionroles. Also rc, rd, rcolor, ricon.
- Moderation: um (untimeout), to (timeout), hb (hardban), ws (warnings).
- Info: sinfo, guildinfo, ri/roleinfo, ci/channelinfo, bi/about/uptime/up (bot info), boosters.
- Voice: vcl, vcu, vch, vcuh, vcg, vck, vcn, vclimit, vcp, vcr, vcclaim, vct, vci.
- Giveaways: gstart, gend, greroll, glist, gcancel. Fun: rps, 8ball, ship, wyr, truth, dare, choose, roll/dice, joke. Lookups: ud/urban, define, weather. sticker → steal sticker, lb → leaderboard.
- Checked by resolving every word with the real registry. The site's commands.json lists them as aliases.

# Update notes (2026-12-01a): /ai channel can be turned off

No migration, no changelog entry.

hesis: "Fix /ai channel people can't turn it off". The slash form was guessed from the usage `ai channel <#channel | off>`, which made it one required channel picker: there was nowhere to say "off". It now declares two optional options: `channel` (text or announcement channel) and `off` (one choice, "Turn it off"). If "off" is given anywhere, the channel is turned off, even if a channel was picked too. With neither option, it says which channel is set. The typed `,ai channel off` worked before and still does.

# Update notes (2026-11-30d): every server has its database row; music fixes itself quietly

No migration, no changelog entry.

hesis (15:37): a screenshot of the music recovery notices ("The IAD voice server can't carry music…", "Still no sound, so I'm moving the music…", "Voice keeps dropping on the ORD voice server…"): "stop making it send this". Also: music isn't joining its voice channel and Join to Create doesn't work.

- What broke: the bot moved to a new, empty database at 10:42. The Join to Create setup and the 24/7 music channel live in the old one, so until the copy (see the Project doc claude/bounty-database-switch.md) servers have neither. Also, a server's `guilds` row was only made when its settings were first read, and the cache could skip that, so servers had no row and saves pointing at it failed (the console showed "invite_attribution_guild_id_guilds_id_fk" and "activity_reactions_guild_id_guilds_id_fk").
- `ensureGuildRows(ids)` in db/index.js adds the missing rows (never changes one). events/guildCreate.js runs it for every server once bounty is ready, and for a server when bounty joins it.
- Music (`commands/music.js`): everything `recover()` used to post is logged instead (`quietly`, "music recovery (not posted)"). It still moves regions, swaps music servers and rejoins the same way. "Disconnected from voice, so the queue was cleared" still posts.

# Update notes (2026-11-30c): the cat moves in, faster VoiceMaster clean-up

No migration. Changelog #98 (quiet).

hesis drew bounty's cat in three poses and asked for them as PNGs around the bot and site: the wine one for VoiceMaster, the skyscraper/rope one for help and botinfo, the head-scratching one for the website docs.

- Cut out on see-through squares (256px): `assets/brand/cat-wine.png`, `assets/brand/cat-rope.png`, and `assets/botinfo-pfp.png` (the rope cat; botinfo already showed that file beside its text when it exists).
- VoiceMaster panel (`modules/voicemaster/interface.js`): the 'bot' thumbnail is now the wine cat (`bounty-cat-wine.png`). LOOK went from vmr1 to vmr2 so panels already posted are redrawn once, one at a time, as before.
- Help menu (`help menu`, `commands/browser.js`): the rope cat sits beside the intro as a thumbnail. Plain `help` is still the one line.
- VoiceMaster clean-up (`engine.js`, `reapDelayMs`): an empty temp channel that is locked or hidden (in the database, or by @everyone being denied Connect or View) is deleted after 0.3s. Others wait the server's grace period, but the old default of 5 is read as 2. A server that set any other number on the dashboard keeps it.

# Update notes (2026-11-30b): plain help is one line, like bleed's

No migration, no changelog entry.

hesis: "make /help show what bleed shows with /help" (a screenshot of bleed answering "@user: https://bleed.bot/help, join the discord server @ https://discord.gg/bleed", with Discord's server card under it).

- **`help` with nothing after it** (modules/utility/commands/utility.js), typed or slash, now answers in plain text through `ctx.say`: "@you: https://bounty.rest/commands, join the discord server @ https://discord.gg/bountys" (`GATE_INVITE_URL` from core/gate.js). Discord shows the invite as the server's card. Nobody is pinged.
- **`help <command>` and `help <category>`** answer as before. The old help menu with its pages is **`help menu`**. Usage is `help [command | category | menu]`; the website's command list says the same.

# Update notes (2026-11-30a): no more false "Saved settings are back"

No migration, no changelog entry (nobody sees a feature change).

hesis sent the #status channel: "Saved settings are back" then "unavailable" a minute later, every half hour since about 07:04.

- **Cause of the flapping:** core/feeds.js said "back" whenever `databaseDown()` was false, and that turns false the moment the pool's one-minute pause (PAUSE_MS) ends, whether or not the database answers. The next query failed, the pause started again, and the 30-second check caught that gap now and then. The database was down the whole time.
- **Fix:** db/index.js `databaseAnswers()` runs a real `select 1` (8 s at most, straight past the pause) and notes an outage if it fails. feeds.js only posts "Saved settings are back" when it returns true.
- **Logs name the reason:** logger.js's quiet outage line read `err.code` off Drizzle's "Failed query" wrapper, which has none, so every line said `dbOutage: "unknown"`. It now walks to the cause and logs its code and `reason` (the database's own message, 200 characters).

# Update notes (2026-11-28n): role restore

Migration 0063 (new table `saved_roles`). Changelog #97 (quiet), version 5.69.0.

hesis: "Add ,r restore or ,role restore which gives people there roles from before they were banned."

- **`role restore <user>`** (new modules/moderation/rolerestore.js, hung on `role` in modules/utility/commands/utility.js; `,r restore`, aliases `back`, `return`; slash `/role restore`): Manage Roles for both, 3 uses per 10 s. Adds the saved roles to someone who is back in the server; if they are still banned or not in the server it says so and keeps the saved list. Never removes a role. Leaves out, and lists: roles that are gone or managed, roles at or above the runner's (unless owner) or bounty's highest, roles the role guard blocks (`guardBlocks`), and roles with antinuke's `DANGEROUS` permissions unless the runner owns the server (someone antinuke banned must not get Administrator back with one command). Ends with when the roles were saved and whether it was at a ban.
- **Saving** (`saveRoles(member, why)`, never throws): bounty's own `ban`, `ban clean`, `softban`, `hardban`/`myban` (HardbanEngine.add) and `ban mass` save the member's roles (not @everyone, not managed) as `why = 'ban'` just before banning. `registerRoleRestore` (index.js, after hardbans) also saves on every `GuildMemberRemove` whose member isn't partial, as `'left'` (a leave, kick, or a ban by Discord or another bot), unless a `'ban'` save for them is under a minute old. The member cache holds 200 per server, so a ban from outside bounty of someone it hasn't seen lately has nothing saved; the command says so. An empty role list never overwrites a saved one, so rejoining and leaving again doesn't wipe it. One row per server and person (`saved_roles`, primary key guild_id + user_id).

# Update notes (2026-11-28m): ,bot clear, hidden notes for typed commands, status colours

No migration, no new setting. Changelog #96 (quiet), version 5.68.0.

hesis: "People want ,bc - ,bot clear which deletes all commands sent in a channel, manage guild only. Make it so instead of DM'ing someone to check usage it sends a hidden message in that chat. Make the "done" embed responses like, if bounty responds it has done it make the color green. And if it can't, red, ect."

- **`bot clear`** (modules/utility/commands/utility.js; `,bc`, `,botclear`, `,bot clear [amount]`; on slash `/purge commands [amount]`): Manage Server for the person, Manage Messages and Read Message History for bounty, 2 uses per 15 s per channel. `commandClutter({ prefix, botId })` picks the messages: typed commands (the server's prefix followed by a letter or digit, a mention of bounty at the start, or another bot's command: `! ? . $ ; + = % & , -` then a command word and a space or the end) and bot messages that answer something (a reply or an interaction) or carry no buttons. Kept: webhooks posting as someone (PluralKit, Tupperbox, feeds), panels a bot posted on its own (buttons or menus, not an answer: role menus, ticket buttons, giveaways), pinned messages, and on slash the command's own reply. No amount: every match from the last two weeks (up to 1,000; purge scans 2,000). Uses purge's loop, now exported as `purgeMatching` / `PURGE_MAX` (modules/moderation/commands/purge.js). `,bc` / `,botclear` were shortcuts for `purge bots` (tools.js), which left typed commands behind; `,purge bots` is unchanged.
- **Slash: still 100.** A second slash child made `/bot` a top-level command again (`bot info` is `/botinfo`), 101 in all, and `/toolbox` was dropped at start-up (5107161, live for a few minutes). UNDER entries can now move a subcommand (core/slash.js `MOVED_KIDS`: its own parent leaves it out), and `bot clear` sits in `/purge` as `commands`.
- **Hidden notes** (new core/peek.js): `replyHidden(message, { title, tone, body })` replies to a typed command with a short card (the title, "Only @them can open this", a **Show me** button, the tone's stripe) and keeps `body` in memory for 2 minutes. The button (`bounty:peek:open:<token>`, registered in index.js) shows the body to its author as an ephemeral reply and deletes the short card; anyone else is told it is not theirs; after a restart or the 2 minutes it says the note is gone. Used by `reportError` (events/messageCreate.js) for every typed-command error in a server (DMs before; falls back to DMs, then the ❌ reaction, when bounty cannot write in the channel; in a DM the note is a plain reply) and by `sendPrivately` (core/sheet.js: AI settings, saved messages, to-do). Secrets that are sent on purpose (generated passwords, QR codes marked private, webhook URLs) still go to DMs.
- **Status colours:** `STATUS_ACCENT` (core/v2.js: green 0x23a55a, yellow 0xf0b232, red 0xf23f43, Discord's own). `buildEmbed`'s colour follows the tone again (branding.js `resolveColor`: success, warn and danger win over `,embedcolor`; neutral keeps the chosen colour or none), so every `ctx.ok` / `ctx.warn` / tone card is coloured. `statusAccents(options)` gives a card with no accent of its own the stripe when its first text opens with the tick, the warning sign or the cross (`statusOfText` in core/emoji.js, after a heading mark, small print, bold or a quote): cards built by hand, the error notes, and text replies turned into cards. Runs on every send (`plainCard`) and before a card becomes classic embeds.

# Update notes (2026-11-28l): lyrics that never cut off

No migration, no new setting. Changelog #95 (quiet), version 5.67.1.

hesis: "Make it so the lyrics in bounty don't cut off". (The same message asked for the live lyrics as GIFs that swap every few seconds; not built: Discord shows an empty box while each new GIF loads, which hesis said to report first.)

- **modules/music/lyrics.js:** `lyricsCard` / `lyricsMessage` are now `lyricsCards` / `lyricsMessages` and return a list of message bodies. The words are split by `pagesOf` (at most 3,800 characters a message: between verses when it can, else between lines, mid-line only for a single line longer than a message) where they used to be cut at 3,500 with "…". The first message carries the cover and, for a search, the song's name; the rest are the quote alone. `sendAll(send, bodies)` sends them in order and returns the first message. Synced lyrics go through `splitLong` when found.
- **modules/music/livelyrics.js:** `rowsOf(line, room)` wraps a lyric into balanced whole-word rows that fit one row of the card (34, as before; wide letters count twice; words with no spaces broken into even pieces). `splitLong(lines)` replaces each long synced line with its rows, each starting at its share of the line's time (the gap to the next line, at most 100 ms a letter and at least 1.5 s). The card still shows one row a line, so it keeps its height (2026-11-27), but nothing ends in "…" any more; `oneRow` stays as a last guard. The now-playing card's lyrics block gets the same rows.
- **modules/music/commands/music.js:** `music lyrics` (typed, slash, `,lyrics`) and the Lyrics button send every message (the button's privately).
- **modules/lookups/commands/bounty-lookup.js:** `lookup genius lyrics` uses the same lyrics cards (it was cut at 1,800 characters); `lookup genius synced` lists every line, the card first and the rest in plain messages after it (it was the first 40), and shows the lyrics cards when a song has words but no timing.

# Update notes (2026-11-28k): Elo, typed moves, player panels, meter GIFs, picture leaderboards, bounty.rest/leaderboards

Migration 0062 (`player_profiles`, `meter_records`, `arcade_ratings`; bitches_records is copied into meter_records and kept unused). No new setting (`METER_GIF_CHECK=off` skips the start-up GIF check, as `BITCHES_GIF_CHECK=off` did). Changelog #94 (quiet), version 5.67.0.

hesis: "Do the same gif commands for iq, ect, all those things. Add leaderboards for them as well, I want them to be in images tho, no js plain text leaderboards for them. Make the chess have a like, Elo ... show the 2 users pfps and names and Elo's next to there chess thing ... also make it so they can just do ,move pawn F5 for games. And I want there to be an Elo leaderboard, make it like shown [chess.com's leaderboard]. As an image. ... On the website add a leaderboard page for all leaderboards in games and fun stuff. With the games stats bellow like games played ect. And most wins ect."

- **modules/fun/metergif.js** (was bitchesgif.js): `METER_GIFS` per meter and band (bitches as before; aura: none / glow / main / broken; iq: cell / room / genius / beyond; dih: tiny / decent / huge / space), `meterGif(meter, text, n)`, the nearest band when one has no live GIF, one start-up check over all of them ("meter gifs checked"). Hand-picked Giphy ids, nothing suggestive. `,lean` gets none: it is about drinking codeine syrup and a GIF would glamorise it.
- **modules/fun/commands/meters.js:** one `rollMeter` for aura, bitches, dih and iq: the GIF with the line on it, `meter_records` (best, rolls, last per meter and person), a word on a new best / new #1, and `,<meter> top` (or the slash `top` option, or `,auratop`, `,iqlb`…) as a picture. Text fallback with the Giphy link as before.
- **core/leaderboardimg.js:** the leaderboard picture after chess.com's (gold, silver and bronze tiles, "#4" on, square avatars, red title tags, value on the right, the reader's row lightly marked, a footer line). Used by the meter boards, the Elo board and `/games leaderboard` (wins per server, now a picture too).
- **core/profiles.js:** `player_profiles` (display name, avatar, hidden) written by meter rolls and finished arcade games (at most hourly per person unless changed), filled from Discord for older rows on the boards. `/games privacy [hide|show]` sets `hidden`, which takes someone off every board, the pictures and the website.
- **modules/arcade/elo.js:** Elo for chess, checkers and Connect Four, one per person per game across every server, start 1200, K 40 for the first 20 games then 24, floor 100; bounty plays at 700 / 1200 / 1700 by level and its games count; a game needs a move from each side to be rated. `titleFor` gives bounty's own GM/IM/FM/CM/NM bands for the tags.
- **modules/arcade/boards.js:** `Duel` reads ratings when the game begins, shows "(1216)" / "(hard, 1700)" in the text, rates in `finish` and puts "-# Elo: a 1216 (+16) · b 1184 (−16)" under the result (Session.payload's new `after`). `players()` / `panel()` feed the panels; chess shows White at the bottom (Black when flipped), checkers as drawn. `typed(ctx, text)` plays a typed move (turn and player checks, then the board is posted again under the command and the old message says "This game carried on below"). `typedMove`: chess reads SAN, squares, and words (pawn/knight/horse/bishop/rook/queen/king, "to", "takes", castle kingside/queenside, promotion words), and says which pieces fit when more than one does; checkers its own parser; Connect Four a column number; a bare number picks a numbered square under the easy controls.
- **modules/arcade/render.js:** a player panel above and below the chess and checkers boards (avatar, title tag, name, Elo and its change, a green "to move").
- **modules/arcade/commands.js:** `games move` (`,move`, `/games move`), `games elo` (`,elo`, `,chesstop`), `games privacy`; `games leaderboard` drawn as a picture. **core.js:** `who()` carries the avatar and user; profiles noted at the end of every game.
- **modules/stats/leaderboards.js + /api/public/leaderboards (dashboard/server.js):** every board and the arcade's numbers for the website (top 10 per meter and per Elo game, games played in all and per game, players, wins, most wins, most games, best win rate with 10+ games), a minute's cache. Names and avatars only, hidden people left out; the first public route that names people, said so at the route.

# Update notes (2026-11-28j): fake messages that look like Discord; typed commands count at once

No migration, no new setting. New font files: `assets/fonts/discord/` (Figtree, OFL). Changelog #93 (quiet), version 5.66.2.

hesis, with four screenshots of real messages (mobile): "Update the fake messages command to use discords real discord message ... the tag, pfp ect. And update the quality of the image it gives it's rly bad. And make the image bigger then it is now".

- **modules/fun/fakegen.js** `personFor`: reads the raw API user (`/users/:id`, kept 10 min) for their display-name style (`nameLookOf` from core/usercard.js: their font, their top role's colour or gradient in a server, else their own colours; a style typed into the options still wins), their avatar decoration (`decorationUrlOf`, drawn 1.2x over the avatar) and their server tag via `serverTagOf` (badge from guild-tag-badges/ at 64 px, clan-badges/ as a fallback; it was clan-badges/ at 32 px). Avatar at 256 px (was 128). `buildMessage` now passes `nameStyle` (it was dropped, so a name style never reached fake-message) and the decoration. Times: "Today at" is dropped ("1:34 PM"); `stampText` reads "yesterday 11:14 pm" as "Yesterday at 11:14 PM".
- **modules/fun/gencustomize.js** `restyle`: a Customize name colour replaces the real name colours, keeping their font.
- **core/fakemessage.js:** the picture is as wide as the widest message needs (header, text, picture, embed, reactions, reply line), at least 400 and at most 720 points, instead of always 720; drawn at 4x (3x/2x for very tall convos, kept under 28 MP). Server tag pill 20 pt high with a 14 pt badge and 13 pt bold text (was 17/12/12). Less empty space at the bottom.
- **Font:** Figtree registered as `BountyDiscord` before Inter in `DISPLAY_FONTS.default` / `NAME_FONTS.default`: the closest free match to gg sans (narrower than Inter, so nothing laid out for Inter overflows). Used by every fake Discord generator.
- **Commands run (bounty.rest/stats, `/settings usage`):** "make bounty's live stats of commands register prefix as well". Both paths already counted, but only after a command finished without an error. A typed command is now counted as soon as it passes the checks (events/messageCreate.js), and a slash command the same way (core/slash.js): long ones (AI, games) show at once and ones ending in an error message (commoner typed) count. Cooldown, permission and members-only refusals still do not.

# Update notes (2026-11-28i): whole ,ai ask answers, the endpoint's own models only, pictures re-saved

No migration, no new setting (optional: `AI_POLLINATIONS_IMAGE_MODEL` for keyed Pollinations pictures, default flux). Changelog #92 (quiet), version 5.66.1.

- **",ai ask is cutting off fix":** the console showed `swe-1-6` (codeify) stopping at the length limit, and the old "ask again with 4x room" coming back empty, so the first part was trimmed. **core/ai.js** `openaiCompatible` now: a cut answer with text is carried on (the answer so far as the assistant's turn plus "continue exactly where it stopped"), up to twice, joined; a model that starts over replaces the cut answer. A cut answer with no text (a thinking model) is asked again with `roomier()` room and then with no `max_tokens` at all. Answers given as a list of parts are read. The first cut per model/limit is logged ("ai endpoint answer hit the length limit") with the usage. `,ai ask` asks for 2,000 tokens (was the 900 default) and keeps up to 10,000 characters (`chat({ maxChars })`; the cards split at 3,300).
- **"Make ai models only the models from the key I gave not navy anymore":** **core/aimodels.js** on any endpoint that is not NavyAI builds the menu only from that endpoint's `/models` (grouped by maker from the model name, the rest under the endpoint's name, "Codeify"); no NavyAI list or fallback. `findModel` knows only those. **modules/ai/models.js** `prefsOf` treats a saved model the menu does not have as "bot default"; `/ai models` waits up to 4 s for the list on first open and says it is loading if it still has nothing.
- **"images not rendering on ,ai image":** no image errors were in the log (nothing was logged on that path). Every picture from any service now goes through sharp (`asPicture`): decoded, rotated, saved again as JPEG q90 (PNG with transparency), so the attachment always matches its name and is a format Discord shows. Not a picture → logged with its first bytes and the next service is asked. Each Pollinations failure is logged with status and type; with `POLLINATIONS_API_KEY` set, gen.pollinations.ai/image is asked before the keyless image.pollinations.ai. "ai image made" logs source, format and size.

# Update notes (2026-11-28h): bitches GIFs, rarer big numbers, a bounty-wide leaderboard; codeify as the main AI

Migration 0061 (`bitches_records`). No new setting (optional: `BITCHES_GIF_CHECK=off` skips the start-up check of the GIF links). Changelog #91 (quiet), version 5.66.0.

hesis: "make it the more lower percent chance the higher the bitches and add a bounty wide bitches leaderboard. Make it so when they do ,bitches it sends a gif of a guy who's lonely, had a gf, has loads of girls w him, and then just like images of guys w hundreds of girls. With the text in the gif above "User has bitches amount" in white text in a box above the gif or in it".

- **fun/commands/meters.js, odds:** `meter()` replaces `wild()`. Bands per thousand: 0 80, 1 200, 2-3 220, 4-9 180, 10-49 130, 50-199 80, 200-999 50, 1k-99,999 35, 100k-99,999,999 16, 1e8-999,999,999,999 9; log-uniform inside a band, so every step up is rarer. Only bitches can be 0; aura, dih and iq leave the 0 band out and keep the rest's odds. 200,000 rolls matched the table to within 0.2 points.
- **fun/bitchesgif.js:** the GIF. Hand-picked Giphy ids in four groups (0 lonely, 1 girlfriend, 2-49 loads, 50+ hundreds), downloaded through `fetchBuffer`, scaled to 320 px (260 / 200 if the result is over 8 MB), at most 50 frames (longer GIFs keep every 2nd/3rd frame with the delays added up), with a dark strip on top: white Poppins Bold, shrunk to fit, or split over two even lines. About a second per GIF. If the GIF can't be made the answer is the text line plus the Giphy link. A link Giphy no longer serves (4xx) is skipped from then on; 90 s after start-up every id is checked once ("bitches gifs checked" in the log).
- **Leaderboard:** `bitches_records` (user, last name seen, best, when, rolls, last). Every roll counts for whoever it is about, bots excepted; ties go to whoever got there first. `,bitches top` / `lb` / `leaderboard`, the shortcuts `,bitchestop` `,bitcheslb` `,topbitches`, and `/fun a-j bitches top:True` show the top 10 and your own place. A new personal best (4+) or a new #1 is mentioned under the GIF.
- **core/command.js:** `ctx.say(text, { files })` attaches files to a plain-text reply.
- **core/ai.js (codeify, from 2026-11-28g's deploy):** the console showed `ai endpoint models read`, 2 models, using `swe-1-6`; the first question then failed with "fetch failed". That reason is now logged with its cause (`cause`), the model list is logged by name, and a dropped connection (not a timeout) is asked once more straight away.

# Update notes (2026-11-28g): unhinged meters

No migration, no new setting. Changelog #90 (quiet), version 5.65.5.

hesis: "with ,bitches ,dih ,iq ect, it commonly says 1 2 or 3, and in rare scenarios like 20% chance it says an insane number like 200 and then 10% it just goes insane like 826381461872". `wild()` in fun/commands/meters.js: 70% 1 to 3, 20% 100 to 999, 10% a 10 to 12 digit number, written without commas. aura, bitches, dih and iq use it and roll fresh every time (aura, dih and iq used to be fixed per person per day; iq is one number now, not a range). The dih drawing stops at 30 `=` with "…". lean is unchanged. 2,000 rolls each: 71% / 19% / 10%.

# Update notes (2026-11-28f): AI answers when providers are busy

No migration. Optional new setting: `POLLINATIONS_API_KEY` (a free key from enter.pollinations.ai lifts the keyless limit); `AI_POLLINATIONS=off` turns that provider off, `AI_POLLINATIONS_MODEL` picks its model. Changelog #89 (quiet), version 5.65.4.

hesis: "Fix /ai channel again it keeps saying every ai provider is busy use any that works like the default Gemini". The console at 13:22 showed every provider refusing at once: NavyAI's free plan is paused for all users (403); one Gemini key's Google project has no free tier (403) and the other has used gemini-3-flash's 20 free requests for the day (429); gemini-flash-latest and 3.6 / 3.7 / 3.8 Flash were all "high demand" (503); Ollama is out of credit on every model (402). `geminiAny` stopped after two overloaded models, before the Flash-Lite models, which had their whole allowance.

- **core/ai.js, Gemini:** `fallbackOrder()` puts up to three Flash-Lite models first after the configured model, then 2.5 Flash, then the other full models; it stops after four overloaded models in a row (was two) or 25 seconds (was 12); a fallback model gets 15 s (Lite) or 20 s before it is given up on. `gemini-2.5-flash-lite` is in the known list for when Google's model list can't be read.
- **core/ai.js, NavyAI:** a refusal that mentions a paused plan, billing or credit rests the endpoint for an hour instead of ten minutes.
- **core/ai.js, Pollinations:** a keyless last provider after everything else (not for pictures): `gen.pollinations.ai/v1/chat/completions`, then the older `text.pollinations.ai/openai`. Without a key it allows about one request every 15 seconds for the whole bot.
- Checked with the day's refusals faked: the first question went to gemini-flash-lite-latest after the refused models, the next went straight there, and with every Gemini model overloaded Pollinations answered.

# Update notes (2026-11-28e): AI answers no longer cut off

No migration, no new setting. Changelog #88 (quiet), version 5.65.3.

hesis: "Bounty's /ai channel messages don't finish, they cut off randomly." The AI channel asked for at most 400 tokens (`engine.js`), and every provider in `core/ai.js` returned an answer that stopped at the length limit as if it were finished. The thinking models answering now (NavyAI's free plan is paused for everyone, so Gemini 3.x flash and Ollama's gpt-oss answer) spend part of that allowance thinking, so where a reply stopped changed from message to message.

- **core/ai.js:** every provider (NavyAI / OpenAI-compatible, Gemini, Ollama, the discovered compat services) asks once more with `roomier()` room (4x, at least 2,500, at most 8,000 tokens) when the answer was cut off (`finish_reason: length`, `MAX_TOKENS`, `done_reason: length`), not only when it came back empty. If it is still cut off, `endCleanly()` ends it at its last whole sentence or line (if that keeps at least 60%), else at the last whole word with "…", and closes an open code block. `clean()` uses it too when an answer is over its character limit.
- **core/byok.js:** answers on people's own keys that hit the limit end cleanly the same way.
- **Limits:** AI channel 400 → 1,200 tokens, mentions 900 → 1,500, AI characters 260 → 700. They are ceilings; the prompts still ask for short replies.
- **Ollama:** `qwen3-coder:480b` was retired (410) and was tried on every request; 410 now counts as a missing model (skipped for six hours), and `glm-5.3-flash` (Ollama's suggested replacement) is in the fallbacks.
- Checked with faked providers: a cut answer is asked again and the whole one is used; one that stays cut ends at a sentence; the retired model is skipped.

# Update notes (2026-11-28d): bounty thinks in the arcade

No migration, no new setting. Changelog #87 (quiet), version 5.65.2.

hesis: "Bounty isn't thinking in the games". Replaying a game against bounty through real discord.js (Discord's REST faked) showed the moves themselves were fine, so three things changed:

- **Redraws** (`Session.edit`, arcade/core.js): a redraw nobody pressed for (bounty's move, a turn timing out, the next hand) now goes through the last press that updated the message (`editReply`, which edits that message by the press's token and needs no channel permissions), then as bounty itself. Failures are logged at warn (they were debug, so nothing showed in the console). The router no longer records hidden-message presses as that press. A failed escrow write no longer stops a game from starting.
- **Thinking** (engines/think.js, engines/worker.js): bounty's search runs in a worker thread, so a long think never blocks the bot; at least 0.9 s per move (`BOT_MIN_THINK_MS`) so "bounty is thinking" is seen; presses during the think get "bounty is thinking" straight away instead of waiting on the lock. If the worker fails, a short search runs in place.
- **Strength** (engines/ai.js): iterative deepening within a time budget (`LEVELS` in think.js: chess normal depth 4 / 2 s, hard depth 7 / 4.5 s; checkers 7 / 14; Connect Four 6 / 11), quiescence on captures, captures-first ordering. Chess evaluates with piece-square tables (Michniewski's, endgame king table once the heavy pieces are off); checkers with advancement, back row, centre and trade-when-ahead; Connect Four values the centre column. Finds mate in one, blocks Connect Four threats, beats random play every time in tests.

# Update notes (2026-11-28c): easy controls for the arcade

No migration, no new setting. Changelog #86 (quiet), version 5.65.1.

hesis: "make a easy option where stuff just says like, move left or right, ect, or move 1 2 3 or 4". Every arcade game has an **Easy controls** / **Full controls** button (`Session.easy`, `toggleEasy` in arcade/core.js; any player can switch, it applies to the whole table), and the board games and lobbies take a `controls` option (`Easy` / `Full`; typed `--easy`, `simple`, `easymode`; `easy` alone is still bounty's level).

- **Chess and checkers** (boards.js, `easyRows` / `easyAct` on Duel): Left / Right walk the movable pieces left to right as the board is drawn; the chosen piece's moves are numbered on the board (`numbers` in render.js) and as buttons, 10 a page with **More moves**. Easy chess always promotes to a queen (the menus still offer the rest).
- **Connect Four:** Move left / Drop / Move right, with the waiting disc drawn over the column.
- **Word tiles** (tables.js): the form asks only for the word; it is put where it scores most (`bestSpot`, every square both ways through `plan`) in a hidden message with the board and the word on it, green where it fits and red where it doesn't (`ghost` in `wordsBoard`). Arrows, Turn, Place word, Cancel.
- **Hearts and Crazy Eights:** numbered cards in the hidden hand (`labels` in `handImage`), number buttons for the playable ones; Hearts passing is tick three, then Pass.
- **Hold'em:** ready-made raises (smallest, half the pot, the pot) instead of the typed amount. Bet chips are drawn further in so they no longer sit on the bottom seat's cards.
- Checked with mock presses in every game; `/games` is 6,900 of 7,800 characters.

# Update notes (2026-11-28b): the arcade, raids and heists (the heist add-ons, ported)

**Migration 0060** (runs on start): `arcade_escrow`, `arcade_stats`, and the `eco_*` tables (cooldowns, streaks, stash, shields, bounties, raids, alerts, prefs, reminders, treasury, gamelog). Everything is per economy scope like the wallet. No new setting. Changelog #85 (announced), version 5.65.0.

hesis sent `heist-addons.zip` (two discord.py extensions for heist: `arcade` and `ecox`) and said "Add this to bounty". Ported to JavaScript; anything bounty already had was left out (daily/weekly/monthly, crime, rob, stocks, the lottery, crash, scratch, heads-up poker). bounty is at 100 slash commands, so everything new sits inside `/games`, `/gamble`, `/earn` and `/economy`, with short typed forms (`,chess`, `,raid`, `,limbo`...) through `addShortcuts`.

- **Arcade** (`modules/arcade/`, new): engines in `engines/` (chess with full rules and SAN, passes perft; checkers; Connect Four; word tiles with the ENABLE list in `assets/words.txt.gz`; no-limit hold'em with side pots; Hearts with a bot; Crazy Eights; an alpha-beta search for the bot). `render.js` draws every board and table (cards from `core/casino.js`, whose `suitPath`, `drawCard`, `drawBack` are now exported; chess glyphs from DejaVu as `StatSans`). `core.js`: the one public message per game, turn clocks, challenges (Accept / Decline / Play bounty instead) and lobbies (Join / Leave / Start / Cancel), stakes through `economy/wallet.js` held in `arcade_escrow` and paid back at start-up (`refundStranded`, index.js), 5% rake to the server's central bank, records. `boards.js` and `tables.js` are the games; private hands and tiles are hidden replies. Component namespace `arc`.
- **Commands** (`arcade/commands.js`, attached in `fun/commands/games.js`): `/games chess | checkers | connect4 [opponent] [bet] [level]`, `/games words | eights | hearts [bet]`, `/games holdem [buyin]`, `/games record`, `/games leaderboard <game>`, `/games forfeit`. `/games` has 18 of 25.
- **Extra economy** (`economy/more.js`, `world.js`, `wallet.js`, new): `/earn hourly | crate | stash [upgrade] | raid | revenge | shield | wanted | heist | alerts`; `/gamble limbo | plinko | keno | baccarat | wheel | race | videopoker | duel`; `/economy world`. `,timers` gains hourly, crate, stash, raid and heist, the stash and shield lines, the world event, and "Claim everything ready" / "Remind me" buttons (reminder DMs every 30 s, `startWorld` in index.js). World events are picked from the 3-hour window the clock is in, so no storage. Amounts are ecox's own (`CFG` in world.js). Component namespace `eco2`.
- **Slash list:** still 100 top-level; `/games` 18 children, `/gamble` 19, `/earn` 13, `/economy` 25 (`world` took the last slot there). Largest is `/economy` at 6,362 of 7,800 characters.
- Checked on a local database: every arcade game started, played and ended through mock presses (stakes, rake, escrow cleared, records, restart refund); every new economy command (claims, streak, upgrade to the bank, raid success and alerts, revenge once, shield, bounties, heist, all eight casino games, duel payout, timers buttons). Keno pays 95% for every pick count, limbo 97%.

# Update notes (2026-11-28a): ,bitches is a fresh number each time

- `fun/commands/meters.js`: `bitches` rolls a new number on every use (crypto randomInt) instead of one fixed per person and day. Zero is about 10% (it was about 45%, and the same person got it all day, so it looked like it always said 0). 1–5 30%, 6–20 35%, 21–100 20%, 101–1,000 5%. The other meters are unchanged.

# Update notes (2026-11-27q): stats boards under /stats, userinfo tabs, plain-text fun, text-above-GIF roleplay

**Migration 0059** (runs on start): `activity_hours` (messages per server, day and UTC hour) and `activity_voice.longest` (longest stretch in voice that day). No new setting. Changelog #84 (quiet), version 5.64.0.

- **Stats boards** (`modules/stats/boards.js`, new; hesis sent four screenshots of another bot's stat cards): `renderServerBoard`, `renderMessagesBoard`, `renderVoiceBoard`, `renderMemberBoard`. What each card tells you follows the screenshots; the look is bounty's own (sea greens, sand and mint, Poppins, a palm shadow, bounty's picture in the corner). 1280 x 815 at 1.5x. Poppins is bundled (`assets/fonts/poppins`, registered as `BountyPoppins`).
- **Data** (`commands/activity.js`): `buildServerBoard`, `buildMessages`, `buildVoice`, `buildMemberBoard` with `activeMembers`, `voiceMembers`, `hoursOf`. The member board's calendar is the last five weeks (Monday first) whatever the lookback; the streak runs back from today or yesterday; ranks are among people active in the window; milestones are all-time messages against 100, 250, 500, 1,000… and the pace is the window's daily average. The busiest hour and the longest session are only known from this update on: until then the board says "Counting from now on." / shows a dash. A backfill now fills hours too.
- **Layouts:** the overview's default layout is the new `board`; the old near-black card is `bounty` ("Classic") and servers that picked a layout keep it. Messages and voice always use the boards (the old `renderActivity` still draws reactions, growth and one channel).
- **Buttons:** one row of four icon buttons under every board (`gi_reset`, `gi_stats`, `gi_layout`, `gi_clock`): refresh, next chart (messages, voice, reactions, growth), back to the board, lookback. The view dropdown is gone; old messages' dropdowns still work. Member boards: refresh, chart, board, lookback.
- **`/stats`:** the `activity` command is now `stats` (aliases `activity`, `serverstats`, `activitystats`); `,stats` alone is the server board. On the slash menu it left `/community` for its own `/stats server | user | messages | voice | channel | reactions | growth | backfill` (`ESSENTIAL` in `core/slash.js`). **That is the 100th top-level slash command: the next new command has to go inside an existing one.** `/server stats` is unchanged.
- **Userinfo** (`lookups.js`): the member-list picture stays on top; under it the heading `username (id)`, four tabs (Info, Level, Names, History; the open one green), and the tab. Info: created and joined beside their picture, roles, "Join position • N mutual servers" (servers bounty has seen them in; never fetched). Level: level, bar, XP, rank (same sum as leveling.js). Names: last 10 changes, hidden when they opted out. History: mod cases here, only for people with Moderate Members. Tabs belong to whoever ran it (`ui` component namespace, registered in `registerPictures`).
- **Fun in plain text:** new `ctx.say(text)` in `core/command.js` (plain content, `plain: true`, pings nobody). Used by aura, bitches, dih, iq, lean, every `rate` meter, the `fun` one-liners, `fun extras` and `random`.
- **Roleplay** (`fun/roleplay.js`): "**mia** hugged **rin**" (past tense) as plain text, small print under it (count, the anime), then the nekos.best GIF as a loose media block and the "Hug back" button: no card. Classic-embed servers get the line plus a bare image embed.
- Checked on a local database: migration, hour and longest-session writes, all four boards (30d, 7d, 1d, empty), the buttons, userinfo tabs and who may see History, plain-text meters, roleplay layout. Slash list: 100 commands, none dropped.

# Update notes (2026-11-27p): biolinks only scrape (picture, background, song); /ai models pick fix; NavyAI empty answers

No migration, no new setting.

- **Biolinks** (`modules/lookups/commands/biolink.js`): no AI any more, the page is scraped or not at all (hesis: "I don't want an ai to go to their website just scrape"). The scraper now finds the profile picture (shown beside the name), the background (video or picture, at the top: Discord plays a video) and the song (a list of tracks or a single address, in the page's data, its tags or any audio file the HTML names; relative paths are resolved). The song is downloaded (8 MB, 12 s at most) and sent with the card as a file Discord plays, with its title; when it can't be downloaded the card links it. The Customization/Discord buttons keep the file. When a site turns the scraper away (403/503/429, a bot check, no answer) the card hands over the link as before and the reason is logged as `biolink: …` with the site and status, so a blocked site shows up in the console.
- **/ai models**: picking a Google model failed ("too many default values") when the person also had a Google image model: a single-choice menu now marks only one (the text model first).
- **NavyAI** (`core/ai.js`): a thinking model (gemini-2.5-flash, the default) can use its whole token budget thinking and answer with no text; it is now asked once more with room (4× the budget, 2,500–8,000), and an empty answer is logged (`ai endpoint answered with no text`) and counted in "why nothing answered".

# Update notes (2026-11-27o): smooth quote fade; every free NavyAI model open to everyone

No migration, no new setting.

- **Quote cards** (`core/quoteimage.js`): the picture is drawn on its own layer and faded to fully transparent towards its right edge (a smoothstep curve in 24 stops), then put on the card. Before, it stopped at a hard line at 62% of the width while the dark overlay was still only ~90%, so the edge showed and the ramp banded. The overlay is now lighter and only there to keep the text readable. Checked on Black, White and Haze + Curved.
- **/ai models** on `AI_PLAN=free`: models NavyAI gives free are never held back for bounty Premium, so deepseek-v4-pro(-0813), sonar-reasoning-pro and sonar-deep-research are open to everyone. The Premium line and marks only appear for a model that still needs it.

# Update notes (2026-11-27n): NavyAI free plan, every free model in /ai models

No migration. .env: `AI_BASE_URL=https://api.navy/v1`, `AI_API_KEY=sk-navy-…`, `AI_PLAN=free`.

- `core/aimodels.js`: on `AI_PLAN=free` the `/ai models` menu is exactly NavyAI's free models (`premium: false`, no `required_plan` in `GET /v1/models`), read with the bot's key 5s after start and every 6 hours (a failed read is retried in 10 minutes). Free models NavyAI adds that the list doesn't know yet are put under their company (by `owned_by`). Until the first read answers, a copy of the free list from 27 Nov (73 chat/image models) is used. Voice, transcription, embedding, video and moderation models are left out.
- Added `nano-banana-2.1` (Google, image). The Premium line on the panel only shows when a Premium model is actually listed; on free it says how many free models there are.
- deepseek-v4-pro(-0813), sonar-reasoning-pro and sonar-deep-research are free on NavyAI but keep bounty's Premium mark.
- Checked with a stand-in NavyAI list: paid and plan-locked models hidden, new free ones added under their company, plus plan unchanged (112). Slash still 99.

# Update notes (2026-11-27m): sports, access, myban, revokefiles, talk, antinsfw, dropdownrole, ownership and five fun commands

Migration `drizzle/0058_new_tools.sql` runs by itself on start: `hard_bans.personal`, and three new tables (`channel_access_grants`, `dropdown_role_menus`, `sports_follows`). No new setting or key. Update #82 (5.63.0) is `quiet`: hesis announced it himself.

- **sports** (`modules/sports/`): `sports <league> [team]` shows today's scores; `sports follow <league> [team] [#channel] [@role]` posts alerts; `sports alerts <n> score upset final` picks which; `sports unfollow/list/leagues`. Scores are ESPN's public scoreboard feed (no key), read once a minute per followed league, only when someone follows it. `score` = kick-off and every score change (basketball: end of each period instead of every basket), `upset` = the side the odds favoured (60%+) lost, or a ranked team lost to one 5+ places lower or unranked, `final` = full time (an upset is noted on it). The first look at a game only records it, so a restart never re-posts. 10 follows per server. 16 leagues (NFL, NBA, MLB, NHL, the big five football leagues, MLS, Championship, UCL, UEL, college football and basketball, WNBA).
- **access** (`moderation/commands/channelaccess.js`): `access <member|role> [#channels] [duration]` allows View Channel, Send Messages, Read History (and Connect/Speak in voice). With a duration it remembers what the overwrite said before and puts exactly that back when it ends (checked every 30s, so one that ended during a restart is undone on start). `access remove`, `access list`.
- **myban** (`moderation/hardban.js`): a hardban with `personal` set: only the person who placed it can lift it (`myban lift`); `unhardban` refuses it and unbans by anyone else are reversed. If the placer has left the server, the owner can lift it, so it can never be stuck for good.
- **revokefiles**: toggles Attach Files + Embed Links in this channel (default @everyone, or a member/role). **talk**: toggles Send Messages for a role in a channel.
- **antinsfw**: turns Discord's own explicit media filter on for every member (or off). Discord does the scanning and blocking.
- **ownership** (owner only): toggles someone as an antinuke trusted admin, and role guard now lets those people manage it too (`ownerOnly: 'trusted'` in core/middleware.js and the role guard panel's check).
- **dropdownrole** (`aesthetic/commands/dropdownrole.js`): posts a self-role dropdown; picking a role toggles it. Roles with staff permissions, above bounty, managed or @everyone can't go on a menu (checked again on every pick). `add/remove/list/delete`.
- **Fun** (`fun/commands/meters.js`): aura, bitches, dih, iq (fixed per person per day, like `rate`) and lean (sips counted per day, too many goes wrong). Asked for and left out: howgay, howlesbian and howautism, which rate a real member's sexuality or a disability.
- **Slash**: bounty was at 99 of Discord's 100. Every new command sits under one that had room (UNDER in core/slash.js): `/tools access|revokefiles|talk`, `/ban myban`, `/antinuke ownership`, `/server antinsfw`, `/reactionrole dropdown`, `/feed sports`, and the fun ones in `/fun`. Still 99. Typed, each is its own command.
- Checked: every command file loads, the slash list (99, nothing dropped), all migrations on a fresh Postgres, myban/access/revokefiles/sports follow/dropdown picks/ownership against a real database with stand-in Discord objects, and the sports engine through pre, live and full time with an upset.

# Update notes (2026-11-27l): the real pace of messages on bounty.rest/stats

No migration, no new setting. hesis: "do the real pace thing".

- `modules/stats/live.js`: `/api/public/stats/live` also sends `messagesPerMinute`, the messages counted in the last minute. From the first request on, the exact messages total is sampled every 5 seconds (in memory, two minutes kept); the pace is the newest total minus the one from about a minute before, scaled to 60 seconds. Null for the first minute after a start.
- The website shows it under "Messages counted" as "N in the last minute".

# Update notes (2026-11-27k): biolinks are scraped again; the AI is only the fallback

No migration, no new setting. hesis: "Fix biolink commands it says the ai isn't responding if u have to just scrape."

- **Why it broke**: since 2026-11-18 every `bio <site> <user>` was read by the AI (`core/aiweb.js`). Today Gemini answers 429 (quota used up) and Ollama 402 (needs credits), so every lookup failed.
- **Now** (`modules/lookups/commands/biolink.js`): `loadProfile` scrapes the page first, with the scraper from before 2026-11-18 (OpenGraph tags, inline JSON, Next.js data, links, views, badges, Discord, customisation), now sending a normal browser's headers and spotting a bot-check page that answers 200. Only when the site turns it away (403/503, a bot check, no answer) does the AI try; if the AI cannot either, the card hands over the link as before. A 404 is "not found" straight away. Cached 15 minutes as before.
- The card is unchanged; the "read by bounty AI" footer only shows when the AI was the one that read it.
- **Still on the AI and so still failing until Gemini or Ollama has quota**: `ai ask` and the other AI commands, `search tv`, `lookup reddit`, and `lookup spotify` without Spotify keys.

# Update notes (2026-11-27j): bounty's new banner

No migration, no new setting. hesis sent a new banner (the cat on a deck chair in the shallows, fish shadows going past): "just turn it 90 degrees, left. And use it for whatever".

- The picture is tall (658x1170); turned 90 degrees to the left it is 1170x658 with the cat's head to the left.
- `assets/brand/profile-banner.jpg` (1500x600): the middle of it, cut to Discord's 5:2. bounty sets it as its profile banner on the next start (`core/profilebanner.js`), as it did the last one.
- `assets/banner.jpg` (1280x400): the same picture cut wider, for the `update` art, the help banner and `/bot info`'s fallback.
- `assets/banner-thin.jpg` (1280x160) and `assets/botinfo-banner.png` (1800x133, darkened, with "bounty.rest"): the water above the chair, so the strip on `/bot info` and `/changelog` matches. These replace the purple mountains.
- Not changed: the Premium art (`brand/premium-panel.jpg`, `bounty-premium.png`), the wordmark, and the bot's colours (VoiceMaster's rose and the rest).

# Update notes (2026-11-27i): bounty's new profile picture, set by itself

No migration, no new setting. hesis sent the bot's new picture (the cat sitting in sunglasses and a tie): "make it a png ... also on the bot on wispbyte".

- **`core/profileavatar.js`** (new, called from `index.js` next to the banner): works like `profilebanner.js`. On each start bounty compares `assets/brand/profile-avatar.png` with the picture it last set (`.runtime/profile-avatar.sha`) and, if it changed, sets it as its Discord profile picture. A refusal (Discord allows only a few profile changes an hour) is logged and tried again on the next start. Replace the file to change the picture; delete it to stop bounty touching it.
- **`assets/brand/bounty-cat.png`**: now the new cat cut out on a clear 256 square, so the VoiceMaster panel's thumbnail matches.
- The brand icon (`setBrandIcon`) and every card that shows bounty's picture read the live avatar from Discord, so they follow by themselves.
- Not changed: the profile banner (`profile-banner.jpg`), the wordmark and the Premium banner.

# Update notes (2026-11-27h): only big updates go in the updates channel

No migration, no new setting. hesis: "only update about big updates not small things like this in updates channel".

- A release in `modules/utility/update-log.js` can carry `quiet: true`. It still shows in `/changelog` and on the site; `postNewUpdate` in `core/feeds.js` never posts it and looks at the newest release that is not quiet instead.
- #78 to #81 (the lyrics tweaks and the voice fix) are marked quiet. The newest one that is not is #77, already posted, so nothing new goes out.
- From now on: small fixes, tweaks and restyles get `quiet: true`; only a new feature worth hearing about is left loud.
- Not changed: the status channel still says when bounty restarts for an update. No update-log entry for this (nothing people would notice).

# Update notes (2026-11-27g): a song that will not play no longer makes bounty leave and rejoin voice

No migration, no new setting. hesis: "The bot and website I think are breaking please fix, it keeps leaving and rejoining vc and stuff".

- **What was happening** (the console, 11:13): the public audio nodes were having a bad morning. Several timed out or refused connections, and the ones that answered could not play YouTube ("This video requires login"). `trackFailed`'s second step, "the same song on another node", went through `rejoin`: leave the voice channel, wait 2.5 s, join again. With song after song failing, bounty kept leaving and joining.
- **The fix** (`modules/music/commands/music.js`, `trackFailed`): that step now uses `moveOff`, which hands the same call to another node without leaving. When no node can take it, the song is skipped and bounty stays in the channel.
- `rejoin` is still used where the voice call itself dropped (`recover`), which is what it is for.
- **Not fixed by this, and not a bug in bounty**: songs still fail while the public nodes cannot play YouTube. The lasting fix is a Lavalink node of bounty's own in `LAVALINK_NODES`.
- **The website**: Vercel shows no errors in the last 12 hours beyond two one-off fetch failures around last night's deploys, and the bot's API was being reached by the site at 11:08. The dashboard link warning at 10:38 (Cloudflare check) cleared itself. Nothing changed there.
- Checked with a stand-in: a failing song calls moveOff and never rejoin; the second failure skips it.

# Update notes (2026-11-27f): lyrics on the now-playing card

No migration (the setting lives in the server's saved player settings, `lyrics`, off by default). hesis: "Make it so lyrics can connect to the music play embed tho".

- **A new switch in `music player`**: "Lyrics on the card" (`modules/music/player-panel.js`, `player-style.js`). Manage Server turns it on, like the panel's other switches.
- **What it adds** (`cardLyrics` in `modules/music/livelyrics.js`, `addLyrics` in `spotify-card.js`): at the bottom of the now-playing card, under a divider, the same three rows as the lyrics card: next line small, the line being sung in bold at normal size (white, where small text is grey), previous line small. Both card styles. Each row is cut to one row (`CARD_ROW` = 40, 48 for the small ones: the card is as wide as the message, so more fits than beside a cover).
- **How it follows**: the card already moves about once a second for its progress bar, so the lines move with it and cost no extra edits. The lyrics are looked up once per song (`primeLyrics` in the music service) without holding the card up; the block appears when they arrive.
- A song with no synced lyrics, a live stream, or the finished "Played" card has no lyrics block. The private lyrics button and `music lyrics` are as before.
- When many servers play at once the cards slow down together (up to every 10 seconds), and the lyrics on them slow down too.
- Checked with stand-ins, not in Discord: both styles with the switch on and off, with and without lyrics, the ended card, the switch and the panel; all 324 files load.

# Update notes (2026-11-27e): live lyrics are one row each, all in small text

No migration, no new setting. hesis: "Make the lyrics maximise at 1 line, and also use -# not normal text … More than 1 line on a current lyric or previous move the embed around too much".

- **One row per lyric** (`modules/music/livelyrics.js`, new `oneRow`, `ONE_ROW` = 34): a line longer than fits beside the cover on a phone is cut at a whole word and ends in "…", so the card is always three rows high and stops growing and shrinking as the song goes. Wide letters (Chinese, Japanese, Korean, emoji) count twice.
- **The line being sung is small text too** (`-# **line**`): still bold, same size as the lines around it.
- Only the live card. The full lyrics (`lyricsCard`) still show every line whole.
- 34 is a guess at a phone's width, not something measured in Discord: if lines still wrap, lower `ONE_ROW`; if they are cut too early, raise it.
- Checked with stand-ins, not in Discord: long, one-word, Korean, exactly-34 and markdown-filled lines; all card shapes still pass discord.js's checks.

# Update notes (2026-11-27d): lyrics are real text again, cover on the right

No migration, no new setting. hesis, looking at the drawn lyrics card: "Can it not be done through an embed instead of image?", then "Yes real text cover on right please and use a divider if possible idk if you can tho if it's on the right".

- **The live card** (`modules/music/livelyrics.js`, `lyricsFrame`): one quote (`>>>`) with the next line small, the line being sung in bold, the previous line small, and the song's cover as the section's picture. Discord only puts a section's picture on the right, which is where he asked for it.
- **The full lyrics** (`modules/music/lyrics.js`, `lyricsCard`): the whole text in one quote with the cover on the right. Lyrics someone searched for still get one small line with the song and artist on top.
- **The divider** is the quote's bar, on the left of the words. Discord has no upright line that can stand between text and a picture on the right, so that part of the ask could not be done as said.
- **Removed**: `modules/music/lyricsimage.js` (the drawing) and `assets/fonts/lyrics-coverage.json`. Every language is real text now, so the "can this be drawn" check is gone, and following a song no longer uploads a picture on every line (edits send `attachments: []`, which also clears the picture off a card made by the drawn version). The follow lead is back to 350 ms for every song.
- Still only the lyrics: no title, artist, timer or credit line on the card for the song that is playing.
- Checked with stand-ins, not in Discord: six card shapes (live, no cover, stopped, full, searched, full without cover) pass discord.js's own checks, follow edits carry no files, all 324 files load.

# Update notes (2026-11-27c): Premium is switched off (and saved)

No migration. One optional setting: `PREMIUM=on` in `.env` brings Premium back. hesis: "Remove premium, we're removing it for now. We'll re-institute it later. So save it, for when I bring it back." Asked what happens to the extras meanwhile, he chose: free for everyone. Stripe was checked first: no subscriptions and no charges, ever, so nobody was paying and nothing needed cancelling.

**The switch** (`core/premium.js`: `premiumOff()`, true unless PREMIUM=on)
- `isPremiumUser` and `isPremiumGuild` answer yes for everyone, so every gate opens: premium commands, every extra (`core/extras.js`), the higher limits (`limit()`), 3× AI, the premium AI models, the longer AI memory, the assistant's top plan.
- Nothing sells or mentions it: `,premium` and everything under it answers with one line (new `premiumPaused` guard in `core/middleware.js`; bounty's admins still get the real commands) and leaves the help lists and the slash menu (99 top-level commands now); old shop panels and buy buttons answer the same line; `premiumHint`, `extraNote` and `premiumOnlyReply` say nothing about buying; the ⭐ and "Premium:" on command descriptions and the "(Premium)" tags in menus, the settings card, stats, AI models, autopost, welcome cards and bot info are left off (`starText`, and `markPremium` in the registry).
- The dashboard API: `/api/me` and a server's details report `active` (with `paused: true`), so the dashboard unlocks its themes and assistant by itself; `/api/premium/plans` says `off: true` and `ready: false`.
- **Nothing was deleted.** The tables, who was given Premium, gifts in storage, the Stripe code and its webhook, the commands, plans and perks are all as they were. `userPremium` / `guildPremium` still read the real rows.
- Checked both ways with the real command list: off (everyone yes, limits at the premium numbers, no hints, no stars) and `PREMIUM=on` (exactly as before).

**Still live on Stripe, left alone on purpose**: the two subscription payment links and the two gift payment links. Nothing on bounty points at them now, but anyone who kept a link could still pay, and the webhook would still record it. Turning them off in Stripe is a change to the account, so it waits for a yes.

**To bring Premium back**: `PREMIUM=on` in the bot's `.env` and a restart; `PREMIUM_ON = true` in the website's `src/lib/premium-switch.ts`.

- Update #77 (5.61.0) in the public changelog.

# Update notes (2026-11-27b): lyrics are one picture: the cover on the left, the words beside the line

No migration, no keys. New data file `assets/fonts/lyrics-coverage.json`. hesis, with a screenshot of the live card from 2026-11-27a: "Make it so the song cover is on the left of the line, and a lot bigger, sized to match the height of the line next to it, and js square, as an image or sticker or whatever. And remove the timer below, and the lyrics from LCRLIB, and the title and author, all I want is the lyrics."

**The live card** (`livelyrics.js lyricsFrame`, drawn by the new `lyricsimage.js`)
- One picture and nothing else: the cover as a square on the left, the quote line beside it at the same height, then the next line (small, grey), the line being sung (bold, up to two rows, shrinking for a long one) and the line before. No title, artist, timer or "Lyrics from LRCLIB".
- It is a picture because Discord cannot put one to the left of text in a card (a section's picture only goes on the right). See-through WebP, 1200 × 296, about 15 to 60 KB; a new one is uploaded for every line (as often as text was edited before, at most about one a second). Lines now go up 650 ms early instead of 350 to allow for the upload and each app fetching it: a guess, not measured.
- What that costs: the words cannot be selected or copied, a screen reader gets nothing (no alt text, because Discord stamps "ALT" over the cover), each line change reloads a picture (it may flash; not seen in Discord), and it uses more data than text.
- The words have a thin dark outline so a light-theme card does not show white on white.
- Fonts: Inter, then M PLUS Rounded 1c for Japanese, then DejaVu Sans. `lyrics-coverage.json` is the exact list of characters those can draw (made with fontTools; make it again if the fonts change). A song with a letter outside it (Korean, Chinese, Thai, Hindi…) or written right to left (Arabic, Hebrew) is not drawn, decided once per song: it keeps a text card, the three lines in a quote with the cover as the section's picture on the right. Symbols and emoji the fonts lack are left out, not drawn as boxes.
- When the card stops following (song changed, 14 minutes, a newer card) one small line under the picture says why. Kept on purpose: without it the card just freezes.
- The first frame shows the line playing now (it showed a blank first).

**The full lyrics card** (`lyrics.js lyricsCard`, for songs with no timing and for a song someone names)
- The cover on top at the left (the same picture maker, `coverStrip`), then only the words in one quote. No title, artist, hairlines or credit.
- One exception, my call: for `music lyrics <song>` the song's name and artist are drawn beside the cover, because a search can find the wrong song and that is the only way to see which it found.

**Gone**: `coversticker.js` (the cover as an application emoji, from 27a) and the equaliser on the title. `assets/icons/music_eq.gif` stays in the repo and uploaded but nothing uses it. A few `cov…` emoji made in the ten minutes 27a was live are still among the application's emoji; nothing uses them.

- Tested with stand-ins: 14 cases (the picture card, the stop note, a Korean song as text for every line, no cover, the full card with and without a cover, a searched song, following along with the old picture dropped), discord.js accepts every card, the music suite (21) passes, all 325 files load. Looked at the drawn frames on dark and light backgrounds. Not looked at in Discord.
- Update #76 (5.60.1) in the public changelog.

# Update notes (2026-11-27a): lyrics cards with the cover as a sticker

No migration, no keys. One new icon, `assets/icons/music_eq.gif` (uploaded at the next start like the other icons). hesis: "Update song lyrics, add music icons, put the song cover as a sticker on the left of the lyrics. And add an animating emoji icon next to the song title above the lyrics and hairline divider. Make the lyrics use a > line to divide the text and sticker of the song cover."

**Both lyrics cards** (the live one that follows the song, `livelyrics.js lyricsFrame`, and the full text, `lyrics.js lyricsCard`) share one top (`lyricsTop`):
- `### [equaliser] Title`: the equaliser is new, an animated GIF of four bars rising and falling (24 frames, 1.2 s, white like the other icons; stand-in 🎶 until it uploads).
- `-# [microphone] Artist` (the `mp_lyrics` icon).
- A hairline.
- The song's cover as a sticker, on a line of its own (Discord draws an emoji-only line large).
- The words in a quote (`>>>`): the live card's next / **current** / previous lines, or the whole lyrics with the blank lines between verses kept. The quote's bar runs down under the sticker, between it and the words. Discord draws nothing beside a quote's bar on the same line, so the sticker sits at the top of the bar, not level with the words.
- Then a hairline and `-# [note] 1:12 / 3:20 · Lyrics from LRCLIB`.
- `keepIcons` on both, or core/v2.js would take the equaliser off the heading.
- The full card now escapes each line (it sent the text raw: a lyric starting with # was a heading, and `<@…>` could show as a mention).

**The sticker** (`modules/music/coversticker.js`)
- The cover is downloaded (public addresses only, `fetchBuffer`), cut to 128 px with rounded corners and uploaded as one of bounty's application emoji, named `cov` + 12 hex from the cover's address. The same song reuses its emoji, even after a restart.
- At most 150 are kept, the oldest deleted. No underscore in the name, so the icon loader leaves them alone (like `/ai build`'s `shot…`).
- Which cover: the playing track's own (`coverOf`); for a typed search (`music lyrics artist song`), the album cover Apple's catalogue has for the song LRCLIB found (`albumCover`).
- A card waits up to 3 seconds for a new upload. The live card shows a slower one from its next line, so it never holds the lyrics up. No cover, a failed download or a refusal: the card goes without.

- Tested with stand-ins (17 cases: uploads, reuse, two cards at once, missing and broken covers, a typed search's cover, both cards' layout and escaping, a long song still fitting one message at 3,582 characters, a late sticker, the pool), and discord.js accepts every card. The music suite (21) passes and all 325 files load. Not looked at in Discord: whether Discord draws the emoji-only line large inside a card is its call.
- Update #75 (5.60.0) in the public changelog.

# Update notes (2026-11-26s): the voice leaderboard picture is see-through

No migration, no keys. hesis, with a phone screenshot of the board: "Make this a png not a full image".

- `modules/voicemaster/boardimage.js`: the list is drawn with no panel behind it (it was a dark rounded `#2b2a30` card inside the card), so the rows sit straight on bounty's card. Nameplates fade to see-through on the left (`destination-in` over the row) instead of fading into that colour.
- Light text (names, tags, ranks, times) has a soft dark edge, because without the panel a light-theme Discord would show white on white. On dark themes it is not noticeable; on light it reads, a little soft.
- `modules/voicemaster/interface.js`: the picture has no alt text any more. Discord stamps "ALT" on a picture that has some, and on phones it sat over the last row's avatar (rank 10 in the screenshot).
- Checked by drawing a ten-row board with nameplates and badges and laying it on Discord's dark and light card colours, and building the real card (discord.js and the Components V2 checks pass). Not looked at in Discord itself.
- Update #74 (5.59.2) in the public changelog.

# Update notes (2026-11-26r): whole-bot debug sweep; AI answers in seconds again

No migration, no new keys. hesis: "Debug the entire bot", then mid-sweep: "Ai commands and chatbot commands are slow or not working. Fix it if it's a bug or is it the ai api key usage".

**AI: both, and the bot made it much worse** (`core/ai.js`)
- The keys: the three Gemini keys are on Google's free tier (20 requests a day per model). Tonight several models were used up ("retry in 9h") and Google answered "high demand" (503) on the others. The three Ollama keys still answer.
- The bug: a 503 rested only that key, for 20 seconds, so every question asked the same overloaded model once per key, then every other Gemini model the same way, before Ollama was asked. Rebuilt tonight's conditions with stand-ins: up to 27 refused calls and about **42 seconds per `/ai ask`, every time**; AI characters (25-second limit) never reached Ollama, so they **never replied**; and a daily 429 was asked again every hour although Google said nine.
- Now: "overloaded" rests the model for every key (1, 2, 5 then 10 minutes while it repeats) and moves straight to the next model; Gemini stops after two overloaded models in a row or 12 seconds; a daily limit rests for as long as Google says (its RetryInfo, or "retry in 9h1m45s"), 10 minutes to 24 hours; a provider that failed in the last 10 minutes and has not answered since is asked after the others (`health`, `byHealth`), so Ollama answers first while Gemini is down and Gemini is tried first again 10 minutes after its last failure; an Ollama model it does not have is skipped for 6 hours; the card names the Ollama model that really answered (it said `gemma4:31b` while `gpt-oss:120b` answered).
- Same conditions after: about 4 seconds a question (one call), 13 the first time; a character reply in 9; on a normal day Gemini still answers first in one call. 19 cases (normal day, one model out, one overloaded, per-minute limits, all of Google down, Ollama models missing, everything out, deadlines).
- The real fix for "out of requests" is not code: billing on the Google project behind the keys, or a key for another provider. Keys are typed into `.env` by hand.
- `/ai character` description check: 20 seconds instead of 12.

**Found by running everything** (harnesses in /tmp/sec2: every typed command, every slash route, in DMs and as an app elsewhere, everyday events at every engine, and a new one, `clickfuzz.mjs`, that presses every button and menu the commands post and submits every form they open, three layers deep: 2,542 controls, 1,501 presses, 172 forms)
- **Giveaways**: a new giveaway was saved with message ID `'0'` until its card was posted, and message IDs are unique across every server. Two starts at the same moment anywhere: the second failed. One row ever left with `'0'` (a restart between saving and posting): every giveaway start everywhere failed until it was removed. Now a stand-in no message can have (`p` + 18 hex). A row already stuck at `'0'` in the live database (not checked: no access from here) no longer blocks anything.
- **Logs**: a log channel without bounty's webhook (Manage Webhooks missing when logs were set up, or the webhook deleted) got its batches as one card; ten entries came to 42–56 components, past Discord's 40, so the batch was refused and those logs lost. Sent as embeds now, like the webhook path.
- **Four forms that could never open** (a label over Discord's 45 characters): `/customise namestyle` → Colour (two labels), the embed builder's Import JSON, and a generator's status bar (Battery). A scan of every form, button and menu label found no more.
- **`/image` as a slash command had no way to give it a picture**, so all 47 edits worked on your avatar; and `/ai describe` on slash could never work (it needs a picture). New `slashAttachment` on a command (core/slash.js) adds an optional `image` upload box to its guessed options: `/image …` (47), `/ai ask`, `/ai describe`. Still 100 top-level commands; `/image` 4,984 of 8,000 characters.
- `/image` download failures said "Something broke"; now "I couldn't download that image".
- Start-up warnings gone: DEP0198 (the hash command's support check made SHAKE hashes without a length) and MaxListenersExceeded (13 message and 11 ready listeners are the design; `setMaxListeners(40)`).
- The website link: bounty also leaves its address in a website database for when Cloudflare stops its POST, and that database (`hyskuzxtrxradvnwrjzv`, from the Lovable days) no longer exists, so the console said "could not leave bounty's address (ENOTFOUND)" every two minutes and "dashboard not linked". The dashboard was fine (the website reaches bounty by its `BOT_API_URL`; its health page answered). Now the database in this `.env` (`NEXT_PUBLIC_SUPABASE_URL` + `_ANON_KEY`) is tried first, one that does not exist is rested an hour, each reason is said once, and a signed request from the website in the last hour turns the warning into one note.
- Checked and fine: all 324 files load in the bot's order; 94 tables and 818 columns match the migrations; 63 raw SQL statements; every button namespace has a handler. Left alone: the economy casino's circular import (documented, works in this order), username drops pausing on Discord's 429 (by design), music node outages (public nodes).
- Not run live: these are stand-in tests. Music was not exercised (its stand-in has no player).
- Update #73 (5.59.1) in the public changelog.

# Update notes (2026-11-26q): AI characters (`/ai character`)

**Migration 0057** (`ai_characters`), applied at start-up. No new keys. hesis sent a TikTok of another bot's "chatbot" (a named AI with a personality and a picture that answers in chat) and said: "add this, in bounty's styling / design. If we have it already, dont." bounty had `ai channel` (bounty itself chats in one channel) and nothing with its own name and face, so this is new. It is bounty's own version: the cards, the wording, the rules and when it speaks are not copied from the other bot.

**What it is**
- Staff with Manage Server make a character: a name, a description of its personality and, if they like, a picture. On its card they pick up to 5 channels for it, and it answers there under its own name and picture. 3 characters a server, 10 with Premium (`LIMITS.aiCharacters`).
- `/ai character panel` (typed: `,ai character`, or `,chatbot`, `,characters`, `,aichar`) is the card: every character, New character, and per character On/Off, how it answers, Edit, Picture, the channel menu, Forget chats and Delete (asks first). The typed and slash commands do the same one at a time: `create`, `edit`, `picture`, `channel`, `on`, `off`, `delete`.
- Files: `modules/ai/characters.js` (rules, store, webhooks, the listener `CharacterEngine`, the cards and their buttons) and `modules/ai/charactercmd.js` (the commands). The command file is deliberately not in `commands/`: everything exported from a `commands/` folder is loaded as a top-level command, and that pushed the list to 101 and dropped `/utility` in the first test run. The slash list is still 100, and `/ai` is 2,219 of its 8,000 characters.

**How it speaks**
- Through a webhook bounty makes for the character in each of its channels, so it needs **Manage Webhooks** there. The channel menu says so per channel ("bounty needs Manage Webhooks there", "that channel already has 15 webhooks", "bounty already chats there itself" for the `ai channel`).
- The picture is cut to 256×256 and kept in the table, because a pasted link stops working and a Discord upload's link expires within a day. The webhook carries it, so nothing is fetched when it speaks.
- Only the webhook's ID is stored. Its token is never stored, logged or sent to the site: Discord gives it to bounty when it asks for a webhook it made. A webhook someone deletes in Server Settings is made again the next time the character speaks. When Discord cannot be asked (an outage), nothing is remade, so there is never a second one.
- It can never ping: every send has an empty `allowedMentions`, and the AI's text already has `@everyone`, `@here` and role mentions taken out.

**When it answers**
- By default: when someone says its name as a word of its own ("Vex" does not match "Vexing"), or replies to one of its messages. With two characters in a channel, the one replied to wins, then the one named first.
- A character can be switched to "every message". It then stays out of replies to other people and messages that mention someone, answers one at a time, and leaves 6 seconds between unasked replies. The card says plainly that in this mode the AI reads everything typed in those channels.
- Never: messages starting with the prefix, `@bounty …` (that is bounty's own AI), the server's `ai channel`, bots and webhooks, a blacklisted server.
- It remembers the last 12 turns per channel for 30 minutes (the same memory `ai channel` uses), and "Forget chats" clears it.

**Whose allowance**
- Not the sender's. A character can answer someone who never asked for AI, and that should not use up their own 40 a day. Each server has its own allowance for character replies: `AI_CHARACTER_DAILY` (default 200 a day, 3× in a Premium server), and one person can use at most `AI_CHARACTER_PER_PERSON` (default 50) of it. When the server's runs out the channel is told once, with when it is back; a person over their share is just not answered.
- `AI_CHARACTERS=off` in `.env` switches every character off (the card says so). These three are optional; nothing has to be added to `.env`.
- This is the part to watch: it runs on bounty's shared AI keys. 200 a day in every server that sets one up could be a lot. Lower `AI_CHARACTER_DAILY` if the keys run out.

**Lines a description cannot move** (my call, not from the other bot)
- The character says it is an AI when someone sincerely asks, and never claims to be a real person, a member, staff, bounty or Discord.
- No flirting, dating or romantic roleplay, and nothing sexual. bounty's servers have many teenagers in them, and a bot that plays someone's girlfriend is not something I will build.
- No slurs, hate or bullying; teasing and "roasting" are fine. Nothing that helps with self-harm, drugs or anything illegal, and it drops the act for someone who seems to be really struggling.
- These are in the prompt after the description (`systemFor`), so a description cannot overrule them. When a description is written or changed, the AI is also asked whether it crosses one of them (`reviewPersona`) and the person is told what to take out. If the AI cannot be asked, the description is let through and the prompt rules still hold.
- A name cannot be a member's username, display name or nickname, and cannot contain Discord, bounty, everyone/here or staff words (admin, mod, owner, support, official, system), so nobody takes a character for the real thing.

- Tested with stand-ins for Discord, the database's real tables and a stand-in AI: 95 cases for the rules, webhooks, when it answers, the allowance and the cards and buttons (discord.js validated every card and form), 24 for the typed and slash commands, and the real command list rebuilt. **Not run in a real server**: no real webhook was made and no real AI wrote a reply in character.
- Update #72 (5.59.0) in the public changelog.

# Update notes (2026-11-26p): music plays where you are, and one player card

No migration, no keys. hesis: "make it so bounty can just play music anywhere I don't like the repeated embeds in music chat".

**Where a request plays** (`whereFor` in `modules/music/commands/music.js`, used by `play` and by songs picked on a card)
- It plays in the voice channel the person asking is in. Before, a server with a 24/7 channel (`music home`) sent every request there, whoever asked and from wherever.
- The 24/7 channel is now where bounty waits. A request from someone in no voice channel still plays there. When the music elsewhere ends, bounty goes back within about a minute (the queue is left, then `keepHomes` sits it down again; a queue under 20 seconds old is left alone so a first song is never cut off while it starts).
- Music with people listening is not pulled away. In the 24/7 channel it takes requests from anywhere, as before ("in #Music, hop in to listen"). In any other channel the person is told where it is playing ("Join it, or stop that first"), as before.
- New: music playing to a channel with no people in it gives way. Its session ends and the song starts where the person asking is. Other bots do not count as listeners.
- `music home`'s description and its two answers say this now. This reverses the earlier rule that with a 24/7 channel bounty "never follows people into their own VCs".

**One player card**
- A new song no longer posts a new card and leaves the last one behind without its buttons. The card of the song before is changed into the new song's card where it stands while it is still the newest message in the chat; once anything has been posted under it, it is deleted and the card is posted afresh at the bottom. Either way there is one.
- When the music stops, the card stays as it did (last song, no buttons) and is remembered (in memory, per server). The next card shown in that server takes its place the same way, so stopped cards do not pile up either. After a restart the one left-over card is not known and stays.
- `music nowplaying` moves the card to the bottom of the chat it is used in and removes the old one (it used to leave it without buttons).
- The picture on the larger card styles is replaced with the card (the edit sends the new file and drops the old one).
- Not changed: the short answers to a command ("Added … to the queue") and the one-line notes (sleep timer) are still posted.

- Tested with stand-ins for Discord and the audio server: 11 cases of where a request plays, and 10 of the card (in place, after chat, queue end, starting again, stop, a new session, `nowplaying` in another channel, a card someone deleted). Not run in a voice channel.
- Update #71 (5.58.0) in the public changelog.

# Update notes (2026-11-26o): `/ai build` shows the files it made

No migration, no keys. Found while drawing the builder for the website's new AI demo, before anyone had run a build: the finished card attached the site's files (index.html, styles.css, script.js and the one-file copy) but named none of them, and a Components V2 message only shows a file that a File component names. So the screenshot showed and the files did not.

- `modules/ai/build.js`: the finished card lists each file with a File component, the one-file site first, then the separate files. The line above them reads "The separate files are under it."
- The private view of a file longer than the card can show did the same (attached the whole file without naming it); it now carries the file under the part it shows.
- The one-file copy can no longer take the name of a file the model wrote (a site titled "Index" or "About" got `index.html` or `about.html` twice): it becomes `<name>-site.html`.
- Checked the way the feature was: stand-ins for the provider and Discord, with discord.js validating every card. Still not run with a real key.
- The website's homepage now has an AI section with three animated scenes (`/ai ask`, `/ai key`, `/ai build`) that copy these cards; when a card here changes, `src/components/ai-demo.tsx` on the site changes with it.
- Update #70 (5.57.1) in the public changelog.

# Update notes (2026-11-26n): your own AI key, and `/ai build` with thinking pills

**Migration 0056** (`ai_user_keys`; runs on start). No new keys needed. hesis: "Make it so people can link their own api key to bounty, so when they use /ai ask it detects the model and company logo, and then responds with that model. Also add /website build … make the website build send embeds of the bot's thinking … like Claude sends pills of its thoughts. Embed -> button -> thought in code or code create or edit … multiple embeds like 20, in a row … cv2, and thin, like one line, and a small button underneath. Like a thinking icon", then "make it send images in the thought pills, of the work it's doing … make it an emoji not a full image so it gives the Claude look … and then a dropdown to make it show the image in full".

**Your own key (`/ai key`, also `,ai apikey` / `byok` / `mykey`)**
- `core/byok.js`. The key goes in through a private box (a modal), never a message. A key typed after the prefix command is deleted and the person is told to make a new one.
- Which provider a key belongs to is worked out from its shape, then proved by asking that provider for its model list: Anthropic, OpenAI, Gemini, xAI, Groq, OpenRouter, DeepSeek, Mistral. A key that no provider accepts is refused. The chat models are kept (up to 60), ranked newest and most capable first, and the first becomes the default; the panel's menu changes it.
- Stored in `ai_user_keys` encrypted (AES-256-GCM; the secret is `BYOK_SECRET`, else `DASHBOARD_SHARED_SECRET`, else `DISCORD_CLIENT_SECRET`). Only the last four characters are kept readable, for the panel. If that secret changes, saved keys can't be read and people are told to link again. Refusals from a provider are put in bounty's words and never repeat any part of the key.
- `/ai ask`, its Reply button and the retry button use the person's key when it is linked and switched on: their model answers with bounty's persona and the maps/pictures brief, the card names the model with its company's logo (the logos bounty already downloads), and the small print says "Your own key". Nothing is taken from bounty's daily allowance. Other AI commands (image, summarize…) still use bounty's AI.
- Thinking counts towards the answer size on every provider and current models think whether asked or not, so each request leaves room for it; a model that allows less than was asked for is asked again with what it allows.

**`/ai build <idea>` (also `,ai website` / `site` / `web`)**
- It is under `/ai` because bounty is at Discord's limit of 100 top-level slash commands. Own key only: two builds per person per ten minutes, one at a time per person, three at a time in all.
- `modules/ai/build.js`. The steps are the real work: the plan, each file (index.html, and styles.css and script.js when needed), a screenshot, a review of the screenshot and files with up to four fixes, a second screenshot if anything changed, then a card with the files, the whole site as one `.html`, and the screenshot.
- Each step is its own thin Components V2 card: one small line ("Thought …", "Planned 3 files", "Created index.html · 120 lines", "Edited styles.css") with a thought-bubble button underneath. The button answers privately with the whole thought, the file's code (the full file is attached when it is long) or the change as a diff. A step in progress shows the spinner ("Creating index.html…"). Up to 24 cards a build.
- **Thinking is real where the model shares it.** Claude: asked the way each generation accepts (per Anthropic's docs: Claude 5 and Opus 4.7/4.8 take adaptive thinking and return the text only as a summary when asked; Claude 4.5 and older take a thinking budget), and bounty remembers which one a model took. Gemini: thought summaries. DeepSeek, Grok, Groq and OpenRouter: their reasoning field when they send one. OpenAI doesn't share its thinking on this API. When there is none, the model's own planning notes are shown instead, labelled "Planned", not "Thought".
- **Screenshots** (`modules/ai/preview.js`): the files are served for a few minutes at `/preview/<random token>/` on bounty's own API (sandboxed page with no origin, no forms, not indexed, never cached; the address is never shown), Microlink takes the picture, and the page is forgotten a minute later. The picture sits in the step's line as a small rounded emoji (uploaded to the application as `shot…`; the newest 300 are kept), with a menu to see it full size. If the emoji can't be made the picture goes at the side of the card; if no screenshot can be taken the build carries on without one. Microlink's free tier allows about 50 screenshots a day; `MICROLINK_API_KEY` lifts that.
- The builder is told never to copy a real company's site, logo, or login or payment pages, and to build a clearly fictional version if asked.
- New icon `think.png` (a thought bubble). Model names read properly now: "Claude Sonnet 5.5", not "5 5"; dated ids ("gpt-5-2026-08-01") lose the date; OpenRouter ids are named by their last part.
- **Tested** only against stand-ins for the providers, the screenshot service and Discord (linking, each provider's answers and thinking, the size and thinking fallbacks, a whole build with every card checked by discord.js). Not run with a real key or in Discord yet. The first real build is the test of the screenshot address being reachable from outside.
- Update #69 (5.57.0) in the public changelog.

# Update notes (2026-11-26m): Server Settings opens on servers with a banner or emoji

No migration, no keys. Found in the console after the last restart: opening Server Settings on the dashboard failed ("Invalid size provided: 600") on a server with a banner. Discord's picture links only come in sizes 16, 32, 64, 128, 256, 512, 1024, 2048 and 4096; the overview asked for the banner at 600 and for emoji at 96, and the bot profile page for bounty's banner at 600. They are 1024, 128 and 1024 now (`modules/dashboard/serversettings.js`, `looks.js`). The tests before used stand-ins for discord.js's link makers, which is why this got through; the three sizes were checked against @discordjs/rest's own CDN class this time.

- Update #68 (5.56.2) in the public changelog.

# Update notes (2026-11-26l): lookups read their keys again

No migration. hesis: "The valorant isn't working and it's there, not pulling from env properly." He was right: bounty read only 17 of the 32 settings in its .env. REDIS_URL and every key from SPOTIFY_CLIENT_ID down were lost, so Valorant (HENRIK_API_KEY), Last.fm (LASTFM_API_KEY), Spotify, YouTube, Twitch and Genius said "not set up yet" and Redis ran on its in-memory stand-in.

- **Why (most likely; the file's values are never read here, so this is from which keys went missing):** dotenv lets a quoted value run over several lines. A value that opens a quote it doesn't close on its own line runs on until the next line that ends in a quote, taking every key in between with it. It also reads a value starting with # (CHECKOUT_BG's colour) as a comment, so as empty. The file's values were never read here; the shape was worked out from which keys went missing (a run of whole lines, the first one that kept its key lost the next) and reproduced with a test file.
- **Fix** (`core/env.js`): after dotenv, every `KEY=value` line is read again on its own (a quote opened and not closed, or closed and not opened, is dropped; ` # …` after a space is a comment, a # at the start is kept). That value is used whenever dotenv lost the key, left it empty or read it differently, unless dotenv's value is a real multi-line one (no `KEY=` line inside it, like a PEM key). The console says how many settings were read and names (never values) the keys only the second reading found, with the line number of each line that opens or closes a quote on its own, so the file can be tidied.
- After the restart at 19:23 bounty read all 32 settings, and dotenv read them on its own: the file had changed since 18:55 (LASTFM_API_KEY was put in then), so whatever broke it went with that edit. The second reading stays as a guard and names any key it has to rescue.
- Last.fm needs only LASTFM_API_KEY; bounty does not use the shared secret.
- Update #67 (5.56.1) in the public changelog.
- Checked against a test file shaped like the fault (an unclosed quote on DATABASE_URL closed at the end of REDIS_URL's line, another on DASHBOARD_PORT closed on the last line, # colours, a real three-line value): dotenv alone kept 9 of 15 keys, the new reading all 15, with the multi-line value unchanged.

# Update notes (2026-11-26k): design your welcome card and bounty's profile on the dashboard

No migration, no keys. hesis sent three screenshots of another bot's site (a ticket button editor with emoji, title and colour; a welcome card designer with fonts, colours, overlay and a live preview; a custom bot profile page): "Add all of this if you haven't." The ideas are taken; the fields, words and look are bounty's.

- **Welcome card designer** (`modules/dashboard/looks.js`, GET/PUT `guilds/:id/greetcard`, POST `guilds/:id/greetcard/preview`). The picture card on welcome, goodbye and boost messages takes a design now: font (nine bundled ones, `CARD_FONTS` in core/welcomecard.js), text colour, accent colour, a colour overlay from 0 to 100 (80 draws it exactly as before), background picture, its own title ({server} allowed, 40 characters) and switches for the member number and the server icon. Saved in `greet_configs.image_card` beside `enabled`, `color` and `background`, so `,welcome card …` keeps working; a card saved before today draws as it did. The preview is drawn by `renderGreetCard`, the same code the greeting uses, with the person's own avatar and the server's real name, icon and banner, at most 40 a minute per person. Fonts, colours, the overlay and the background are the `greet.cardstyle` extra like `,welcome card color` (a save that changes them without Premium is refused with 402 and says so); the title and switches are free. `GreetingEngine` passes the design through (`cardStyle` in greetings/engine.js).
- **Bot profile** (GET/POST `guilds/:id/botprofile`, pictures through POST `guilds/:id/botprofile/upload`, the second path allowed a 1.4 MB body). bounty's nickname, picture, banner, bio, pronouns and name colour in one server, done the way `/botprofile` does it (PATCH `/guilds/:id/members/@me`; the name colour reuses `setNameColour` from botprofile.js, so the "bounty colour" role, gradients with Enhanced Role Styles and the named styles behave the same). The GET says what Discord has now, which colour role shows, and whether bounty has Change Nickname and Manage Roles. Pictures are checked by their first bytes, 1 MB at most. Audit log reasons say "Dashboard · <name>". Status and activity are one for every server, so they are not on it.
- The ticket panel editor needed nothing new from the bot: PUT `guilds/:id/tickets/panels/:id` already took every field.
- Update #66 (5.56.0) in the public changelog.
- Checked with stand-ins: the card's free fields saved, a styled save refused without Premium, a bad font, an http background and a wrong kind refused, three previews drawn (default, styled, pixel with the pill and icon off); the profile read, a nickname, a nickname over 32, a picture on the wrong path, a real PNG uploaded, a text file refused as a picture, pronouns, removing the colour, a full reset, an unknown change.

# Update notes (2026-11-26j): AI answers with maps, pictures and links

No migration, no keys. hesis: "with our AI … make it so you can ask ai like, anything and it has stuff for it. Eg google maps like Gemini has, or Apple Maps, or images inside the response embed to show stuff. Or links. To make it look like a real ai response. Dependent of the question. Eg someone gives a Roblox avatar, … and you ask, where is England, it says where, and shows an image circling England."

- **`modules/ai/rich.js`** (new). `/ai ask`, its Reply button and @bounty mentions (not the shared AI channel) add `SHOW_PROMPT` after the person's persona: the model ends its answer with one line, `[[show {"place": …, "picture": …, "roblox": …, "links": [...]}]]`. `splitShow` takes it off before the answer is shown or remembered (also half a line cut off at the length limit); `guessShow` fills in for a model that forgot it ("where is …", "what does … look like", "roblox user …"). Nothing the model wrote is shown as it is; each extra is looked up again:
  - **place** → a map (below), Google Maps and Apple Maps buttons, and a small line with the name, what it is in and its coordinates.
  - **picture** → Wikipedia's page summary for that title: the lead picture (SVG flags and logos use Wikipedia's PNG of them) and a Wikipedia button. Skipped for disambiguation pages and anything that reads as explicit or gory; next to a map only the button is kept.
  - **roblox** → Roblox's own API: the account (banned ones left out), its full-body avatar and a profile button.
  - **links** → kept only when they open: https, a public address (`assertPublicUrl`, now exported from core/canvaskit.js), not a 404, at most three, no Discord invites. Checks are cached for a day.
  - Every lookup has its own time limit (map 9 s, others 6 to 7 s); one that fails is left out and the answer still comes.
- **`core/aimap.js`** (new) draws the map itself, no map service's tiles: Natural Earth's outlines (public domain) packed into `assets/maps/world.json.gz` (1 MB; `assets/maps/build.mjs` rebuilds it), loaded on first use and let go after 30 idle minutes. Countries and named parts of one (England, Scotland, Wales, Northern Ireland, Flanders, the Azores…) are found there by name; anything else goes to OpenStreetMap's Nominatim (one request a second for the whole bot, named user agent, cached 30 days, credited on the picture). The place fills about half of a 1200×675 picture (a point gets about 14° around it), drawn in bounty's dark colours with borders, lakes, country names and cities, the place in rose, a hand-drawn rose circle round it and its name in a pill. Far-off parts are coloured but not framed (France without French Guiana; the US is framed on the contiguous states). Islands near the main part are kept (Japan, Indonesia), and places across the date line draw on one side (Fiji, Russia).
- `ui.js` `answerCards` takes `extras`: the picture, small line and buttons go in the last card above the small print, with the map as an attachment on that message. The @bounty reply attaches the map and pictures as files with the buttons underneath.
- `/ai` help and the `ai ask` description mention it.
- Update #65 (5.55.0) in the public changelog.
- Checked: maps for England, France, the US, Japan, Indonesia, Russia, Fiji, Luxembourg, Northern Ireland, "uk" and (with stand-in Nominatim answers) the Eiffel Tower and Texas; the hidden line in a code fence, cut off, empty and missing; a 404 link and a Discord invite dropped; a disambiguation page skipped; a full `/ai ask` through the job runner with a stand-in AI provider for "where is england" (map, caption, Google/Apple buttons) and "what does a red panda look like" (picture, Wikipedia and a checked link).

# Update notes (2026-11-26i): Server Settings on the dashboard

No migration, no keys. hesis (with 17 screenshots of Discord's own Server Settings on a phone): "Add server settings to the dashboard, make it so it includes everything bounty can see or edit … make the my server as discord like as possible but in bounty's styling."

- **`modules/dashboard/serversettings.js`** (new), behind GET/POST `guilds/:id/server` and POST `guilds/:id/server/upload` in `server.js` (Manage Server or the owner, like the rest of the dashboard):
  - GET with no `part` sends the overview: the server (name, picture, inactive channel and timeout, system channel and its four flags, default notifications, verification, explicit image filter, 2FA, the vanity link, the server tag read from the owner's `primaryGuild`, and whether invites or DMs are paused), its channels, roles (member counts from Discord's `/roles/member-counts`, the cache if that fails), emoji, stickers, the slot limits for the boost level, and `can` / `bounty`: what the person and bounty may each do, so the site greys out what either side can't.
  - `part=invites|bans|webhooks|templates|audit|automod` loads one list on demand. Each needs the person's own permission (Ban Members for bans, View Audit Log for the log, and so on) and bounty's; a webhook's token is never sent.
  - POST `{ op, … }`: `overview` (name, inactive channel/timeout, system channel and flags, notifications), `icon`, `emoji.upload` / `rename` / `delete`, `sticker.upload` / `edit` / `delete`, `invite.delete`, `pause` (invites or DMs, 24 hours, Discord's incident actions), `webhook.delete`, `template.create` / `sync` / `delete`, `automod.edit` / `delete`. Deleting anything needs `confirm: true` (409 otherwise, so the site asks first). Pictures arrive as data URIs, checked by their first bytes, not the name (icon 1 MB, emoji 256 KB, stickers 512 KB PNG/GIF); only the upload path takes a body that big.
  - Channels, roles, unbans, new invites and new webhooks go through `serveractions.js`'s `prepare` / `perform`, the same checks the assistant uses (the person's permission and bounty's, role order, antinuke), with `via: 'settings'`, which words refusals for the settings page and puts "Dashboard server settings" in the audit log reason.
- Things Discord doesn't let a bot do are shown read-only with a line saying so: the server tag, the custom invite link, 2FA for moderation (owner only), and moving channels or roles in the list.
- Update #64 (5.54.0) in the public changelog.
- Checked with stand-ins for Discord: the overview, the invite list, bans refused to someone without Ban Members, an overview change (flags), a change refused to someone without Manage Server, renaming and deleting an emoji (409 without `confirm`), a renamed text file refused as a picture, pausing invites, an unknown op.

# Update notes (2026-11-26h): VoiceMaster in bounty's colours; "you can configure this" after posting

No migration, no keys. hesis (with a screenshot of the VoiceMaster panel): "Make voicemaster's default match bounty's theme. Also when someone posts something like a gw or ticket that's configurable, make it do a hidden message to them that says 'You can configure this with /config or the button below' which takes them to the config embed of the thing. Not an embed, a message. Make the button gray. And make the voicemaster image png not full img."

- **VoiceMaster's default look** (`modules/voicemaster/interface.js`): the side colour is bounty's rose (`#c182a2`, the one Premium's cards use, was `#bdc8df`), the icons (`assets/icons/vm_*.png`) are recoloured to the same rose as the `prem_*` icons (same script, uploaded again as `vmr1_*`), and the picture beside "Button Usage" is bounty's cat cut out on a see-through square (`assets/brand/bounty-cat.png`, sent with the panel as `attachment://bounty-cat.png`; `attachments: []` on every edit so copies never stack). The default picture is now `bot` (the cat); `server` and a link still work.
  - The "Panel text & look" form saves every field, so servers that only changed the title had the old colour and `server` stored too. Layouts saved before today that still hold exactly those old defaults get the new ones; saving the form now stores `v: 2`, after which whatever is picked is kept.
  - `LOOK` is `vmr1`, so every posted panel is redrawn once after the new icons are uploaded, no reposting needed.
- **"You can configure this"** (`core/confighint.js`, called from the slash handler after a command has worked): `/giveaway start`, `/giveaway react`, `/giveaway button`, `/voicemaster setup`, `/voicemaster interface` and `/apply panel` get a private plain message, "You can configure this with </… config> or the button below.", and one grey **Configure** button that opens those settings privately, through the same checks as the command (`runPipeline`). It is only sent to people who pass the settings command's permissions (fake permissions included: `mayRun` in core/middleware.js), so a giveaway host without Manage Server isn't pointed at a panel that would refuse them. `/ticket setup` has no single settings panel in Discord, so its button is a link to the dashboard's Tickets page (link buttons are grey too) and the message names `/ticket title`, `/ticket color` and `/ticket topic`. Typed commands don't get it (a typed command can't answer privately). When a command gave no reply of its own, the note is the reply instead of "Done.".
  - `slashNameFor(words)` in core/slash.js gives the words to type for a command path from the route table, for the `</name:id>` mention.
- Update #63 (5.53.0) in the public changelog.
- Checked: the panel with nothing saved, with the old defaults saved, with them chosen after the change and with a server's own colour; the note for a manager and not for someone without Manage Server; the ticket link; the Configure button opening the giveaway settings privately and refusing someone without permission; an unknown path ignored.

# Update notes (2026-11-26g): design your giveaway card, and winner forms

Migration 0055 (the `giveaway_claims` table), runs at start. discord.js goes to ^14.28.1 (npm install on deploy), which reads Discord's newer form parts (radio buttons and checkboxes). No keys. hesis sent three screenshots of another bot's giveaway message customizer, its winner form and an ended giveaway with a "fill in winner form" button: "Add this". The idea is taken; the fields, words and look are bounty's.

- **Message design** (`modules/giveaways/design.js`): `{ title, description, colour, image, thumbnail, footer }`, kept in the server's giveaway settings and copied into each giveaway when it starts (`settings.js` `normalizeSettings` / `snapshot`), so changing it never changes a running giveaway. With one set, the cards bounty posts itself use it (`designedCard`): title as a heading with the thumbnail beside it, description, picture, then under a line the result once it has ended and the footer as small print, the colour down the side, and the usual "how to enter" line and Enter / View entries buttons. Variables: {prize} {winners} {host} {entries} {ends} {ends.date} {emoji} {server} {requirements}. Giveaways on someone's own message (`react`) and in the host's own words (`button`) keep their own look. Pictures must be https://.
- **Winner form**: `{ title, questions (up to 5, Discord's limit), sendTo }`; each question a short answer, paragraph, dropdown, choice (radio, 2 to 10) or a yes/no checkbox (always optional: Discord can't require one). A dropdown with no options or a choice with fewer than two becomes a short answer. When a giveaway with a form ends, the result (in the channel, the winners' thread and each winner's DM) gets **Fill in winner form** beside a "Giveaway message" link, and says the winner fills it in. Only current winners can open it. Answers go into `giveaway_claims` (one row per winner, sending again replaces it and says so) and to the host by DM, or to the channel picked for them.
- **`giveaway claims [message_id]`** (aliases forms, answers, claim): who sent the form and what they answered. The host, Manage Server or a giveaway host role. Slash replies are private; the typed command DMs it to you.
- **Dashboard** (`modules/dashboard/collections.js`): GET/PUT `guilds/:id/giveaway-design` (checks and saves both; also sends the entry mode, the reaction and the server's own winner message, so the site's preview ends the way the real card does; the message's and the form's limits are sent apart, as both have a title and a description) and GET `guilds/:id/giveaway-claims` (the last 50 answers). The site's Giveaways page has Message and Winner form views with live previews.
- `/giveaway config` → Messages now says whether the server has its own card and a winner form, with a link to the dashboard page.
- Update #62 (5.52.0) in the public changelog.
- Checked against the test database: settings and snapshot, a sixth question dropped, a one-option choice turned into a short answer, the modal through discord.js's own ModalBuilder, a real ModalSubmitInteraction with all five kinds of answer, a loser refused, the host's DM, a resubmission replacing the first, `giveaway claims`, and the slash payload (still 100 top-level commands).

# Update notes (2026-11-26f): the status channel says what an update brings

No migration, no keys. hesis: "In status make it say updating, and what it's updating, instead of restarting."

- `core/feeds.js`: a deploy puts the new files on disk first and restarts bounty after, so on its way down bounty reads CHANGES.md again and compares it with the note it started with. Newer notes mean an update: the status channel gets **"bounty is updating"** with what each brings (the words after the colon in each `# Update notes (…):` heading, up to three, "And N more" after that) and "It will be back in a moment". No newer note means a plain restart, which still says "bounty is restarting".
- When it comes back after an update the card says **"bounty is online, updated"** and "Now running: …" with the newest note's words. "Back after N away" counts from either kind of goodbye.
- So the heading of each note here is now public, in bounty's status channel: keep it short and in plain words, as the ones above are.
- This deploy itself still says "restarting": the copy that is shutting down runs the code from before this change. The next deploy says "updating".

# Update notes (2026-11-26e): avatar and banner get Global / Server; the voice leaderboard looks like Discord's member list

No migration, no keys. hesis: "Update banner and pfp cmd to have global and server button" (a screenshot of another bot's `,banner`), and "Make voice leaderboard more like this with their nameplate, namestyle, and role color in server. And tag" (a screenshot of Discord's member list).

- **`avatar` and `banner`** (`modules/lookups/commands/lookups.js`, `registerPictures` in index.js): the card has **Global** and **Server** buttons in a server (the picture shown has its button greyed). Global is the profile picture or banner everywhere; Server is the one set for this server only (member avatar or member banner), or a line saying they have none here. The buttons redraw the same card; anyone can press them. `banner` opens on the server one when someone only has a server banner. The png · webp (· gif) links are under the heading. `avatar server` still works; `banner` got no subcommand so its slash form stays `/banner`. In DMs there are no buttons.
- **Voice leaderboard** (`modules/voicemaster/boardimage.js`, redrawn): one dark card in Discord's member-list colours, a row per person: the rank (gold, silver, bronze for the top three), their server picture with its avatar decoration, their name in their display-name font and their top role's colour (a gradient for an enhanced role colour; their own name colours where they have no coloured role), their server tag as a pill with its badge, the time after a speaker where Discord shows an activity, and their badges in a dark pill on the right. Their nameplate runs behind the row from the name to the edge, fading in from the left. Hairlines between rows from the name, as in Discord. Two columns past ten.
  - Data: the raw API user (`GET /users/:id`: nameplate, name style, decoration, server tag) once per person per six hours, turned into a discord.js user for the badges; the member from the cache or one fetch. The helpers are the ones `,userinfo`'s strip uses, now exported from `core/usercard.js` (`runsOf`, `nameplateUrlOf`, `decorationUrlOf`, `PLATE_TINT`).
- Update #61 in the public changelog mentions both.
- Checked with stand-ins: every avatar/banner case (both pictures, DMs, none anywhere, only a server banner, pressing Server then Global); the board with nameplates, four name fonts, gradients, tags, decorations missing, seven badges, one and two columns; `buildLeaderboard` against the test database.

# Update notes (2026-11-26d): the public changelog caught up (#60, #61); bounty's new banner

No migration, no keys. hesis: "Make sure changelog is being updated and also use the image I sent for bots banner".

- **Changelog** (`modules/utility/update-log.js`): the public update log had stopped at #59 (5.49.0, 22 November) while the work went on. Two releases added: **#60 5.50.0** (25 November: `spotify play` voice notes and full song in voice, lyrics that follow the song, compact lookup cards, the new Valorant / Last.fm / Minecraft / Roblox cards, `/bot info` as a picture, four server stats looks, Premium gifting, sending from the dashboard as bounty) and **#61 5.51.0** (26 November: giveaway gift links and `--from`, ban and kick messages, Black Tea, cards or embeds, pronouns, the voice leaderboard, Premium in rose). Every command named in them was checked against the registry. On start the updates feed posts the newest one in bounty's server, as it does for every release. From here on, each change that people would notice gets a line in the top release (or a new release) as well as a note here.
- **Banner** (hesis's picture of the sleeping cat):
  - `assets/brand/profile-banner.jpg` (1500x600, Discord's 5:2): bounty sets it as its Discord profile banner on start when the file changes (`core/profilebanner.js`, called from the ready handler; it remembers the file it set in `.runtime/profile-banner.sha`, which git ignores). Discord limits profile changes, so a refusal is logged ("profile banner not set") and tried on the next start. `/bot info`'s picture reads the live banner, so it follows.
  - `assets/banner.jpg` (1280x400) is the same picture: the fallback for `/bot info`, the `update` announcement art and the help banner. It replaces the purple mountains.
  - Both crops widen the plain backdrop at the sides (each row's edge colour, blended in) so the whole cat fits without cutting the ears or the tail.

# Update notes (2026-11-26c): a fresher Premium purchase in bounty's rose; the voice leaderboard with pictures and badges

No migration, no keys. hesis: "Update the bots premium purchase and also… maybe the icons to match the bot color" and "Update the voice leaderboard… add their pfps next to their name on the left and their badges on the right."

- **Premium in bounty's rose:**
  - The nine premium icons (`assets/icons/prem_*.png`) are recoloured from white and grey to the website's rose, keeping their shading. Each has its own version in `fontawesome.json` (`rse1`), so only those nine upload again on start; the old grey ones stand in until then.
  - "Premium" in the banner (`assets/brand/bounty-premium.png`) is the same rose (#d29cb7); "bounty" stays white.
  - `PREMIUM_ACCENT` (the stripe on every premium card) is rose `#C182A2` instead of silver. The Premium hints, the "Premium extra" reply, `pro`, `premium activate` and `premium servers` use the rose crown instead of the white one.
- **`,premium buy`** (`modules/premium/shop.js buyCard`):
  - Each plan is its own line with its buy button beside it. Monthly: "Renews every month. Cancel any time." Yearly: the saving and what it works out to a month (£5.00).
  - Then the first six perks with "And 25 more", buttons for All perks, Pricing and the website, where Premium switches on, how to pay with a link to the Terms, and the gift section as before.
- **The checkout card** (after pressing Buy): "Your checkout is ready", the plan and price and the server, two numbered steps, a **Pay £6.99** button (was "Purchase" with a cart) and **I've paid**, in the rose card with its icons kept.
- **Voice leaderboard** (`modules/voicemaster/boardimage.js`, `interface.js buildLeaderboard`):
  - The list is drawn: rank, the person's picture and name (their name in this server) with their time under it, and their Discord badges on the right. These are the badges `discord user` shows: HypeSquad, Active Developer and the other profile flags, Nitro, server boosting and account age, up to six with "+n" for more.
  - The top three rows are lit from the left, in the leaderboard's colour when one is set, and the leader's picture gets a ring.
  - More than ten people make two columns, so a 25-person board still reads at the size Discord shows a picture. The picture has alt text listing everyone.
  - The title, the total, "Last refreshed" and both buttons stay as they were. Each redraw replaces the picture (`attachments: []`). If the picture can't be drawn, the numbered list comes back.
  - Profiles are fetched once every six hours per person, because badges need the full profile; pictures are kept for an hour. The two-minute redraw doesn't hammer Discord.
- Checked: icon previews on Discord's dark grey; the board drawn with 3, 8 and 15 people (long names, an emoji at the start of a name, eight badges, no picture); `buildLeaderboard` against a fresh database with stand-in members (picture, files, alt text, profile cache); the buy card's parts.

# Update notes (2026-11-26b): cards or classic embeds, per server; server pronouns

**Migration `0054_card_style`** (runs at startup): `guilds.card_style`, `'cards'` by default. No keys. hesis: "Make it so Cv2 or normal embeds will be configurable in your server", "the bot actual status if possible in servers", and "everything customisable about bounty in a server… Eg decoration".

- **`customise cards [cards|embeds]`** (`/customise cards`, also `cardstyle`; Manage Server) and **Reply style** on the dashboard (General → Look; `cardStyle` in the `general` module):
  - `cards` is today's look (Components V2). `embeds` is the classic look: replies stay embeds with the server's `embedcolor` as the side colour, and cards built by hand (help, panels, games, the gift panel…) are turned into embeds (`core/classic.js`). A heading becomes the title, text the description (split past 4,096 characters, 6,000 in all), the first picture the image, a thumbnail the thumbnail, buttons and menus move under the message, and text above a card (a ping) stays message text so it still pings. Plain text messages (game turns) stay plain text.
  - Discord won't let a message change between the two, so an edit keeps the format the message already has. That also fixes a card panel's button on a message sent as an embed: it is updated as embeds now instead of failing.
  - How: the servers on `embeds` sit in memory with their colour (`core/cardstyle.js`, loaded at startup and after every change, `modules/utility/cardstyle-store.js`), because the message hook in v2.js can't wait on the database. Interaction replies, follow-ups and reply edits carry their server (a follow-up goes out through the interaction's webhook, which doesn't know it). `ctx.send` and `ctx.reply` skip the card step in those servers, so a slow (deferred) reply takes the ordinary edit path.
- **`botprofile pronouns <text>`** (`/customise profile pronouns`) and `botprofile reset pronouns`: server pronouns on bounty's profile. Discord documents these for people, not bots, so the reply says plainly when Discord didn't confirm them. `reset all` tries them separately so a refusal can't block the rest.
- **Not possible, so not added:** a different status per server (Discord gives a bot one status for every server it is in), and avatar decorations, nameplates and profile effects (Shop items bought for a person's account; a bot can't own or set them). Per-server avatar, banner, bio, nickname, name style and colour were already there.
- Checked: the migration on a fresh database; the converter on a full panel (heading, text, section thumbnail and button, two pictures, a row, a ping, ephemeral flag), long text, plain embeds and plain text; the hook for a classic server, a card server, edits of a card and of an embed message, and a follow-up through the webhook; switching back and forth; the slash payload (still 100).

# Update notes (2026-11-26): Nitro gifts in giveaways, your own ban and kick messages, Black Tea

**Migration `0053_gifts_and_punish_messages`** (runs at startup): a `giveaway_gifts` table and `guild_moderation.punish_messages`. **Two new packages**, installed by the deploy's `npm install`: `word-list` (MIT) and `wordlist-english` (SCOWL's permissive licence). No keys. hesis: "give-aways are more automated… enter the discord nitro gift link into the giveaway, so that bounty automatically dm's that user the gift. It will say from whoever hosted the giveaway… through a thread, dm, or private created channel", "customize your embed that is sent to a user when banned or kicked. Or message", and Black Tea as Mudae plays it.

- **Gift links in giveaways** (`modules/giveaways/gifts.js`, `giveaway gift`):
  - `giveaway gift [message_id]` opens the gift panel (private on slash): **Add gift links** (a private form, up to 100 links), **Show my unused links** (only your own, privately), how winners get them (**DM**, a **private thread** or a **private channel**), and who it is **from**. Only the host or Manage Server can use it.
  - When the giveaway ends (and on a reroll), each winner gets one link: "Here is your gift from **<from>**", with the prize and a link back to the giveaway. The way the host picked is tried first, then the other two: a DM, a private thread off the giveaway's channel, or a private channel only the winner, the giver, the host and bounty can see (with a Close button). A winner never gets two.
  - Links are never posted in public: a typed command with a gift link in it is deleted and refused (snipers watch chats), the panel never shows codes, and they sit in their own table, not the giveaway's settings.
  - Leftover links (more links than winners, winners nobody could reach, nobody entered, a cancelled giveaway) go back to whoever added them in a DM that says which was whose.
  - `--from @user` on `giveaway start`, `react` and `button` (and `/giveaway … from:`; their usage lines say so since the follow-up commit, which went out with the next deploy): the card says "Hosted by" them and gifts say they are from them. It must be a member, not a bot. A prize that mentions Nitro or a gift gets a hint about `giveaway gift`.
  - `core/options.js`: a `user` option can be `flagOnly`, so a leading mention still means the usual person and only `--from` fills it.
- **Ban and kick messages** (`modules/moderation/punishmsg.js`):
  - `ban message <text>` / `kick message <text>` (also `banmessage`, `kickmessage`, `/ban message`, `/mod punishmessage ban|kick`): plain text with line breaks kept, or an embed pasted as JSON (the website's embed builder output, Discord's message JSON or just the embed; code fences are fine). `view` shows it, `test` DMs you a copy, `reset` goes back to the standard card. Manage Server only.
  - Variables: `{user}`, `{user.name}`, `{user.id}`, `{user.avatar}`, `{guild.name}`, `{guild.icon}`, `{reason}`, `{moderator}`, `{moderator.name}`, `{action}`, `{date}`. Links must be https; Discord's length limits are applied.
  - `notify()` sends the server's own message for bans and kicks, exactly as written (no bounty card, no pings). Closed DMs: nothing else is tried. Any other refusal: the standard card goes instead. Timeouts, warns and jails keep the standard card. "DMs on punish" off still means nothing is sent, and the preview says so.
- **Black Tea** (`modules/fun/blacktea.js`, `games blacktea`, also `blacktea`, `bt`, `wordbomb`):
  - A lobby with Join, Leave, Start now and Cancel buttons and a ☕ reaction to join, counting down (30s by default). Then each player is tagged with three letters and types a real word with them in that order. ✅ counts, ❌ not a word or no letters, 🔁 already used, 🚫 a plural/-ing form under strict rules. Out of time: a life lost and an everyday word that would have worked. Last one standing wins; one player plays solo to see how long they last. The lobby card becomes the scoreboard (lives and words), with a Stop button.
  - Options: `--lives 1-5` (2), `--time 5-30` seconds a turn (10), `--wait 10-120` (30), `easy|normal|hard`, `--strict` (no basic plurals or -ing forms). The letters get harder every two rounds and the timer half a second shorter each round, down to half.
  - What counts: `word-list` (about 274,000 words). The letters and the examples come from SCOWL's everyday levels (about 38,000 words), so every prompt has normal answers. Both load when a lobby opens and are dropped 15 minutes after the last game. Rude letter sets are never handed out.
  - One game per channel, shared with scramble, fasttype and quickmath (`claimChannel` in chat-games.js). Host or Manage Messages can stop it (`blacktea stop` or the button).
- **Slash pages** (`core/slash.js`): the `/mod` page was full at 25, so `confessions` moved to `/community` and the ban/kick messages took its place. `/calculators` and `/generators` became one `/toolbox` page, which frees the slot `/social` (GitHub, Instagram, TikTok, X lookups) had been missing: it was over Discord's 100 and had no slash command at all. Exactly 100 now.
- Checked against a fresh database with stand-ins: the migration; gift delivery by DM, thread and channel, hand-backs and repeat deliveries; ban/kick messages (text, embed JSON, view, test, reset, closed DMs, the fallback, DMs off, refusals); whole Black Tea games (joins by button and reaction, wrong and repeated words, misses, elimination, the win, stopping in the lobby and mid-game); the slash payload (100 commands, nothing dropped).

# Update notes (2026-11-25g): a simpler `/bot info` picture; the cat's colours

No migration, no keys. hesis: "/botinfo looks ai, make the image simple: the banner in the top, no gradient, the bot logo top left, then bounty's stats listed down, very simple and neat", and "update the discord bot as well, the panels need to match its new theme" (the website moved to the colours of bounty's new cat mascot that evening).

- **`/bot info` About picture** (`modules/utility/botinfocard.js`, redrawn): bounty's live banner edge to edge at the top with no fade, its live pfp on the left sitting on the banner's bottom edge, "bounty" and "Statistics", then one stat a row (servers, users, installs, premium users, commands, slash commands, lines of code, modules; a gap; CPU, memory, ping, uptime), grey label on the left, white number on the right, a hairline between rows. Warm near-black card. No banner → a plain mauve block; no pfp → a plain circle. The dropdown, buttons and "Online since" line are unchanged.
- **Colours:** the brand palette's accent purples are the cat's now (`violet` 0x5a444e, `lilac` 0xc99bb0, `tintMusic` 0x33262c); house cards stay clear as before. The drawn cards' dark backgrounds (the Last.fm and Spotify strips, the Valorant card) are warmed to the same near-black as the website. Replica generators (fake Discord, Twitch, YouTube…) keep the real apps' colours.
- Checked: the picture with and without banner and pfp.

# Update notes (2026-11-25f): counts for the website's overview

No migration, no keys. For the fuller dashboard overview (hesis: "it feels like there's nothing on it").

- `GET /api/guilds/:id/counts` (dashboard/server.js, `counts`): mod cases, open tickets (open or claimed), ticket panels, members with XP, social feeds, autoresponders, running giveaways and log channels that are on. Each is one `COUNT(*)`; a count that can't be read is `null`, so the site shows a dash instead of a made-up 0.
- Checked: every query runs against the test database.

# Update notes (2026-11-25e): `/bot info` is a picture; lyrics follow the song

No migration, no keys. hesis: "make /botinfo an image… bounty's banner at the top gradienting into the embed, with the bounty pfp as a circle in the middle of the gradient… cool dividers between the stats, and a title in big white text like Stats" and "the lyrics for Spotify playing in music… send the embed and edit it in sync with the song's lyrics", as `-# next` / `**current**` / `-# previous`.

- **`/bot info` About tab** is one picture (`modules/utility/botinfocard.js`): bounty's live Discord banner across the top, fading into the site's flat #111112 card; bounty's live pfp in an orchid ring where the fade ends; "Stats" in big white; then BOT (servers, users, commands, premium / slash, lines, modules, installs) and SYSTEM (CPU, RAM, ping, uptime) rows with faded dividers. No banner → a plum glow; no pfp → a plum circle; the picture failing → a short text version. Under it, "Online since <relative time>", which Discord counts up by itself. The picture is drawn once per run and not redrawn every 30 seconds any more (that would reload it on screen). The other tabs (areas, credits) are unchanged.
- **Live lyrics** (`modules/music/livelyrics.js`): the player's Lyrics button and `lyrics` with no song named now send a card that follows the song line by line: the next line small on top, the line being sung in bold, the one just sung small under it, and "1:12 / 3:20" at the bottom. It uses LRCLIB's timed lyrics against the player's position, edits only when the line changes (at most about once a second, each line a third of a second early to make up for Discord's delay), pauses with the player, and stops with a note when the song changes, the player stops, or a newer lyrics card starts in the same place. The button's card is private and can follow for 14 minutes (Discord's limit on editing an interaction reply); `,lyrics` in chat follows for the whole song. Songs without timed lyrics, and `lyrics <song>`, still get the full text card.
- `findLyrics` returns `synced: [{ t, line }]` and prefers a timed version of the same length when there is one.
- **Not synced: the 30-second `spotify play` voice notes.** The preview is cut from somewhere in the song and the service does not say where, so there is nothing to line the words up with. Its "Full song in voice" plays the whole song in voice, where the Lyrics button follows along.
- Checked with stand-ins: the picture with and without banner/pfp; the follow loop on sample timed lyrics (lines change on time, markdown in a line is escaped, it stops with a note when the song changes).

# Update notes (2026-11-25d): `spotify play` keeps its picture still; a thin bar moves under it

hesis: the picture reloading every 3 seconds looked bad ("make the image not refresh… if not, just add a really thin progress bar below the image").

- The card's picture is drawn once, when the card is sent, and never replaced: it no longer has a bar in it ("0:30 preview · from Deezer" sits on that line instead). Edits send no file and pass the picture's own Discord address back, so it doesn't reload.
- Under the picture, one small line (`-#`) with bounty's thin bar pieces (`sp_bar0-4`, the music player's; a text bar until they upload) and "0:12 / 0:30". That line and the Play button are all that change while the note plays, every 3 seconds.
- `songPng` takes `bar: false` for this; `spotify` (listening now) still draws its bar in the picture, as it is sent once.

# Update notes (2026-11-25c): `spotify play` with a live bar, bounty's own play icons and the full song in voice

No migration, no keys. hesis: "put the voice note in an embed or something, make the play button custom, make the image edit live with the progress bar, and if possible do the whole song not 30s".

- **Buttons** use bounty's own player icons: Play (`sp_play`), "Playing" (`sp_pause`) while it plays, Full song in voice (`music2`), and Spotify.
- **Live bar**: after Play posts the voice note, the card switches to "Playing" (greyed) and its picture is redrawn every 3 seconds with the bar further along, then goes back to Play when the clip's length is up. The bar counts from when the note was posted; every listener plays the note themselves, so it can't follow anyone's own playback. A second press while it plays gets a private "it's playing now".
- **The voice note stays its own message** under the card: Discord allows nothing else on a voice note, and an audio file inside a card shows as a download, not a player (phones don't play ordinary audio attachments inline at all).
- **Full song**: "Full song in voice" queues the whole song with bounty's music player in the presser's voice channel (or the 24/7 channel), exactly as `,play` does, with the same checks (in a voice channel, bounty can join and speak, not already playing elsewhere); the player's own now-playing card carries the live progress. The reply is private. Whole songs are not posted in chat: that would be copying the recordings.
- Checked with stand-ins: the voice note goes out, the card edits at about 0.5 s, 3.5 s, 6.5 s and back to Play at the end of a 7-second clip; the voice button searches "artist title", queues for the presser, and asks them to join a voice channel when they aren't in one.

# Update notes (2026-11-25b): compact cards with a picture strip

No migration, no keys. hesis: "make the embed smaller, it's huge, compact it, and use images like the Spotify lookup image thing. I don't want it to be plain text for all of it" (the `spotify play` card, and "a lot of cards are just huge").

- **Every lookup card** (`modules/lookups/lookupcard.js`, so all `lookup …`, social profiles, GitHub, Genius, Pinterest, crypto and the rest) is compact now: a `###` heading instead of `##`, the description cut at 220 characters, details three to a line ("Label **value** · Label **value** · …"), lists at six with "+N more", and no footer line or closing divider.
- **Cards about one thing with its own picture** (a cover, an avatar) open with a drawn strip instead of the heading and thumbnail (`modules/lookups/strip.js`): the picture on the left and blurred behind, the name, the "by" line (or a profile's display name), up to three short facts, and the platform's name small in the corner. The other details, list and buttons follow underneath. Facts that only repeat the name are left out. The strip is drawn when the card is sent (`ctx.send` → `finishStrip`); the compact text card is built too and goes out if the picture can't be drawn. Cards that already carry a big picture (charts, screenshots) and lists keep the compact text form.
- **`spotify play`**: the card is only the strip and its two buttons (the line under it is gone; the preview's source is in the picture's description).
- **`spotify` (listening now)**: the same strip at the point they're at (the bar filled to it, the time on the left, the length on the right), "Listening now" or "<name> · listening" in the corner, and Play on Spotify. If the picture fails, one short text block instead of the old code-font bar.
- `songPng` (spotifyplay.js) takes `{ at, total, label }`.
- Checked with stand-in data through the send path: a Spotify track, a GitHub profile (display name as the second line, no repeated name), a Reddit results list and a text-only Urban card.

# Update notes (2026-11-25a): `spotify play`, a song card whose Play button posts a voice note

No migration, no keys. Two new packages (npm install runs on deploy): `mpg123-decoder` and `opusscript`, both MIT, pure JavaScript and WebAssembly, so nothing is built on the host.

hesis: "/spotify play shows an image and a play button, and when you play it, it's like a voice note plays the song, in that chat."

- `spotify play <song or Spotify link>` (also `lookup spotify play`, and `/lookup spotify play` in slash): `modules/lookups/spotifyplay.js`. The card is a picture in the Last.fm strip's style (cover, the cover blurred behind, song, by artist · on album, a 0:00 to 0:30 bar, "PREVIEW"), then Play and Open in / Find on Spotify, and one small line saying it plays the 30-second preview from Deezer (or Apple).
- Play posts the preview in the channel as a real Discord voice note: flag 8192 and one OGG/Opus file with `duration_secs` and a 256-bar waveform. Discord allows nothing else on such a message, so it sits under the card on its own. `core/voicenote.js` makes the file without ffmpeg (the host has none): MP3 decoded with mpg123-decoder, folded to mono, moved to 48 kHz, short fades, Opus at 64 kb/s in 20 ms frames with opusscript, and the Ogg pages written by hand (RFC 7845). A 30-second preview takes about 0.4 s and comes to about 240 KB.
- How it is sent: as the button's follow-up (works without channel permissions); if Discord refuses that, posted in the channel (needs Send Messages, Attach Files and Send Voice Messages); if that fails too, the preview as a plain audio file, which Discord still plays inline. Apple's previews are AAC, which this can't decode, so they always go out as the file.
- Limits: anyone can press Play; a card posts at most once every 45 seconds and a person once every 15; a finished note is kept for the same song so a second card doesn't encode it again; cards last an hour. Only Deezer's and Apple's audio hosts are fetched.
- Only the 30-second preview: Spotify gives apps no audio, and posting whole songs into chat would be copying the recordings.
- `spotify` gained subcommands, so its slash form is `/social spotify now` and `/social spotify play`. But `/social` is the page dropped at Discord's 100-command cap (it was before this too), so in slash the player is `/lookup spotify play` for now.
- `modules/lastfm/nowcard.js` now exports the strip's backdrop and cover (`stripBase`), which both cards use; the Last.fm card is unchanged.
- Checked with a generated MP3 and stand-in Deezer answers: the Ogg file is valid Opus (ffprobe: opus, 48 kHz, mono, 30.0 s; decodes with no errors; a 440 Hz tone comes back at 440 Hz), the voice note request carries flag 8192, the attachment's length and a 256-byte waveform, a second press within 45 s is refused, an expired card says so, and both fallbacks run in order. Not yet seen in a real Discord channel.

# Update notes (2026-11-24d): new Valorant, Last.fm, Minecraft and Roblox cards; Valorant on Henrik's current API

No migration. Two keys are needed for these to work at all, and neither is set on the live bot yet: `LASTFM_API_KEY` (free at last.fm/api/account/create) and `HENRIK_API_KEY` (free from HenrikDev's Discord, see docs.henrikdev.xyz). hesis adds them himself on Wispbyte. Without them `,fm` and `,valorant` say the service isn't set up, which is why both "weren't working".

hesis sent screenshots of another bot's lookups ("update lookups, I like these"). Taken are the arrangements; data, words and icons are bounty's.

- **Valorant** (`,valorant <name#tag> [region]`, `lookup valorant account`, and `/lookup valorant card`): `modules/lookups/valorantcard.js` draws one picture: the account on top (player card, Riot ID, rank icon, peak, region, level, this season's win rate, a chip with rank · RR · leaderboard place, last game's RR), then one game (map art, mode, length, when, VICTORY/DEFEAT/DRAW or the placing, score, agent, K / D / A, ACS, damage, HS%). ◀ Game N of M ▶, Overview (the last ten summed up: record, K/D, average KDA and ACS, HS%, a W/L strip, most played agent) and a Tracker link. Only the person who ran it can page it; 15 minutes. The region is the account's own unless one is given.
- **Valorant data** (`core/lookup/providers/valorant.js`) moved to Henrik's current endpoints: `v2/account`, `v3/mmr/{region}/{platform}/…`, `v4/matches/{region}/{platform}/…` (PC or console from the account), `v1/mmr-history` unchanged. New route `/v1/valorant/card`. Team Deathmatch is scored in kills, Deathmatch shows the placing, and ACS is left out where a mode has no rounds. `lookup valorant mmr / history / matches` keep their text cards on the new data. Pictures come from valorant-api.com's media host by Henrik's ids.
- **Last.fm** (`,fm`, `lastfm nowplaying`): `modules/lastfm/nowcard.js` draws the now-playing strip: cover, the cover blurred behind, song, "by artist · on album", when / user / scrobbles / plays, and the Last.fm mark (the simple-icons glyph). Track and Profile buttons. If drawing fails, the old text card is sent.
- **Minecraft** (`,minecraft <name>`, `lookup minecraft profile`, `/lookup minecraft skin`): `modules/lookups/minecraftcard.js`: name, UUID, head, the full-body skin render (mc-heads.net), NameMC and Download skin (and Cape when there is one). Skin links are served over https.
- **Roblox** `roblox wearing` (and Currently Wearing in the View menu): one item at a time under the large avatar: name, type, maker with their verified mark, price / Off sale / Limited, the day it was made, its picture; "Wearing N items · N limited · Inventory hidden" on top; ◀ Wearing N of M ▶, Profile.
- **Icons**: `assets/icons/brand_lastfm.png`, `brand_valorant.png`, `brand_namemc.png`, rendered from the simple-icons set (the same set the website uses for platform logos). They upload on the next start; until then the buttons have no icon. There is no Minecraft mark in that set, so the Minecraft card uses the game icon.
- Checked with stand-in answers for Henrik, Last.fm, Mojang and Roblox and placeholder pictures: every card's parts, custom id lengths, and the slash build (`/lookup valorant card|account`, `/lookup minecraft skin|profile`, each with its options). Not yet run against the real services.
- Unrelated, found while checking: the slash build is at 101 roots for Discord's 100, so `social` is already left out of slash (it was before this change too).

# Update notes (2026-11-24c): how many people have Premium, for the website

No migration, no keys. The bot updates itself; the website reads it once published.

- hesis wants the plans on bounty.rest to say how many people have Premium ("join 24 subscribers"), counted live. New public route `GET /api/public/premium` (`modules/dashboard/server.js`) answers `{ members }`, from `memberCount()` in `core/premium.js`.
- A member is anyone with a live purchase or grant (active or past due, and not past its end date), counted once however many rows they have. Cancelled, revoked and expired rows don't count. Kept for a minute. One number: nobody is named.
- Checked against a test database: two rows for one person, a lifetime, a past-due, a cancelled and an expired row gave 3.

# Update notes (2026-11-24b): the dashboard's My server chat sends, as bounty

No migration, no keys. The bot updates itself; the website needs its matching update (published with it).

- hesis: "you send a message on the dashboard in any channel and bounty sends that message in the real discord channel". The box under a channel in My server now sends: `POST guilds/:id/channels/:channel/messages` (`modules/dashboard/server.js`) calls `sendAsBounty` in `modules/dashboard/channelview.js`.
- The message always goes out as bounty, never under the person's name, and there is no developer or staff bypass. The person must be able to post there themselves (View Channel and Send Messages, or Send Messages in Threads for a thread) and must not be timed out; bounty needs the same, plus Read Message History to reply.
- Limits: 8 messages per person per 30 seconds and 30 per server per minute, and the channel's slowmode applies unless the person has Manage Messages or Manage Channels. Up to 2,000 characters.
- Pings: people only, unless the person has Mention Everyone (then roles and @everyone too). Each send is logged ("dashboard chat: bounty sent a message") with who sent it and where.

# Update notes (2026-11-24a): four more server stats layouts

No migration, no keys. The bot updates itself.

- `/server stats config` has four new Premium looks (the `stats.layouts` extra), drawn in `modules/stats/statlayouts.js`:
  - **Podium**: gold, silver and bronze podiums for the top 3 in messages and voice, a crown on first, top channels below.
  - **Bars**: top 5 members and channels for messages (violet) and voice (blue), each row a bar measured against the leader.
  - **Midnight**: deep violet, with tiles for total messages, total voice time, the top member and the top channel, then the top 3 chatters and voice.
  - **Light**: a white card, people and channels side by side for messages and voice.
- `commands/activity.js`: `TOP_LAYOUTS` says which renderer each look uses, how many rows it shows and whether it needs pictures or totals (only Midnight pays for the two extra sums). Usage, slash choices and the config panel menu list all seven.
- Every look was run through the real `server stats config` against a test database, and with a nearly empty server.

# Update notes (2026-11-23e): MEMBERS_ONLY in .env is ignored

No migration, no keys, nothing to edit. The bot updates itself.

- The members-only rule is off whatever `.env` says: the old `MEMBERS_ONLY` line is no longer read, so a leftover `MEMBERS_ONLY=true` can't keep people locked out (hesis could not check the file). The rule only comes back with `MEMBERS_GATE=on`.

# Update notes (2026-11-23d): the members-only check no longer makes people wait

No migration, no keys. The bot updates itself.

- hesis: "bounty isn't responding for regular users but instant for me". Nobody was being prioritised: the members-only check (`core/gate.js`, on since mid-November) asked Discord about each person on every command, because the bot keeps only 200 members of a server in its cache, and remembered a yes for ten minutes and a no not at all. Developers skip the check, so they got answers at once while everyone else queued behind those requests; with more people using the bot the queue outgrew the three seconds a slash command has.
- The home server's member list is now read once through the gateway, kept right by the join and leave events and re-read every six hours, so the check is a lookup in memory. Someone not in the server costs one request a minute at most, and if Discord is slow to answer about one person they are let through after two seconds rather than left without a reply.
- The rule is now off (hesis, the same morning): everyone can use bounty without joining discord.gg/bountys. It only comes back with `MEMBERS_ONLY=true` in `.env`; if that line is in `.env` already, take it out.

# Update notes (2026-11-22l): no more "All reactions cleared" from VoiceMaster panels

No migration, no keys. Restart the bot.

- Every VoiceMaster panel was redrawn 90 seconds after each start, and the redraw cleared all the reactions on it (and re-added them for the reactions style). Each server's log reported that as "All reactions cleared", once or twice per restart (a server reported it as spam on 2026-11-22, after several restarts that evening).
- `syncReactions` now only adds the controls bounty hasn't reacted with, and removes only bounty's own reactions that aren't controls any more. It never clears a message, so members' reactions stay and nothing is logged.
- The redraw on every start is gone. Panels are redrawn once per new look (`refreshPanelsForNewLook`, LOOK = vmg1), and that is remembered with the panel's settings (vm_configs.interface.look) rather than in the cache, so restarts don't redraw them again. Bump LOOK when the panel or its icons change.

# Update notes (2026-11-22k): status posts wait for the icons

No migration, no keys. Restart the bot.

- The "online" post went out the moment bounty connected, before its icons had loaded, so it carried the plain emoji stand-ins (🟢 🔄 🖥️ ⚡ 🕒). The status and update feeds now start once the icons are loaded (index.js; at most a minute's wait), so every post uses bounty's own icons like the rest of the bot.

# Update notes (2026-11-22j): status posts use bounty's icons

No migration, no keys. Restart the bot.

- `core/feeds.js`: the status posts lead with bounty's own status lights (`hb_dot_ok` green, `hb_dot_warn` amber, `hb_dot_bad` red) instead of emoji circles, and each line has its icon: `reset` for back/ready and restarting, `server` and `bolt` for servers and ping, `warn2` for trouble, `check2` for recovered, `clock` by the time. Plain emoji stand in until the icons are uploaded.

# Update notes (2026-11-22i): the dashboard links itself to the bot

No migration on the bot (the website has a new one, 0004_bot_link). No new keys. Restart the bot after the website is published.

- Why the dashboard couldn't reach bounty on Wispbyte: the website runs on Cloudflare Workers, which can't call a bare IP address, so BOT_API_URL = http://78.154.103.35:11982 never got through.
- `modules/dashboard/sitelink.js`: 15 seconds after the API starts listening, and every half hour, bounty works out its public IP (SERVER_IP from the host when it is a public one, otherwise api.ipify.org) and sends the website, signed with DASHBOARD_SHARED_SECRET, a few ways to reach it: BOT_PUBLIC_URL if set, then `http://<ip with dashes>.sslip.io:<port>` and `http://<ip>.nip.io:<port>` (public names that point at the IP written in them). The website tries each and keeps the first that answers. The console says what happened in words: "website linked: …", or why not (the website's BOT_API_SECRET differs from DASHBOARD_SHARED_SECRET, the port isn't reachable, the website isn't published yet).
- The dashboard API also logs clearly if it can't listen on its port.
- BOT_API_URL on the website is now only a fallback; an IP typed there is rewritten to sslip.io.

# Update notes (2026-11-22h): antinuke rebuilt, nuke shield, feeds, log look, smaller panels (5.49.0, #59)

Migrations `0046_antinuke_v2` (new antinuke columns, the `guild_snapshots` table, and every saved limit written out) and `0047_log_look` run by themselves on start. No keys, no packages. Restart the bot.

Antinuke (`modules/moderation/antinuke/`: config.js, engine.js, snapshots.js, panel.js; the command is still `commands/antinuke.js`)
- Why it didn't work before: it looked the audit log up after each event, which raced Discord writing it, so a bot added or a ban often had nobody to blame; a limit of 1 needed two actions (`consume` trips past its limit, not at it); and bans never reached it (no Guild Moderation intent, fixed in 5.48.0). Now it reads the audit log as Discord writes it, and a limit of N trips on the Nth.
- 17 rules: channel delete/create/edit (edits include permission changes), role delete/create/edit, dangerous permissions (Administrator, Manage Server/Roles/Channels/Webhooks, Ban, Kick, Mention Everyone given to a role, or a role with them given to someone), ban, kick, prune, bot add, webhook create, emoji and sticker delete, server name/icon/vanity, integration add, AutoMod switched off or deleted, @everyone pings. Rules from before keep their saved limits; ones a server left out stay off; the new ones start at their normal limits.
- Undone on the spot (when the rule is on and the person isn't trusted): dangerous permissions go back, the server name and icon go back, an added bot is kicked (banned if the punishment is ban). Vanity URLs can't be set back by bots.
- Punishments: ban, kick, quarantine (new: roles taken, a "Quarantined" role that sees no channel, made on first use), strip, log. Bots are always banned, and whoever added them (remembered from the audit log for 30 days) is punished too. Stripped roles are kept for 14 days; the report has a "Give their roles back" button for the owner and trusted admins.
- Trusted: the owner, trusted admins (new, `,antinuke admin`, owner only, up to 10; they can also change antinuke), and the exempt list (members, bots, roles). Other bots are not trusted unless exempted, as with Wick; the panel warns about bots with Manage Channels that aren't.
- `,antinuke` opens a compact panel (everything on one card, a "Change a setting" menu). New subcommands: `admin`, `shield`, `backup`, `restore`; `whitelist` also answers to `exempt`. Usable by the owner and trusted admins (it was owner only).

Nuke shield (engine.js; on for every server, opt-out in the panel)
- A nuke is, per account per minute: 5 channel deletes, 5 role deletes, 10 channels made, 10 bans/kicks/prunes, 5 webhooks made, or 8 channel/role deletes by several accounts together; or 10 @everyone pings in one channel (the server's own number, 3 to 50) or half that in three channels. Verified bots need three times as much (so a ticket bot closing tickets is fine). The owner and trusted people never count.
- Then: everyone behind it is stopped (the server's punishment, or roles stripped when antinuke was never set up or is set to log only; webhooks deleted and their maker stopped), what they made is deleted (channels, roles, webhooks, the ping messages), and with "put back" on, what they deleted is remade: roles (with their place and permissions, as far as bounty's own permissions allow), categories, channels (permissions pointed at the remade roles), the server's name and icon, then members get their roles back (from bounty's memory and the last backup). It runs again while more deletes keep arriving, up to three passes. A report goes to the antinuke log channel (or the moderation log) and always to the owner by DM. Deleted messages can't be put back.
- Backups (`guild_snapshots`): when bounty joins a server, at start for any server without one from the last 12 hours, and every 6 hours (only stored again when something changed). Three kept per server, plus any from the last day; a backup that lost over half the channels or roles is kept without pushing out the good ones. Who has each role is kept for servers of up to 5,000 members. Not taken while the shield is dealing with a nuke (30 minutes). `,antinuke restore` remakes what a backup has and the server lost (never deletes). Backups of servers bounty left are dropped after 30 days.
- No AI is used to decide: a nuke is over in seconds, and fixed rules are instant and can't be talked out of it.

Updates and status (`core/feeds.js`)
- The newest update-log entry is posted in the main server's updates channel (UPDATE_CHANNEL_ID, default 1550476157185556480) a minute after start, once (checked against bounty's own recent messages there), if it is less than two weeks old. UPDATE_PING can be a role id or `everyone`; nobody is pinged by default. `,update` still posts by hand, and its card now has the banner, the version and a "Read it on the site" button.
- Status (STATUS_CHANNEL_ID, default 1574099750591135814): online (with how long it was down), restarting (on SIGTERM/SIGINT), connection to Discord lost for 30 seconds and back, the database down and back, the ping over 1.5 seconds for two minutes and normal again. One of each kind at most every two minutes.

Logs (`modules/logging/look.js`)
- `,log look`: style (detailed, compact, minimal), colour (by what happened, one colour, none), pictures, time, footer (server name, none, your text), with a sample entry. Applied to every log entry as it is sent; what is logged doesn't change. Kept in `log_settings.look`. On slash: `/log look`.

Smaller panels
- `,embed create`: what is set is one line each, the rest one line together, every part edited from one "Edit a part…" menu, the actions in one row (it was nine rows with a button each). JSON and the Premium tools are in the menu.
- `/settings`: every setting on three short lines, two rows of buttons. "Reset both" is gone: leaving the colour or timezone form empty resets that one.

# Update notes (2026-11-22g): VoiceMaster's new default look, update #58 (5.48.0)

No migration, no keys, no packages. Restart the bot.

- Default panel (`modules/voicemaster/interface.js`, DEFAULT_LAYOUT): the title, "Join <#join channel> to create your own voice channel, then manage it with the buttons below." (`{channel}` in the description is the Join to Create channel, and can be used in a custom description too), then "Button Usage" with the server's picture beside it, then the icon buttons. A panel still carrying the old default description gets the new one; a customised one keeps its words. The picture setting `bot` shows the server's picture while bounty has no logo.
- The 14 VoiceMaster icons (`assets/icons/vm_*.png`) are recoloured: white at the left and right, a very light blue in the centre. Discord draws every button in one of its own flat colours (grey here) and has no gradients, so the colour is in the icons. They upload as new application emojis (`vmg1_vm_*`) on start; the old grey ones stand in until then and can be deleted in the Developer Portal afterwards.
- `assets/icons/fontawesome.json` has a new `versions` map: an icon listed there uploads under its own version, so redrawing a few icons re-uploads only those (bumping the main `version` re-uploads all ~270). `core/emoji.js` reads it.
- After the icons are up, every posted VoiceMaster panel is redrawn once with the new look (one every 1.5 seconds; remembered per server in the cache), so nobody has to post it again.
- Update log #58 (5.48.0): role guard, premium transcripts and panel, VoiceMaster look. Post it with `,update` when ready.

# Update notes (2026-11-22f): premium panel layout, ticket transcripts

Migration `0045_ticket_transcripts` (a new `ticket_transcripts` table) runs by itself on start. No keys, no packages. Restart the bot, then post the panel again with `,premium panel` (the old one keeps its old look; its buttons still work).

Premium panel (`,premium panel`)
- Three cards, one under the other, then the buttons: the banner (`assets/brand/premium-panel.jpg`, the purple mountains with "bounty PREMIUM"), what Purchase / Transfer / Support do and how to ask for help, and the prices (monthly, yearly with the saving, how to pay, the Terms link). Purchase / Transfer / Support work as before.

Premium ticket transcripts
- Closing a premium shop ticket copies its messages (newest 500) into `ticket_transcripts` and DMs the opener: "Here is the transcript for your ticket #632 in bounty: https://bounty.rest/transcripts/<token>". The ticket says whether the DM went through (closed DMs) before the channel is deleted.
- The page is on the website; it reads the transcript from the bot at `GET /api/public/transcripts/<token>` (the website's `BOT_API_URL` must point at the bot, as for the status page). The token is 24 random bytes; the link is the only way in, and the page is marked noindex.
- Mentions are saved as names. Pictures and files link to Discord's copies, which Discord expires after a while.
- Only the premium shop's tickets do this; the ticket module (`,ticket`) still files its HTML transcript in the transcript channel as before.

# Update notes (2026-11-22e): role guard

Migration `0044_role_guard` (a new `role_guards` table) runs by itself on start. No keys, no packages. Restart the bot.

- `,roleguard` (aliases `rg`, `roleprotect`; owner only, like antinuke). On slash it is `/antinuke roleguard …` (slash commands are at Discord's 100).
  - **Protected roles**: only the owner and the allowances for that role can hand one out. Anyone else's grant is taken straight back.
  - **Quarantined roles**: nobody can be given one, except by the owner. Taken back whoever gave it, bounty's automatic roles included. A role is one or the other.
  - **Allowances**: per protected role, or for every protected role: members and roles that may hand it out.
  - Log channel, or the moderation log by default. Pause and reset keep it simple.
  - `,roleguard` alone opens a panel with a "Change a setting" menu (role pickers, a members-and-roles picker for allowances, a channel picker). Typed: `protect`, `quarantine`, `allow`, `log`, `toggle`, `reset`.
- How it knows who gave a role: the audit log as Discord writes it (GUILD_AUDIT_LOG_ENTRY_CREATE). That needs the **Guild Moderation** intent, now added in `core/client.js` (not a privileged intent, nothing to switch on), and View Audit Log in the server.
- The Guild Moderation intent also fixes three things that never fired without it: antinuke's ban counting, ban and unban logs, and hardban putting a ban back.
- `,role`, `,role all/humans/bots` and the dashboard's member roles say no before giving a guarded role, instead of giving it and taking it back. Roles bounty gives by itself (autorole, reaction roles, level rewards, applications) count as set up by the server: they go through for protected roles and are taken back for quarantined ones.
- hesis asked for this from a screenshot of another bot's role guard; the idea is common, the wording and layout are bounty's own.

# Update notes (2026-11-22d): status line

- bounty's Discord status takes turns every 20 seconds between "🔗 join .gg/bountys for support", "🔗 bounty.rest | /botinfo" and "❓ run /help to see my commands" (core/presence.js). BOT_STATUS_TEXT can replace them (lines separated by `||`). hesis asked for "discord.gg/bountys"; with the full invite the status did not show at all after a restart, so it uses the short form. The console logs "bot status set" with the text on start. BOT_STATUS_TEXT in .env still replaces it if set. No migration, no keys. Restart the bot.

# Update notes (2026-11-22c): name styles free, no logo for now (5.47.0, #57)

No migration, no keys, no packages. Restart the bot (slash option descriptions changed, so the slash commands re-register on start).

Free (hesis: everything about how bounty looks in a server should be free)
- `core/extras.js`: `namestyle.effects` is switched off (Discord's effects on bounty's name), and a new `namestyle.presets` extra, also off, covers holographic and the named gradients in `/botprofile color` and `/customise namestyle`, and the drawn preview in `/botprofile view`. To make any of them Premium again, set `on: true`; the checks and wording come back with it.
- Wording that called these Premium is gone from the commands, the builder and the slash option descriptions.
- `core/premium.js` PERKS: "Name effects" and "Bot name styles" removed (the website's premium.json is copied from it).
- Nickname, avatar, banner, bio and hex colours were already free.

No logo for now (hesis: text only until he has a new one)
- Removed: `assets/logo.png`, `assets/icons/logo.png` (the `logo` application emoji), `assets/mark-white.png`, `assets/botinfo-pfp.png`.
- `brandLogoUrl` and `getBrandIcon` (core/branding.js) return nothing unless `BRAND_ICON_URL` is set, and no longer fall back to the bot's own avatar, so cards lay out as text and footers have no picture. Every caller already handled "no picture"; `,update` needed a small change to match.
- `/botinfo` shows no picture beside its text (it used to fall back to the live avatar).
- The `assets/brand/` strips are redrawn as text only: "bounty Premium", "bounty.rest" with a rule, and the "bounty.rest" wordmark.
- The old bunny emoji may still be among the application's emojis in the Developer Portal; nothing uses it any more, and it can be deleted there.
- To bring a logo back later: put the picture at `assets/icons/logo.png` (it uploads as an emoji on start) and set `BRAND_ICON_URL`, or restore those code lines.

# Update notes (2026-11-22b): new banner art (5.46.1, #56)

No migration, no keys, no packages. Restart the bot.

- `assets/banner.jpg` (1280x400, with the word "bounty"), `assets/banner-thin.jpg` (1280x160) and `assets/botinfo-banner.png` (1800x133, with "bounty.rest") are redrawn as the purple mountain scene from the website (its `public/images/assets/bounty-winter.svg`, drawn for bounty). Same names and sizes, so no code changed.
- The logo files (`assets/logo.png`, `assets/icons/logo.png`, `assets/mark-white.png`, `assets/botinfo-pfp.png`, the strips in `assets/brand/`) are unchanged: still the bunny. hesis asked for a game character's picture as the new profile picture and a shop print as the banner; neither was put in the bot, because they belong to other people.
- The picture and banner on bounty's Discord profile are not in this code: they are set on the application in Discord's Developer Portal.

# Update notes (2026-11-22): voice leaderboard look, and any-host port (5.46.0, #55)

No migration, no keys, no packages. Restart the bot. The website's changelog copy is updated with this entry.

Voice leaderboard (`modules/voicemaster/interface.js`, `buildLeaderboard`)
- New look, from a screenshot hesis sent: a title line, a numbered list `1. name · **21 hours**`, then small print with the period's total and "Last refreshed". Names are plain usernames (`rowName`: member cache, then user cache, then one fetch; a mention if Discord will not say), made safe with `plain()`. Times use `voiceShort`: one unit, hours at most.
- Two buttons sit under the card (namespace `vmlb`): `me:<period>` answers privately with the presser's rank and time (`voiceTime`, two units) and their all-time total; `period:<period>` sends a private copy of the card with a period menu (`pick`) in place of the buttons. The posted card keeps the period set in `,voicemaster config`.
- Periods are now all, 90d, 30d, 14d, 7d, today (`PERIODS`, `PERIOD_DAYS`, `PERIOD_BUTTON`, `PERIOD_TAIL`: add to all four together). An unknown period falls back to all time.
- Posted leaderboards redraw on the usual two-minute loop, so they pick up the look without being reposted.

Port (`modules/dashboard/server.js`, `startDashboard`)
- A top-level `index.js` is now how bounty starts everywhere (`npm start` runs it; panel hosts run it by default). Before importing `dist/index.js` it checks Node is 20+ and that sharp and @napi-rs/canvas load. If a native part is missing it fetches the exact version into `.runtime/` and links it into `node_modules`; if sharp's native build is there but this CPU cannot run it (Wispbyte's free nodes: "Could not load the sharp module using the linux-x64 runtime"), it uses sharp's portable build (`@img/sharp-wasm32`, slower) instead. `.runtime/` survives the `npm install` many hosts run on every start, so only the first start fetches. Tested by simulating a missing part, a broken native build and a reinstall after each.
- The website API now listens on `SERVER_PORT` when the host sets it (Pterodactyl panels do: it is the one port they open), otherwise `DASHBOARD_PORT`, otherwise `PORT`. This is so the same `.env` works after a move to another panel host. When `SERVER_PORT` and `DASHBOARD_PORT` differ, the bot logs a warning naming the port in use: the website's `BOT_API_URL` (site_secrets) must point at that host and port.

# Update notes (2026-11-21b): ping on join (5.45.0, #54)

One migration, `0043_join_pings` (a new table; it runs by itself when the bot starts). No keys, no packages. Restart the bot. The website needs nothing new.

What it is
- `,pingonjoin` (aliases `poj`, `joinping`, `pingjoin`, `ghostping`; Manage Server): when someone joins, bounty mentions them in the chosen channels and deletes the mention a few seconds later.
- Subcommands: `channel <#channel …>` (names several at once; naming one again takes it off), `remove <#channel|all>`, `message <text|reset>`, `variables`, `test`, `delafter <seconds|off>`, `toggle [on|off]`, `config`, `reset`.
- On slash it is `/welcome pingonjoin …` (UNDER in core/slash.js): slash commands are at Discord's 100.

Rules (`modules/greetings/joinping.js`, used by the command and the dashboard alike)
- Channels: text or announcement channels bounty can view and post in. 3 on the free plan, 10 with Premium (`LIMITS.joinPingChannels`).
- Message: up to 1,000 characters and it must contain `{user}`, or nobody would be pinged. Empty means just the mention. The welcome variables work, except `{inviter}` and `{invite.code}` (the ping goes out before invite tracking has an answer).
- Delete after: 1 to 60 seconds, default 3; 0 or `off` keeps the ping.
- Only the new member can be pinged (`allowedMentions`), whatever the message says. Bots that join are skipped.
- More than 12 joins in 10 seconds in one server: pings are skipped until it calms down, so a raid can't become hundreds of pings per channel.
- A channel that is gone or that bounty can't post in is skipped; the others are still pinged. `test` says which ones failed and why.
- The delete is a timer in memory: a ping posted in the seconds before a restart stays.

Dashboard
- `MODULES.pingonjoin` in `modules/dashboard/server.js` (GET/PUT `guilds/:id/modules/pingonjoin`, same checks) and `POST guilds/:id/pingonjoin/test`, which pings the person pressing the button. The assistant can set it too.
- Site: New members > Ping on join.

# Update notes (2026-11-21): AI that keeps answering (5.44.1, #53)

No migration, no keys, no packages. Restart the bot.

What was wrong (`core/ai.js`)
- "Every AI provider is busy right now" on the dashboard assistant (and the AI commands). Google counts Gemini's limits per model and per project, and the free ones are small. A 429 from one model rested the whole key for 90 seconds (`rest(key, 429)`), so with every key rested the other Gemini models in the chain were never asked, although they had requests left. Only Ollama's free allowance stood behind that, and when it was out too, nothing answered.

What changed
- A 429 rests that key for that model only (`restingModel`, `geminiRefused`): an hour for a daily limit (the quota ID or message says per day), otherwise the wait Google names (20 seconds to 5 minutes). 401/403 still rest the whole key.
- Gemini is one entry in the chain (`geminiAny`): the configured model first (`AI_GEMINI_MODEL`, default gemini-3-flash-preview), then `AI_GEMINI_LITE_MODEL` if set, then every other Flash model the keys can use, at most eight. The list comes from Google's own ListModels (`geminiModels`, cached six hours; full models newest first, then Lite; no image, voice, live, dated or Pro models). If the list can't be read, `GEMINI_KNOWN` is used and the list is asked for again in ten minutes. It is only fetched when the configured model did not answer.
- A model Google answers 404 for is left alone for six hours (`missingModel`). An empty answer moves to the next model instead of the next key.
- `browse()` (AI lookups) walks the same list (non-Lite, five models at most) with the same per-model rests.
- When nothing answers, the message comes from what the providers said (`whyBusy`): out of requests ("used up its requests for now"), a rush ("try again in a minute"), refused keys, or the old "busy" line. The reasons are logged once per failed request (`ai: no provider answered`).
- `,ai status` tests every Flash model the keys can use, one line each, and gives a thinking model room to answer (the 16-token probe made working models look broken).

Still true
- With free keys only, the AI can run out for the day. `,ai status` shows which models are out. A paid Gemini project, an Ollama plan or an `AI_API_KEY` raises the ceiling; nothing else in the bot needs to change for that.

# Update notes (2026-11-19c): the assistant does it for you (5.44.0, #52)

No migration, no keys, no packages. Restart the bot. The website needs nothing new either.

Assistant fixed (`core/ai.js`, `modules/dashboard/assistant.js`)
- Plans were cut at 3,900 characters by `clean()` before parsing, so any real plan was broken JSON; thinking models also ran out of tokens. `chat()` now takes `raw` (no cut), `json` (Gemini `responseMimeType: application/json`, Ollama `format: json`, temperature 0.2) and `deadlineMs`: one deadline for the whole provider chain (AsyncLocalStorage `withDeadline`/`budget`), 60s for the assistant, inside the site proxy's 75s. Cut-off JSON is closed and tried again (`repair`); still unreadable answers return 503 "came back garbled", nothing changed and nothing charged.

Server actions (`modules/dashboard/serveractions.js`, new)
- The assistant can answer `{ "do": "<action>", "why", "args" }` as well as settings changes. Actions: channel.create/edit/delete/permissions, role.create/edit/delete, member.roles/nickname/timeout/kick/ban/unban, event.create/delete, thread.create, message.send (pin; @everyone only with Mention Everyone), emoji.create/delete, invite.create, webhook.create (the URL is never shown), server.edit.
- Each action checks the asker's permission and bounty's (in that channel where it matters), both role orders, that only the owner can grant Administrator, and antinuke counts (`client.antinuke.countFor`). Members go through memberlist.js (DMs, cases, limits). Reasons say who asked on the dashboard.
- Destructive actions are held under a token for 10 minutes; the dashboard shows Confirm/Cancel and POSTs `{ confirm }` or `{ cancel }`. Re-checked when confirmed. 5 credits per action, at most 15 per ask.
- The system prompt now lists channels (type, category), roles (highest first), members, events, emojis and the current settings (8,000 characters).

Dashboard (site)
- Wide screens: Discord's title bar (server name; what's new, docs, support). Phones: Discord's tab bar (Servers, Search, Updates, You) instead of the floating profile.
- Appearance window: Graphite (default), Onyx, Ash for everyone; twelve gradient themes and your own two colours for Premium (the bot's `GET premium` says who has it). Saved in the browser. New perk "Dashboard themes" in PERKS.

# Update notes (2026-11-19b): welcome messages and a bug sweep (5.43.1, #51)

No migration, no keys, no packages. Restart the bot.

How the sweep was done: every typed command run with several argument shapes (in a server, a busy server with 260 members / 70 roles / 70 channels, and a DM), every slash route through the real slash handler (in a server, a DM, and as an app in someone else's server), everyday gateway events fired at every engine (normal and partial members and messages, webhooks, DMs), every reply checked against Discord's limits, every table and column checked against a database built from the migrations, every raw SQL statement EXPLAINed, and every button namespace checked against what is registered. What failed is below.

Welcome, goodbye, boosts (`modules/greetings/engine.js`, `commands/greet.js`)
- Goodbye skipped partial members. bounty caches at most 200 members per server (`GuildMemberManager: { maxSize: 200 }`), so in big servers nearly every leaver was partial and no goodbye posted. Partials carry the user, which is all a goodbye needs.
- Boost thank-yous: with a partial `before`, any update of an old booster looked like a new boost. `isNewBoost` now counts a partial-before boost only if it started in the last 10 minutes, and thanks each person at most once per 10 minutes.
- No text set: goodbye and boost said "Welcome @user"; they have their own fallback now.
- `,welcome embed` with a Discohook/embed-builder export (`{ content, embeds: [...] }`) saved the whole message as one empty embed. `embedOf` takes the first embed (and the content when none is set) and refuses JSON with no embed in it.
- `,welcome test` posts in the configured channel (where the real one goes), says when bounty can't post there or Discord refused the message (it used to fail silently in the event and with "Something broke" in the test), notes a paused or channel-less setup, and sends the DM to the tester.
- Cards built on the dashboard keep their emojis (`keepIcons`). Channels: announcement channels allowed; the check names what is missing, including Attach Files for the picture card.
- Send failures are logged with the reason instead of swallowed.

Fixed elsewhere
- Logging (`modules/logging/engine.js`): a member update with a partial `before` (most members in big servers) logged every role as added, nickname/avatar changes from nothing, a new boost and timeouts. Partial updates now read the audit log (`MemberRoleUpdate` `$add`/`$remove`, `MemberUpdate` `nick` and `communication_disabled_until`) and log only that; boosts only when they started in the last 5 minutes, once.
- Booster roles: an unboost with a partial `before` was missed; now checked against the database (at most once a minute per person).
- Permissions (`core/middleware.js` `requiredUserPermissions`): `userPermissions: []` on a subcommand now opens it. It was always unioned with the parent's, so `embedcolor me`, `steal list` and `honeypot counter` needed the parent's permission.
- DMs and user-installed use (`core/command.js` `asMember`): `resolveMember`/`resolveRole` read `ctx.guild` and crashed in DMs; members become a stand-in with the user, roles explain they need a server. `reportError` and server-scoped cooldowns read `ctx.guild.id` and crashed in DMs (the error never reached the person). `/ai` used `ctx.channel.id`/`sendTyping`/`send`, which are null as an app in a server bounty isn't in; it uses the interaction's channel ID and replies through the interaction.
- Reaction roles matched `<:name:id>` against the saved text, so animated emojis (`<a:name:id>`) never matched; matching is by emoji ID (or the character without variation marks). Add/remove take message links (any channel in the server).
- Level roles: only the role for exactly the new level was given; now every role at or below it (stacking) or the highest (replacing).
- Counts: `,membercount` people/bots, the dashboard Members page, `info inrole`, `roleinfo`, `random member` and `fun pick` counted the 200-member cache. New `headcount` and `roleHolders` in `core/members.js` use the cache only when it holds everyone, otherwise the member list; the dashboard shows the total alone when the split isn't known.
- `lastfm whoknows` read the whole users table and compared every row with every member (O(n·m)); now only linked accounts, against a Set.
- Giveaways: ending is conditional on `status = 'running'`, so the sweep and `end` can't both announce; channels are fetched when not cached (threads).
- `purge between` crashed on anything but two IDs (BigInt); takes IDs or message links.
- `ai summarize` explains when there is no channel to read.

# Update notes (2026-11-19a): more in Premium, and the economy permission fix

New: `modules/fun/premiumcards.js`. Changed: `core/premium.js` (six perks, three limits, `perkLines`), `core/extras.js` (`eco.boost`), `core/registry.js` (`,weekly` `,monthly`), `modules/economy/commands/economy.js`, `modules/economy/shared.js`, `modules/economy/commands/games.js`, `modules/fun/commands/generate.js`, `modules/premium/commands/pro.js`, `modules/premium/shop.js`, `modules/applications/engine.js` and `commands/apply.js`, `modules/moderation/commands/backup.js`, `modules/utility/commands/tag.js`, `modules/utility/reminders.js`, `modules/utility/update-log.js` (#50, 5.43.0). No migration, no keys, no packages. Restart the bot.

Fixed: every economy command asked for Manage Server
- The `economy` parent carried `userPermissions: [ManageGuild]`, and a parent's requirements bind every subcommand (middleware `collect`). `daily`, `work`, `balance` and the rest live under it (and `,daily` is a shortcut to `economy daily`), so all of them needed Manage Server. The permission now sits on `economy add`, `remove` and `reset` only.

Premium (a person's own, or the server's)
- Economy: `premiumBoost` multiplies daily, work and crime by 1.25 on top of prestige (the `eco.boost` extra; set `on: false` in core/extras.js to give it to everyone). `economy weekly` (15,000, every 7 days) and `economy monthly` (75,000, every 30 days) are premium commands (`premium: true`); their timers are `t_weekly` / `t_monthly` beside the person's items. Free users see one Premium line under `daily` only. `cooldowns` lists the two timers for premium users.
- Cards, drawn from scratch in premiumcards.js (no other product's look): `generate wanted [user] [what for] [--reward n]` (a sepia poster; the reward takes `50000`, `40k`, `2.5m`, random when left out), `generate trading-card [user]` (rarity from account age: under 1 year common, rare, epic from 4, legendary from 7; four stats that are always the same for the same account), `generate award <what for> [user] [--from name]`. Each checks media consent and carries the usual generated-image note. On slash they are under `/generate-more`.
- `pro audit` (Manage Server): reads roles, members and @everyone channel overrides and scores the server out of 100. Looks at what @everyone can do, who has Administrator (people and other bots), powerful roles held by 10+ members, roles that can mention everyone, channels that hand @everyone staff permissions, 2FA for moderators, verification level, and staff roles above bounty's. Changes nothing.
- `pro newaccounts [days]` and `pro boosters` (Manage Server): CSV exports.
- `apply stats [form]` (reviewers): sent, accepted, denied, waiting, the share that get in, the median time to a decision, how many gave up, by mode, and the five busiest reviewers.
- Limits (`LIMITS` in core/premium.js): backups 10 → 25, tags 200 → 500 (both by server), reminders 25 → 100 (by person, or set in a premium server). Each refusal names the Premium limit only when the person is on the free one.
- The "All perks" card and `pro perks` use `perkLines`: perks in full until about 3,300 characters, the rest by title with a pointer to bounty.rest/premium, because one message holds 4,000 characters and the list had reached that.

# Update notes (2026-11-18k): staff applications

New: `modules/applications/engine.js`, `modules/applications/commands/apply.js`, `drizzle/0042_applications.sql` (tables `application_forms` and `applications`). Changed: `db/schema.js`, `index.js` (register + a 30-second sweep), `core/slash.js` (`apply` under `/ticket`), `modules/utility/update-log.js` (#49, 5.42.0). **Migration 0042 runs on start.** No keys, no packages. Restart the bot.

Forms (up to 10 per server)
- A name people type (`staff`), a title, panel text, 1 to 25 questions (`(optional)` in a line makes it optional), and how people apply (`mode`):
  - `form`: Discord's pop-up form, five questions a page, up to five pages. A half-filled one is kept 30 minutes between pages. Labels hold 45 characters, so a longer question is cut there and shown whole as the hint in the box.
  - `dm`: bounty DMs each question and takes the next message as the answer (pictures count). `skip` leaves an optional one blank, `cancel` stops. One DM application per person at a time, since answers are matched by who sent them.
  - `ticket`: a private channel (the applicant, bounty and the reviewer roles), named `<form>-<username>`, under the chosen category. Only the applicant's messages are answers; staff can talk freely and keep talking after it's sent. Deleting the channel cancels it.
- Log channel (where finished applications go; a ticket form can go without one, and is then reviewed in the ticket), reviewer roles, roles given on accept (only roles below bounty's, never bot or booster roles), a role needed to apply, a ticket category, open or closed, DM the result (on), ping reviewers (on).
- Rules: hours to wait after a denial (default 24, up to 720), minimum account age and time in the server (days, up to 365), minutes for each question in DMs and tickets (default 10, up to 60).
- Starts with five staff questions, so a new form works straight away.

Applying
- Who can: the form is open, has questions and a log channel (or is a ticket form), they have the needed role, their account and time in the server are old enough, nothing of theirs for this form is waiting or being filled in, and their last denial is older than the wait. Each refusal says why and when they can try.
- DM and ticket applications time out after the form's minutes per question without an answer; the sweep stops them and tells the person (a ticket closes a minute later).

Reviewing
- The card in the log channel: who (name, mention, picture), account age, when they joined, the application number and how it was filled in, every answer, and Accept / Deny (and a link to the ticket). It pings the reviewer roles when the form says to. A whole Discord message holds 4000 characters of text, so long answers (and with many questions, the questions too) are shortened fairly and the whole application is attached as a text file.
- Accept / Deny: reviewers only (the owner, Manage Server, or a reviewer role). A pop-up asks for an optional reason. It can only be decided once (the row changes only while it is waiting). Accepting gives the roles; bounty DMs the result and the reason when that is on, and tells the reviewer privately about roles it couldn't give and closed DMs. The card is updated in place; a ticket gets the result and a Close button.

Commands (`,apply`, `,application`, `,apps`; on slash `/ticket apply …`, because bounty is at Discord's 100 slash commands)
- `,apply [form]`: apply. With several forms, a list with an Apply button each. A pop-up form answers with an Apply button (a pop-up can't open from a typed command); DM and ticket forms start straight away.
- Manage Server: `config [form]` (the panel), `create <name> [title]`, `delete <form>` (asks on the panel first), `panel <form> [#channel]`.
- Reviewers: `accept` / `deny <number or @user> [reason]` (with @user, their newest waiting one; the card is updated too), `view <number or @user>`, `history <user>` (anyone can see their own).
- Anyone: `list`, `cancel [form]` (their own).

# Update notes (2026-11-18j): full member profiles on the dashboard

Changed: `modules/dashboard/memberlist.js` (`memberCard`, `mutualServers`), `modules/dashboard/server.js` (`?mutuals=`), `core/members.js` (activity pictures and times), `modules/utility/update-log.js` (#48, 5.41.0). No migration, no keys, no packages. Restart the bot. The website must be updated at the same time (its bot proxy adds `?mutuals=`).

- The card (`GET /api/guilds/:id/memberlist/:user`) now also sends:
  - `badges`: `badgesOf(user, { premiumSince })` from `core/badges.js`, the same list bounty's own profile card shows: public flags, Nitro (banner or animated picture), this server's booster badge, the account age badge. The user is fetched fresh (`force`) and kept 5 minutes (30 seconds when the fetch failed, so a hiccup doesn't hide a banner for long). Before this the card had no badges at all.
  - `activities`: every activity, custom status included (none when offline), with `image` / `small` (Spotify's CDN, Discord's media proxy for `mp:` pictures, or the app's own assets when the app ID and asset name look right), `imageText`, and `start` / `end` times for a live clock or a progress bar.
  - `mutualServers`: `[{ id, name, icon, members }]`, biggest first. Of the servers in `?mutuals=` (at most 40 that bounty is in), the ones the member is in too. Each answer is kept 10 minutes. The website sets `?mutuals=` itself from the viewer's login (the servers they manage, up to 40) and drops any list a browser sends, so the list can't be used to check servers the viewer isn't in.
- Not possible for a bot, so not shown: bio, pronouns and mutual friends. Discord gives bots none of them.

# Update notes (2026-11-18i): timeout, kick and roles from the dashboard's member card

Changed: `modules/dashboard/memberlist.js`, `modules/dashboard/server.js` (routes), `core/members.js` (`patchMember`), `modules/utility/update-log.js` (#47, 5.40.0). No migration, no keys, no packages. Restart the bot.

- New routes beside `ban`, all `POST /api/guilds/:id/memberlist/:user/<action>`:
  - `kick { reason }`: Kick Members for the person (or owning the server) and for bounty, both above the target, never the owner, yourself or bounty. DMs first ("kicked"), kicks with "Dashboard · <who>: <reason>", opens a `kick` case, counts as a kick for antinuke (`countFor`), takes them out of the list. 5 a minute per person.
  - `timeout { seconds, reason }`: Moderate Members ("Timeout Members" in Discord) the same way; only Discord's own lengths (60 s, 5 min, 10 min, 1 h, 1 d, 1 week); refuses someone with Administrator, which Discord itself refuses. DMs with the length, opens a `timeout` case that ends with it. 10 a minute per person, shared with `untimeout`.
  - `untimeout {}`: same checks; 409 when they are not timed out. Lifts it, closes their open `timeout` cases and opens an `untimeout` case, like `,untimeout`.
  - `roles { add: [id], remove: [id] }` (10 of each at most): Manage Roles for the person (or owning the server) and bounty, like `,role`: each role must not be managed (bot roles, the booster role) or @everyone, and must be below bounty's top role and below yours unless you own the server. You may change your own roles, as with `,role`. Roles they already have (or don't) are skipped. Audit log "Dashboard · <who>". 30 a minute per person.
- One set of checks (`preflight`) now backs ban, kick, timeout and untimeout, with the same messages as before.
- The list tells the page what the viewer and bounty may do (`canBan`, `canKick`, `canTimeout`, `canRoles`), and marks timed-out members (`timedOut`). The card adds `admin` (they have Administrator), `editable` on each of their roles and `assignable` (the roles this viewer may give them, high to low).
- Changes show in the list straight away (`patchMember` / `forgetMember`) instead of waiting up to 40 seconds for the next list from Discord.

# Update notes (2026-11-18h): the server's member list on the dashboard, bans from it, and ,spotify fixed

New: `core/members.js`, `modules/dashboard/memberlist.js`. Changed: `modules/dashboard/server.js` (routes), `modules/moderation/commands/moderation.js` (`openCase` and `notify` exported), `modules/moderation/commands/antinuke.js` (`countFor`), `modules/lookups/commands/lookups.js` (`spotify`), `modules/utility/update-log.js` (#46, 5.39.0). No migration, no keys, no packages. Needs the Server Members and Presence intents, which are already on. Restart the bot.

Members with statuses (`core/members.js`)
- bounty keeps no presences in memory (`PresenceManager: 0`) and only 200 members per server, so statuses are asked of Discord when needed: Request Guild Members (gateway opcode 8) with `presences: true` and its own nonce, sent on the server's shard, with the `GUILD_MEMBERS_CHUNK` answers read from discord.js's `raw` event (so nothing is cached). Up to 12 s for each part of the answer.
- `serverMembers(guild)`: everyone, as small plain records (names, avatar hashes, role IDs, joined, status, phone-only, up to 4 activities). Discord allows one full request per server per 30 s and answers more with a `RATE_LIMITED` event, so a list is reused for 40 s, two requests at once share one answer, and when Discord says wait the last list (up to 5 minutes old) is used, marked `stale`. Servers over 100,000 members are not listed.
- `memberPresence(guild, id)`: one person's presence (by `user_ids`, which is not limited the same way), shaped like discord.js's Presence (Date timestamps, `syncId`, `assets.largeImageURL()`).
- `,spotify` was reading `member.presence`, which is always empty with presences uncached, so it always said nobody was listening. It now asks with `memberPresence`.

Dashboard member list (`modules/dashboard/memberlist.js`, routes under `/api/guilds/:id/memberlist`)
- `GET memberlist?limit=&q=`: groups like Discord: online members under their highest hoisted role (by position), then Online, then Offline. Offline members are listed only in servers of 1,000 or fewer (a count otherwise). `limit` (300 by default, 2000 at most) fills groups in order and each group says how many it left out. `q` searches names, usernames and IDs across everyone, online first, 100 at most. Each member: display name (server nickname, then display name, then username), avatar URL (server avatar, then their own, then Discord's default) and whether it is animated, status, phone-only, the custom status (with its emoji) or "Playing/Listening to/Watching/Streaming/Competing in", the colour of their highest coloured role (with second and third colours for gradient and holographic roles), the icon of their highest role with one, owner and bot flags, and their top role's position. Also who is looking and whether they and bounty can ban, so the page can grey out a ban that would be refused.
- `GET memberlist/:user`: the card: roles high to low with colours and icons, joined, account created, boosting since, timed out until, banner and accent colour (`users.fetch` with force, kept 5 minutes).
- `POST memberlist/:user/ban { reason, deleteMessageSeconds }`: refuses bounty itself, the owner and yourself; needs bounty to have Ban Members and a higher top role than the target; needs the person to own the server or have Ban Members and a higher top role than the target. Someone no longer in the server can still be banned by ID unless already banned. 5 a minute per person per server. DMs them first (`notify`, honouring "DM on punish"), bans with "Dashboard · <who>: <reason>" in the audit log, deletes the chosen message history (only Discord's own choices: none, 1 h, 6 h, 12 h, 24 h, 3 d, 7 d), opens a case like `,ban` (`openCase`), drops them from the kept list, and counts the ban against the person who pressed it in antinuke (`countFor`). Antinuke skips anything bounty itself does, so without that the dashboard would be a way round its ban limit. Note: `,ban` and `,ban mass` are also done by bounty and are still not counted by antinuke.

# Update notes (2026-11-18g): premium transfers

Changed: `core/premium.js` (`transferGuild`), `modules/premium/shop.js`, `modules/premium/commands/premium.js` (`transfer`), `modules/utility/update-log.js` (#45, 5.38.0). No migration, no keys, no packages. Restart the bot.

- `transferGuild(from, to, { by })` in `core/premium.js`: moves a server's premium row to another server as it is: the same buyer (`userId`, so it still uses that person's slot), `grantedBy`, end date and `createdAt`, with "moved from <id> by <id> on <date>" added to the note. Refuses the same server, a server with no premium, and a server that already has active premium. Clears the cache for both servers and the buyer.
- Transfer tickets: the ticket opens with a **Transfer** button (`pshop:tpick`, ticket owner or staff). The form (`pshop:tform`) asks for the invite of the server to move to and, optionally, the server it is on now (invite or ID). Left empty, the owner's only premium server is used; with several, the ticket asks which. The new server must be a working invite, not the same server, and not already premium. A card shows From, To (with the invite), Members and whose premium it is (warns when it is someone else's or has ended), and pings the staff role. **Move premium** (`pshop:tmove`, bounty admins and `PREMIUM_STAFF_ROLE` only) moves it, logs it, marks the card done with who moved it and tells the ticket owner. Pressing it twice does nothing harmful.
- Hidden admin command: `,premium transfer <from server ID or invite> <to server ID or invite>` (also `move`, `moveserver`). Same rules as above; replies with whose premium it still is and when it ends.

# Update notes (2026-11-18f): one card for every lookup, and Spotify previews

New: `modules/lookups/lookupcard.js`. Changed: `modules/lookups/commands/bounty-lookup.js`, `modules/lookups/commands/more-lookups.js`, `modules/lookups/commands/social.js`, `modules/lookups/web-lookups.js`, `core/lookup/providers/spotify.js`, `modules/utility/update-log.js` (#44, 5.37.0). No migration, no keys, no packages. Restart the bot.

The card (`lookupCard` in `modules/lookups/lookupcard.js`)
- One Components V2 card for every lookup: `## (platform icon) [Name](link)` with the picture as the section thumbnail, `by **Artist**` (or another subtitle) and a short description; a divider; `Label **value**` lines; a numbered list (`` `1` ``, `` `2` ``…) for tracklists and results; an attached file when there is one; an `Open in <Platform>` link button; a divider; `-# <bot name> · requested by <name>`. No accent colour. It sets `keepIcons`, so the platform icon is not stripped from the heading.
- `PLATFORMS`: label, fallback icon and hosts for Spotify, Apple Music, SoundCloud, Genius, Reddit, Twitch, Kick, YouTube, Telegram, Pinterest, Bluesky, CoinGecko, GitHub, Instagram, TikTok, Snapchat, X, Minecraft, Valorant. A card's platform is named by the command or found from its links. The icon is `assets/icons/<platform>.png` when present (official brand icons go there and upload like the rest), else a white icon that fits (music, chat, live, play, coin…).
- Text is kept under Discord's 4000 characters; provider text has brackets, line breaks and @everyone/@here removed; only http(s) links become links.
- `renderObject` / `renderList` (bounty-lookup.js) now build this card. With a fixed title (`'Spotify album'`), the item's own name heads the card instead. Dates with no time read as `2017-02-20`; other moments are Discord timestamps. `track_count` reads Tracks, `x_count` reads x. A `tracks` / `songs` / `results`… array becomes the numbered list, even with one item.
- Every caller passes `ctx` (for the footer) and its platform: all of `lookup …`, `instagram`, `tiktok`, `snapchat`, `xuser`, `github` lists, Genius lyrics and synced lyrics, Pinterest, Valorant, crypto price / top / chart / convert, SoundCloud search, GitHub trending, web element screenshots, `lookup urban` and `lookup define`.

Spotify previews
- `lookup spotify preview <song link or name>` (also `clip`, `sample`): Spotify no longer gives apps its 30-second previews, so the clip comes from Deezer's free public search API (mp3), or Apple's search (m4a) when Deezer has none. A Spotify link is read first (Web API with keys, else the AI) and Deezer is searched for that title and artist; a match must agree on title and artist. The clip (6 MB at most) is attached and shown in the card as a file, with "by **Artist** · 30s preview". Route `/v1/spotify/preview`, cached 10 minutes.

# Update notes (2026-11-18e): Spotify card like Discord's, a once-a-second music bar

Changed: `modules/lookups/commands/lookups.js` (`spotify`), `modules/music/player-card.js`, `modules/music/commands/music.js`, `core/branding.js` (`lineBar`), `modules/utility/update-log.js` (#43, 5.36.0). No migration, no keys, no packages. Restart the bot.

- `lineBar(fraction, width)` in `core/branding.js`: a progress bar as one unbroken line (━ played, ─ to go). Box-drawing characters join with no gaps in Discord's code font; emoji pieces always leave gaps. Meant for `code` or code blocks, where every phone and desktop draws the same width.
- `spotify [user]` (also `,sp`, `,listening`): laid out like Discord's "Listening to Spotify" profile card, built from components, not a picture. "Listening to Spotify" with the icon, the person's name in small print when it is someone else, the song (heading) and artists beside the cover, a code block with the bar and, under it, the time played at the left end and the length at the right end (MM:SS), then a Play on Spotify link button. Differences Discord forces: the cover sits on the right (a Section only takes a picture on the right), the bar is the code font's line rather than a blurple one, and Discord adds ↗ to link buttons. The icon is `assets/icons/spotify.png` when that file exists (it is uploaded like the other icons), else the white music icon. Refuses in DMs (no presence there).
- Music now-playing card: the progress line is one `code` span, `1:23 ━━━━━━━━━━──────── 3:41`, up to 32 characters so it stays on one line on a phone. The card is edited about once a second while a song plays (`tick`), instead of every 10 seconds. Discord takes about five edits per five seconds per channel, so once a second is the most a card can move; 60 a second is not possible. Across all servers at most 8 card edits a second (`EDITS_PER_SECOND`): with more songs playing, each card moves every 2, 3… seconds (10 at most). An edit still on its way is never stacked on, and paused songs and live streams are not edited. The pbar0–4 icons are no longer used.

# Update notes (2026-11-18d): biolinks, TV, Reddit and Spotify read by the AI

New: `core/aiweb.js`. Changed: `core/ai.js` (`browse()`), `core/env.js` (`keys.env`), `core/lookup/providers/reddit.js`, `core/lookup/providers/spotify.js`, `modules/lookups/commands/biolink.js`, `modules/lookups/commands/search.js`, `modules/utility/update-log.js` (#42, 5.35.0), `LOOKUPS.md`, `.gitignore`. No migration, no packages. Restart the bot.

How the AI looks things up
- `browse()` in `core/ai.js`: Gemini with Google's `url_context` (opens the pages named) and `google_search` tools, trying `AI_GEMINI_MODEL` (default `gemini-3-flash-preview`) then `gemini-2.5-flash`. If Gemini is out of quota or down, Ollama Cloud: bounty reads the named pages with Ollama's `web_fetch`, hands them to the model (`AI_OLLAMA_BROWSE_MODEL`, default `gpt-oss:120b`, then `gpt-oss:20b`), which can ask for more pages or a search as tool calls (up to 3 rounds). It returns the answer and what was read and searched.
- `aiLookup()` in `core/aiweb.js`: asks for one JSON object of a given shape, then refuses the answer when the model read and searched nothing (it came from memory), or when a profile was needed and nothing from that site was read. Links and pictures must be https; pictures must be on the site itself, a known image host, or a file type. @everyone, @here and mentions are defused. Answers are cached per lookup. `found: false` becomes "not found".

The lookups
- Biolinks (`bio <site> <user>`, every site, guns.lol included): the scraper (OpenGraph tags, inline JSON, Next.js data) is gone. The AI reads the profile page and fills the same card (name, bio, avatar, background, badges, aliases, uid, views, joined, links, Discord, customisation). When the AI cannot open the page the card hands over the link, as the old "blocking automated requests" card did. Cached 15 minutes; the Customization and Discord buttons reuse it.
- `search tv`: TVmaze is no longer called. The AI searches the web (IMDb, TVmaze, Wikipedia, the network) and reports rating, status, years, network, runtime, seasons and episodes, the next episode (only if its date is in the future), genres, creators and cast. A rating outside 0 to 10 and a poster on an unknown host are left out. Cached 3 hours.
- `lookup reddit subreddit | posts | search | post`: read by the AI (Reddit's about/hot/search .json and pages); only links on reddit.com or redd.it are kept. No Reddit key needed. `lookup media` on a Reddit post still reads the raw post JSON (`redditPost`), because it needs exact file links.
- `lookup spotify …`: with `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`, Spotify's Web API as before; without them, or when the API refuses (anything but "not found"), the AI reads the open.spotify.com page instead. Only open.spotify.com links and Spotify image hosts are kept.

keys.env
- `core/env.js` also reads `keys.env` next to `.env`. bounty updates never ship it, so keys kept there (Spotify, Reddit…) survive uploading a new version, which replaces `.env`. A key set in `.env` wins.

# Update notes (2026-11-18c): the dashboard assistant changes settings

New: `modules/dashboard/assistant.js`, `drizzle/0041_assistant_credits.sql`. Changed: `modules/dashboard/server.js`, `db/schema.js`, `modules/utility/update-log.js` (#41, 5.34.0). One migration (applied at boot), no new keys, no packages. Restart the bot. It uses the AI keys the bot already has (`AI_API_KEY`, `GEMINI_API_KEYS`, `OLLAMA_API_KEYS`); with none set the page says the assistant is off.

- `GET /api/guilds/:id/assistant`: the person's plan and credits, the prices, whether AI is set up.
- `POST /api/guilds/:id/assistant` with `{ mode: 'interact' | 'chat', messages: [{ role, content }] }`: the model is given every settings module the dashboard API has (the 13 in `MODULES`, plus logging) with each field's type and limits, the server's channels and roles, and the settings as they are. It answers with thoughts, a reply and changes. Each change is saved with `writeModule` / `writeLogging`, the same code the dashboard's pages use, so a wrong channel, a number out of range or a Premium-only setting is refused there. The reply lists the steps, each setting before and after, what was refused and why, and the credits taken.
- Chat mode never changes anything, whatever the model answers.
- Credits belong to the person and reset on the 1st (UTC), in `assistant_credits`: 75 free, 500 with Premium (their own, or the server's), 1,000 on the yearly plan and for bounty admins. A settings change is 5, a change that designs a card is 10, an answer with no change is 1. Refused changes and changes that were already in place cost nothing.
- Free: one request every 10 seconds, the page holds the answer for 10 seconds, and it will not change Antinuke or Verification or design cards (`FREE_LOCKED`, layout fields).
- It can only reach the settings above. It cannot run commands, punish anyone or send messages.
- `readLogging` / `writeLogging` are the logging GET and PUT pulled out into functions; the PUT now checks every value before saving any.

# Update notes (2026-11-18b): no review command

`,review`, `modules/reviews` and migration `0041_server_reviews` were added and taken out again on the same day: reviews are part of the website's own code now, and nobody can add one through Discord. The bot is otherwise as it was at 2026-11-18a. If the bot was started in between, an empty `server_reviews` table is left in the database; nothing reads it. Restart the bot.

# Update notes (2026-11-18a): give people Premium with a DM, new Premium banner

New: `assets/brand/bounty-premium.png`. Changed: `modules/premium/commands/premium.js`, `modules/premium/shop.js`, `core/premiumbanner.js`, `modules/autopost/commands/autopost.js`, `modules/utility/update-log.js`. No migration, no keys, no packages. Restart the bot.

Giving Premium
- `,premium grant <user> [more users] [days|forever] [servers]` now DMs each person a card: who gave it (the admin's display name), how long it lasts, how many servers it covers and how to switch it on. Also typed as `,givepremium`, `,giveprem`, `,giftpremium`, `,premium give` or `,premium gift`.
- Up to 15 people in one go; a repeated name counts once. Every account is checked before anyone is given anything, so a mistyped ID or a bot in the list gives nobody Premium.
- The admin is told who got the DM. Someone with DMs closed, or who shares no server with bounty, still gets Premium; the reply says they could not be messaged.
- Still for bounty admins only: the application's owner or team, `DEVELOPER_IDS` and `PREMIUM_ADMIN_IDS`.

Premium banner
- The picture on every Premium card (`,premium`, the panel, the upsell, the buy card, the gift DM) is now `assets/brand/bounty-premium.png`: the bounty logo beside "bounty Premium" on a clear background. `core/premiumbanner.js` reads that file instead of drawing a banner; `assets/premium-art.png` still replaces it if it exists.
- The sheriff star is gone from the Premium cards: titles use the crown and perk lists use the check. `assets/icons/prem_star.png` is no longer used by anything.

# Update notes (2026-11-17e): economy rework, global leaderboard, music failover

New: `modules/economy/shared.js` (prestige bonus, the daily challenge, the work shift, timers). Changed: `modules/economy/commands/economy.js`, `games.js`, `depth.js`, `modules/economy/casino.js`, `modules/music/commands/music.js`, `modules/stats/botwide.js`, `modules/utility/botinfo.js`, `core/registry.js`, `modules/utility/update-log.js` (#40, 5.33.0).

Economy
- Short prefix forms: `fish`, `hunt`, `dig`, `beg`, `shop`, `store`, `buy`, `sell`, `inventory`, `backpack`, `use`, `gift`, `coinflip`, `cf`, `dice`, `slots`, `blackjack`, `bj`, `poker`, `roulette`, `highlow`, `hl`, `scratch`, `crash`, `mines`, `lottery`, `lotto`, `timers`, `bank`, `gtop`, `globalrich` and `cd` now resolve (added with `addShortcuts`, which never takes a name another command owns: `inv` stays invites and `flip` stays the image command). Before this only `earn fish`, `items buy`, `gamble slots` and so on worked, although bounty's own replies said `buy` and `shop`. `ecostats` pointed at a subcommand that did not exist.
- No migration. The `items` column already held facts beside the items (job, pet, business, shares, prestige); it now also holds `t_crime`, `biz_at`, `q` (the daily challenge) and `anon`. `ITEM_IDS` in `games.js` says which keys are things a person owns; the inventory and the item count use it.
- Every payout is still a delta in SQL. Wallet, bank and the two running totals are clamped at 2,000,000,000 (`MOST`): the columns are 32-bit and an overflow used to fail the command.
- Pay: `work` 600 to 1,400, or the job's range (900 to 1,900; streamer 200 to 3,600). `job` with no argument runs the same shift on the same hourly timer; it no longer has a payout of its own. `daily` 1,000 + 100 per streak day up to 30. `crime` 900 to 2,800 at 60%, fine 15% of the wallet up to 2,000, on its own timer (`items.t_crime`). `rob` 45% (70% with a lockpick, used up on the attempt), a padlock on the target stops it and is used up, failing costs 10% of the wallet up to 2,500, one robbery takes at most 50,000, and a wallet under 500 cannot be robbed.
- Bank: `economy bank` and `economy bank upgrade`. Each upgrade doubles `bank_limit` for 40% of the current limit, paid and applied in one conditional update.
- Business: earns 450 per level per hour since `items.biz_at`, capped at 12 hours. A business bought before this has no `biz_at`; its first collect pays one hour and sets it.
- Daily challenge: one goal a day by date, the same for everyone (`QUESTS` in `shared.js`). `noteQuest(scopeId, userId, event)` is called by work, fish, hunt, dig, beg, deposit and every casino win (blackjack and poker included), counts in `items.q`, and pays 1,500 when the goal is reached. `challenge claim` only shows progress now.
- Prestige: +10% per level on work, daily, crime, fish, hunt, dig, pet forage, business and the challenge (`boosted()`), up to level 10. It needs `prestige confirm`, and keeps the prestige level, the bank size and a hidden name.
- Timers that are spent on a refusal: pet feed, pet forage and business collect now check first.
- `economy global`: `economyBoard(userId)` in `modules/stats/botwide.js` adds up each person's wallet and bank across servers, returns the top ten, the totals and the caller's rank, and keeps the top ten for two minutes. Names are fetched by ID and shown as usernames. `economy global hide` sets `anon` on all of that person's rows; they keep their place as "A hidden player".
- Bot-wide numbers: a new `economy` area; `levels` no longer carries the coin figures. The website needs no change to show it.
- Not changed: the odds of the casino games, the shop prices, and economy in DMs (the scope id `dm-<user id>` does not fit `economy_users.guild_id`, which is 20 characters and references `guilds`; that was already so).

Music
- `PUBLIC_NODES` has ten public Lavalink v4 servers instead of two, from the community list at lavalink.darrennathanael.com. Only nodes that answer and report Lavalink 4.2.0 or newer are played on, as before. They could not be reached from where this was written, so which of them are up is only known once the bot connects: `music status` shows it.
- `pick()` chooses the node for a new player: connected, DAVE-capable, not refused by Discord, not one that failed in the last ten minutes when another exists, one that has really played a song first, then the least busy.
- `trackFailed()`: on an exception, or ten seconds without audio, the same song is searched from another source on the same node (`alternative()`: SoundCloud, Deezer, or YouTube Music when YouTube was not what failed), accepted only when its length is within 8% or 8 seconds. If that fails or finds nothing, the node is avoided and the session rejoins on another node and plays the song again. Then it is skipped. While this runs, the failed track's own `loadFailed` end event is ignored (`queue.retrying`).
- `recover()`: from the second voice recovery in a session, the music moves to another node when there is one.
- `search()` asks the node that will play first, then at most two more. `restTimeout` is 12 seconds (the default of 60 left "Searching…" up for a minute on a hung server).
- `music status`: each node's name, whether it is connected, its version, DAVE, and players. No address or password.
- Not changed: `LAVALINK_NODES` still wins when set, and the bundled Cadence still needs `DEEZER_ARL` and `DEEZER_MASTER_KEY`.

# Update notes (2026-11-17d): bot-wide numbers, new logo files

New: `modules/stats/botwide.js` (every total, in one place). Changed: `modules/utility/botinfo.js`, `modules/dashboard/server.js`, `modules/utility/update-log.js` (#39, 5.32.0), `assets/logo.png`, `assets/icons/logo.png`, `assets/mark-white.png`, `assets/botinfo-pfp.png`.

- `botwideStats(client)` returns `{ generatedAt, since, areas: [...] }`: commands, servers, tickets, giveaways, moderation, activity, levels, community, tools. Each area has a headline number, a list of stats, records, and where it applies a top list, a split and a 30-day series. The result is kept for five minutes.
- Every query runs on its own with a nine-second limit. One that fails or times out leaves its numbers out; it never fails the card or the page. Totals only: no query returns a server's or a person's name or ID.
- Command counts come from `usage_totals`, `usage_daily` and `usage_commands` (migration `0040_personal`), so they start on the day 5.31.0 was first run. The card and the website both say "counted since" that day.
- `/bot info`: the dropdown now lists About, the nine areas and Credits. Only the person who ran the command can use it, as before.
- `GET /api/public/stats/all` on the dashboard API returns the same object for the website (public, no sign-in, cached for a minute by the caller). bounty.rest/status shows it as "bounty in numbers" and hides the section while the bot is on an older version.
- Logo files: the four files above hold the new outlined bunny (a transparent cut-out; `mark-white.png` is the outline alone). `core/casino.js`, `core/welcomecard.js`, `core/canvaskit.js`, `core/render.js` and `modules/utility/botinfo.js` read them as before. The logo emoji is re-uploaded on the next start because `assets/icons/logo.png` changed.
- Not changed: `assets/banner.jpg`, `assets/banner-thin.jpg`, `assets/botinfo-banner.png` and the two files in `assets/brand/` still show the earlier banner art and the small earlier bunny.
- No new settings and no migration.

# Update notes (2026-11-17c): the website's requests are signed whole

New: `modules/dashboard/sitesig.js` (checks a request signed by the website). Changed: `modules/dashboard/server.js`, `modules/utility/update-log.js` (#38, 5.31.1).

- The website (bounty.rest) signs each request to this API with `DASHBOARD_SHARED_SECRET`. The signature used to cover only "<user id>.<time>", so a copy of one request's headers was good for any request as that person for five minutes. It now covers the person, the time, a one-time code, the method, the path with its query and a hash of the body (`x-bounty-sig2`, `x-bounty-nonce`), and a one-time code is accepted once.
- Order does not matter when updating: a website from before this still sends only the old signature, and that is accepted until the first new-style request arrives. From then on the old signature is refused, and that is remembered in Redis (`bounty:dash:sig2-seen`) across restarts. To go back to an older website, delete that key.
- The body of a signed request is read once, before the signature check, and `readJson()` uses that copy.
- The person's display name arrives percent-encoded when it is not plain ASCII and is decoded here (it used to make the website's request fail outright).
- No new settings. `DASHBOARD_SHARED_SECRET` and the website's `BOT_API_SECRET` stay as they are.
- The website still reaches this API over plain http. The signature stops a copied or altered request; it does not hide what is sent. Putting the API behind https (a domain with a certificate, or a tunnel) and pointing the website's `BOT_API_URL` at that is the remaining step.

# Update notes (2026-11-17b): decorated cards, AI settings, usage, saved messages, to-do, right-click commands

New: `core/sheet.js` (the decorated card: icon header with the bunny, icon lines, progress bar, letterhead strip), `core/when.js` (reads "tomorrow 9am"), `core/contextmenu.js` (right-click commands), `modules/ai/config.js` (`/ai config`), `modules/utility/usage.js` (`/settings usage`), `modules/utility/keep.js` (saved messages and to-do), `modules/lookups/security.js` (`/websecurity`), `modules/lookups/weather.js`, `modules/lookups/handy.js` (`/discord status`, `/tools songlink`), `assets/brand/bounty-strip.png` and `bounty-wordmark.png`, twelve icons (`bar_l0 bar_l1 bar_m0 bar_m1 bar_r0 bar_r1 cookie mail server file gauge ring`), `drizzle/0040_personal.sql`.
Changed: `db/schema.js`, `index.js`, `core/slash.js`, `core/ai.js`, `core/emoji.js`, `events/interactionCreate.js`, `events/messageCreate.js`, `modules/ai/commands/ai.js`, `modules/ai/models.js`, `modules/ai/jobs.js`, `modules/ai/engine.js`, `modules/ai/shared.js`, `modules/utility/reminders.js`, `modules/utility/commands/utility.js` (`remind`), `modules/utility/commands/tools.js`, `modules/utility/commands/settings.js`, `modules/lookups/commands/web.js`, `modules/lookups/commands/discorduser.js`, `modules/lookups/web-lookups.js`, `modules/lookups/sitegrab.js`, `modules/utility/update-log.js` (#37, 5.31.0).

- Database: migration `0040_personal` runs on the next start. It adds `style`, `tone`, `language`, `instructions` to `ai_model_prefs` and creates `usage_totals`, `usage_daily`, `usage_commands`, `saved_messages` and `todos`. Every statement is `IF NOT EXISTS`.
- Slash commands: still 100 top-level names. The new commands sit under existing ones (`/ai config`, `/settings usage`, `/tools saved`, `/tools todo`, `/tools songlink`, `/discord status`). "Save Message" and "Remind Me" are message commands, which Discord counts separately; they are registered in the same call as the slash commands, for servers and for account installs.
- Icons: the twelve new files upload on the next start as `gry1_<name>`. Until then the bar is drawn with text blocks and the six icons have unicode stand-ins.
- Sheets (`core/sheet.js`): `sheet(client).header(icon, title, sub).lines([[icon, label, value]]).rule().row(...).footer(note).payload()`. The first send carries `assets/brand/bounty-strip.png` as a file; an edit uses `payload({ update: true })`, which leaves that file on the message. Every sheet is marked `keepIcons`. The top-right picture is `brandLogoUrl()` (the logo emoji, or `BRAND_ICON_URL`).
- Usage: `client.usage.note(userId, path)` is called after a command finishes, in `core/slash.js`, `events/messageCreate.js` and `core/contextmenu.js`. Counts wait in memory and are written every 30 seconds, when someone opens their usage card, and at shutdown. Days are UTC.
- AI settings: a person's length, tone, language and instructions become a sentence or two added after the system prompt (`chat({ persona })`). They apply to `/ai ask`, its Reply button, mentions and replies to an answer; not to summarize, explain, rewrite, describe or the shared AI channel. The default length and tone are stored as NULL.
- Reminders: `remind <when> <what>` takes the longest run of leading words that reads as a time, in the person's `/settings timezone` (UTC without one). The longest wait is now 366 days (was 30). A sent reminder's text is kept in Redis for 24 hours so the snooze buttons can set it again. A "Remind Me" reminder is delivered to the person's DMs; `remind` in a server bounty is not in does the same.
- Website security: requests to the checked site go through `fetchSafe` (private addresses refused at connect time, every redirect re-checked), now with a `truncate` option so a large page is cut instead of refused. DNS is read over Cloudflare's DNS-over-HTTPS and registration over rdap.org, both already used by `/website`. A report is kept in memory for 15 minutes for the dropdown. "Check again" is limited to once per 20 seconds per person and to the person who ran it.
- Weather: the card's place is kept in Redis for 6 hours under a short token; the °C / °F choice is kept per person with no expiry.
- Private cards: AI settings, saved messages and the to-do list go through `sendPrivately` (`core/sheet.js`). Slash: ephemeral. Prefix in a DM: sent there. Prefix in a server: sent to the person's DMs, with a one-line note in the channel.
- Panels marked `anywhere` (usage, AI settings, saved, to-do, reminders, website security, weather) also answer in a server bounty is not in, where someone uses their own install. Other panels are unchanged there.
- New outside services: `discordstatus.com/api/v2/summary.json` and `api.song.link` (no key for either).

# Update notes (2026-11-17a): new logo

New art: `assets/logo.png` and `assets/icons/logo.png` (256 px, the bunny centred so a round crop keeps all of it), `assets/botinfo-pfp.png` and `assets/mark-white.png` (512 px, the bunny as large as the square allows). All four are the new bunny silhouette on a clear background, in its own tone (#DCDCDC). The banners have no bunny in them and are unchanged.
Changed: `core/emoji.js`, `modules/utility/update-log.js` (#36, 5.30.0).

- The logo emoji now goes up as `lg<hash>_logo`, where the four characters come from the logo file itself, instead of `<version>_logo`. A new logo used to need a version bump (and a re-upload of all 256 icons) before Discord would take it; now replacing `assets/icons/logo.png` is enough. On the next start the bot uploads that one emoji, and the old logo stands in until it has.
- Nothing reads the old `gry1_logo` emoji after that. It stays in the application's emoji list and can be deleted there.
- The bot's own avatar is not part of the code: set it in the Developer Portal.

# Update notes (2026-11-16e): new logo, white and grey look

New art: `assets/logo.png`, `assets/banner.jpg`, `assets/banner-thin.jpg`, `assets/botinfo-banner.png`, `assets/botinfo-pfp.png` and `assets/mark-white.png` are the new bunny logo and grey banners. `assets/premium-banner.png` is gone and no longer read, so the Premium banner is the drawn one again (`core/premiumbanner.js`, now graphite and white); to use a picture of your own, save it as `assets/premium-art.png`.
Changed: `assets/icons/*` (recoloured), `assets/icons/fontawesome.json` (version `gry1`), `core/emoji.js`, `core/branding.js`, `core/pollcard.js`, `core/growthchart.js`, `core/casino.js`, `core/nowplaying.js`, `core/premiumbanner.js`, `modules/stats/statlayouts.js`, `modules/helper/cards.js`, `modules/utility/commands/browser.js`, `modules/premium/shop.js`, `modules/tickets/commands/ticket.js`, and the files that had a blue button or a blue example colour.

- Icons: 256 files, all white (#F2F3F5) with grey details. In a two-tone icon the tone covering the most area became white and the rest grey. Kept in colour: `hb_dot_ok`, `hb_dot_warn`, `hb_dot_bad` (status lights) and everything in `assets/badges` (Discord's own badges).
- The separate blue help set (`hb_*`, 151 files) is removed. `emoji('hb_lock')` now resolves to `lock`, so the help menu and the helper use the main set. If the old `hb_*.png` files are still in `assets/icons` after you copy this update over the old folder, they are ignored; you do not have to delete them.
- The icon version is `gry1`, so the bot uploads the 256 icons once on the next start. While that runs, the old icon stands in instead of a unicode emoji. Badges and the downloaded AI logos keep their `mix1_` names and are not uploaded again. The old `mix1_` icons stay on the application (about 770 emoji in all, the limit is 2,000); delete them in the Developer Portal if you want the slots back.
- Buttons: every `ButtonStyle.Primary` is `Secondary`, except noughts in tic-tac-toe (green) and a ticket panel whose style was set to `primary` on purpose. The default ticket panel style is `secondary`; a panel saved from the dashboard before this update has `primary` stored and stays blue until its style is changed there.
- Accents: help menu, helper cards and the Stripe card are grey (0x80848E); Premium cards are silver (0xDBDEE1). Stripe Checkout's default button is #E3E5E8 (`CHECKOUT_BUTTON` still overrides).
- Cards: welcome, goodbye and boost cards are graphite by default (#9da0a7; a server's own `card color` still wins), poll picks are white with a dark tick, the growth line is white, card backs are graphite, the Avatars stats layout is neutral grey with a grey trophy, ticket transcripts are grey on black.
- Left alone on purpose: the screenshot generators (they copy Discord, Telegram and the rest), name effects, profile gradient presets, quote themes, platform colours on feeds, and green/red where they mean yes/no or up/down.
- The logo is the cut-out bunny everywhere, never the square profile picture. `assets/logo.png` (drawn on card headers, "Powered by bounty", welcome cards) is the cut-out, and it is also uploaded with the icons as `logo` (`assets/icons/logo.png`, first in the queue). `brandLogoUrl(client)` in `core/branding.js` gives its address for a card's thumbnail (help menu, update card, Premium cards, VoiceMaster panel, the music card when a track has no artwork), embed footers and the Stripe checkout logo. Until the icon is uploaded on the first start those fall back to the bot's avatar. `BRAND_ICON_URL` in `.env` still overrides it with any picture address.
- The update card's stripe is grey (it was orange).
- The bot's avatar and banner on Discord are not files in this folder: set them in the Developer Portal with the PNGs sent alongside this update.

# Update notes (2026-11-16d): every command free, Premium is the extras

New: `core/extras.js` (the EXTRAS table, hasExtra / needExtra / interactionHasExtra / idsHaveExtra, extraReply).
Changed: `modules/premium/commands/pro.js`, `modules/autopost/commands/autopost.js`, `modules/autopost/engine.js`, `modules/stats/commands/activity.js`, `modules/greetings/commands/greet.js`, `modules/fun/commands/generate.js`, `modules/fun/gencustomize.js`, `modules/fun/fakegen.js`, `modules/utility/commands/customise.js`, `modules/premium/shop.js` (the upsell card has an "extra" wording), `core/premium.js` (PERKS), `modules/utility/update-log.js` (#34).

- No command carries `premium: true` any more. `/pro *`, `/pfps channel`, `/banners channel` and `/username drop` run for everyone.
- Each Premium extra is one line in `core/extras.js`. Set its `on` to false and it is free for everyone; nothing else changes.
  - `stats.layouts`: Compact and Avatars in `/server stats config`. The saved layout remembers who picked it; if neither they nor the server has Premium when the card is drawn, it falls back to the Bounty layout.
  - `greet.cardstyle`: `welcome|goodbye|boostmsg card color` and `card background <link>`. `card on|off` and `background none` are free.
  - `telegram.extras`: accent other than the default, keyboard, draft (slash options, typed flags and the Customize panel).
  - `namestyle.effects`: any Discord effect except Solid, in the command and the builder.
  - `pro.full`: stickers in `/pro emojis`, transcripts past 100 messages, member lists past 500 rows.
  - `autopost.fast`: more than 2 channels per kind, or faster than every 10 minutes. A feed set up under Premium slows to the free pace when Premium ends; it is not removed.
- Premium counts when the person has it or the server has it switched on, as before. The older extras (Realism, deep lookups, AI, biolinks, embed tools, counters, automod filters, longer history) are unchanged and still checked where they were.
- The whole-command gate in `core/middleware.js` is still there for the future; nothing uses it now.

# Update notes (2026-11-16c): /server stats config, three overview layouts

New: `modules/stats/statlayouts.js` (renderTopStatsCompact, renderTopStatsAvatars, tidyName), `drizzle/0039_stats_layouts.sql` (guilds.stats_card jsonb, activity_voice_channels table).
Changed: `modules/stats/commands/activity.js` (LAYOUTS, statsConfig / saveStatsConfig, buildTopThree, topVoiceChannels, the config command and its panel under the `actcfg` component namespace, serverStatsGroup), `modules/stats/commands/stats.js` (`server stats` mounted on the server command), `modules/stats/commands/activity-engine.js` (voice sessions remember their channel; time is also written per channel), `db/schema.js`, `db/index.js` (default row), `core/slash.js` (`slashRunName`), `drizzle/meta/_journal.json`.

- `/server stats config [layout] [period]` (typed: `,server stats config compact 30d`), Manage Server. With no options it shows the panel; the two menus save on pick and redraw the preview from the server's own data.
- Layouts: `bounty` (unchanged card, still the default), `compact` (640 pt), `avatars` (820 pt). Only the Overview view changes; Messages, Voice, Reactions and Growth keep the chart card.
- `/server stats` had to become a group to hold `config`, so the card is `/server stats view` on the slash menu (Discord does not allow a command and a group under one name). `,activity server` and `/community activity server` are untouched. Still 100 top-level commands.
- Voice time per channel starts counting when this runs; Discord keeps no history of it, so earlier time cannot be filled in. Until there is some, the voice-channel column says No Data / No data yet.
- Channel-name dividers the font has no glyph for (│ ┃ ｜ ・) are drawn as `|` and `·` on all three layouts instead of an empty box.
- Migration 0039 runs on start.

# Update notes (2026-11-16b): Telegram generators

New: `core/faketelegram.js` (iPhone dark-mode renderer: chat, Chats tab, channel, profile, Calls tab).
Changed: `modules/fun/fakegen.js` (TG_* option lists, parseTelegram*, buildTelegram*), `modules/fun/gencustomize.js` (kinds tgchat, tgchats, tgchannel, tgprofile, tgcalls; realism skips its status bar on them), `modules/fun/commands/generate.js` (five subcommands + telegramBase), `core/slash.js` (the five join `/generate-social`: 16 children, ~7.2k of the 7.8k budget, no new top-level command), `modules/utility/update-log.js` (#32).

- `/generate-social fake-telegram-chat`: `hey | >hi | >^reply | # Today`. `>` you, `^` quotes the message before, `#` grey pill, `(19:20)` at the end sets that message's time. Options: user, name, avatar, status, accent, keyboard, draft; typed-only: `--unread`, `--frame bubbles`, `--time`, `--pill`.
- `fake-telegram-chats`: `Name: preview (2) | Name: … (read) (sent) (muted) (verified) (19:02)`. `--player "Song — Artist"` adds the audio bar.
- `fake-telegram-channel`: `Post (1.2K) (19:19) | # Channel created`. `--role admin|subscriber|visitor` picks the bottom bar (Broadcast / Mute / Join).
- `fake-telegram-profile`: `--type user|channel`, `--header avatar|photo`; channel owner view shows Administrators / Subscribers / Channel Settings, `--visitor` hides them.
- `fake-telegram-calls`: `Name: outgoing 2 min | Name: missed | Name: incoming 14 sec (video) (Mon)`.
- Times are 24-hour in `TZ` (Europe/London when unset). The wallpaper doodles are drawn by the bot, seeded by the chat name. Screens are 1170 x 2532.

# Update notes (2026-11-16a): card blackjack, poker, picture welcome cards

New: `core/casino.js` (table renderer, deck, blackjack totals, hold'em judge), `modules/economy/casino.js` (games, buttons), `core/welcomecard.js`, `drizzle/0038_greet_image_card.sql`.
Changed: `modules/economy/commands/games.js` (old text blackjack replaced; poker added under /gamble; helpers exported; re-exports registerCasino), `index.js` (registerCasino), `db/schema.js` (greet_configs.image_card), `modules/greetings/engine.js` (withCard), `modules/greetings/commands/greet.js` (`card` subcommand; `test` shows the card), update log #31 (5.25.0).

- Blackjack: one 52-card deck per hand, dealer stands on all 17s, natural pays 3:2, Double on the first two cards. Stake leaves the wallet at the deal, payout lands at the end.
- Poker: heads-up hold'em, deal + flop shown, Call / Raise (stake doubles) / Fold (half back). Split pots return the stake.
- One live hand per person per server; idle hands stand/call after 2 minutes; only the player can press the buttons; Play again re-checks the wallet.
- `,welcome card on|off|color #hex|background <link|none>` (same for goodbye and boostmsg). The card rides under plain text, as the embed image, or at the end of a dashboard card. Migration 0038 adds the column; it runs on start.

# Update notes (2026-11-15l): /customise namestyle

New: `modules/utility/commands/customise.js` (the command, the 25 fonts and 25 frames, and the builder).
Changed: `modules/utility/commands/botprofile.js` (colour code moved into an exported `setNameColour(env, c1, c2)` that `/botprofile color` and the builder share; `PRESETS`, `HOLOGRAPHIC`, `COLOUR_ROLE`, `PRESET_LIST`, `patchMe`, `envOf` exported), `core/slash.js` (`customise` replaces `botprofile` in ESSENTIAL; `botprofile` moves under it as `/customise profile …`, so the top-level count is unchanged), `index.js` (`registerNameStyle`), `modules/utility/update-log.js`.

- Discord's own Display Name Styles: `display_name_font_id`, `display_name_effect_id` and `display_name_colors` on Modify Current Member (`PATCH /guilds/{id}/members/@me`). Not in Discord's official docs (which list nick, avatar, banner, bio) but accepted for bots; IDs from docs.discord.food. 12 fonts (default 11, Tempo 12, Sakura 3, Jellybean 4, Modern 6, Medieval 7, 8Bit 8, Vampyre 10, Monkey Bars 13, Mainframe 14, Headbang 15, Journal 16) and 8 effects (Solid 1, Gradient 2, Neon 3, Toon 4, Pop 5, Glow 6, Prism 7, Gummy 8); colours are integers, Gradient takes 2, Glow/Prism/Gummy up to 5, the rest 1. Reset sends 0/0/[]. If Discord rejects them the command says so and the layers below still work.
- On top of that, built from the nickname and the role: the nickname in Unicode lettering (25 fonts: bold, italic, script, gothic, outline, sans variants, monospace, small caps, bubble, squares, wide, tiny, upside down, underline, strikethrough, spaced), a frame around it (25), and the name colour through the existing "bounty colour" role (hex, gradient with Enhanced Role Styles, Premium presets and holographic).
- `/customise namestyle` with options applies straight away; with none it opens a private builder: live preview as real Discord text with a character count, font and frame menus (each option shows its sample), Edit text and Colour boxes, Random, Apply, Reset (nickname and colour back to normal). Only the person who opened it can use it; Apply and Reset also need Manage Server. Drafts last 30 minutes.
- Length is checked against Discord's 32 characters before sending (underline, strikethrough and spaced out count double).
- Needs Change Nickname; a colour also needs Manage Roles.
- Update #30 (5.24.0) added to `/changelog`. No database change.

# Update notes (2026-11-15k): Roblox generators get the new top bar

Changed: `core/fakerobloxgame.js`, `modules/fun/fakegen.js`, `modules/fun/commands/generate.js`, `modules/fun/gencustomize.js`, `modules/utility/update-log.js`.

- `fake-roblox-players` (list and card views) and `fake-roblox-chat` draw Roblox's redesigned top bar instead of the old separate round buttons: a 44px Roblox button, then a 44px pill with one slot per button (menu, chat, and the mic with voice on). The old top-right "…" button is gone, as in the game. The chat window moved 8px down to clear the taller bar.
- New option `topbar`: `normal` (☰ + chat), `menu` (✕ in a lit circle, and the menu panel: Report, Self View, Capture, Leaderboard, Emotes, Inventory, Respawn), `playtest` (Studio's white bar) and `popup` (white bar plus the "Ready to playtest?" card pointing at the chat button). New option `voice`: adds the muted mic (red slash on the white bar).
- Both are on the slash commands, typed (`--topbar menu --voice`) and in the Customize panel (a Top bar menu and a Voice chat button). The Esc menu view is unchanged.
- The menu panel and the playtest card are drawn last, over the chat window and player list, and the canvas grows to fit an open menu. All icons are drawn as plain line shapes.
- Update #29 (5.23.3) added to `/changelog`. No database change.

# Update notes (2026-11-15j): lookups off Nerve, onto bounty's own lookup engine

New: `core/lookup/` (`index.js` router and cache, `http.js`, `keys.js`, `providers/*.js`: one per platform, 21 in all), `LOOKUPS.md` (which keys unlock what, and where each platform's data comes from).
Renamed: `modules/lookups/commands/nerve.js` → `bounty-lookup.js` (`renderNerveObject`/`renderNerveList` → `renderObject`/`renderList`).
Changed: `modules/lookups/commands/social.js`, `modules/lookups/commands/more-lookups.js`, `index.js` (startup log), `core/ai.js` (new key names are never mistaken for AI keys), `core/env.js` (comment), `modules/utility/update-log.js`.

- Nothing calls Nerve any more. Commands still ask for the same `/v1/...` paths, now answered by `bountyApi()` in `core/lookup/index.js`, which hands each path to that platform's provider. Providers call the platform's own API or public pages directly. Results are cached in Redis as before.
- No key needed: crypto (CoinGecko), GitHub, Reddit, Bluesky, Minecraft, Apple Music, lyrics (LRCLIB), Telegram, Pinterest, Kick, SoundCloud, X (FxTwitter), TikTok (TikWM), Instagram, Snapchat, media links, element screenshots (Microlink).
- Free key needed: Spotify (`SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET`), Twitch (`TWITCH_CLIENT_ID` + `TWITCH_SECRET`, same as stream alerts), YouTube (`YOUTUBE_API_KEY` or `GOOGLE_API_KEY`), Genius song/artist info (`GENIUS_ACCESS_TOKEN`; lyrics work without it), Valorant (`HENRIK_API_KEY`). Until a key is set, that platform's lookups say "not set up on this bot yet" and name the variable; nothing else is affected.
- Optional keys: `REDDIT_CLIENT_ID`/`REDDIT_CLIENT_SECRET`, `GITHUB_TOKEN`, `COINGECKO_API_KEY`, `SOUNDCLOUD_CLIENT_ID`, `MICROLINK_API_KEY`. Keys are trimmed and de-quoted, so panel-pasted values work.
- The startup log's `NERVE_API_KEY` line is replaced by a `Lookups:` line listing the keys found and the platforms still needing one. `NERVE_API_KEY` can be deleted from `.env`.
- Retired (no free source serves them): `instagram reels`, `trending`, `comments`, `download`, `search`; `xuser tweets`; the `transcript` subcommands on `lookup reddit`, `instagram`, `tiktok` and `xuser`; `lookup spotify featured`; `lookup web scrollvideo`. The `nerve` alias of `lookup` is gone (`lookups` still works). Slash commands lose those subcommands on the next start.
- `lookup media` now covers TikTok, X, Reddit and Bluesky, and says plainly that YouTube, Instagram and Facebook are not supported.
- `lookup crypto price` and `lookup crypto coin` accept tickers (`btc`) as well as CoinGecko ids.
- Tested against mocked responses for all 79 routes plus the error paths (bad input, unsupported site, missing key). Not yet tested against the live platforms: Instagram, Kick, Pinterest search/board lists and Snapchat read the platforms' own pages, which can change or block servers.
- Update #28 (5.23.2) added to `/changelog`. No database change.

# Update notes (2026-11-15i): automatic deploys to HidenCloud

New: `.github/workflows/deploy.yml`, `.github/deploy-hidencloud.sh`.

- Every push to `main` now sends the code to the bot's server on HidenCloud and restarts the bot, through the panel's API. If the panel will not report the bot's status (HidenCloud's free panel returns 401), the run ends after the restart instead of waiting. The Actions tab on GitHub shows each run; it can also be started by hand there ("Run workflow").
- Needs three repository secrets: `HIDENCLOUD_PANEL_URL`, `HIDENCLOUD_API_KEY` (a client API key, `ptlc_...`) and `HIDENCLOUD_SERVER_ID`. Until they are set, runs skip with a warning and change nothing.
- Only files in the repo are sent; they overwrite the server's copies. `.env`, `node_modules` and anything else only on the server are left alone, and nothing is deleted. It refuses to run if the server's main folder has no `package.json`.
- Not part of the bot itself: no `/changelog` entry.

# Update notes (2026-11-15h): /bot info picture is a transparent PNG

New: `assets/botinfo-pfp.png` (bounty's pfp as a transparent cut-out with a soft drop shadow, 512x512, the figure filling about 95% of the frame so it reads bigger in the small thumbnail).
Changed: `modules/utility/botinfo.js`.

- The picture next to "Bot Statistics" on `/bot info` is now the transparent cut-out instead of bounty's live (square) Discord avatar, so it sits cleanly on the card. Delete the file to go back to the live avatar.
- To change it later, replace `assets/botinfo-pfp.png` with any PNG (square with a transparent background looks best).
- No database change, no new commands, no `/changelog` entry.

# Update notes (2026-11-15g): new look for /activity server

New: `modules/stats/activitycard.js` (draws the server cards).
Changed: `modules/stats/commands/activity-render.js`, `modules/stats/commands/activity.js`, `modules/utility/update-log.js`.

- `/activity server` and the messages, voice, reactions, growth and channel views no longer copy Statbot's cards. They are drawn in bounty's own style (near-black, rounded, monochrome, like bounty.rest and the poll cards): server icon, name and lookback chips, a row of figures (with a green or red change where it applies), one smooth chart (the overview shows messages as a line with a fill and voice hours dashed, each on its own scale), and ranked lists with #1 lit and a bar under every name showing how far behind #1 it is.
- The overview now lists the top 5 members, channels and voice (was 3) and has the busiest day.
- Same controls as before: the view menu (now with icons and a line about each view), the clock (now labelled with the lookback it is on: 24 hours, 7, 14, 30 days, and 90 days / 6 months with Premium) and refresh.
- The member card (`/activity user`) is unchanged.
- Update #27 (5.23.1) added to `/changelog`. No database change.

# Update notes (2026-11-15f): /poll, polls that look like Discord's

New: `core/pollcard.js` (the card), `modules/polls/engine.js` (posting, votes, ending, the builder), `modules/polls/commands/poll.js`, `drizzle/0037_polls.sql` (tables `polls` and `poll_votes`, created automatically on start).
Changed: `db/schema.js`, `core/options.js` (role and channel options, min/max and channel types on slash options), `core/slash.js`, `index.js`, `modules/fun/commands/extras.js` (old `fun poll` removed), `modules/utility/update-log.js`, `drizzle/meta/_journal.json`.

- The poll is a picture of Discord's own poll card: question, "Select one answer", answers with result bars, percentages and vote counts, and "22 votes • 20h left". When someone votes they get a private copy with their answer outlined in blurple and a tick; when the poll ends the winner turns green with a green tick and the footer says "Poll closed". Under the card: a grey button per answer, then Remove vote, Results (hidden-results polls), Voters (not anonymous) and End poll.
- Types: single choice (default; no answers = yes or no), multiple choice (optional limit, square checkboxes), yes or no, rating (1 to 5 gold stars with the average), quiz (one right answer, hidden results and locked votes by default, the answer shown in green at the end with how many got it right), and Discord's own poll.
- Settings: anonymous, hide results until the end, lock votes, only one role can vote, ping a role, post in another channel, a discussion thread, announce the result (a reply when it ends, on by default), length from 1 minute to 32 days or `none`.
- `/poll create` has a box for each of those. Typed: `,poll 3d Best season? | Spring | Summer --type multi --max 2 --anonymous` (`,survey` and `,vote` work too). `,poll end of year party? | yes | no` is a poll, not `poll end`.
- `/poll config` is a builder: a private panel with a live preview, a type menu, an Edit button (question, answers one per line, length), toggles, menus for the quiz answer, the pick limit, who can vote, the ping and the channel, then Post. Only the person who opened it can use it; drafts last 30 minutes.
- `/poll end [link]` ends one now (newest in the channel if no link). The poll's maker or anyone with Manage Messages.
- The card is redrawn at most every 1.5 seconds per poll (a rush of votes is one edit) and when the "time left" changes. Polls end on a 20-second sweep, so a restart never loses one. A deleted poll message ends that poll quietly. Up to 50 open polls per server.
- Slash: `/poll` took the slot `/screenshot` had; screenshots are still `/tools screenshot`. Still 100 of 100 top-level commands.
- Needs in the channel: View Channel, Send Messages, Attach Files (Create Polls for Discord's own, Create Public Threads for the thread).
- Update #26 (5.23.0) added to `/changelog`.

# Update notes (2026-11-15e): website login can add people to the support server

Changed: `modules/dashboard/server.js`, `core/gate.js`.

- New signed endpoint `POST /api/site/join-support` (website only, same HMAC signature as the dashboard). When someone leaves "Join the bounty support server" switched on at bounty.rest login, the site passes their one-time Discord token and bounty adds them to its home server (discord.gg/bountys). If they're already in, nothing changes.
- The member gate remembers them straight away, so commands work without waiting for the next membership check.
- Needs: bounty in its home server with **Create Invite** permission, and the Discord app allowed to use the `guilds.join` scope (it is by default; the redirect URL stays the same).
- No database change.

# Update notes (2026-11-15d): new /settings, private replies fixed, hidden history

Changed: `modules/utility/commands/settings.js` (rewritten), `core/command.js`, `core/slash.js`, `core/emoji.js`, `modules/lookups/commands/lookups.js`, `modules/lookups/commands/discorduser.js`, `modules/lastfm/commands/lastfm.js`, `modules/fun/commands/extras.js`, `modules/music/commands/music.js`, `modules/utility/update-log.js`; new white icons `assets/icons/gi_{privacy,trash,globe,palette,robot,crown,shield,settings,lastfm,eye_off,reset}.png`.

- `/settings` is one colourless panel (no side colour, grey buttons, white icons) with your picture in the corner and three parts: **Privacy** (private replies, media consent, name & avatar history, clear history with a confirm step), **Look & time** (embed colour, timezone with your local time, reset both) and **Connections** (Last.fm link checked against Last.fm, AI model opens the model picker, Premium status with a link to bounty.rest/premium). A note line at the bottom says what just changed. Only the person who opened it can use it; on slash only they see it.
- New subcommands: `settings consent [on|off]`, `settings private [on|off]`, `settings history <hide|show|clear>` (slash has proper choices). `settings color` and `settings timezone` are unchanged.
- Fix: **Private replies** only worked for commands slow enough to be deferred; now every slash reply and follow-up is private when it is on. Commands meant for everyone opt out with `publicReply: true` (poll, would-you-rather, play).
- Fix: the `history_opt_out` column existed but nothing used it. "History: Hidden" now stops other people seeing your past names, avatars and banners (`pastnames`, `avatarhistory`, `bannerhistory`, the deep `discord user` card); you still see your own.
- Panels from before this update answer "out of date, run /settings again" instead of changing the wrong person's settings.
- Update #25 (5.22.1) added to `/changelog`. No database change.

# Update notes (2026-11-15c): social generators (X, TikTok, Roblox), white-icon Customize panel, /generate-social

New: `core/faketwitter.js`, `core/faketiktokdm.js`, `core/fakerobloxgame.js`, `core/socialicons.js`, 35 white `assets/icons/gi_*.png`, `assets/icons/rbx_verified2.png`.
Changed: `modules/fun/fakegen.js`, `modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`, `core/slash.js`, `core/emoji.js`, `modules/lookups/commands/roblox.js`, `modules/utility/update-log.js`.

- `generate fake-tweet`: an X post as just the post (`--view card`) or the full page (`--view page`) with the "Post" bar, reply box and replies (`--replies "Name: text | >text"`, `>` = the poster answers, joined by a thread line). Light / dim / dark, blue / gold / grey / no tick, likes, reposts, quotes, bookmarks, views, optional picture, `--source "Twitter for iPhone"` for the old look.
- `generate fake-twitter-profile`: banner, picture, Follow / Following / Edit profile, bio, location, link, joined, counts, tabs and an optional pinned post.
- `generate fake-tiktok-messages`: the inbox (`Name: preview (2) | Name: preview (wave) (online)`, optional New followers / Activity / System rows) or one chat (`hey | >hi`, `>` = you; Seen line, typing dots). Light and dark.
- `generate fake-tiktok-video`: a video while scrolling: your picture behind, For You / Following tabs, the right-hand rail with counts, caption, sound line, tab bar.
- `generate fake-roblox-profile <username>`: the website profile with the real headshot, full avatar, About text and connection / follower counts from Roblox; everything can be overridden; own / stranger / friend buttons.
- `generate fake-roblox-players <usernames>`: `--view list` (top-right list; `--stat Money --values "…"` adds a leaderboard column, `--team` a team row, `--backdrop transparent` gives just the list), `--view card` (a player's card: Friend Request / Cancel Request / Unfriend, Examine Avatar, Block, Report Abuse) or `--view menu` (the Esc menu's People tab as the grid of avatars with Invite Connections and Leave / Respawn / Resume). Backdrops: baseplate, grass, night, dark or your own screenshot.
- `generate fake-roblox-chat`: the in-game chat window with Roblox's real name colours (same algorithm as the game), grey system lines, the chat bar and the player list.
- Roblox's verified badge is now the real one (tilted blue square, white tick) in the generators and in `/roblox user` (`rbx_verified2`).
- Customize panel (every generator, old and new): still a container with no side colour; every button is grey with a white icon (`gi_*`, uploaded as application emoji on start like the others; unicode until then). The Customize and Done buttons have icons too. The profile panel's current page is greyed out instead of blue.
- Slash: `/generate` was at its size limit, so it is now two commands: `/generate` (Discord ones, quote, ship, achievement, qr) and `/generate-social` (X, TikTok, YouTube, Roblox). That uses the 100th and last top-level slash slot. Typed commands are unchanged (`,generate fake-tweet …`).
- Update #24 (5.22.0) added to `/changelog`.
- No database change.

# Update notes (2026-11-15b): real progress bar, colourless music cards, bounty-styled Stripe checkout

Changed: `modules/music/player-card.js`, `modules/music/commands/music.js`, `modules/music/lyrics.js`, `modules/premium/stripe.js`, `modules/dashboard/server.js`, `.env`; new icons `assets/icons/pbar0…pbar4.png` (upload by themselves on start).

- Now playing: the progress bar is drawn from 12 rounded segments (custom icons) and follows the real song position (the audio node's position, moved on by the time since its last report), with Discord's own live countdown ("Ends in 2 minutes") under it that ticks every second without edits. Paused shows "Paused at 1:12". The card refreshes every 10 s instead of 15 s.
- Music cards (player, "added to the queue", lyrics) have no side colour any more.
- Stripe Checkout now looks like bounty.rest: black background, blurple Pay button, Inter font, rounded corners, "bounty" name and the bot's avatar (`branding_settings`, API version 2025-09-30.clover pinned on that one call; falls back to the plain page if Stripe refuses). Colours: `CHECKOUT_BG` / `CHECKOUT_BUTTON` in `.env`.
- With `STRIPE_PUBLISHABLE_KEY` set, the website's checkout sheet shows Stripe's payment form inside bounty.rest (embedded Checkout) instead of sending people to another page. Without it, people go to the bounty-styled Stripe page as before. After paying they land on bounty.rest/premium with a "You're Premium" message.

# Update notes (2026-11-15): website dashboard link, status API, update #23

Changed: `modules/dashboard/server.js`, `modules/utility/update-log.js`, `.env`.

- The dashboard on bounty.rest now works: the website signs each request (HMAC with `DASHBOARD_SHARED_SECRET`, the same value as the site's `BOT_API_SECRET`), the bot accepts it within 5 minutes and still checks Manage Server. Set in `.env`: `DASHBOARD_SHARED_SECRET` and `DASHBOARD_PORT=24577` (must match the port HidenCloud gives the server).
- New `GET /api/public/health` (open, cached 20s): gateway/database/cache response times, shards, uptime, servers, members and a 90-day history sampled every 5 minutes. The website's Status page draws its charts from it.
- New `GET /api/guilds/:id/stats?range=24h|7d|30d|90d` for the dashboard overview (messages, voice, joins, leaves + recent activity).
- Update #23 (5.21.0) added to `/changelog` and `,update`: VoiceMaster interface & config, live voice leaderboard, 24/7 music home, new player cards, Roblox icons, /botinfo fix, new website.

# Update notes (2026-11-14t): new music player cards

Changed: `modules/music/player-card.js`, `modules/music/commands/music.js`; new `core/nowplaying.js`.

- Now playing: a drawn picture per song (blurred artwork background, sharp cover, NOW PLAYING pill in the cover's colour, title, artist, source, length, who asked), then a live progress bar, a state line (requester, volume, loop, paused), the next 3 songs with total queue time, and the same two rows of controls. The picture is drawn once per song; the 15-second progress edits do not re-upload it. Without the image renderer it falls back to the old thumbnail layout.
- Finished songs shrink to a small "Played" line with the cover thumbnail (the big picture is removed so the chat does not fill with covers).
- `play` when something is already playing: an "Added to the queue" card with cover, position and roughly when it plays; playlists show track count and total length.

# Update notes (2026-11-14s): 24/7 music channel

Changed: `modules/music/commands/music.js`, `db/schema.js`; new `drizzle/0036_music_home.sql` (adds `guilds.music_home_channel_id`, runs by itself).

- `,music home create` makes a "🎵 Music" voice channel; `,music home #channel` uses an existing one; `,music home off` turns it off. Needs Manage Server. Slash: `/music home`.
- bounty joins it and stays 24/7 (rejoins within a minute after a restart, kick or lost connection). Every `play` goes there from any text channel, so bounty no longer follows people into their own VCs (VoiceMaster included). Replies say "in #Music, hop in to listen" when the caller is elsewhere.
- `music stop` in the home channel clears the queue but stays; the idle 60-second leave is skipped there.

# Update notes (2026-11-14r): VoiceMaster interface, live voice leaderboard, ,voicemaster config

Changed: `modules/voicemaster/interface.js` (rewritten), `modules/voicemaster/commands/voice.js`, `db/schema.js`; new `drizzle/0035_voicemaster_interface.sql` (adds `vm_configs.interface`, runs by itself) and `assets/icons/minus.png`.

- New default panel like greed's: "VoiceMaster Interface" title, description, "Button Usage" legend with the bot's avatar beside it, then Lock, Unlock, Ghost, Reveal, Claim, Info, Increase, Decrease, Rename, Delete.
- New controls: Increase / Decrease user limit (+1 / −1), Delete (owner or Manage Channels).
- `,voicemaster config` (also `,voicemod config`, slash `/voicemaster config`): style (icon buttons, named buttons, dropdown, reactions), which of the 14 controls show, title/description/heading/colour/picture (bot, server, none or a link), legend on/off, post panel here (old one removed), reset. Changes are applied to the posted panel immediately.
- Reaction style: members react; bounty removes the reaction, runs the control and posts a short reply that deletes itself. Rename, Limit, Permit, Reject and Transfer need forms/pickers so they are left off reaction panels. Needs Add Reactions + Manage Messages in that channel.
- Live voice leaderboard: posted from the config panel, redraws every 2 minutes; period all time / 30 days / 7 days / today; title, size (3–25) and colour editable; includes time from calls still going on.

# Update notes (2026-11-14q): Roblox lookups upgraded, /botinfo live

Changed: `modules/lookups/commands/roblox.js`, `modules/utility/botinfo.js`, `modules/utility/commands/utility.js`, `core/env.js`, `modules/utility/update-log.js`.

- /roblox user: email verified is worked out from owning Roblox's email-verification items (works on private inventories); Roblox Premium also read from Rolimons; online status falls back to Rolimons' last-seen when it was in the last 15 minutes (Roblox's presence API reports almost everyone offline without a login); staff detected by the Administrator badge id; created shows date + time + how long ago.
- New menu views: Avatar Details (avatar type, body parts, scales, body colours with hex, items, emotes, animations, plus a Clothing templates button), Outfits, Recent Game Badges. Groups show rank and owner; Games show description, favourites, created and updated; Previous Usernames pages through up to 500.
- New subcommands: /roblox details, outfits, recentbadges, template <item>, devex <robux> (standard $0.0038 and US 18+ $0.0054, override with DEVEX_RATE / DEVEX_RATE_18), tax <robux>.
- Clothing templates need ROBLOX_API_KEY in .env (Open Cloud key, legacy-asset:manage scope), because Roblox requires authentication for asset downloads since April 2025.
- .env is found from any start folder, also as env / .env.txt; the console says which file was read.
- /botinfo refreshes every 30 s for 14 minutes; Premium Users counts active and past_due.

# Update notes (2026-11-14p): Premium extras inside existing commands (no new commands)

New: `core/premiumgate.js`, `core/realism.js`, `core/growthchart.js`, `modules/stats/premiumstats.js`, `drizzle/0034_premium_counters.sql` (runs by itself on start). Changed: `core/command.js` (`ctx.premium()`), `core/premium.js` (perks list), `modules/stats/commands/stats.js`, `modules/stats/commands/activity.js`, `modules/lookups/commands/biolink.js`, `modules/lookups/commands/discorduser.js`, `modules/utility/commands/botprofile.js`, `modules/utility/commands/embedbuilder.js`, `modules/fun/gencustomize.js`, `modules/ai/shared.js`, `modules/ai/jobs.js`, `modules/ai/commands/ai.js`, `modules/utility/update-log.js`, `db/schema.js`. No new packages. Slash commands unchanged (58 top-level).

Premium counts when the person has it OR the server has it switched on. Free behaviour is unchanged; free results get one small "Premium · …" line saying what premium would add.

- **,server members**: 90-day and 1-year movement, daily average, retention of last-30-day joiners, busiest join hour (UTC) and weekday, new accounts joining this week, and the date of the next member milestone at the current pace.
- **,server growth**: a 30-day chart (member line + join/leave bars) instead of the 14-day text bars.
- **,server joins / joins leaves**: the last 7 days, 40 rows, with each account's age and a "new account" flag; leaves show how long each person stayed.
- **,server info**: a Server health block (emoji/sticker slots, boost progress, online %, bot %, no-avatar count, week-old-account joins, role/channel limits, 2FA, content filter).
- **,activity**: 90d and 6-month windows (typed, and on the clock button); `,activity backfill` up to 180 days.
- **,counters**: 20 instead of 10, plus `messages_today`, `joins_week`, `leaves_today`, `emojis`.
- **,bio**: 15 premium sites (feds.lol, miwa.lol, ysn.lol, slat.cc, lnk.bio, taplink.cc, allmylinks.com, linkin.bio, msha.ke, campsite.bio, about.me, hoo.be, stan.store, linkr.bio, carrd.co) and any pasted biolink: `,bio link https://site/name` or `,bio https://site/name`.
- **,discord user**: a "Deep look (Premium)" view in the menu: server tag, avatar decoration, nameplate, display-name style colours, banner colour, name history, messages/voice/rank here in the last 30 days, join/leave count, snowflake details.
- **/generate (every image)**: a "⭐ Realism" menu in Customize: iPhone or Android status bar (clock, battery %, charging, signal bars, colours matched to the image), real phone resolution (1170 px), screenshot JPEG compression. Mobile server views already have their own bar, so only resolution/compression show there. The "made with bounty" note stays under every result.
- **Embed builder**: the JSON button now also offers Import JSON (Discohook, bounty, or a bare embed), Send as… (any name and avatar through a bounty webhook; needs Manage Webhooks) and AI write.
- **/botprofile**: `color holographic` (Discord's holographic role style) and gradient presets (sunset, ocean, candy, toxic, ice, fire, gold, blood, vapor, mint, rose, midnight, bounty, galaxy, peach, lava); these need the server's Enhanced Role Styles. `view` draws bounty's profile card as people in the server see it.
- **AI**: memory 36 turns kept 3 hours (was 12 / 30 min), answers ~2× longer, `,ai tldr` up to 500 messages.
- Discord's own per-user display-name styles (fonts/effects) can't be set for a bot through the API, so the name styles use the role colour route above.

# Update notes (2026-11-14o): blue custom icons for the helper and the help menu

New: `assets/icons/hb_*.png` (a blue copy of every icon, plus green/red/amber status dots). Changed: `modules/helper/cards.js`, `modules/helper/engine.js`, `modules/helper/panel.js`, `modules/helper/commands/helper.js`, `modules/utility/commands/browser.js`, `modules/premium/commands/premium.js`, `modules/premium/shop.js`. Icons upload by themselves on the next start (about 150 new ones; give it a minute).

- **Helper**: every card and button now uses bounty's own custom icons in one blue (Fixed it, Still broken, Share a script, Ask a person, Reopened, Handed to the team, Why, the staff ping, Claim, Mark known issue, Hand back to bot, Close, Command / Copy example / Docs, Suggestion Received, UID, Status, votes, status changes, the settings panel buttons). The status card uses green/red dot icons. Unicode stays only where Discord requires it (forum tag emojis).
- **Help menu** (`,help` / `/help`): every icon is the blue set and every card uses one blue accent.
- Leftover plain emojis in the premium setup check, the "I've paid" button and `,helper handoff` now use custom icons.
- Plain emojis are kept on purpose where custom icons can't go or are the content itself: channel names (server stats counters), forum tags, reactions people pick (giveaways), and text art (kaomoji, fonts, 8-ball answers).

# Update notes (2026-11-14n): bounty no longer crash-loops on a wrong database password; AI keys moved to ai.env

Changed: `core/outage.js`, `db/index.js`, `core/env.js`. New: `ai.env`. This zip has **no .env**, so extracting it keeps yours.

- The crash ("password authentication failed for user 'neondb_owner'", exit code 1) was the database refusing the password in DATABASE_URL. Drizzle wraps that error, so bounty did not recognise it as a database problem and stopped. Now it logs one clear line saying the DATABASE_URL password is wrong and starts without the database (like a database outage) instead of crashing, so it stays online while you fix it.
- **Fix the password:** Neon dashboard → your project → **Connect** → copy the connection string (reset the password there if you don't have it) → paste it as `DATABASE_URL=` in .env, or in HidenCloud's startup variables if you set it there → restart.
- The AI keys and DEVELOPER_IDS now live in **ai.env**, read after .env. Updates can ship that file without overwriting your .env (DATABASE_URL, tokens, Stripe key). Anything set in .env still wins.

# Update notes (2026-11-14m): AI keys filled in, ,helper works for the owner

Changed: `.env`, `core/ai.js`, `core/middleware.js`.

- **.env now has the AI keys**: `GEMINI_API_KEYS` (one AIza key and two of Google's newer `AQ.` keys) and `OLLAMA_API_KEYS` (three Ollama Cloud keys). Neither needs a base URL. `AI_API_KEY` / `AI_BASE_URL` are not used.
- **Why `,helper` said "Unknown command"**: developer commands only accepted IDs in `DEVELOPER_IDS`, which was empty. They now also accept bounty's owner and admins (OWNER_ID, PREMIUM_ADMIN_IDS, the application owner/team), and `.env` now has `DEVELOPER_IDS=1502542760731869235,1524897264055746560`.
- Google's newer `AQ.` Gemini keys and Ollama Cloud keys are now recognised by their look under any name.
- If a model is not available on a key, bounty tries the next one instead of giving up: Ollama tries AI_OLLAMA_MODEL, then gpt-oss:120b, gpt-oss:20b, qwen3-coder:480b; Gemini ends with gemini-2.5-flash.

# Update notes (2026-11-14l): the support helper is part of bounty now

Changed: `index.js`, `modules/helper/commands/helper.js` (new `,helper` command), `modules/helper/panel.js`, `modules/helper/bot.js` (no longer used), `modules/utility/update-log.js`. No migration, no new packages.

- **No second bot any more.** The support/suggestions helper (AI answers with Fixed it / Still broken / Share a script, command cards, the live status card, "Handed to the team" with the Why, the staff role ping and Claim / Mark known issue / Hand back to bot / Close, "Back to the assistant", "Reopened", and numbered "Suggestion Received" cards with votes and [#N] titles) now runs as **bounty itself**. `HELPER_TOKEN` is not needed; if it is still in .env the log says so and it is ignored.
- **`,helper`** (bounty developers only; not in the / menu, so it uses no slash slot):
  - `,helper settings` opens the panel: pick the **support forums** and **suggestion forums** from menus (any forums you like), the staff role, features, limits & links, knowledge and tags. New buttons **Create a support forum** / **Create a suggestions forum** make a forum with the right tags (Question, Bug, Solved, Known issue, Needs staff / Feature Suggestions plus one per status) and bounty's permissions, and add it to the helper straight away.
  - `,helper test <question>` shows what bounty would answer, without posting in a forum.
  - `,helper handoff [why]` / `,helper handback` inside a support post.
  - `,helper reset` puts every setting back (suggestion numbers are kept).
- Optional .env `HELPER_GUILD_ID=<your server id>`: the helper can then only be set up in bounty's official server.
- Settings saved by the old helper bot carry over (same database tables).

# Update notes (2026-11-14k): AI keys are found under any name, more AI services, `,ai status`

Changed: `core/ai.js`, `modules/ai/commands/ai.js`. No migration, no new packages.

- **Why AI said "not set up" / "every provider is busy":** bounty only read three exact names (`AI_API_KEY`, `GEMINI_API_KEYS`, `OLLAMA_API_KEYS`). Keys saved as `GEMINI_API_KEY` (no S), `GEMINI_API_KEY_2`, `OPENAI_API_KEY`, `GROQ_API_KEY`… were never seen, and a Gemini key put in `AI_API_KEY` was sent to OpenAI's address and refused.
- **Now every AI key in .env is found**, whatever it is called: any name that mentions an AI service (GEMINI, OPENAI, GROQ, OPENROUTER, ANTHROPIC/CLAUDE, XAI/GROK, DEEPSEEK, MISTRAL, CEREBRAS, NVIDIA, TOGETHER, NAVY, OLLAMA) plus bare `API_KEY` / `KEY_1`… names. Several keys can share a line (commas or spaces) or have a line each; quotes around them are fine. Each key is sorted by its look (`AIza…` Gemini, `gsk_…` Groq, `sk-or-…` OpenRouter, `sk-ant-…` Anthropic, `xai-…` xAI, `csk-…` Cerebras, `nvapi-…` NVIDIA) or by its name.
- **New services**: OpenAI, OpenRouter, Groq, Anthropic, xAI, DeepSeek, Mistral, Cerebras, NVIDIA, Together and NavyAI join Gemini and Ollama. Order: AI_API_KEY endpoint, Gemini, then the others, then Ollama, then Gemini lite. Keys take turns and a refused key rests. Change any model with `AI_<SERVICE>_MODEL` (e.g. `AI_GROQ_MODEL=llama-3.1-8b-instant`).
- A Gemini/Groq/… key in `AI_API_KEY` without `AI_BASE_URL` now goes to its own service instead of OpenAI.
- **`,ai status`** (bot developers only): tests every key with a one-word question and shows ✅ or ❌ per service with the reason the service gave (wrong key, out of quota, model not found, unreachable). Keys are never shown.
- The start-up log now has one line saying which AI keys were found, and every refusal is logged (at most once per 10 minutes per service) with the service's own reason.
- Restart bounty after editing .env; keys are read at start-up.

# Update notes (2026-11-14j): premium panel & tickets, /botinfo, /changelog, fake server polish

Changed: `modules/premium/shop.js`, `modules/premium/commands/premium.js`, `modules/utility/botinfo.js`, `modules/utility/commands/changelog.js`, `core/fakeserver.js`. Removed: `core/changelogcard.js`. No migration, no new packages.

- **Premium panel (`,premium panel`)** is now one plain card like the big bots' purchase panels: "Click on one of the buttons below to create a ticket", what bounty costs and how you can pay, the no-hello / don't-ask-to-ask / no-pinging note, the Terms line in small print, bounty's avatar on the right, and **Purchase** (green) / **Transfer** / **Support**. Re-post it with `,premium panel` to get the new look.
- **Tickets**: named `purchase-0632`, `transfer-0633`, `support-0634` (one running number). You get a private "🎫 @you: #purchase-0632 has been created". Inside: your mention, the thank-you message and a red **Close** button, then "Click Purchase and enter the invite for the server you're paying for" → a form → a **server card** (name, description, members, online, boosts, created, ID, verification, vanity, Verified/Community/Discoverable, icon, banner, **Use different server**) → a **Payment** card (selected server, price, fees, who to ping) with a **Payment method** menu: Stripe · Monthly, Stripe · Yearly, Something else → a **Stripe** card (Purchase via Stripe link, ✅ to check the payment, amount, server). Premium still switches on by itself when Stripe confirms. The Claim button is gone; staff can still close any ticket.
- **/botinfo** About tab: the bounty.rest strip on top, "all of bounty's powerful statistics shown below", **Bot Statistics** (Users, Installed Users, Guilds, Commands, Slash Commands, Lines, Modules, Premium Users) with bounty's avatar, **System Statistics** (CPU, RAM, Discord Latency, Uptime), the About/Credits dropdown, and Website / Invite / Docs / Support.
- **/changelog** no longer draws a picture: a plain Discord card with the bounty.rest strip, "bounty 5.19.0 · latest", the title, headline, New/Improvement tags, date and author (their avatar cut round on the right), then each section with every change quoted and a small "How:" line, a version picker, Older / Newer, Full changelog and Support.
- **Fake Discord server** views matched closer to the iPhone app: real-looking Invite/Notifications/Settings glyphs, an upright Nitro-boost gem, lighter text sizes, menu rows at Discord's height, and the invite card re-spaced from screenshot measurements (icon, text, counts and buttons now sit where Discord puts them).

# Update notes (2026-11-14i): /generate fake-discord-server, changelog restyled like bounty.rest

New: `core/fakeserver.js`. Changed: `modules/fun/fakegen.js`, `modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`, `core/changelogcard.js`, `modules/utility/commands/changelog.js`, `modules/utility/update-log.js`. No migration, no new packages.

- **`/generate fake-discord-server`** (`,gen server`): any server from an invite (`invite: discord.gg/bountys`), or this server by default, in four views (`view:`):
  - **Mobile profile**: the iPhone server sheet (banner, icon, discoverable/verified/partnered badge, description, "Discoverable Server" pill, online/members, Boosts / Invite / Notifications / Settings, menus), measured from real screenshots and drawn at 1170px like them.
  - **Mobile invite**: the invite screen over the server's invite background, "You've been invited to join" (or "You're already a member of"), Accept Invite with your avatar, No Thanks.
  - **Desktop invite**: the link message in chat with Discord's invite embed and Join button.
  - **Desktop profile**: the desktop server profile card.
  Real names, icons, banners, counts, boosts and badges come from Discord. Typed extras: `--name`, `--description`, `--members 61k`, `--online 15.8k`, `--boosts`, `--badge`, `--member`, `--time 13:41`. Customize: view, badge, who sent the invite, name and numbers, pictures (links; `-` removes one), load another server from an invite, invite code and clock, already-a-member, Settings button, unread. Emoji in server names are drawn as pictures.
- **/changelog** now matches bounty.rest/changelog: versions (5.19.0, 5.18.0, 5.17.0), coloured **New / Improvement / Fix** pills on the header, blurple accent, the author is hesis (`CHANGELOG_AUTHOR_ID` to change), a "bounty Changelog · 5.19.0" line, and a **Full changelog** button to the website. `/changelog update:` and `,changelog 5.18.0` open older ones. 5.17.0 (tools, tags, vanity roles) was added to the history, and 5.19.0 now lists the server generator.
- Slash: still 99 of 100. `/generate` is about 7,500 of Discord's 8,000 characters, so new generator options were kept short (some descriptions on fake-report and fake-member-list were shortened too).

# Update notes (2026-11-14h): /changelog

New: `modules/utility/commands/changelog.js`, `core/changelogcard.js`. Changed: `modules/utility/update-log.js` (now a list of updates, newest first; update #21 added), `modules/utility/commands/update.js` (`,update` still posts the newest one; its `changelog` alias moved to the new command), `core/slash.js`, `index.js`. No migration, no new packages.

- **`/changelog`** (also `,changelog`, `,whatsnew`, `,patchnotes`) shows bounty's latest update as a Components V2 card: a drawn header (the update author's Discord avatar in a glowing gradient ring on the blurred bounty.rest art, an UPDATE #21 pill, the date, title, headline and a chip per section), then each section with its icon, each feature and a small "How:" line, then **Older / Newer** buttons, a **Jump to an update** picker and Commands / Premium / Support links. Someone pressing the buttons on another person's card gets their own private copy. `/changelog update:` opens an older one.
- The avatar is the person who writes the updates (`1524897264055746560`); set `CHANGELOG_AUTHOR_ID` in .env to use someone else.
- To add an update: put a new entry at the top of `UPDATES` in `modules/utility/update-log.js` (number, date, short title, headline, sections; items can be `{ text, how }`).
- Slash: 99 of 100 top-level commands are used now.

# Update notes (2026-11-14g): fake report + member list, premium stars and upsell, pfp/banner channels, username drops, bot name colour

New: `core/fakereport.js`, `core/fakememberlist.js`, `core/premiumbanner.js`, `modules/autopost/` (`engine.js`, `sources.js`, `drops.js`, `commands/autopost.js`), migration `drizzle/0033_autopost.sql`, `assets/botinfo-banner.png`, nine premium icons `assets/icons/prem_*.png`. Changed: `index.js`, `core/registry.js`, `core/middleware.js`, `core/errors.js`, `core/slash.js`, `core/emoji.js`, `db/schema.js`, `events/messageCreate.js`, `modules/fun/fakegen.js`, `modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`, `modules/premium/shop.js`, `modules/premium/commands/premium.js`, `modules/premium/commands/pro.js`, `modules/utility/botinfo.js`, `modules/utility/commands/botprofile.js`, `drizzle/meta/_journal.json`. No new packages. Extract over the bot and restart; the migration runs by itself and the new icons upload by themselves.

- **`/generate fake-report`**: Discord's "You broke Discord's rules for **…**" notice, measured from the real one (920px, same fonts, box, tag pill, bullets). Options: `user`, `message`, `reason`; typed extras `--time`, `--until`, `--status-until`, `--tag`, `--theme light`. **Customize**: another person, reason menu, which "limited access" lines show, text/dates/person forms, content-removed and account-status lines, theme. Same "generated with bounty for entertainment" line and media consent as every other generator.
- **`/generate fake-member-list`** (`,gen member-list @a @b`): Discord's member list with real avatars, status dots (online, idle, dnd, offline, streaming; their real status by default), role colours, optional "ONLINE — 2" heading and activity lines. Customize: pick up to 10 people, status for everyone or one by one, activity lines, heading, role colours, Dark/Light/AMOLED.
- **Premium stars**: any command with `premium: true` (or under one) gets ⭐ at the start of its description everywhere (slash picker, help). Someone without premium who runs one gets a **hidden Components V2 card** (banner, what Premium unlocks, **Buy** monthly/yearly buttons straight to Stripe, All perks link) and the command stops. Typed commands can't be hidden, so that card deletes itself after 45 s. `/pro` (except `/pro perks`), `/pfps channel`, `/banners channel` and `/username drop` are premium. To make any other command premium add `premium: true` to it.
- **`,premium` / `,premium panel` / `/premium buy`** redone: the bounty.rest banner (`assets/premium-banner.png`; delete it to get a drawn banner with live prices instead), gold accent, custom premium icons (sheriff star, crown, diamond, bolt, card, check, lock, target, gift), perks with icons, a Pricing section, and **Pricing** / **All perks** buttons that open private cards with buy buttons.
- **`/pfps` and `/banners`**: `channel <category> #channel [every]` posts girl, boy, anime, edgy, aesthetic, cartoon or matching pfps/banners there every 1–60 minutes (each category in its own channel), `remove`, `list`, `random`. Pictures come from Pinterest search (no key needed), plus Google Images when `GOOGLE_API_KEY` and `GOOGLE_CSE_ID` are in .env (Custom Search engine with Image search on; SafeSearch is forced on). Pfps must be roughly square and banners wide; anything with adult or under-age words in its title is skipped; nothing repeats in a server for 30 days. Feeds are saved in Postgres; a deleted or locked channel removes its feed.
- **`/username`**: `drop #channel [usernames|vanities|both]` posts free Discord usernames (4+ letters) and unused vanity URLs there every few minutes; `stop`; `check <name>` checks one name now. Usernames are checked with the endpoint Discord's sign-up page uses. It is not part of the bot API, so Discord may slow it down, add a captcha or change it; the scanner backs off and logs when that happens. One scanner serves every server, and each name is checked at most once a week.
- **`/botprofile color <#hex> [#hex2]`**: bounty's name colour in this server (reset with `/botprofile reset color`). Discord has no colour setting for a bot, so bounty makes a "bounty colour" role just under its own, gives it to itself and colours it (needs Manage Roles). Two colours make a gradient on servers with Enhanced Role Styles. If bounty's own role has a colour, that one wins and the reply says so. The per-server display name was already `/botprofile nick`.
- **`/botinfo`** uses the thin "bounty.rest" banner (`assets/botinfo-banner.png`); delete that file to go back to the live profile banner.
- Slash: 98 of Discord's 100 top-level commands are used (`/pfps`, `/banners`, `/username` are new). `/generate` is at about 7,460 of Discord's 8,000 characters, so the packing budget was raised from 7,400 to 7,800 to keep `/generate` from splitting in two.
- Optional .env: `GOOGLE_API_KEY`, `GOOGLE_CSE_ID` (Google Images for pfps/banners), `AUTOPOST_FREE=1` (let servers without premium keep posting feeds).

# Update notes (2026-11-14f): the helper bot is merged in

The helper bot (below, 2026-11-14d and e) is now part of this build, on top of the Stripe fixes. Restart after extracting; migration 0032 (helper tables) runs by itself. Set `HELPER_TOKEN` in .env to switch the helper on.

# Update notes (2026-11-14e): the helper is its own bot

New: `modules/helper/bot.js`, `modules/helper/slash.js`. Changed: `index.js`, `modules/helper/engine.js`, `cards.js`, `panel.js`, `commands/helper.js` (now empty; safe to delete). Includes everything from 2026-11-14d, so this zip alone is enough. No new packages. Extract over the bot and restart.

- The support/suggestions helper now logs in as a **separate Discord bot** with its own name, avatar and APP tag (like greed Helper). It still runs inside bounty's process, so there is still one `npm start`, and it reads bounty's command list, live status, database and AI keys.
- **Setup:**
  1. Developer Portal → New Application (e.g. "bounty Helper") → set its name and avatar → Bot → Reset Token → copy it.
  2. On the same Bot page, turn on **Message Content Intent**.
  3. Add `HELPER_TOKEN=<that token>` to `.env` (optional: `HELPER_STATUS=Watching the support forum`). Restart.
  4. Invite it: OAuth2 → URL Generator → scopes `bot` + `applications.commands`; permissions View Channels, Send Messages, Send Messages in Threads, Manage Threads, Read Message History, Embed Links, Attach Files. (If it is in no server, the log prints a ready-made invite link.)
  5. In the server run **`/helper settings`** and pick the forums.
- `,helper` is gone from bounty. The helper's command is **`/helper`**: `settings` (the panel, only you see it), `test question:`, `handoff why:` and `handback` (inside a post), `reset`. Developers only (the bounty owner from the Developer Portal, `DEVELOPER_IDS`, `PREMIUM_ADMIN_IDS`). Discord shows it to members with Manage Server by default.
- The helper uses plain emoji in its cards, because bounty's custom icons are application emoji only bounty may use.
- Without `HELPER_TOKEN` the helper is simply off; a wrong token or missing intent is named in the log and bounty keeps running.

# Update notes (2026-11-14d): `,helper`, an AI support + suggestions forum helper

> Superseded by 2026-11-14e: the helper is now its own bot with `/helper`; `,helper` is gone. Everything below about forums, cards and buttons still applies.

New: `modules/helper/` (`engine.js`, `cards.js`, `panel.js`, `store.js`, `knowledge.js`, `commands/helper.js`), migration `drizzle/0032_helper.sql`. Changed: `index.js`, `db/schema.js`, `drizzle/meta/_journal.json`. No new packages, no .env changes. Extract over the bot and restart; the migration runs by itself.

**Setup (developers only):** run `,helper` in the server. Anyone who is not the bot's owner (Developer Portal), in `DEVELOPER_IDS` or `PREMIUM_ADMIN_IDS` is told the command does not exist. The panel has:
- **Support forums** and **Suggestion forums** pickers (any number of each), **Staff role** (pinged when a post is handed over; Manage Threads also counts as staff).
- **Features** menu: AI answers, command cards, status card, Share a script button, close when solved, staff takeover, original poster only, number suggestions, suggestion status menu.
- **Limits & links**: "Still broken" presses before handoff (default 2), AI answers per post before handoff (default 8), docs link (`{command}` becomes e.g. `antinuke-whitelist`), suggestion banner image, AI model.
- **Knowledge**: up to 4000 characters of FAQ / known issues the AI trusts first, plus 1000 of extra instructions.
- **Tags**: forum tag names to add for Solved, Known issue and Needs staff (must exist on the forum).
- **Pause / Resume.**

**Support forums:** a new post gets an AI answer (it sees the title, the whole post, screenshots and bounty's real command list, and checks live status). Under it: **Fixed it** · **Still broken** · **Share a script** · **Ask a person**. If the answer names a command, a **Command** card follows (usage, permissions, aliases, example, Copy example, Docs). Reports of something being down add a live **status** card. The post goes to the team (**Handed to the team**, with an AI-written **Why**, staff role ping, **Claim** · **Mark known issue** · **Hand back to bot** · **Close**) when the AI decides it is a bug or needs staff, the poster asks, "Still broken" is pressed too often, the post runs too long, or the AI is unavailable. When staff speak in a post the assistant steps back (with a Hand back button). Solved posts are tagged and archived; posting again reopens them.

**Suggestion forums:** each post is renamed `[#12] title` and gets a **Suggestion Received** card with UID, username, short ID, up/down vote buttons (one vote per person, press again to remove) and a staff status menu (Pending, Under consideration, Approved, Implemented, Denied, Duplicate). A status also adds a forum tag with that name if one exists and tells the poster.

Other commands: `,helper test <question>` (preview an answer anywhere), `,helper handoff [why]` and `,helper handback` (inside a post), `,helper reset`.

The bot needs View Channel, Send Messages in Threads, Manage Threads and Read Message History in each forum; the panel lists anything missing.

# Update notes (2026-11-14e): Stripe key in, restricted/test keys handled, nicer checkout page

Changed: `modules/premium/stripe.js`, `modules/premium/shop.js`, `.env`. Restart after extracting.

- `.env` now has STRIPE_SECRET_KEY set to the restricted TEST key (rk_test_…). Test mode only accepts Stripe test cards (4242 4242 4242 4242); swap in a live key (sk_live_… or rk_live_…) to take real money.
- Restricted keys: `,premium stripe` no longer reports a restricted key as rejected just because it cannot read the balance, and it says which permissions to switch on (Checkout Sessions: Write; Customer portal: Write) when Stripe refuses for permissions.
- While a test key is in use, the bot's payment cards say "Test mode: use card 4242 4242 4242 4242".
- Stripe's checkout page: product name "bounty Premium · Monthly/Yearly", a description of what Premium includes (and which server it is for), the bot's avatar as the product picture (or PREMIUM_IMAGE_URL), the buyer's language, and a line under the Pay button saying premium switches on as soon as they pay. Colours, logo and icon on that page come from Stripe → Settings → Branding.

# Update notes (2026-11-14d): Stripe payments fixed, and `,premium stripe` to check the setup

Changed: `modules/premium/stripe.js`, `modules/premium/shop.js`, `modules/premium/commands/premium.js`, `modules/dashboard/server.js`, `.env` template. No migration. Restart after extracting.

- Checkout links asked Stripe for exactly 24 hours, Stripe's maximum, so a server clock a few seconds fast made every checkout fail. They now last 23 hours.
- Spaces, line breaks and quotes pasted around STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET are removed.
- When Stripe refuses, its real reason is logged and shown to staff and bounty admins (buyers still just see "try again").
- New `,premium stripe` (bounty admins): checks the key is set (and not commented out with #), that it is a secret key, that Stripe accepts it, that a real checkout can be made, and the webhook secret. Each failing step says how to fix it.
- The .env template's STRIPE_SECRET_KEY line is no longer commented out.

# Update notes (2026-11-14c): premium admin commands recognise the bot owner

Changed: `core/premium.js`, `modules/premium/commands/premium.js`, `modules/premium/shop.js`. No migration. Restart after extracting.

- `,premium panel` (and grant, revoke, grantserver, removeserver) said "Only bounty admins can do that" to the real owner, because they only trusted one hard-coded ID and PREMIUM_ADMIN_IDS. They now also accept the owner of the bot's application in the Discord Developer Portal (every member if it is a team) and anyone in DEVELOPER_IDS, the same people `,botstats` accepts. They also count as staff on premium tickets (Claim / Close).
- If it still refuses, the message shows your user ID: add it to `PREMIUM_ADMIN_IDS=` in .env.

# Update notes (2026-11-14b): 2,004 commands, /website download, Premium shop, NavyAI models with logos

New files: `modules/utility/commands/measure.js`, `calc.js`, `font.js`, `hash.js`, `modules/fun/commands/kaomoji.js`, `rate.js`, `random.js`, `trivia.js`, `modules/lookups/commands/explore.js`, `website.js`, `modules/lookups/sitegrab.js`, `modules/premium/shop.js`, `modules/premium/commands/pro.js`, `assets/icons/loading*.gif`, `assets/icons/roblox_verified2.png`. Changed: `core/slash.js`, `core/aimodels.js`, `core/emoji.js`, `core/premium.js`, `modules/ai/models.js`, `modules/ai/ui.js`, `modules/premium/stripe.js`, `modules/premium/commands/premium.js`, `modules/lookups/commands/roblox.js`, `modules/utility/commands/unit.js` (exports only), `index.js`, `.env` (new commented settings). No migration, no new packages. Extract over the bot and restart; Discord can take up to an hour to show new slash commands.

**Commands: 1,381 → 2,004.** Every one has a slash form (95 of Discord's 100 top-level slots used, 0 errors against Discord's limits).
- To make room, families that were split across several slash commands are now one command with groups: `/math stats median` (was `/math-stats median`), `/text style bold` (was `/text-style bold`), `/dev hash sha3`, `/date fun zodiac`, `/image effects blur`, `/log events messages`, `/fun a-m …`, `/roleplay a-k hug`. Typed commands are unchanged. This freed 16 slots.
- `/website` (15): **download** a whole site as a zip (pages, CSS, JS, images, fonts; links rewritten so index.html works offline; robots.txt respected; live progress card with an animated spinner; free 25 pages / Premium 150), plus info, headers, meta, links, images, favicon, redirects, robots, sitemap, tech, dns, ssl, whois, status. Only public addresses: checked when connecting, so a site cannot redirect bounty to a private address.
- `/measure` (133): one command per unit, e.g. `/measure length km value: 5` → 5 km in every length unit.
- `/kaomoji` (133), `/font` (41 Unicode styles and frames), `/rate` (32 daily fun meters), `/random` (51: dice, cards, names, colours, choose, teams, would-you-rather, truth, dare, jokes, facts, riddles…), `/calc` (63: tips, loans, mortgages, compound interest, VAT, Ohm's law, energy, paint, sleep cycles, trig/log functions), `/hash` (55: MD5 → SHA3 → BLAKE2, checksums, and encode/decode for Base64/32/85, hex, binary, URL, HTML, punycode, ROT47…), `/explore` (64: animals, anime, Minecraft, words, npm/PyPI/crates/Docker/GitHub, number facts, 25 world clocks), `/trivia` (25 categories, answered with buttons).

**Premium** (£6.99 a month or £59.99 a year; the old $5 / $15 lifetime prices are gone. Lifetime purchases made before still count, and the website's checkout now sells yearly instead of lifetime.)
- `/premium buy`: Monthly (£6.99) or Yearly (£59.99), both Stripe subscriptions in pounds, matching bounty.rest/premium. Paid through Stripe Checkout, with an **I've paid** button. Run in a server (with Manage Server) and premium switches on there automatically once Stripe confirms.
- `,premium panel` (bounty admins only, in the support server): the shop panel from the screenshots. Purchase / Transfer / Other each open a private ticket with Close and Claim; Purchase asks for the plan (Monthly / Yearly), then the server invite, then the payment method, then shows the server card (name, invite, members, created, ID, icon) with the Stripe Purchase link. When Stripe confirms (webhook, or the button), premium is switched on for the buyer and that server and the ticket says so. Settings: `PREMIUM_TICKET_CATEGORY`, `PREMIUM_STAFF_ROLE`.
- Payments need `STRIPE_SECRET_KEY` in .env. Until it is set, the buy/ticket flow says staff will finish the purchase by hand. `STRIPE_WEBHOOK_SECRET` is optional now: the I've paid button checks Stripe directly.
- `/pro` (premium-only, 9): server emoji + sticker pack as a zip, channel transcript (HTML), member/role/invite/ban exports (CSV), channel layout (JSON), full-size avatar and banner, perks. Each export needs the Discord permission its data is behind.
- Premium also unlocks the top AI models and bigger website downloads (listed in the perks).

**AI (NavyAI)**
- The model list is NavyAI's current catalogue (115 models): Claude Sonnet 5.5 / 5 / 4.6 and Opus, GPT-6.1/6 and 5.x, Gemini 4 / 3.x / 2.5, Grok 4.x, DeepSeek, Mistral, Kimi K3, Qwen, GLM, Sonar, Cohere, MiniMax, image models (GPT Image 2, Gemini image, Flux).
- `AI_PLAN` (free / plus / max / ultra, default plus) hides models the key's NavyAI plan cannot call: on Plus, Claude Opus is hidden.
- The top models are bounty Premium only (marked "Premium" in the menu). A saved choice that stops being allowed quietly falls back to the default.
- Company logos: on start-up the bot downloads each company's logo (open-source LobeHub icon set) and uploads it as an app emoji. The model dropdowns show the logo on every option, and answer cards show it next to the model name. Google's 28 models are split over two menus (Discord allows 25 per menu).

**Look and feel**
- Animated loading emoji (spinner, typing dots, bars) are uploaded with the other icons. They show while AI answers, while Roblox profiles load and while websites download.
- Roblox lookups: Roblox Premium membership and the verified badge are shown (from Roblox's own APIs), with a cleaner verified seal. Official Roblox artwork can't be bundled, but any PNG URL can be added with `ROBLOX_ICON_URLS=robux=https://…,roblox_premium=https://…` (or drop `robux.png` / `roblox_premium.png` in assets/icons).

# Update notes (2026-11-14): Discord generators redone 1:1, new YouTube channel, TikTok and Roblox generators

New: `core/fakeytchannel.js`, `core/faketiktok.js`, `core/fakeroblox.js`, `core/socialkit.js`. Changed: `core/fakeprofilenew.js`, `core/fakeswitcher-scene.js`, `core/fakeyoutube.js`, `core/canvaskit.js`, `modules/fun/fakegen.js`, `modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`. No migration, no keys, no packages. Extract over the bot and restart; Discord can take up to an hour to show the new subcommands.

**New commands**
- `/generate fake-youtube-profile`: a YouTube channel page as the phone app shows it (top bar, rounded banner, picture, name + tick, @handle, "subscribers • videos", description with "...more", links line, Subscribed / Subscribe pill, Home / Videos / Shorts / Playlists / Posts tabs, optional featured video). Dark by default, light too. Typed: `,generate ytprofile MrCookie --subscribers 526M --videos 1K --description "SUBSCRIBE FOR A COOKIE!" --link Instagram --more-links 2`. Plain numbers are shortened the way the app does (`526000000` → `526m`).
- `/generate fake-tiktok-profile`: a TikTok profile (iPhone, light): back / name / bell / share bar, picture, @username + blue tick, optional category ("Artist"), Following / Followers / Likes, Follow + Message + dropdown, bio (`\n` for a new line), link line (+ Email), Instagram / Subscription / YouTube line, tabs (Sounds tab optional), optional playlist bar, and two rows of videos with "Pinned" badges and view counts. Attach up to 3 video pictures on the slash form (6 typed or in Customize); empty cells use the profile picture. Typed: `,generate tiktok bellapoarch --name "Bella Poarch" --category Artist --followers 94.2M --following 636 --likes 2.3B --link Linktr.ee/Bellapoarch --subscription --music --pinned 3`.
- `/generate fake-roblox-switcher accounts: Roblox builderman`: Roblox's Switch Accounts menu with real display names and headshots looked up from Roblox. `style: App sheet` (green tick on the first account, Add Account row) or `Website popup` (white Switch buttons, outlined Add). A name Roblox does not know still gets a row with a blank headshot.

**Updated**
- `/generate fake-youtube-video` now draws the phone app's feed card by default (edge-to-edge thumbnail, dark). `layout: Desktop grid` gives the old home-grid card (light by default). Customize has a Layout menu.
- `/generate fake-profile`: Mobile is now the default layout (the others are still in `layout`). Matched to real iOS screenshots: six badges then "+N", optional Board tab (`--board` or the Board tab button in Customize), filled globe for website connections, TikTok's note on a white disc, the bare "..." on a plain sheet, lighter Note text.
- `/generate fake-user-switcher` (Menu + background): the account list used to cover the chat so names and messages were hidden; the chat now sits clear of it and the picture widens to fit. The tick / warning sits at the right edge of each row like Discord's own menu, and the last message no longer runs into the message box.
- `/generate fake-message` and convo: links are no longer underlined (Discord does not underline them), a third emoji source was added, and an emoji whose picture cannot be downloaded leaves a gap instead of a "no glyph" box.
- To fit three new subcommands under Discord's size limit for `/generate`, long option descriptions were shortened (now 7000 of the 7400 budget). Every option still exists and works the same.

# Update notes (2026-11-13e): `/generate fake-youtube-video`

New: `core/fakeyoutube.js`. Changed: `modules/fun/fakegen.js`, `modules/fun/commands/generate.js`, `modules/fun/gencustomize.js`, `assets/fonts/README.md`. No migration, no keys, no packages. Extract over the bot and restart; Discord can take up to an hour to show the new subcommand.

- One fake YouTube video as a home-grid card: 16:9 thumbnail with the length badge, the channel picture, the title (two lines, then an ellipsis, emoji drawn as pictures), the channel name with the verified tick, and "views • uploaded". Light by default, like the screenshots.
- Slash: `/generate fake-youtube-video title: ... channel: ... thumbnail: (attach) avatar: (attach) user: ... views: ... uploaded: ... duration: ...`
  `user` takes the name and picture from a Discord person (media consent is respected). With no channel, avatar or user, the channel is you.
- Typed: `,generate yt "I built a house in 24 hours" --channel Builder --views 2.4M --uploaded "3 days ago" --duration 24:01`
  (aliases: `youtube`, `yt`, `fake-youtube`, `youtube-video`). Typed-only extras: `--theme dark`, `--rounded` (newer rounded corners), `--progress 60` (red watched bar), `--no-verified`, `--no-menu`, `--duration none` (no badge).
- Forgiving text: views `201000` / `201K` / `1.2M` all become "... views"; uploaded `3 days` becomes "3 days ago"; nothing typed gives "1.2M views", "2 weeks ago" and a 10:24 length.
- The Customize button works like the other generators: pick another Discord user as the channel, switch theme, edit the details and pictures (thumbnail / picture links, watched bar), toggle the tick, rounded corners and menu.
- The image uses Roboto if `assets/fonts/Roboto-Regular.ttf` and `Roboto-Medium.ttf` exist (see the fonts README), otherwise Inter, sized to match.
- Discord caps how much text `/generate` may hold (it was at about 7.2k of its limit), so to make room the long name-style descriptions on fake-message, convo and fake-profile were shortened (the dropdowns still list every font and effect) and the `/generate` description and the mention-highlight description were tightened. Nothing else about those commands changed.

# Update notes (2026-11-13d): `/botinfo` uses bounty's live avatar and banner, bigger credits page

Changed: `modules/utility/botinfo.js` only. No migration, no keys, no packages. Extract over the bot and restart.

- The picture beside the stats is now bounty's current Discord profile picture, downloaded as a PNG (cached 10 minutes), instead of `assets/logo.png`.
- The strip on top is bounty's current Discord profile banner, cropped to a thin 1280x130 strip. If no banner is set on the bot's profile (or Discord can't be reached) it falls back to `assets/banner-thin.jpg`; the avatar falls back to `assets/logo.png`.
- Set the bot's banner in the Developer Portal (or via the bot profile command) and it shows up within 10 minutes.
- The Credits page in the dropdown now has Development, Built with and Special thanks sections.

# Update notes (2026-11-13c): plain slash names, no more `/everyday` or `/chat-tools`

Changed: `core/slash.js`, `modules/lookups/commands/web.js` (comment only). No migration, no keys, no packages. Extract over the bot and restart; Discord can take up to an hour to show the new names. Typed commands are untouched.

- `/everyday` and `/chat-tools` are gone, and so are `/funstuff`, `/lookups` and the old `/discord` page. Each command in them is now a slash command named for what it does:
  `/ping` `/remind` `/tools` `/websecurity` `/say` `/snipe` `/tag` `/confess` `/roblox` `/discord` `/info` `/emoji`.
- One-word names for things that were buried: `/bot info` is `/botinfo`, `/tools screenshot` is `/screenshot` (it is still in `/tools` too).
- `/server stats` is new (the activity overview, same as `,activity server` / `,serverstats`).
- Moved inside the command they belong to: `/settings prefix`, `/settings embedcolor`, `/settings afk`, `/settings alias add|remove|list`, `/discord banner`.
- `/mod` now also holds `pin`, `unpin`, `topic`, `webhook` and `confessions` (it is exactly full at 25).
- `/steal` has no slash form any more; use `/emoji steal`. `,steal` still works.
- The 7 shortcut commands that squeezed under the 100 limit (`/hug /kiss /bite /blush /cry /cuddle /dance`) are gone to make room. Every roleplay action is still under `/roleplay-*`, and typed `,hug` etc. still work. To bring some back, free a slot and add names to `FLAT_ROLEPLAY` in `core/slash.js`.
- Discord allows 100 top-level slash commands and the bot is now at exactly 100, so adding a command means moving another one inside a parent (see `UNDER` in `core/slash.js`).

# Update notes (2026-11-13b): members-only (temporary)

Changed: new `core/gate.js`, plus `core/slash.js`, `events/messageCreate.js`, `events/interactionCreate.js`. No migration, no packages. Restart after extracting.

- Nobody can use bounty unless they are in the bounty server (discord.gg/bountys). It applies in other servers, in DMs and as a user-installed app. Slash commands answer with a hidden message only the person who ran it sees: "bounty is a premium bot, you must be in the discord server to use it" plus the invite link. Typed commands cannot be hidden, so the same notice is sent and deletes itself after 12 seconds. Buttons and menus are gated too. Developers (`DEVELOPER_IDS`) skip it.
- Bounty must be in the bounty server to see who is in it. If it is not (or Discord cannot be asked) everyone is let through and an error is logged, so you are never locked out. The server is found from the invite code; set `HOME_GUILD_ID=<server id>` in `.env` to skip that lookup.
- Turn it off later with `MEMBERS_ONLY=false` in `.env` (no code change). Membership is remembered for 10 minutes.
- This does not stop the bot being added to a server; it just refuses everyone there who is not a member.

# Update notes (2026-11-13): `/util-server` gone, `/bio` rebuilt like the Heist card

Changed: `core/slash.js`, `core/emoji.js`, `modules/lookups/commands/biolink.js`, new icons `assets/icons/verified.png` and `diamond.png`. No migration, no keys, no packages. Extract over the bot and restart; the two new icons upload by themselves on boot, and Discord can take up to an hour to show new slash names.

- No more `/util`, `/util-2` or `/util-server`. Those leftovers now live in pages named for what they do: `/community` (now also activity, suggest, suggestion), `/chat-tools` (now also afk, alias, snipe) and a new `/everyday` (ping, remind, embedcolor, tools, websecurity). A page that outgrows one command is named by letters (`/community-a-l`), never a number. Typed commands are untouched.
- `/bio` is now its own slash command with one subcommand per site, like Heist: `/bio gunslol <user>`, `/bio haunt`, `/bio fakecrime`, `/bio ez`, `/bio cutz`, `/bio gxrl`, `/bio tilde`, `/bio solo`, `/bio beacons`, `/bio linktree`, `/bio biolink`. Typed `,bio gunslol cav`, `,bio guns.lol cav` and `,biolink ...` all work.
- The profile card: blue verified tick and the first badge as an icon (a purple diamond for premium), `***(+N more)***`, aliases as links to their own pages, views with thousands separators, the same banner / bio / `~ (button)` rows / connections / views and joined layout.
- The Discord button: avatar, username, ID and badge emoji. If the page only publishes a Discord ID, bounty looks the account up on Discord itself to fill in the avatar, username and badges.
- Profile data is read from more places on the page (Next.js, Nuxt, `window.__STATE__`, streamed Next.js data) before falling back to the page's link-preview tags.

# Update notes (2026-11-12c): `,botstats` owner check fixed, `/util-2` renamed

Changed: `modules/utility/commands/botstats.js`, `core/slash.js`. No migration, no keys, no packages. Extract over the bot and restart; Discord can take up to an hour to show the new slash name.

- `,botstats` said "Unknown command." to the real owner, because it only trusted the one ID written in `core/premium.js`. It now accepts the owner of the bot's application in the Discord Developer Portal (every member if it is a team), anyone in `DEVELOPER_IDS`, and that old ID. A refused attempt is logged as `botstats refused: not the bot owner` with the user ID, so it can be checked in the console.
- `/util-2` is now `/util-server`. Discord needs commands that work in DMs and commands that only work in servers as two separate slash commands, and the second one used to get a bare number. Same fix for any other module that splits that way (`/lookups-2` would become `/lookups-server`). The commands inside are unchanged, and typed commands are untouched.

# Update notes (2026-11-12b): mobile fake-profile redrawn to match Discord's iOS profile sheet

Changed: `core/fakeprofilenew.js` (mobile layout), `core/fakeconnections.js` (globe icon for website connections), `core/canvaskit.js` (plain semi-bold links option), `modules/fun/fakegen.js` (`self` flag). No migration, no keys, no packages.

`/generate fake-profile layout:mobile` was re-measured from real iOS screenshots (390 pt wide):
- Banner 135 tall, avatar 80 with ring, status badge, and the 32x32 dim buttons top right (friend tick + `...`).
- Buttons: Add Friend + message + call; **Message + Call** when friends (`added`); **Edit Profile** when you profile yourself.
- Tabs are Main / Activity (plus Wishlist on your own profile), not Board.
- New sections: Friends Since (`added` date), Connections card (verified tick, arrow, dividers) and the Note box.
- Real Discord logo glyph beside Member Since, real handset/chat icons, bigger bio text.
- Website (`domain`) connections now show Discord's globe instead of a "D" tile.
- Second pass against six real screenshots: icon + label sit together in the buttons (with the call handset's sound waves), lighter headings and smaller tabs, semi-bold blue links with no underline, tighter Note spacing, a wide status bubble that pushes the name down when it wraps, and accent-tinted buttons on coloured profile themes.
- Avatar decorations are still read from the user and drawn on the avatar.

Not possible from a bot: Discord does not give bots a user's profile effect, so effects cannot be detected. Decorations and display-name styles are.

# Update notes (2026-11-12b): Heist-style `/bot info`, real Roblox icons and badges

Changed: `modules/utility/commands/utility.js`, `modules/lookups/commands/roblox.js`, `index.js`. New: `modules/utility/botinfo.js`, `assets/banner-thin.jpg`, `assets/icons/roblox.png`, `assets/icons/roblox_verified.png`. No migration, no keys, no packages. Extract over the bot and restart (the two new icons upload by themselves on boot).

- `/bot info` (and `,about` / `,botinfo`) is now a banner card: thin banner on top, title + developer line, stat block with the Bounty logo on the right (Commands, Latency, Uptime, Installed Users, Installed Servers, Premium Users, Memory, Library), links row, a View dropdown (About / Credits) and Authorize / Support / Premium buttons. Only the person who ran it can use the dropdown.
- The banner is `assets/banner-thin.jpg` (cut from `assets/banner.jpg`) and the logo is `assets/logo.png`. Replace either file to change them.
- Roblox lookup: the verified and Roblox marks come from `assets/icons/roblox_verified.png` and `roblox.png` (drawn stand-ins; drop in the real PNGs with the same names to use those). The Badges row now shows Roblox's own badge artwork, uploaded once per badge as an application emoji (`rbxb_<id>`), instead of the badge names.

# Update notes (2026-11-12b): `,botstats` live member and server counters (owner only)

New file `modules/utility/commands/botstats.js`; two lines added to `index.js`. No migration, no keys, no packages. Extract over the bot and restart.

Two stage channels, no category, that show Bounty's reach and update by themselves:
- `12,000 Members`: members across every server Bounty is in, rounded to the nearest 1,000 (shown exactly while under 1,000).
- `Across 45 Servers`: the exact number of servers.

Only the bot owner (`OWNER_ID` in `core/premium.js`) can use it. Anyone else gets "Unknown command." It is typed-only (no slash slot used) and hidden from the help menu.
- `,botstats setup` creates both channels in the server you run it in (everyone can see them, nobody can join). Stage channels need Community turned on in that server, and Bounty needs Manage Channels.
- `,botstats` shows where things stand. `,botstats refresh` updates now. `,botstats remove` deletes them and stops. Aliases: `,bstats`, `,bountystats`.
- Live: checked every minute and right after Bounty joins or leaves a server. A channel is only renamed when its text changed, at most once every 5 minutes (Discord allows 2 renames per channel per 10 minutes).
- The channel ids are saved in `data/botstats.json` next to `package.json` (created on first setup). Keep that folder when you upload a new version.
- To change the wording, edit `membersName` and `serversName` near the top of the file.

# Update notes (2026-11-12): readable slash command names

Changed: `core/slash.js`, plus new file `modules/utility/commands/botprofile.js`. No migration, no keys, no packages. Extract over the bot and restart; Discord can take up to an hour to show the new names (global commands).

Nothing was removed. Every slash command that worked before still works and runs the same function; prefix commands (`,warn`, `,hash`...) are untouched. Only the names on the `/` menu changed.

Big commands, split by what they do instead of by letter:
- `/text-a-g` `/text-h-s` `/text-s-w` `/text-w-z` -> `/text-style` (fancy fonts), `/text-format` (case and cleanup), `/text-cipher` (morse, caesar, rot13...), `/text-analyze` (counts, extract, diff).
- `/math-a-l` `/math-l-p` `/math-q-z` -> `/math` (everyday), `/math-stats`, `/math-geometry`, `/math-numbers` (primes, fibonacci...).
- `/dev-a-i` `/dev-i-s` `/dev-s-y` -> `/dev-data` (JSON, CSV, YAML...), `/dev-hash`, `/dev-web`, `/dev-discord`.
- `/image-a-n` `/image-p-z` -> `/image` (resize, crop, convert) and `/image-effects` (filters).
- `/log-a-t` `/log-t-w` -> `/log` (setup, pause, test) and `/log-events` (which events get logged).
- `/date-a-w` `/date-w-z` -> `/date` (date maths) and `/date-fun` (zodiac, moon phase...).

Small commands that were lumped into `/util`, `/util-b-h`, `/util-i-w`, `/lookups`, `/lookups-2`, `/eco`, `/aesthetic`:
- Now their own command: `/invite`, `/translate`, `/premium`, `/servericon`, `/search`, `/finance`, `/dnd`, `/earn`, `/gamble`, `/items`, `/boosterrole`, `/vanity`, `/antiraid`.
- `/community`: birthday, boostmsg, bumpreminder, clownboard, counters, inviterewards, leaderboard.
- `/chat-tools`: pin, unpin, topic, say, steal, tag, webhook.
- `/calculators`: color, health, unit.  `/generators`: fake, password, qr.
- `/social`: github, instagram, tiktok, xuser, snapchat, spotify, fortnite.  `/discord`: banner, emoji, info.
- `/mod` keeps the leftover moderation commands (forcenick, imute, iunmute, picperms, rmute, runmute, stripstaff).

Also new: `/botprofile` changes how Bounty looks in ONE server (typed: `,botprofile`, aliases `,serverprofile` `,botme`). Needs Manage Server.
- `/botprofile view` shows the current nickname, avatar, banner and bio.
- `/botprofile nick <name>`, `avatar <image>`, `banner <image>`, `bio <text>` change them (images are uploaded as an attachment, PNG/JPG/GIF/WebP up to 8 MB; bio up to 190 characters).
- `/botprofile reset <avatar|banner|bio|nick|all>` puts things back to Bounty's normal profile.
- Other servers and Bounty's global profile are untouched. Discord rate-limits avatar and banner changes; if it refuses, the reason is shown.

Top-level slash commands: 44 -> 59 of Discord's 100. A command added later that is not in the new tables still gets a slash form (`<root>-more`, or its module page), it is never dropped. Tables are `SPLITS` and `PAGES` at the top of `core/slash.js`.

# Update notes (2026-11-11e): shorter command names, `/bot info`, plain status

Changed: `core/presence.js`, `core/slash.js`, `modules/utility/commands/utility.js`, `modules/stats/commands/stats.js`. No migration, no keys, no packages.

- Status is now just `bounty.rest/premium` (no emoji).
- `/util about` is now `/bot info` (typed: `,bot info`). `,about` and `,botinfo` still work.
- Server stats moved under `/server`: `/server info` (was `serverinfo`) and `/server members` (was `membercount`, with `today` / `week` / `month`).
  Typed `,serverinfo`, `,si`, `,membercount`, `,mc` still work.

# Update notes (2026-11-11d): Roblox lookup restyled (scanning line, View dropdown, paged lists)

Changed: `modules/lookups/commands/roblox.js` only. No migration, no keys, no packages. Extract over the bot and restart.

- `roblox <name>` (slash: `/lookups roblox user`) first posts `••• @you: scanning `name`'s profile..`, then edits that same message into the profile card:
  name + verified + Roblox marks, friends / followers / following, RAP / Value (Rolimons), ID / Status / Inventory / Email Verified
  beside the avatar, Created / Badges / Last Seen (Est.) / Last Game, bio.
- A **View** dropdown lives inside the card: User Profile, Avatar, Groups, Games, Currently Wearing, Previous Usernames, Friends,
  Followers, Following, Rolimons. Each also works as its own command (`roblox followers <name>`, `roblox games <name>`...).
- Avatar shows Full / Headshot / Bust (with ALT tags) and a link button for each.
- Groups, Games, Currently Wearing, Friends, Followers, Following show 5 rows with a picture each, `‹ 1/12 ›` paging and a red delete button.
- Only the person who ran the lookup can use its dropdown, pager and delete button.
- Name not found: the "did you mean" picker now replaces the scanning line instead of posting a second message. A failed lookup
  edits the scanning line into the error, so it never hangs.
- `roblox badges` and `roblox presence` still work; they are just not in the dropdown.
- Icons: drop `roblox.png` and `roblox_verified.png` into `assets/icons` for the title marks (Unicode stand-ins until then).
- Lines are left out when Roblox/Rolimons do not give the data (no presence, private inventory, untracked on Rolimons...).

## Biolink lookups restyled (heist-style card)

- `biolink <site> <user>` is now one card: banner/video, `@name (username)` title with badges, `uid • aliases`, bio,
  link buttons (`~ (label)`), `connections:` line, then `N views • Joined <date>`.
- `[+] Customization` and `[+] Discord` buttons open an extra card under the profile (font, layout, colours, gradient;
  Discord username / ID / badges) and turn into `[-]` to close it. They only show when the page has that data.
- Pages publish different things, so every line is read from the page's own data and left out when missing.
- Changed: `modules/lookups/commands/biolink.js`, `index.js` (registers the buttons).

## AI replies restyled (thinking line, title card, Reply button, outage card)

- `ai` answers are now a card: big title (what you asked), rule, the answer, rule, then small print
  (`<logo> Model • 3/40 today • Results are AI generated • Premium users get higher limits`).
- While working the card says `••• <Model> is thinking..` (`is drawing..` for images).
- `ai ask` answers carry a blurple `Reply n/3` button: it opens a box for a follow-up, the answer comes as a
  new card, and the old button is greyed out. Only the person who asked can use it.
- If the model picked in `ai models` does not answer, the card says the provider has an outage and offers
  `Try <fallback model>` and `Retry` instead of switching silently. Other failures get a `Retry` button.
- New: `modules/ai/ui.js` (card looks), `modules/ai/jobs.js` (running requests, buttons);
  `core/ai.js` gained `ModelUnavailable`, `plannedModel`, `providerName`, `plannedImageModel`.
- Logos: drop `ai_google.png`, `ai_openai.png`, `ai_meta.png`, `ai_deepseek.png`... into `assets/icons` and the bot
  uploads them; until then the small print uses a sparkle.

# Update notes (2026-11-11c): Add Friend icon + real connection logos
Changed: `core/fakeprofilenew.js` (Add Friend / Friends icon redrawn, no longer collides with the label; desktop button widened),
`core/fakeconnections.js` (Spotify, TikTok, Roblox, YouTube, X, Instagram, GitHub, Steam, Reddit, Bluesky, Facebook, PlayStation, Twitch,
Epic, Battle.net, Riot, PayPal, SoundCloud, Mastodon, Crunchyroll, eBay, League now use the real brand logo paths, drawn as the bare mark
like Discord does; white on dark themes for the black logos). Xbox and Skype keep their old drawings. `core/canvaskit.js`: tiny `path2D()` export.

# Update notes (2026-11-11b): `/generate fake-*` commands, name styles, gradients, mutuals, profile fixes

New file `dist/core/namestyle.js`. Changed: `core/fakeprofilenew.js`, `core/fakeprofile.js`, `core/fakemessage.js`, `core/slash.js`,
`modules/fun/fakegen.js`, `modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`. No migration, no keys, no packages.
Extract over the bot and restart (Discord can take a while to show the new slash list).

## Commands now read `/generate fake-...`
The generators are no longer flattened to the top level. Slash: `/generate fake-message`, `fake-convo`, `fake-profile`, `fake-user-switcher`,
`fake-discord-apply`, `fake-imposter`, `fake-ship`, `fake-achievement`, plus `qr` and `quote`. Typed still works with the old names
(`,generate convo`, `,fake profile`, `,generate imposter`...), they are aliases now. `/generate` stays one command (about 7.2k of Discord's 8k limit).
To go back to top-level commands, put `'generate'` in `FLATTEN` in `core/slash.js`.

## Nitro glitch fixed
Cause: the account's real Nitro badge was always added, and picking a tier (Nitro Gold...) added a second one beside it. Now there is only ever
one Nitro badge and one booster badge: a tier or boost level REPLACES the real one. Customize > Badges has a **Nitro badge** menu
(Auto / none / Nitro / 8 tiers) and a **Booster badge** menu. Typed: `--nitro gold`, `--nitro none`. Badges are also ordered like Discord's
(flags, extras, Nitro, booster, account age).

## Name styles (all 12 fonts, 7 effects, colours)
- Fonts: gg sans, Tempo, Sakura, Jellybean, Modern, Medieval, 8Bit, Vampyre, Monkey Bars, Mainframe, Headbang, Journal.
  Effects: Solid, Gradient, Neon, Toon, Pop, Gummy, Prism.
- `--name-font`, `--name-effect`, `--name-color` on `fake-profile`, `fake-message` and `fake-convo`. One colour is solid, two a gradient, five a prism.
  Customize: **Name & text** page on profiles (font + effect menus), **Name style** button on messages and convos (the convo takes two people).
- Discord's real fonts cannot be shipped, so each is drawn with the closest bundled free font (see `assets/fonts/README.md`).

## Gradients
- `--banner-color "#ff0080 #7928ca @135"` and the new `--profile-color "#1e1b4b #312e81"` (whole card) take any number of colours and an optional
  CSS angle. Text flips to dark automatically on a bright gradient. Works on Popout, Full, Mobile and Classic (banner).

## Mutual friends and servers
- `mutual_friend`, `mutual_friend2`, `mutual_friend3` are user pickers (Discord's picker shows your DMs, group chats and servers), so the avatar is
  the real one. `mutual_friends` also takes @mentions or **any user ID**, or just a number. Avatars stack (up to 3) like Discord's.
- `mutual_servers` takes a number, server IDs, invite links or names, split by `|`. Servers you share with the bot show their real icon; a public server
  works by ID; any server works by invite link. A server you are not in cannot be shown by ID (so it can't expose a private server).
- Customize > Mutuals & activity: a multi-person picker, a picker of the servers you share with the bot, and an "Open tab" menu so the Full profile
  can show the **Mutual Friends** and **Mutual Servers** lists. People who turned off Media Consent can't be used as mutual friends either.

## Profile looks, 1:1 pass
- Regular **Dark** now matches your third screenshot (rounded left card, blurple Add Friend); **AMOLED** is the pure-black one (it was ignored on
  Popout/Full before: that bug is fixed).
- New **Mobile profile** layout (`--layout mobile`): handle, big avatar, mutual line, wide Add Friend + message + call, Main / Board / Activity tabs,
  activity card, Bio and Member Since.
- The empty Activity text now changes with status like Discord's (idle: touching grass, offline: stealth mode...). Online and Do Not Disturb wording
  is my guess, edit `EMPTY_ACTIVITY` in `core/fakeprofilenew.js`.
- Customize is split into pages (Look / Name & text / Badges / Mutuals & activity) so it no longer sits at Discord's 40-component limit.
- To make room, these are now typed-only on the slash form (still in Customize): `party`, `playing_time`, `streak`, `trending`, `ask_to_join`,
  `playing_icon`, `use_username`, `tab`, `nitro`; on fake-message/convo: `no_markdown`, `reveal_spoilers`, `verified_app`.

## Tested
The renderers were run in a real browser canvas (Popout, Full, Mobile, Classic; Dark, AMOLED, Light; gradients; every effect) and compared with your
screenshots. The option builder, `/generate` size and the badge/mutual/name logic ran offline against stand-ins for discord.js and the database.
Not tested in live Discord: the new Customize pages and the user/server pickers, so click through each page once after restart.
Canvas text in the browser is not byte-identical to @napi-rs/canvas, so expect sub-pixel differences.

# Update notes (2026-11-11): every command on slash (98 top-level commands, 1,356 slash paths)

Changed: `dist/core/slash.js` (rewritten packing), `dist/modules/fun/commands/media.js`, `dist/modules/utility/commands/utility.js`,
`dist/modules/community/commands/confessions.js`. No migration, no keys, no packages. Extract over the bot and restart.
Discord can take up to an hour to show the new list (the boot log line "slash commands registered globally" should say 98).

## Why so few commands showed
Discord allows 100 top-level slash commands and 25 children per command. The old builder spent one slot per root and dropped the rest,
so ~64 whole commands (lookups, warn, unban, lock, voicemaster, qr, math...) were prefix-only, and any root with more than 25 children
(math 69, text 78, image 47, dev 57...) lost everything past the 25th. 17 commands were also marked `slash: false` only to save slots.

## What changed
- Every runnable command now has a slash form. Only `developerOnly` and `hidden` commands stay typed-only (`,update`, `,servers`, premium's hidden children).
  `slash: false` on anything else is now ignored.
- A root too big for one command is split into letter-range commands: `/text-a-g`, `/text-h-s`, `/math-a-l`, `/image-p-z`, `/dev-a-i`, `/roleplay-a-k`...
- Small commands share a per-module command: `/mod warn`, `/mod unban`, `/mod lock lock`, `/util tag add`, `/util-a-f qr ...`, `/lookups roblox user`, `/eco`, `/aesthetic`, `/fm`.
- Kept top-level: verification, voicemaster, ticket, giveaway, antinuke, honeypot, log, welcome, goodbye, starboard, leveling, ban, kick, timeout, warn, unban,
  role, music, play, feed, economy, media, quote, games, lookup, ai, lastfm, userinfo, serverinfo, avatar... and all the fake generators
  (`/fake-message /fake-profile /convo /imposter /user-switcher /discord-apply /ship /achievement`).
- `/generate` still holds `qr` and `quote` (their flat names are taken by `/qr` and `/quote`), so they no longer vanish.
- `/hug /kiss /slap /pat /cuddle /bite /punch /poke /wave /dance /cry /blush /laugh /wink` stay top-level; every roleplay action is also under `/roleplay-*`.
  They are the first thing trimmed if the 100 cap is ever hit (the boot log names anything dropped).
- Commands four levels deep (`feed youtube message view`) are exposed as `message-view` beside their parent.
- A route table maps each slash path back to the real command, so `,warn` and `/mod warn` run the same function.
- `/confess` now answers privately so the channel never shows who ran it.

## Boot crash fixed
`registry.loadAll` throws on a duplicate alias. Two clashes existed: `img` (media vs image) and `colour` (color vs embedcolor). Removed the aliases from `media`
(`image`, `img`) and `embedcolor` (`color`, `colour`); `,img`, `,image`, `,color` and `,colour` still reach the image and color commands.

## Tested
Real command registry + the real builder run offline (discord.js and the database stubbed). 98 top-level commands, 0 Discord-rule violations
(names, 25-child limit, 8000-char limit, required-before-optional, no duplicate siblings), every route resolves to the right function, and every
non-developer command is reachable. Not tested against live Discord, so after restart try `/mod warn`, `/lookups`, `/text-a-g` and `/fake-profile`.

# Update notes (2026-11-11): new fake-profile looks (Popout + Full profile) and Connections

New files `dist/core/fakeprofilenew.js` and `dist/core/fakeconnections.js`; changed `core/fakeprofile.js`, `modules/fun/fakegen.js`,
`modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`. No migration, no keys, no packages. Extract over the bot and restart.

## Layouts (`--layout`, or the Layout menu in Customize)
- **Popout** (new default): the compact card from the reference: avatar + its real decoration, status badge, name, username + badges,
  "N Mutual Friend • N Mutual Servers", bio, and the "Message @name" box. A lone-emoji custom status shows as the little round bubble at the
  avatar's corner; a text status shows as the thought bubble.
- **Full profile**: the big view: banner/avatar, thought-bubble status, buttons, Member Since, **Connections**, Note, and the Activity /
  Mutual Friends / Mutual Servers tabs (empty state or a game card when `--playing` is set).
- **Classic card**: the old look, unchanged, now with a Connections section too.
- Sizes and colours measured from the two screenshots (popout 304x340, full 950x782); every element lands within about 1px. Dark matches the
  screenshots (black); Light is a matching light palette. Inter is wider than Discord's gg sans, so text sizes are trimmed ~8% to keep wrapping
  and tab widths like the real thing.

## Connections (`--connections "spotify:hesis | tiktok:hesis"`)
- Up to 6, `service:name` separated by `|`. Spotify, TikTok, YouTube, Twitch, X (twitter), Instagram, GitHub, Steam, Reddit, Bluesky,
  Facebook, Xbox, PlayStation and Roblox have drawn icons; Epic Games, Battle.net, Riot, PayPal, SoundCloud, Mastodon, Crunchyroll, eBay,
  Amazon Music, League of Legends, Domain and Skype get a coloured tile with their initial. An unknown service lists the ones that work.
- Shown on Full and Classic (the real popout does not show them). Customize has a **Connections** button.
- Icons are simplified marks drawn in code, not the official artwork.

## Other
- Slash limit: `--hide-clantags` is now typed-only on fake-profile (Discord allows 25 options and `layout` + `connections` needed the room).
- Member Since / Friends Since show on Full and Classic; the popout, like the real one, shows the bio and mutuals instead.
- Mutual counts are whatever you type (`--mutual-friends 1 --mutual-servers 11`); with none, the tabs read "No Mutual Friends / Servers".

## Tested
Real canvas renders compared with the screenshots (popout + full), light/dark, mobile status, emoji-only and text status, banner, activity,
six connections, option count (25), the connections parser and its errors, and the builder-to-renderer path against stand-ins for discord.js
and the database. The Customize buttons were not clicked in live Discord, so give Layout and Connections one click-through after restart.

# Update notes (2026-11-10f): Nitro gradient backgrounds for `/fake-message` and `/convo`

New file `dist/core/nitrobackgrounds.js`; changed `core/fakemessage.js`, `modules/fun/fakegen.js`, `modules/fun/gencustomize.js`.
No migration, no keys, no packages. Extract in `/home/container` and restart.

## Using it
- Run `/fake-message` or `/convo`, press **Customize**, and pick from the new **Background** menu: Default (flat colour) plus 21 of Discord's
  Nitro themes (Aurora, Blurple Twilight, Chroma Glow, Citrus Sherbert, Cotton Candy, Crimson Moon, Desert Khaki, Forest, Hanami, LoFi Vibes,
  Mars, Midnight Blurple, Mint Apple, Neon Nights, Retro Raincloud, Retro Storm, Sepia, Strawberry Lemonade, Sunrise, Sunset, Under the Sea).
- A background decides dark or light text itself, so it overrides the Dark/Light menu while it is on. Choose Default to go back.
- Embeds, reactions and code boxes turn see-through over the gradient; the date divider is drawn in two halves instead of a solid knock-out.
- Customize only: `/fake-message` already uses all 25 slash options Discord allows, so there is no slash option for it.

## Tested / not tested
Syntax of all changed files, and every gradient drawn with the real `paintBackground` code in a browser canvas for contrast. Not tested: the full
render in the bot (no canvas package in the test sandbox) or the live menu. Gradient angles and stop positions follow Discord's theme data; the
colours are matched by eye, so they are close rather than exact. Tweak the hex values in `core/nitrobackgrounds.js` if one looks off.

# Update notes (2026-11-10e): new `/imposter` generator ("Your role is imposter" card)

New files `dist/core/fakeimposter.js`, `assets/fonts/PixelifySans-Bold.woff2` (OFL); changed `core/canvaskit.js` (registers the font),
`modules/fun/fakegen.js`, `modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`, `assets/fonts/README.md`.
No migration, no keys, no packages. Extract in `/home/container` and restart.

## What it draws
- A black 16:9 card: small "Your role is" line, the role in big pixel letters (**imposter** red, **crewmate** cyan), a picture underneath and a
  caption line. The picture is the avatar of whoever ran it (or the user you pick), drawn as chunky pixels with a ring in the role colour.
  Or an uploaded image. No game artwork is drawn or bundled.

## Using it
- `/imposter` (also `/generate imposter`, typed `,generate imposter idk`, aliases `among-us`, `amongus`, `role`, `sus`).
- Options: `text` (caption, e.g. `idk`), `user`, `role`, `word` (your own big word), `color` (hex), `image`, `pixelate`, `figure` (picture on/off).
- Customize panel: another user's avatar, Imposter / Crewmate, **Text and colour** form, **Picture link** form, Pixels on/off, Picture on/off, Done.
- Same rules as the other generators: disclosure card under the image, other people's **media consent** respected, 3 uses per 15 seconds,
  only the person who ran it can customize it.

## Tested
Real canvas output (imposter, crewmate, custom word + colour, long caption, long word, no picture, pixels off), option registration, the
`imposter` subcommand loading beside the others, and the bad-colour error. Not tested: a live Discord connection or the Customize clicks,
so give the buttons one click-through after restart. Avatars could not be downloaded in the test sandbox (stand-in picture used).

# Update notes (2026-11-10d): new `/discord-apply` generator (fake application card)

New file `dist/core/fakeapply.js`; changed `modules/fun/fakegen.js`, `modules/fun/gencustomize.js`, `modules/fun/commands/generate.js`.
No migration, no keys, no packages. Extract in `/home/container` and restart.

## What it draws (default = the reference screenshot)
- The applicant (real avatar, display name, username, close button), a status box (**Approved** with a green tick, **Denied** red, **Pending**
  amber: who reviewed it, the date, the reason), an **Agreed to Rules** row, the form questions with their answers, and an **Account** box with
  the Discord Join Date and the Application Date. Sizes and colours were measured from the screenshot (default picture is 680 wide).
- Defaults match a real card: reviewer = the applicant, review date and Application Date = today, Discord Join Date = the account's real
  creation date. Answer boxes grow with long answers (up to 5 questions, 6 lines each). Light theme too.

## Using it
- `/discord-apply` (also `/generate discord-apply`, typed `,generate apply`): options `user`, `status`, `answers`, `reason`, `by`, `date`,
  `joined`, `applied`, `theme`, `rules`.
- `answers` format: `Why join?: i like it here | Age: 17` (`|` splits questions, the first `:` splits question from answer).
- Customize panel: applicant picker, Approved / Denied / Pending, Dark / Light, **Form answers**, **Details** (reviewer, dates, reason),
  **Applicant** (name / username / avatar link overrides), **Agreed to Rules** on/off, Done.
- Same rules as the other generators: the disclosure card sits under the image, other people's **media consent** is respected, 3 uses per
  15 seconds, and only the person who ran it can customize it.

## Tested
Real canvas output compared side by side with the screenshot (default), plus denied / pending / light / long answers / long reason / no rules,
and the option parser, 5-question limit and state-to-picture builder against stand-ins for discord.js and the database.
The Customize interaction flow itself was not run against live Discord here, so give the buttons one click-through after restart.

# Update notes (2026-11-10c): `/user-switcher` "Menu + background" now draws the whole Discord window

New file `dist/core/fakeswitcher-scene.js`; changed `core/fakeswitcher.js`, `modules/fun/fakegen.js`, `modules/fun/gencustomize.js`,
`modules/fun/commands/generate.js`. No migration, no keys, no packages. Extract in `/home/container` and restart.

## What it draws (default = the reference screenshot)
- Your profile menu (Edit Profile, status, Badges, 0 Orbs, Switch Accounts hovered, Copy User ID) with the account list flying out of
  Switch Accounts (avatar, username, blue tick / red warning, Manage Accounts), your user bar at the bottom (avatar with status dot,
  name, username, mute / deafen / settings), the pointing-hand cursor, and a DM chat behind it with a message box.
  Colours and positions were measured from the screenshot; the default picture is 1600 x 808.
- The menu and user bar belong to the **active account** (first account = you, or the first user you pick). Making another account the
  active one switches the user bar to them.
- **Menu + background is now on by default** (as in the screenshot). Turn it off in Customize, or `--no-background` / the slash option,
  to get the old plain menu on a transparent background.

## Customize panel (when Menu + background is on)
- **Do Not Disturb** select: Online / Idle / Do Not Disturb / Invisible (menu row, icon and the dot on the user bar). Default Do Not Disturb.
- **Chat** select (background): Chat / Servers + chat (adds the server rail) / Empty background.
- **User bar: On/Off**, **Cursor: On/Off**.
- **User bar name** form: display name, username, avatar link (blank = the active account's own).
- **Chat** button form: who you are chatting with (name, avatar link), time (like `5:36 AM`), and the messages.
  Messages are separated by `|`. Start one with `>` if you say it (otherwise they do), and with `^` if it replies to the message before it
  (`>^` for both). Up to 10 messages. Default: `the homework from yesterday | >oh no | >i completely forgot | ^i have mine | send me yours when youre done | >^bro i havent even started`
- Existing controls are unchanged (add users, active, disable, remove, custom account, Manage Accounts, Done). Light and AMOLED themes work.
- New slash/typed options: `status`, `user_bar`, `cursor` (`--status idle --no-cursor --no-user-bar`).

## Tested
Real canvas output (looked at: default vs the screenshot, 1 / 2 / 5 accounts, light, AMOLED, server rail, empty chat, long and unbroken
text, every status, user bar and cursor off) and the whole Customize flow against stand-ins for discord.js and the database (every new
control, both forms, the 10-message limit leaving the picture untouched, the active-account switch, non-owner click, component count 29 of 40).
Not tested: a live Discord connection. Avatars could not be downloaded in the test sandbox, so they showed as letters there; on the bot
they load as in the other generators.

---

# Update notes (2026-11-10b): `/user-switcher`, and short slash names (`/kiss`, `/fake-message`)

New file `dist/core/fakeswitcher.js`; changed `modules/fun/commands/generate.js`, `modules/fun/commands/fun.js`, `modules/fun/fakegen.js`,
`modules/fun/gencustomize.js`, `core/slash.js`. No migration, no keys, no packages. Extract in `/home/container` and restart.
Slash commands are global, so Discord can take up to an hour to show the new names.

## `/generate user-switcher` (typed: `,generate user-switcher`, aliases `switcher`, `accounts`)
- Draws the Discord account-switcher menu: an avatar and name per account, a blue tick on the active one, a red warning on a disabled
  one, then a divider and "Manage Accounts". Up to 5 accounts. Starts with you, or with `user` to `user5`.
  Options: `theme` (dark/light), `manage_accounts`, `background` (menu on a Discord-coloured background instead of transparent).
- Same result card as the other generators (picture, disclosure line, Customize). Customize panel, as in the Heist screenshots:
  **Add users as accounts** (pick up to 5), **Make an account the active one**, **Toggle an account disabled (red warning)**,
  **Remove an account**, **Add custom account** (a name and an optional https avatar link), **Manage Accounts: On/Off**,
  **Menu + background: On/Off**, Done. Blue = on. The last account cannot be removed.
- Other people used as accounts go through the same Media Consent check as fake-message and fake-profile.

## Short slash names
- `FLATTEN` in `core/slash.js` lists the parents whose children are lifted to the top level of the slash menu: `generate` and
  `fun roleplay`. So `/fun roleplay kiss` is now `/kiss`, `/generate fake-message` is `/fake-message`, and likewise `/convo`,
  `/fake-profile`, `/ship`, `/achievement`, `/user-switcher`, and the roleplay actions (`/hug`, `/pat`, `/slap`, `/wave` ...).
  Typed commands are unchanged (`,generate convo`, `,kiss @user`).
- Left under their parent because the short name is already a command: `/generate qr` and `/generate quote` (`/qr`, `/quote` exist),
  and roleplay `kick` and `feed` (`/kick` is moderation, `/feed` is feeds). `roleplay stats` stays nested.
- **Discord allows 100 top-level slash commands, and this bot already had more than that.** Each lifted command takes one slot, so
  the commands at the end of the list lose their slash version (they still work typed). Before: 12 were prefix-only. Now: 40 (the 28 lifted commands, with `settings` protected).
  The boot log lists every one. To get slots back, remove a path from `FLATTEN`; to flatten more, add one (each costs a slot).
  `settings` was added to the protected list, because the generator disclosure line points people to `/settings`.
- Flattening *every* command is not possible: Discord's limit is 100 top-level commands, and the bot has well over 1,000.

## Also fixed
- `fun roleplay` was never attached to the `fun` command, so `,hug`, `,kiss`... and their slash versions did not resolve. It is now
  attached in `fun.js` (the group, the shortcuts and the Return button were already in `roleplay.js`).

## Found, not changed
- The alias `img` is claimed by both `media` (`modules/fun/commands/media.js`) and `image` (`modules/utility/commands/image.js`).
  The registry throws on a duplicate alias, so check the boot log. Remove `'img'` from one of them.

## Tested
Run against stand-ins for discord.js, the database and a recording canvas: the new renderer with 1 / 3 / 5 accounts (long names, missing
avatar, light, framed, no Manage row); every Customize control (add users, active, disable, remove, custom form, both toggles, the
5-account cap, the last-account guard, a non-owner click); the slash payload built from the real command tree (100 entries, `/kiss`
and `/user-switcher` present, nothing duplicated, parents no longer list the lifted commands).
Not tested: a live Discord connection and real canvas output (the picture itself has not been looked at).

---

# Update notes (2026-11-10): Customize panel on every `/generate`

New file `dist/modules/fun/gencustomize.js`; changed `fakegen.js`, `commands/generate.js`, `qr.js`, `core/fakeprofile.js`, `index.js`.
No migration, no keys, no packages. Extract in `/home/container` and restart.

- **Every generate now has a Customize button**: fake-message, convo, fake-profile, quote, ship, achievement, qr. The result is the
  picture, then a card with the disclosure line and the button (as in the Heist layout).
- **Customize turns that same message into a Components V2 panel** (picture on top, a card below): user picker, status, platform
  indicators, theme, Add badges (1) and (2), then buttons Minimized, Nitro, Activity, Decos, Text, Colours, Done. Blue buttons mean
  "changed from default". Every change redraws the picture in place; Done returns to the plain result.
  Messages and convos get their own controls (user pickers, theme, font, option toggles, Text, Reply, Reactions, Embed, Colours);
  quote, ship, achievement and qr get style/size menus and a Text form.
- Only the person who ran the command can use the panel. Panels are kept in memory for 45 minutes (150 at most); after that or a
  restart the button says to run the command again. Old Customize buttons from before this update say the same.
- Profile renderer: new mobile phone status icon, avatar decorations, and a Minimized mode (header only).
- Added badges are cosmetic and community ones only. Staff, Partner, Certified Moderator and Verified Developer are deliberately not
  offered, and a badge the account really has is never doubled.
- "Neutral" in the screenshot is treated as a Theme menu (Dark, Light, AMOLED).

Tested here with stand-ins for discord.js and the renderers: every kind opens its panel, opens its modal and redraws from a menu.
Not tested: a live Discord connection and real canvas output.

---

# Update notes (2026-11-09): 47 more commands: new `,finance` and `,dnd`, plus `,image`, `,dev`, `,date`

Five files changed, two of them new, all auto-loaded. No migration, no keys, no new packages, nothing fetched, nothing stored.
Extract in `/home/container` and restart. The help card goes up by 47 (45 subcommands + the 2 new parents). All typed-only.
New files: `modules/lookups/commands/finance.js`, `modules/lookups/commands/dnd.js`.
Changed: `modules/utility/commands/image.js`, `dev.js`, `date.js` (new commands added at the bottom; nothing existing edited).

## What was added
- `,finance` (new parent, alias `fin`, 20): loan, mortgage (with a year-by-year balance), compound (optional monthly deposits), interest,
  roi, cagr, inflation, savings (months to a goal), splitbill, tip, vat (add or remove), salary (hourly and yearly), discount (stacked),
  markup (markup and margin), breakeven, rule72, retirement, debt (snowball vs avalanche), rent (rent vs buy, assumptions shown),
  currencies (ISO code list, no exchange rates). Uses the sign you type (£ $ €), £ otherwise. Information only, not advice.
- `,dnd` (new parent, alias `dungeons`, 6): roll (d20, 2d6+3, 4d6kh3, 2d20kl1, several at once), stats (4d6 drop lowest, six scores),
  initiative (names with modifiers, sorted), crit (random effect), tavern, npc. Dice use node:crypto.
- `,image` (15): roundcorners, zoom, rgbsplit, jpeg, deepfry, ascii, scanlines, spotlight, sticker (320 px), banner (960x540),
  icon (512), emojify (128 px, under 256 KB), wave, transparent (colour to alpha), shadow. Same loading rules as the rest of `,image`:
  attached image, replied-to image, or your own avatar; Discord CDN only.
- `,dev` (3): regexexplain, xml2json, yaml2json (maps, lists, quoted values, `|` and `>` blocks, simple inline lists).
- `,date calendar` (1): a month as a text calendar, Monday first (`date calendar march 2027`, `date calendar 2026-11`).

## Not copied exactly from the list
`date calendar` is a text grid, not an image. `finance` leaves out everything that needs a live API (stock, forex, gold, crypto,
gas, dominance, fear and greed), `takehome` (tax bands change every year) and `vatrates` (a table I could not verify offline).
`dnd` has the dice and generator commands only; the lookups (spell, monster...) need the dnd5eapi and were not built.
Not built from the list: the other `,image` effects (oil, sketch, cartoon, halftone, glitch, swirl, bulge, polaroid, vhs and more),
which need more tuning than I could test, text-drawing ones (caption, text, watermark) because fonts are not checked, and anything
needing multiple images, a database, buttons or an API.

## What was and was not tested
Run against stand-ins for `core/command.js`, `core/errors.js`, `core/emoji.js` and `discord.js`, with the real `sharp`: every new
command ran with normal input and with bad input. The finance maths matches known values (10,000 at 6% over 5 years is 193.33 a month;
200,000 at 5% over 25 years is 1,169.18; 1,000 at 5% compounded monthly for 10 years is 1,647.01). All 15 image outputs were
generated and eight were looked at (corners, shadow, transparency, spotlight, wave, rgbsplit, zoom, scanlines). The command registry was
dumped before and after: no name or alias clash, none inside any group. Not tested: a live Discord connection (real `ctx`, real
application emoji), and the images were only tried on one test picture.

## Check before you ship
- New parent names `finance` (alias `fin`) and `dnd` (alias `dungeons`) are free among commands and aliases. Check `,tag list` for
  tags of those names (a tag cannot share a name with a command).
- Short new subcommand names worth a glance: `date calendar` (the group already has the alias `cal` for the whole `,date` command), `image jpeg`, `image icon`, `image banner`, `finance tip`, `finance rent`.

---

# Update notes (2026-11-08h): 50 more commands, mostly `,fun`, plus `,math`, `,dev`, `,text`, `,health`, `,fake`, `,date`

Seven files changed, no new files, all auto-loaded. No migration, no keys, no new packages, nothing fetched, nothing stored.
Extract in `/home/container` and restart. The help card goes up by 50 (50 subcommands, no new parents). All typed-only.
Every reply is plain text, so it leaves as a Components V2 card like the rest, and the icons are the bot's own application
emoji (`sparkle2_pink`, `search_blue`, `clock_violet`, `chart_green`, `check2_green`, `warn2_amber`, all names already in use).
No Unicode emoji anywhere in the output (`,text charinfo` shows the character you typed, which is your input, not an icon).

## Added to `,fun`, 35 commands (now 60)
Jokes and facts: fact, uselessfact, joke, dadjoke, pun, programmingjoke, christmasjoke, knockknock, riddle (answer in a spoiler bar).
Party questions: wouldyourather, truth, dare, neverhaveiever, topic. Daily and kind: advice, affirmation, dailychallenge, quote,
stoic, wisdom, shower, lifehack, oneliner (a terminal or git tip). Fortune: horoscope (by sign, changes daily), tarotspread (three
cards), iching (six coin-style lines, hexagram name, moving lines and the changed hexagram). Writing and silliness: plot,
writingprompt, villain, conspiracy (labelled a joke), roast (a light, friendly one), pickupline, coinstreak, countdownfun,
guessnumber (a secret number from 1 to 100 per person per day, answers hot or cold).
The quotes are written for the bot and not credited to anyone. The proverbs are traditional. Horoscope, tarot and I Ching say
they are for entertainment. Names typed into `roast` have `@` broken so they can never ping.

## Added elsewhere, 15 commands
- `,math` (5): magic (any size 3 to 15, every row, column and diagonal checked), histogram (text bars, `bins=`), normaldist
  (`100 15 130` or a range `100 15 85 115`), complex (`3+4i * 1-2i`, also modulus, polar form and square root of one number),
  matrix (det, inverse, transpose, trace, add, multiply, up to 8x8, rows split by `;`).
- `,dev` (5): md2html, html2md, json2yaml (checked by loading the result back with a YAML parser), beautifycss, sql (simple layout
  formatter, never runs anything). On one line, use ` | ` between lines for md2html.
- `,text` (2): regex (`/\d+/g | text`, runs in a 250 ms sandbox so a nasty pattern can't hang the bot) and charinfo (code point,
  UTF-8 and UTF-16, category and script; no character names, Node has no name table).
- `,health hydrationplan` (named that because `hydration` is already an alias of `,health water`), a drinking schedule for a weight, activity and wake and bed times.
- `,fake json` (fields like `name email age:int(18-65) active:bool`, up to 5 objects), labelled fake like the rest of `,fake`.
- `,date dst` (when the clocks change in a place, any year 1970 to 2100, with a live "in 5 months" timestamp).

## What was not copied exactly from the list
Some names in the new-commands list need buttons, an API or an image, so these variants are text-only: `riddle` hides the answer in
a Discord spoiler instead of a reveal button, `wouldyourather` shows A and B for people to answer instead of vote buttons, and
`guessnumber` is stateless (hot/cold against a number seeded from you and the date) instead of a stored game.
Left out of this batch: anything needing an API, database, canvas, image or a maths package (graph, derivative, integral, expand,
factor, limit, calendar image, holidays, sunrise, currency, trivia, decide and the rest).

## What was and was not tested
Run here against stand-ins for `core/command.js`, `core/errors.js`, `core/emoji.js` and `discord.js`: all 50 commands executed with
normal input and about 100 bad-input and edge cases (impossible dates, zero, huge, empty, mentions, a catastrophic regex, singular
matrices, divide by zero). The magic squares were checked for every size, the YAML for round trips, the clock changes against known
dates (London, New York, Sydney, Cairo, Lord Howe). Every random command was run 60 times and the output scanned for Unicode emoji
and for `undefined` or `NaN` (none). No subcommand name or alias clashes inside any parent, and no existing subcommand changed.
Not tested: a live Discord connection (real `ctx`, real application emoji).

## Check before you ship
- No new parent names, so nothing new to diff against `client.commands` or the tag list.
- New subcommand names and aliases were checked against their own group only. Short ones worth a glance on your side: `fun dad`,
  `fun hack`, `fun trick`, `fun today`, `fun guess`, `fun hotcold`, `fun starter`, `fun spread`, `text char`, `dev sql`.
- `,dev` replies for md2html, html2md, json2yaml, beautifycss and sql skip the `@` break, because they are a single code block
  (mentions never ping inside one) and an `@media` rule or SQL `@variable` stays copyable.

---

# Update notes (2026-11-08g): 50 more commands, `,fun` (new) plus additions to `,math`, `,unit`, `,health`, `,fake`, `,text`, `,dev`

Five files changed and one new file, all auto-loaded. No migration, no keys, no new packages, nothing fetched, nothing stored.
Extract in `/home/container` and restart. The help card goes up by 51 (50 subcommands + the new `,fun` parent). All typed-only.
Every reply is plain text, so it leaves as a Components V2 card like the rest, and the icons are the bot's own application
emoji (`emoji('chart_green')`, `sparkle2_pink`, `clock_violet`, `search_blue`, `check2_green`, `warn2_amber`, the same names the
other commands already use). No Unicode emoji anywhere in the output.

## New: `,fun` (aliases ,toys ,funstuff), 25 commands, new file `dist/modules/fun/commands/fun.js`, module `Fun`
choose, pick (a random member, nobody pinged), teams, shuffle, dice (`2d6+3`), rps, magic8, percent, rate, ship, vibecheck, rizz,
compliment, fortune, tarot, runes, numerology, luckynumbers, excuse, startup, bandname, fantasyname, planetname, superhero, nickname.
`rate`, `ship`, `vibecheck`, `rizz` and `luckynumbers` are seeded, so the same input gives the same answer (vibecheck, rizz and
luckynumbers change daily). Typed text has `@` and `<@` broken so it can never ping. Tarot, runes, numerology and fortunes say they are
for fun.

## Added to `,math`, 18 commands
bin, hex, oct (all four bases shown, 0x/0b/0o accepted), fraction, decimal (finds repeating digits, takes `1 3/4`), rounddiv,
probability, area, perimeter, volume (shapes: circle, square, rectangle, triangle, trapezoid, parallelogram, rhombus, ellipse,
sector, polygon; cube, box, sphere, hemisphere, cylinder, cone, pyramid, torus), trig, zscore (with percentile), palindromic,
sequence (arithmetic, geometric, quadratic, Fibonacci-style), linear (two equations), binomial, dice (odds of a total, `2d6 7`),
correlation (`1 2 3 | 2 4 5`).

## Added elsewhere, 7 commands
- `,unit clothing` (women's dress sizes US/UK/EU/FR/IT, men's jacket by chest) and `,unit ring` (US, EU, circumference, diameter).
- `,health swimlaps` (lengths and laps for a distance and pool length).
- `,fake date` and `,fake password` (deliberately weak, labelled never to use).
- `,text diff` (`old | new`, by word, or by line when multi-line).
- `,dev lineendings` (detects LF, CRLF, CR, mixed).

## What was and was not tested
Run here against stand-ins for `core/command.js`, `core/errors.js`, `core/emoji.js` and `discord.js`: all 50 commands executed with
normal input, and about 40 bad-input and edge cases checked (zero, negative, too big, parallel lines, impossible dates, mentions).
Output was scanned for Unicode emoji (none). Not tested: a live Discord connection (real `ctx`, real application emoji, the
member cache for `pick`).

## Check before you ship
- Dump `client.commands` and the tag list for `fun toys funstuff`. If taken, change `name` / `aliases` at the bottom of `fun.js`.
- New subcommand aliases inside `,math` (for example `z`, `seq`, `frac`, `prob`) were checked against that group only.
- `fun.js` sits in `modules/fun/commands/`. If your loader only scans `utility/commands/`, move it there and keep `module: 'Fun'`.
- Icons reuse only names already in use, so nothing new has to be uploaded.
- Left out of this batch: the commands needing an API, database, canvas or a maths package.

---

# Update notes (2026-11-08f): `,math`, `,fake`, `,qr` and `,image`, 100 new commands

Four new files, all auto-loaded from `dist/modules/utility/commands/`: `math.js`, `fake.js`, `qr.js` and `image.js`.
Extract in `/home/container` and restart. No migration, no keys, **no new packages** (`image` uses `sharp`, which the
activity card already imports). All four are typed-only. The help card goes up by 104 (100 subcommands + 4 parents).

## ,math (alias ,maths), 46 commands
`solve` has its own small parser (no `eval`): + - * / ^ % !, brackets, implicit multiplication (`2pi`, `3(4)`), pi / e / tau / phi
and about 30 functions. average, median, mode, stddev, variance, sum, product, minmax, gcd, lcm, factorial (to 3,000!),
fibonacci (to 20,000), isprime (to 10^18, Miller-Rabin), primefactors, nextprime, primes, sqrt, cbrt, pow, log, percent,
percentchange, percentof, ratio, simplify, roman (both ways, rejects `IIII`), ordinal, base (2-36, any size), scientific,
round, quadratic (complex roots too), permutation, combination, collatz, triangular, pascal, pythagoras (`a=3 b=4`),
circle (`r=` `d=` `c=` `a=`), slope, distance and midpoint (2D or 3D), degrees, digitsum, perfect, random.
Left out: fraction, decimal, linear, matrix, derivative, integral, probability, dice, area, volume, perimeter, trig, complex,
sequence, rounddiv, expand, factor, limit, graph, histogram, correlation, zscore, normaldist, binomial, palindromic, magic, bin,
hex, oct. (The symbolic ones need a maths package; the rest are small and can go in the next batch.)

## ,fake (aliases ,mock ,testdata), 14 commands
Test data, and every reply says it is fake. name, email (always @example.com), address, phone (US 555-01xx, or `phone uk` for
Ofcom's 07700 900xxx drama range), company, username, testcard (the processors' published test numbers, all pass Luhn),
profile, iban (the registry's example numbers, all pass the mod-97 check), uuid, sentence, ip (RFC 5737 documentation ranges),
mac (RFC 7042 range) and color. Left out: json, password, date, avatar.
It sits in the Utility folder with `module: 'Utility'`. To list it under Fun, change `module` in the file (and move it, if your
loader groups by folder).

## ,qr (alias ,qrcode), 8 commands
text (or reply to a message), url (http and https only), wifi, vcard, email, phone, geo, event. The QR encoder is written
out in the file (byte mode, versions 1-40, error correction M) and the PNG is made with `node:zlib`. Up to 1,200 bytes a code.
`wifi "Home Network" "password" WPA [hidden]` holds a password, so it goes to your DMs, the message that held the password is
deleted when the bot can, and if DMs are closed nothing is sent. `event` times are read as UTC. Left out: scan, colour, barcode.

## ,image (aliases ,img ,photo), 32 commands
The picture is, in order: an image on the command message, an image on the message you replied to, or **your own avatar**.
Other people's avatars are not offered, because that needs the media-consent check from `/settings`; add it where `load()` picks
the URL. Only `cdn.discordapp.com` and `media.discordapp.net` over https are ever fetched (redirects off those hosts are refused),
10 MB and 40 megapixels at most, and the picture is turned upright and capped at 4096 px a side. Animated pictures use their first
frame. 4 uses every 30 seconds per person.
resize, crop (`16:9` or `w h [left top]`), rotate, flip, mirror, grayscale, invert, sepia, blur, sharpen, pixelate, brightness,
contrast, saturate, hue, vignette, noise, posterize, threshold, emboss, edges, tint, border, circle, square, pad, compress
(a smaller JPEG, with before and after sizes), convert (png, jpg, webp, gif, tiff), info, upscale (2-4x), duotone, dominant.
Left out: removebg (needs a service) and the other 46 in the list.

## What was and was not tested
Run here against stand-ins for `core/command.js`, `core/errors.js` and `core/emoji.js`, with real `sharp`: every subcommand was
executed, and the image results were looked at. The QR encoder was decoded back with OpenCV for **every version 1-40 at all four
error-correction levels** (160 of 160), and every `,qr` subcommand's output decoded to the right text. Not tested: a live Discord
connection (real `ctx`, `AttachmentBuilder`, DMs, message deletion), and the fetch from Discord's CDN, which was stubbed.

## Check before you ship
Dump `client.commands` and the tag list and look for the names `math maths fake mock testdata qr qrcode image img photo`. If any
is taken, change `name` / `aliases` at the bottom of that file; nothing else refers to them.

---

# Update notes (2026-11-08e): `,dev`, 48 commands

New file `dist/modules/utility/commands/dev.js` (auto-loaded, no keys, typed-only, alias `,devtools`).
Give the input after the command, or reply to a message. Code fences are stripped from the input.

- **JSON / CSV:** json, jsonmin, jsonvalidate (line and column), csv2json, json2csv
- **Encodings and hashes:** base32, base58 (`dev base58 decode …`), htmlescape, htmlunescape, sha512, sha3, crc32,
  hmac (SHA-256), jwt (decode only, and it says it never verifies)
- **Ids and randomness:** ulid, nanoid, randomhex, slug
- **Time:** cron (explain), cronnext (next 5 runs, UTC), epoch, timestamp
- **Lookups from built-in tables:** httpstatus, httpheaders, mime, exitcode, errno, asciitable, license, gitignore
- **Numbers and networks:** chmod, semver (compare and bump), bytes, bitwise, ipcalc (IPv4 CIDR), urlparse (parse
  only, never fetches), querystring, useragent, escapemd, minifycss
- **Discord:** snowflake, snowflakegen, permissions, permcalc, intents, oauthurl (invite URL), colorint,
  embedjson (checks Discord's embed limits)

Left out: bcrypt (needs a package), yaml/xml converters, JS minify/beautify, markdown/html converters, sql format,
regex explain, `run` and `languages` (need the Piston network service and a safety review), lineendings.

---

# Update notes (2026-11-08d): `,date` and `,health`

Two more new files, both auto-loaded, no keys: `dist/modules/utility/commands/date.js` and `health.js`. Typed-only.

## ,date (aliases ,dates ,cal), 25 commands
Dates can be `2026-12-25`, `25/12/2026` (day first), `25 Dec 2026`, `today`, `tomorrow`, `yesterday`.
until, since, diff, add, subtract, weekday, weeknumber, dayofyear, leapyear, age, workdays, quarter, season,
zodiac, chinesezodiac, birthstone, generation, nextweekday, julian, daysinmonth, easter, moonphase, worldclock,
convert (between time zones, by city or IANA name), timestamps (one date in every Discord `<t:>` style).
Left out: holidays and nextholiday (need a holidays API), sunrise (needs a place lookup), calendar image,
meeting, countdown card, dst, lunar.

## ,health (alias ,fitness), 22 commands
Weight and height take kg / lb / st and cm / m / in / ft (`70kg`, `154lb`, `180cm`, `5ft10`, `5'10"`).
bmi, bmr, tdee, calories, macros, water, bodyfat, idealweight, heartzones, pace, racetime, onerm, plates, sleep,
caffeine, duedate, steps, walking, vo2max, stride, units and bac. Every reply says it is an estimate. `bac` carries
a prominent warning never to use it to judge whether it is safe to drive.
Left out: swimlaps, hydration reminders.

---

# Update notes (2026-11-08c): `,unit` and `,color`

Two more new files, both auto-loaded, no keys: `dist/modules/utility/commands/unit.js` and `color.js`.
Both are typed-only. `color` palettes come with a swatch picture drawn by a tiny built-in PNG writer, so no image
library is needed.

## ,unit (alias ,convert), 21 commands
`,unit length 5 km mi`. Leave the target off to see every unit. length, mass, temperature, volume, speed, area,
pressure, energy, power, data, angle, time, frequency, torque, bitrate, typography, fuel (mpg / L per 100 km),
cooking (`,unit cooking 2 cups flour` gives grams), paper (A0-A7, B4, B5, Letter, Legal), screen (PPI from
resolution and diagonal) and shoe (approximate). Left out: `clothing` and `ring` (sizing differs by brand too much
to be honest about), `currency` (needs a live rates API).

## ,color (aliases ,colour ,colors), 25 commands
Colours can be `#ff8800`, `f80`, `255 136 0`, `rgb(255,136,0)` or one of ~70 names.
info, random, palette, complementary, analogous, triadic, tetradic, split, shades, tints, tones, mix, gradient,
contrast (WCAG AA / AAA), name, darken, lighten, saturate, desaturate, invert, blindness, swatch, css, kelvin, text.
Left out: tailwind, fromimage, wheel, harmony image (the `palette` command covers the harmony).

---

# Update notes (2026-11-08b): `,text`, 75 more commands

Includes the `,password` group from the notes below. Extract in `/home/container` and restart. No migration, no
keys. New file: `dist/modules/utility/commands/text.js` (auto-loaded).

`,text` (alias `,txt`) is typed-only. Give the text after the command, or reply to a message and run it with no
text. On one line, separate lines with ` | `. Output is capped to one message and `@` is defanged so it can't ping.

- **Case:** reverse, upper, lower, title, sentence, camel, snake, kebab, pascal, constant, swapcase, alternate,
  mockcase, capitalize, reversewords
- **Fancy alphabets:** vaporwave, smallcaps, bubble, cursive, gothic, doublestruck, monospace, zalgo, unzalgo,
  upsidedown, regional, braille
- **Fun:** leet, owoify, pirate, clap, spaced, spoiler, emojify, typo
- **Ciphers and encodings:** morse (both ways), rot13, caesar, atbash, vigenere (encode/decode), nato,
  unicode, hexdump, binarytext (both ways)
- **Markdown:** strike, underline, bold
- **Counting and checks:** wordcount, readtime, lines, vowels, syllables, flesch, sentiment, frequency,
  palindrome, anagram, tally
- **Clean and extract:** slugify, sortlines, dedupe, shuffle, repeat, truncate, wrap, trim, stripemoji,
  extracturls, extractemails, extractnumbers, lorem, acronym, initials
- **Numbers:** numbertowords, wordstonumber

Left out of the list on purpose: `regex` (a user-supplied regex can freeze the bot), `diff`, `charinfo` (needs a
Unicode name table) and `typo`-style AI features. `sentiment` uses a tiny word list and says so.

---

# Update notes (2026-11-08): `,password`, 13 new commands

Extract in `/home/container` and restart. No migration, nothing to set up, no key needed. One new file,
`dist/modules/utility/commands/password.js`, which the module loader picks up by itself. Nothing else changes.
It is the first group from the "new commands" list (Tier 1, Utility, pure JS), so the help card goes up by 13.

`,password` (alias `,pw`) is typed-only, like `/log`, because the slash list is full. Every reply that holds a
secret is sent to your DMs, with "Sent to your DMs." left in the channel. If DMs are closed, nothing is sent and
it says so. A message that contained a password is deleted when the bot has Manage Messages.

- `generate [length] [nosymbols] [nonumbers] [noupper] [nolower] [noambiguous]` strong random password (6-128, default 20)
- `passphrase [words] [sep=-] [cap] [num]` word-based passphrase (3-16 words, default 6)
- `diceware [words]` same word list, with the three dice rolls behind each word
- `pin [digits]` random PIN (3-16, default 6)
- `token [bytes] [hex|base64|base64url] [prefix_]` random API-style token
- `username [count]` username ideas (the only reply that is not private)
- `strength <password>` rating, bits and time to crack, offline
- `entropy <password>` bits as if random, and after patterns and common passwords
- `policy [min=12] [-upper] [-lower] [-digit] [-symbol] <password>` pass/fail checklist
- `pwned <password>` Have I Been Pwned range check. Only the first 5 characters of the SHA-1 go out
- `breach <email>` public breach list (XposedOrNot, no key)
- `otp <secret> [digits] [period]` TOTP code (RFC 6238, tested against the RFC's own vectors)

All randomness is `node:crypto`. Icons are the bot's own existing ones (`check2_green`, `warn2_amber`) on result
lines only, and replies are plain text that the Components V2 layer turns into cards, as for every other command.
The passphrase list is 216 words (6 x 6 x 6 dice), about 7.75 bits a word, and the replies say so.

If `,pw` or `,password` is already a command or tag name, rename `aliases` / `name` at the top of the file.

---

# Update notes (2026-11-07b): server stats card

Extract in `/home/container` and restart. No migration, nothing to set up. Three files change:
`dist/index.js`, `dist/modules/stats/commands/activity.js` and `activity-render.js`.

`,activity server` (also `,serverstats`, `,activity overview`) now draws a "Top Statistics" card: the server
icon and name, then the top 3 members and top 3 channels by messages, then the top 6 members in voice.
Under it sit an **Overview** dropdown and two buttons:

- **Dropdown** switches between Overview, Messages, Voice, Reactions and Growth, in place.
- **Clock** steps the lookback through 1, 7, 14 and 30 days (the card's footer shows which).
- **Refresh** redraws the card with fresh numbers.

Only the person who ran the command can use them. The overview defaults to 14 days; the other views keep 7.
Voice time is tracked per member, not per channel, so there is no voice-channel list.

---

# Update notes (2026-11-07): account age badges and Discord's 2026 badges

Includes everything in 11-06 below. Extract in `/home/container` and restart. No migration, nothing to set up.

At the first start, bounty uploads 49 more emoji to its application, named `mix1_badge_<name>`. The log says
"uploaded button icons" with `"uploaded":49`. That makes about 238 of the 2000 an app may have.

## Account age badges

Discord's 2026 account age badge goes up one tier a year from the day the account was made. bounty works
it out the same way (by the calendar, so it moves up on the anniversary) and shows it on everyone:

| Years | Badge | Years | Badge |
| --- | --- | --- | --- |
| 1 | Seed | 6 | Redwood |
| 2 | Sprout | 7 | Sequoia |
| 3 | Bud | 8 | Bristlecone |
| 4 | Sapling | 9 | Stromatolite |
| 5 | Blossom | 10+ | Primordial |

- `,userinfo` and `/discord user`: in the badge row.
- `,badges` / `/discord badges`: as "Sequoia · 7 years on Discord", plus when the next one arrives.
- `,generate fake-profile`: in the badge row, from the bundled art.
- Apps and bots get none, as on Discord.

## Discord's other new badges, as emoji

Discord keeps these private from bots, so bounty can't show them on people. The emoji are there for
`,discord badgelist`, tags and vanity messages (`{badge:stream_phenomenon}`):

- **Streaming** (screen share, 1 to 5,000 hours): newcomer, fledgling, breakout, standout, trendsetter,
  headliner, star, sensation, visionary, phenomenon (`stream_<name>`)
- **Game time** (1 to 5,000 hours): casual, recreational, dedicated, committed, serious, devoted, seasoned,
  ironclad, unshakeable, eternal (`gametime_<name>`)
- **Game variety** (2 to 100 games): sampler, dabbler, enthusiast, ranger, explorer, adventurer, voyager,
  maverick, polymath, universalist (`variety_<name>`)
- **Gifting** (1, 2, 3, 6, 10, 20 gifts): patron, champion, luminary, icon, hero, legend (`gift_<name>`)
- **Also:** `lastmeadow` (Last Meadow Online), `clown` (A clown, for a limited time), `premiumapp` (Premium App)

The art is from the community collection github.com/mezotv/discord-badges, drawn at 96px.

## ,discord badgelist [group]

All 84 badges with names would be over Discord's 4,000-character limit for one card, so:

- `,discord badgelist`: every group, with its count and its first few emoji.
- `,discord badgelist <group>`: one group in full, each badge with its name, tier and `{badge:…}` key.
  Groups: `discord`, `hypesquad`, `age`, `nitro`, `boost`, `streaming`, `gametime`, `variety`, `gifting`,
  `apps` (the start of a name works too). `/discord badgelist` has them in a dropdown.

`,update` (#20) mentions the account age badge.

---

# Update notes (2026-11-06): fake messages fetch emoji, no watermark

Includes everything in 11-05 below. Extract in `/home/container` and restart. No migration, nothing to set up.

## ,generate fake-message (and convo)

- **Emoji are fetched by name.** `:pepe:` in the text becomes that custom emoji, looked up in this server
  first, then in every server bounty is in. An exact name beats one that differs only in case, and
  `:pepe~1:` picks the second emoji called pepe, like Discord. Discord's own names still come first
  (`:skull:` is always 💀).
- **Every Discord shortcode works.** About 7,500 names (`:thumbsup_tone3:`, `:flag_us:`, `:regional_indicator_a:`,
  `:face_holding_back_tears:`…), up from about 400. The list ships in `assets/emoji-shortcodes.json`.
- **Emoji links work.** Paste `https://cdn.discordapp.com/emojis/<id>.png` (or .gif / .webp) and it draws as
  the emoji.
- **Everywhere in the picture.** The message, reply text, embed title, description, fields and footer, and
  `--reactions` (`pepe:5 skull:3`) all fetch emoji the same way. Emoji in display names, the reply line and
  the embed footer now draw as pictures instead of empty boxes.
- **Sharper custom emoji.** They are fetched at 128px instead of 64px, so big emoji-only messages are crisp.
- **Embeds look like Discord.** Emoji-only text inside an embed stays normal size; only a message that is
  nothing but emoji is shown large.
- **No watermark.** Fake messages and convos no longer have the bounty mark in the corner. Fake profiles and
  quote cards still do. People who turned off media consent in `/settings` still can't be used.

`,quote` and fake profiles also pick up `:name:` emoji, since they share the same text handling.

---

# Update notes (2026-11-05): Discord badge emoji

Includes everything in 11-04 below. Extract in `/home/container` and restart. No migration.

At the first start, bounty uploads 35 new emoji to its application (Developer Portal → Emojis), named
`mix1_badge_<name>`. The log says "uploaded button icons" with the count. That takes it to about 190 of the
2000 an app may have. Nothing to set up.

## Discord's own badges

The pictures are Discord's own badge icons (in `assets/badges`), kept in their real colours. Icons in
card titles are still taken off. Badges are never taken off, because they say something about the person.

| Group | Badges |
| --- | --- |
| Discord | staff, partner, certifiedmod (moderator alumni), hypesquad (events), bughunter, bughunter2 (gold), activedev, verifieddev, earlysupporter, legacyname, quest, orbs |
| HypeSquad houses | bravery, brilliance, balance |
| Nitro | nitro, nitro_bronze, nitro_silver, nitro_gold, nitro_platinum, nitro_diamond, nitro_emerald, nitro_ruby, nitro_opal |
| Server boosting | boost1 … boost9 (1, 2, 3, 6, 9, 12, 15, 18 and 24 months) |
| Apps | slashcmds, automodbadge |

Where they show:

- **`,userinfo`**: the row of badge emoji under the name, as on a Discord profile.
- **`,badges` / `/discord badges`**: one badge per line with its name. HypeSquad houses, early supporter,
  bug hunter, active developer, Nitro and the server-boost level (worked out from how long they have boosted).
- **`/discord user`**: the badge row, with the names in small text underneath.
- **`,discord badgelist` / `/discord badgelist` (new)**: every badge emoji bounty has, grouped.
- **`{badge:name}`** in a tag (`,tag create`) or a vanity message (`,vanity message`) becomes that badge, for
  example `{badge:brilliance}` or `{badge:boost9}`. An unknown name becomes nothing.

What a bot can see: the public badges (the houses and the rest of the Discord group except legacyname, quest
and orbs), Nitro (only from an animated avatar or a profile banner) and, in a server, the booster badge.
Discord never shows bots Nitro tiers, quests, orbs or the legacy-username badge. Those emoji are there to use
in tags and messages.

## Update log

`,update` is now **#20**: Discord badges, bounty.rest, and the fixes from 11-04.

---

# Update notes (2026-11-04): bounty.rest, fixes

Includes everything in 10-31g below. Extract in `/home/container` and restart. No migration.

## Do this once: Discord Developer Portal

The website is now **bounty.rest** (bounty.boats no longer resolves). Dashboard logins come back to
`https://bounty.rest/api/auth/callback`, so add that address under your app's **OAuth2 → Redirects** in the
Discord Developer Portal, then save. Without it, logging in to the dashboard on bounty.rest fails.

## Status and website address

- Status is now **🔗 bounty.rest** (no member count). `BOT_STATUS_TEXT` in `.env` replaces it if you ever want
  something else (`{members}` becomes the member count). The old `BOT_STATUS` stays ignored on purpose.
- Every link the bot makes falls back to https://bounty.rest. A host whose `PUBLIC_URL` is still
  bounty.rocks or bounty.boats is moved to bounty.rest at startup (the log says so).

## Fixes

- **User-installed commands answer everywhere.** The slash handler dropped any interaction that was not from
  a server bounty is in, or a DM channel Discord described. User-installed commands used in a server bounty is
  not in, or in someone else's DM, arrive with neither, so `/tools`, `/search` and the other external commands
  got no reply there ("The application did not respond"). They now run like a DM, and get no settings row
  for that server. Server-only commands used there say "That command only works in a server bounty is in."
- **Server-only subcommands no longer crash in DMs.** `ai channel`, `emoji steal` / `rename` / `delete`,
  `info role` / `channel` / `roles` / `firstmessage` / `emojis` and `afk` inherited "works in DMs" from their
  parent and crashed there. The nearest explicit setting now wins, so they say they need a server.
  `userinfo`, `discord badges` and `embedcolor` work outside a server without crashing.
- **`/log` fits in Discord's limit.** Its 29 subcommands were over the 25 a slash command may have, so
  `/log pause`, `resume`, `test` and `reset` were missing. The 18 per-category ones are now typed-only
  (`,log messages #channel` unchanged) and `/log set <type> [channel]` picks the category from a dropdown.
- **No more log spam.** After the Redis quota trips, every cache read and write still in flight logged a full
  "Connection is closed" stack. That is now one line every 10 minutes.
- **No more raw bytes in the log.** A failed upload logged the whole file as a list of numbers (the burst seen
  after the last restart). Log lines now summarise bytes (`<5000 bytes>`), drop request bodies, and cut long
  lists and strings short.
- **No deprecation warning.** Five places listened for discord.js's old `ready` event; now `clientReady`.

## Look

- `,embedcolor` (the server's) and `,settings color` (a person's) now also colour the help menu and role menus.
  With neither set they keep their own colours (category colour, info blue).
- `,embedcolor reset` goes back to bounty's own colours.

---

# Update notes (2026-10-31, g): vanity roles

Includes everything in 10-31f below. Extract in `/home/container` and restart; nothing to set up.
Migration `0031_vanity` runs by itself at boot (one new table, `vanity_configs`).

## ,vanity (new, Aesthetic; also `/vanity`, `,vr`)

Members who put the server's vanity in their **custom status** get a role, and lose it when they take it out.

| Command | What it does |
| --- | --- |
| `vanity setup [@role] [#channel] [text]` | turns it on in one step. Text defaults to the server's vanity link (`/bounty`); with no role, bounty makes one called "Repping /bounty". Everyone already repping gets the role straight away. |
| `vanity text <text>` | what to look for (case and spaces are ignored, so `/bounty` matches `discord.gg/BOUNTY`) |
| `vanity role @role` / `vanity channel [#channel]` | the role; where to post thank-yous (empty or `off` for none) |
| `vanity message <text \| reset>` | the thank-you post. Default: "{user} is repping **{vanity}**. Thank you! ({count} repping now)" |
| `vanity leave <text \| off>` | a post for when someone takes it out (off by default) |
| `vanity dm on\|off` | also DM a thank-you |
| `vanity config` / `list` / `check [@user]` | settings / who is repping / whether someone's status counts |
| `vanity sync` / `test` / `on` / `off` / `reset` | fix roles now / post a sample / resume / pause / forget the settings |

Placeholders: `{user}` `{username}` `{server}` `{vanity}` `{role}` `{count}`. Settings need Manage Server; bounty
needs Manage Roles, and the role must sit below bounty's highest role.

How it behaves:
- Statuses come from presence updates (bounty already has the presence intent for `,spotify`).
- **Going offline never removes the role**: offline people show no status, so the role stays until they are
  back online without the vanity.
- One thank-you (and one goodbye) per person per 6 hours, however often they edit their status.
- Every 15 minutes a quiet sweep fixes roles for everyone online (catches changes made while bounty was
  restarting). It never posts anything.
- `vanity off` pauses it without taking anyone's role; `vanity reset` forgets the settings but keeps the role.

## Slash list

Still exactly 100: `/timezone` moved to `/tools time` to make room. `,timezone`, `,tz` and `,time` still work.

---

# Update notes (2026-10-31, f): new help menu

Includes everything in 10-31e below (image fix, tags, role menus), so upload this one instead of e.
Extract in `/home/container` and restart; nothing to set up. 5 new icons upload by themselves.

## ,help

Laid out like a profile card:

- **bounty's banner** across the top. In order: `BRAND_BANNER_URL` if set, else bounty's own Discord profile
  banner (set in the Developer Portal; picked up within an hour), else the website's banner, which now ships
  in `assets/banner.jpg` (a wide crop of `site/assets/banner.jpg`) and goes along with the message as a file,
  so it shows even when the website's domain is down.
- "bounty help" with a one-line description, bounty's avatar beside it.
- **Prefix**, **Commands** (every runnable command and subcommand) and **Modules**, each with a white icon.
- One dropdown: Home, every category, and **Search commands** (opens the search box).
- "Use `,help (command)` for details on a specific command" underneath.

The stat icons are part of this card's design, so the card opts out of the icon-stripping pass with
`keepIcons: true` (`dist/core/v2.js`). Category pages are unchanged. Switching from a category back to Home
puts the banner back; switching away removes the banner file from the message.

---

# Update notes (2026-10-31, e): image commands fixed, tags, role menus

Includes everything in 10-31d below. Extract in `/home/container` and restart; nothing to set up.
Migration `0030_tags_role_menus` runs by itself at boot (two new tables: `tags`, `role_menus`).
`/home/container/package.json` must still say `"start": "node launcher.mjs"`.

## Image commands work again

`,quote`, fake messages and fake profiles need `@napi-rs/canvas`, which was never installed on the host.
bounty now installs it **by itself**, in the background, the first time it is missing (version 1.1.0,
about a minute; the log says `installing @napi-rs/canvas` then `@napi-rs/canvas installed`). It uses
`npm install --no-save`, so `bounty/package-lock.json` is untouched and the launcher does not reinstall
everything. If that install fails, only the image commands stay off; the bot runs as normal and the log
says why. `CANVAS_AUTO_INSTALL=off` in `bounty/.env` turns this off.

## ,tag (new, Utility; also `/tag`)

- `,tag create <name> <text>` (Manage Messages), then anyone types `,<name>` or `,tag <name>`.
- `edit`, `rename`, `delete` (Manage Messages); `list [search]`, `info`, `raw` (anyone).
- Placeholders: `{user}` (mention, never pings), `{username}`, `{server}`, `{channel}`, `{args}` (what was typed
  after the tag name). Tags post as plain text exactly as saved, never as a card, and ping nobody.
- Names are one word (letters, numbers, `-`, `_`, up to 32), and can't be an existing bounty command.
- Up to 200 tags per server. `,name` checks a cached list of the server's tag names, so it costs no database
  query for ordinary messages.

## ,role menu (new, Aesthetic; also `/role menu`)

- `,role menu create [#channel] <title> @role @role…` posts a card with a button per role (up to 25).
- `add <menu> @role [emoji]`, `remove`, `style <menu> buttons|dropdown`, `single <menu> on|off`
  (one role at a time, for colours), `title`, `describe`, `list`, `repost [#channel]`, `delete`.
- Buttons toggle a role; a dropdown sets exactly the roles picked from that menu. Replies are hidden.
- Only roles below both bounty and the person making the menu can go in; @everyone and bot roles can't.
- Menus are numbered per bot (`#3`); `role menu list` shows them with links.

## Slash list

Still exactly 100: `/tag` took the slot of `/servers`, which is developer-only and now typed-only (`,servers`).

---

# Update notes (2026-10-31, d): webhook commands

Includes everything in 10-31c below. Nothing to set up: extract in `/home/container` and restart.
`/home/container/package.json` must still say `"start": "node launcher.mjs"`.

## ,webhook (new, Utility; `,wh` for short; also `/webhook`)

| Command | What it does |
| --- | --- |
| `webhook create [#channel] <name> [avatar link]` | makes a webhook (this channel if none given); attach a picture for its avatar |
| `webhook send <webhook> <message>` | posts through it; files attached to the command go along |
| `webhook edit <webhook> <message link> <new text>` | changes a message the webhook posted |
| `webhook avatar <webhook> <link \| @user \| reset>` | new picture (or attach one); `@user` copies that person's avatar |
| `webhook rename <webhook> <new name>` | renames it |
| `webhook move <webhook> <#channel>` | moves it to another channel |
| `webhook delete <webhook>` | deletes it |
| `webhook info <webhook>` / `webhook list [#channel]` | details / every webhook in the server |
| `webhook url <webhook>` | the URL, only privately: a hidden reply to `/webhook url`, or a DM for `,webhook url` |

- A webhook is named by its name (spaces fine, no quotes), its ID, or its URL; a unique start of the name works too.
- Everything needs **Manage Webhooks**, for the person and for bounty.
- bounty can only post through, edit messages of, and show the URL of webhooks **it made**: Discord does not
  give it the token of anyone else's. Rename, move, avatar, delete, info and list work on every webhook.
- Posts ping people, but @everyone, @here and roles only when the person running the command could ping them.
- Webhook posts go out exactly as typed (never turned into cards).
- Discord's limits are explained in words: 15 webhooks per channel, no "discord" or "clyde" in names.

## Slash list

Still exactly 100. To fit `/webhook`, `/editsnipe` moved to `/snipe edit`; `,editsnipe` and `,es` still work.

---

# Update notes (2026-10-31, c): cleaner cards, new ,fm card

Includes everything in 10-31b below. Nothing to set up: extract in `/home/container` and restart.

Keep `"start": "node launcher.mjs"` in `/home/container/package.json`. A new larpin zip puts `index.js`
back, and then bounty does not start at all (the console shows no `[bounty]` lines).

## ,fm (Last.fm now playing)

Redesigned to read like a music app card, no icons in the text:

- small line: "Last played 19 hours ago • username" (or "Now playing"), the name linking to the Last.fm profile
- the track as a link, then **artist** • *album*, with the cover on the right
- underneath: "16 plays of this album • 16 plays of this track • 19,487 scrobbles" and a button to the track
- the card's edge takes the cover's colour (none for grey covers or Last.fm's missing-cover star)

Uses two more Last.fm calls (album.getinfo, user.getinfo), cached for a minute like the rest.

## Icons only where they mean something

- Every card's text loses the bot's decorative icons: at the front of titles and headings, small print,
  bold labels ("**Wallet:** 100") and field labels. A dot icon used as a bullet becomes "•".
- Icons stay on buttons and menus, and in front of success / warning / error lines, where they carry meaning.
- Done once, in `dist/core/v2.js` (every send, reply, edit and update passes through it) using `undecorate()` in
  `dist/core/emoji.js`, so all ~300 replies change at once. Only the bot's own icons are touched; emoji people
  type (giveaway messages, tags, AI answers) are left alone.
- The automatic field-label icons in `buildEmbed` are gone.
- The music player reads like the ,fm card: "Now playing • @who • YouTube", the linked title, **artist** • length.
  Lyrics cards likewise.
- The cover-colour reader moved to `dist/core/cover.js`, shared by the player and ,fm.

---

# Update notes (2026-10-31, later): /tools, /search, navy AI

This zip includes everything in the 10-31a notes below (icons, lyrics, cover colours), so upload this one only.

## Do these once on the host

1. In the PebbleHost file manager open `bounty/.env` and make sure it has these two lines (add them if not,
   keep everything else as it is), then save:

       AI_API_KEY=<your navy key>
       AI_BASE_URL=https://api.navy/v1

2. **navy's free plan is paused for all users right now.** Checked 2026-10-31: navy answers every request from
   this key with "The Free plan is temporarily paused for all users". AI through navy starts working once the
   key has a paid plan at https://api.navy/dashboard/billing (or navy turns free access back on). Nothing in
   the bot needs changing when that happens.
   Until then the bot notices the refusal, logs it once (`ai endpoint refused the key`), leaves navy alone for
   10 minutes at a time and uses the other providers: Gemini (`GEMINI_API_KEYS`, free keys from Google AI Studio)
   and Ollama Cloud (`OLLAMA_API_KEYS`). With none of those set, `/ai ask` says every AI provider is busy.

No migration. Restart after extracting.

## AI on navy

- Default text model on navy is `gemini-2.5-flash` (the old default, `gpt-4o-mini`, does not exist on navy, so
  every answer would have failed). Set `AI_MODEL=` in `.env` to pick another.
- Pictures sent to the AI (`/ai describe`, images in a mention) now go to navy too; its default model can see.
- `/ai image` uses navy's `flux.2-klein` first (`AI_ENDPOINT_IMAGE_MODEL=` to change), then Gemini, then
  Pollinations. Pollinations' free tier is now **one picture every 45 seconds** for the whole bot; when it is
  busy the bot says so instead of "did not answer".
- `/ai models`: removed `gpt-4.1` (navy no longer has it), added Gemma 4 (31B, 26B) and Qwen (3.8, 3.6 27B).
  Premium-only navy models (GPT-6, Claude, Grok…) are still left out: they need a paid plan.

## /tools (new, Utility)

`status` (`,isup`), `screenshot` (`,ss`), `dns`, `ip`, `domain` (registrar, created, expiry via RDAP),
`shorten` (is.gd), `convert` (currencies from open.er-api.com, crypto from CoinGecko, units via mathjs),
`hash` (MD5, SHA-1, SHA-256), `encode` / `decode` (Base64, URL, hex, binary), `uuid`.

- `isup` follows redirects itself and refuses any address that resolves to a private network, so nobody can use
  it to probe the PebbleHost machine.
- `,convert` used to go to the Nerve crypto convert (needs `NERVE_API_KEY`). It now goes to `tools convert`,
  which also does crypto. The Nerve one is still `,lookup crypto convert`.

## /search (new, Lookups)

`wiki`, `anime`, `manga` (AniList), `tv` (TVmaze), `book` (Open Library), `recipe` (TheMealDB), `pokemon`
(PokéAPI), `steam`, `npm`, `pypi`, `xkcd`. Each also works typed on its own: `,anime frieren`, `,dex 6`.
Anime and manga cards take the cover's colour, Pokémon their type's colour. Mature Steam games show no store art.
Not built: a country lookup (REST Countries retired the API version that needed no key).

## External (user-installed) commands

`/tools` and `/search` are user-installable, so people who add bounty to their account can use all 22 new
commands in DMs and in servers bounty is not in.

Discord allows 100 slash commands and bounty is at exactly 100. To make room, `/dns` and `/screenshot` moved
under `/tools`, and `/badges` under `/discord badges`. Typed commands (`,dns`, `,ss`, `,badges`) work as before.
`/xuser` (X/Twitter), which had fallen off the end of the list, has its slash command back.

## Look

- Card field labels get matching icons in more places (scores, genres, release dates, platforms, hashes,
  nameservers…), and "Status" fields now show a check instead of a chart.
- `,help` home has a "New" line; the Utility and Lookups blurbs mention the new commands.

---

# Update notes (2026-10-31): natural-colour icons, lyrics, cover-coloured player

## Do these once on the host

Nothing. Upload the zip, extract it in `/home/container`, restart. No new settings, no migration.
On the first start the bot uploads its new icons by itself (149 of them, about a minute); the log says
`uploaded button icons`. Until that finishes, buttons show plain emoji for a moment.

## Icons

- Every icon is now a mix of **Font Awesome** (objects: trophies, gifts, coins, tools, food) and **Solar**
  (controls, arrows, weather), each in its **natural colour** instead of all lavender: gold trophies, crowns,
  coins and keys; red gifts, hearts and alerts; green checks and money; blue info and people; orange fire and
  tickets; purple music and games. White stays only on media controls and arrows.
- The list is `assets/icons/fontawesome.json` (`{ "src": "solar/…" | "solid/…", "color": "#hex" }` per icon,
  version `mix1`). `node scripts/icons.mjs` rebuilds the PNGs from it.
- 20 new icons for the settings panels and lyrics (chat, thread, save, trash, reset, font, ruler, brush…).
- The giveaway, quote and AI settings panels used plain emoji; they now use bounty's icons. Quote **scene**
  swatches (⚫ ⚪ 🩷…) stay as they are: their colour is the point. Channel names, reactions, the status and
  drawn images still use normal emoji, because Discord does not allow custom ones there.

## Colours on cards

- `,help`: each category page wears its icon's colour (Economy gold, Giveaways red, Moderation brown…);
  home and search are info blue.
- The music player card takes the main colour of the **song's cover** (read from a 24×24 copy, so it is quick
  and cached). Grey or black-and-white covers keep the music purple.
- `,update` card: bullhorn orange.

## Music

- **Lyrics** button on the player (second row). Anyone in the server can press it, in the call or not; the
  lyrics are shown only to them.
- `,music lyrics` (also `,lyrics`, `,ly`, `/music lyrics`): the song playing, or `,lyrics artist song` for any.
  Lyrics come from LRCLIB (lrclib.net): free, no key. YouTube titles are tidied first ("(Official Video)",
  "ft. …", "- Topic", "VEVO"), and the closest match by length wins.
- `,lyrics` used to go to the Genius lookup, which needs `NERVE_API_KEY`. That one is still there as
  `,lookup genius lyrics`.
- YouTube songs whose large thumbnail does not exist (the link 404s) now use the smaller one, so the player
  shows a picture instead of a broken one.

## Update log

`,update` now posts **#19** (2026-10-31): colours, lyrics, quote config, giveaway config, AI models. Run
`,update preview` first to see it without the ping.

---

# Update notes (2026-10-29, later): /ai models

## Do these once on the host

Add to `.env` (the key goes here and nowhere else, never into a file you share):

    AI_API_KEY=<your navy key>
    AI_BASE_URL=https://api.navy/v1

Restart the bot. Migration `0029_ai_model_prefs` runs by itself at boot (one small table).
If you pasted the key anywhere public, make a new one on navy's dashboard and update `.env`.

## /ai models

- Opens a panel with **one dropdown per company** (4 companies a page, Previous / Next) listing that
  company's models. Anyone can see it; only the person who opened it can change it.
- A **text** model (a 💬 one) is used by `/ai ask`, `summarize`, `explain`, `rewrite` and when someone mentions
  the bot. An **image** model (🖼️: flux.2-klein, nano-banana-2, p-image) is used by `/ai image`.
- Each person's choice is saved. **Reset to default** clears it. If the chosen model fails or does not exist on
  the endpoint, the bot answers with its normal AI instead, and the footer shows which model answered.
- The shared AI channel keeps the bot's default model, so one person's pick does not change it for everyone.
- Not listed: ElevenLabs voices, scribe_v2, whisper-large-v3 and omni-moderation-latest. They are not chat models.
  `gpt-4.1` (from your example) is under OpenAI.
- Image models are sent to `<AI_BASE_URL>/images/generations`. Not tested against the real service.
- The list lives in `dist/core/aimodels.js`: one line per model.

---

# Update notes (2026-10-29): quote config, giveaway config, logo watermark

## Do these once on the host

- Nothing new to install. Migration `0028_quote_giveaway_config` runs by itself at boot (new tables
  `quote_presets` and `giveaway_settings`, new columns on `giveaways` and `giveaway_entries`).
- `@napi-rs/canvas` is still required for the image commands (see below).
- Giveaway reactions use the `GuildMessageReactions` intent the bot already has. Giving the bot **Manage Messages**
  lets it take back the reaction of someone who does not meet a requirement; without it their reaction stays
  but never counts.

## Watermark

Every generated image (fake-message, convo, fake-profile and quotes) now has the small "bounty" text with
your Lucky Star logo beside it, bottom right. The logo is `assets/logo.png` (your picture, cropped to a circle).
Swap that file to change it everywhere.

## /quote

- `/quote create` makes the card (`text`, `user`, `message` link/ID, `preset`). Typed `,quote` still works
  as a reply to a message, and `,quote some words` / `,quote @user some words`.
- `/quote config` opens the customisation panel **for everyone to see** (nothing is hidden), as a Components V2
  message with a live preview picture and the menus from your screenshots:
  scene (Black (Soft), White, Rose, Silver, Warm, Muted, Haze, Gold), font (M PLUS Rounded 1c, Dela Gothic One,
  Papyrus, DotGothic16, Hachi Maru Pop, Rampart One, Reggae One, RocknRoll One, Zen Old Mincho, Yuji Syuku,
  Yusei Magic, Inconsolata and more), font size (Small / Medium / Large / Custom 12-72), text colour
  (default, set primary, set secondary, randomise), image effects (multi-select: flip, grayscale, blur,
  brightness, pixelate, curved, lyric, plain, hide name, hide @username) and Save / Rename / New / Delete.
- Only the person who opened a panel can change it; anyone else who presses something is told so (privately).
- Changes save as you make them. **Save** makes that preset the one `/quote` uses. Up to 10 presets each;
  with more than one, a preset menu appears at the top of the panel. `/quote config <name>` opens or creates one.
- Not built: GIF export, Magik and Speech Bubble effects (left out of the menu rather than shipped broken).
- Fonts: the proprietary ones have open-licence look-alikes, listed in `assets/fonts/README.md`.
  Japanese text falls back to a bundled Japanese font in the fonts that have no kana.
- Quotes and the fake commands now respect **media consent**: someone who turned it off in `/settings`
  cannot be quoted or faked (it was stored before but never checked).

## /giveaway

- `/giveaway config` opens a public panel (needs Manage Server to use) with three pages:
  - **Setup**: how people enter (button / reaction / both), the reaction emoji, how the result is announced
    (message / thread with the winners and the host / both), a channel for results, a role to ping on start,
    default winners and length, whether pressing Enter again leaves, whether winners get a DM.
  - **Requirements**: required roles, blocked roles, minimum account age, minimum time in the server,
    boosters only, and **which roles may host** besides Manage Server.
  - **Messages**: the winner message, the "nobody entered" message and the thread name, with `{winners}`
    `{prize}` `{host}` `{link}` `{count}` and a live preview.
- A giveaway copies the settings when it starts, so editing the panel never changes one that is running.
- `/giveaway react <message> [duration] [winners] [prize]`: a giveaway on a message someone already posted.
  People react to **that message** to enter; the bot adds the emoji so it can be clicked, and never edits
  the message. Typed, you can also reply to the message: `,giveaway react 1h 2 Steam key`.
  You can only do this on your own message unless you have Manage Server.
- `/giveaway button <text> ...`: the bot posts your own words with an Enter button on it.
- `/giveaway start` takes the length and winners from the config when you leave them out
  (`,giveaway start Nitro`). Typed `,giveaway start 24h 1 Nitro` is unchanged.
- Entry by reaction and by button are one list: a person is in once, and taking a reaction back only undoes
  a reaction entry. When a giveaway ends the reactions are checked against the list, so a reaction made while
  the bot was offline still counts.
- If a thread cannot be made (missing permission, the message already has one), the winners are announced
  as a message instead, so they are never silent. Rerolls go into the same thread.
- Hosts can end, reroll, cancel and edit their own giveaways; Manage Server can do it to any.
- Fixed: cancelling used to leave the card looking live.

---

# Update notes (2026-10-28)

## Do these once on the host

1. `npm install @napi-rs/canvas` — the image commands draw with it. Without it the three
   image commands answer "Image generator unavailable" and the log says why; nothing else breaks.
2. Add to `.env` (only what applies):

   | Variable | What it is |
   | --- | --- |
   | `PUBLIC_URL=https://bounty.boats` | the website |
   | `DISCORD_CLIENT_SECRET=...` | from the Developer Portal → OAuth2. Login does not work without it |
   | `API_URL=https://api.bounty.boats` | only if the website is on a different address from the bot (see below) |
   | `WEB_ORIGINS=https://www.bounty.boats` | optional: more website origins allowed to call the API |
   | `COOKIE_SAMESITE=lax\|none\|strict` | optional: picked automatically from the two addresses |

3. Developer Portal → OAuth2 → Redirects: add `<API_URL>/api/auth/callback`
   (`https://bounty.boats/api/auth/callback` if you did not set `API_URL`).
   Restart the bot. Slash commands re-register on their own; Discord can take a while to show them.

## Login with Discord

The bot already ran the OAuth login for the dashboard. It now also works when the website is
hosted somewhere else and calls the bot as an API:

- `GET <API_URL>/api/auth/login?next=/dashboard/` starts it. `next` is a path on the website, nothing else.
- Discord sends people back to `<API_URL>/api/auth/callback`; the bot sets the session cookie
  and sends them on to `PUBLIC_URL` + `next`.
- The website calls the API with `fetch(..., { credentials: 'include' })`, and sends the
  header `x-bounty: 1` on anything that is not a GET. The bot answers CORS for `PUBLIC_URL` and
  `WEB_ORIGINS` only (exact origin, with credentials, never `*`).
- `GET <API_URL>/api/auth/options` tells the website whether login is configured and where to send people.
- If the website and the API share a domain (`bounty.boats` and `api.bounty.boats`) the cookie
  is `SameSite=Lax`; on unrelated domains it is `SameSite=None; Secure`, which needs an https `API_URL`.
- The bot no longer contains or serves the website (`site/` was removed); it only answers `/api/`. Host the website separately and set `PUBLIC_URL` to it.

`api.bounty.boats` has to exist as DNS plus HTTPS pointing at the bot's `DASHBOARD_PORT`
(for example a proxy such as Cloudflare in front of the host).

## Status

`🎃 <total members> | https://bounty.boats` — members summed over every server, plain digits.
Refreshed every minute and on every server join or leave.

## /generate

- `tweet` is gone. `message` is now `fake-message` (the old `generate message …` still works as an alias).
- `fake-message`, `convo` and `fake-profile` have every option you listed. In a typed command the same
  options are flags: `,generate fake-message @cav hello --theme light --reactions "Skull:5 Fire:3" --divider`.
- `convo` uses the same engine and options as `fake-message`. `text` holds the lines separated by `|`
  (`||spoilers||` are left alone); they alternate between `user` (you, if empty) and `user2`
  (“Someone”, if empty). Image, reply, embed, reactions, highlight and `toggle` apply to the last message.
  Up to 10 lines. The older `<@a> | <@b> | line | line` typed form still works.
- `fake-profile` reads the real account: avatar, name (server nickname unless `use_username`), username,
  banner and accent colour, server tag, join date and badges. Badges are only ones the account really has
  (public flags, Nitro from an animated avatar or banner, server boost from the boost start), drawn from
  Discord's own badge art; `hide_badges` hides them. There is no option to add a badge.
- Fonts: Impact, Papyrus, Comic Sans and Times New Roman are proprietary, so `assets/fonts` carries
  look-alikes under open licences (Anton, Almendra, Comic Relief, Liberation Serif). See its README.
- Choice of `toggle`: it marks the message as “(edited)”. `added` is the Friends Since text (or `on` for
  just the Friends button); `trending` is `on` or your own tag text.
- Every image keeps the small “bounty” corner watermark.

## Replies that vanished

Slow commands (anything that took over ~2 seconds, like image generation) answered and then deleted their own
reply: the first follow-up after a defer *replaces* the “thinking…” message, and the old code then deleted that
message. `core/command.js` no longer deletes it unless the follow-up really landed as a separate message, and
the 2-second defer can no longer race with a reply that has just started.

## generate: no watermarks, card under every generator
- Watermark removed from fake-profile and quote images (fake-message never had one).
- Every /generate command now replies with a Components V2 card: large image, "generated for entertainment" line, Customize button (fake-message, convo, fake-profile).
- Fake-message renders at 3x for a bigger, sharper image. Media consent checks are unchanged.

# Update notes (2026-11-12): websecurity card restyle

Changed: `dist/modules/lookups/commands/web.js` only. No migration, no keys, no packages. Restart the bot.

`,websecurity <url>` now shows a "Web Security" card: site link with HTTP status, "N / 8 checks passed", each check with its real header value (HTTPS, Strict-Transport-Security, Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, Cookies), a Server / X-Powered-By line, an Overview dropdown, an Open site button and a delete button (owner only). The A-F grade was removed.

## Stats cards restyled to match Statbot
- `activity user` now draws a 1280x706 Statbot-style card (ranks, 1d/7d/14d messages and voice, top channel, chart) with chart / clock / refresh buttons; default lookback 14 days.
- `activity server`, messages, voice, reactions, growth and channel views use the same panel design. All drawing lives in `dist/modules/stats/commands/statcard.js`.
- Fonts bundled in `assets/fonts/stat/`.

## 2026-11-23f: owner status for the homepage

- New `dist/modules/dashboard/ownerstatus.js` and public route `GET /api/public/owner` → `{ status }` where status is
  `online`, `idle`, `dnd`, `offline` or `null` (could not be read). bounty.rest's "about hesis" card draws Discord's
  status dot from this and draws none when it is null.
- The bot keeps no presences in memory, so the route asks the gateway about that one person in the bounty server
  (opcode 8 with `presences: true`), at most once a minute. Only the status word leaves the bot.
- The person is `SITE_OWNER_ID` in `.env` if set, otherwise hesis's Discord id.

## 2026-11-23g: reviews of bounty are kept by the bot

- The website's star rating ("How is bounty working for you?") saved to the website's own database, and on the live
  site that kept failing with `404 PGRST205`. The reviews now live in the bot's database: table `site_ratings`
  (migration `0049_site_ratings`, also made on first use), one row per Discord account with its stars.
- New `dist/modules/dashboard/ratings.js` and three routes: `GET /api/public/ratings` (count, average and how many gave
  each number of stars), and, only for requests the website signed for a logged-in person, `GET /api/ratings/mine` and
  `PUT /api/ratings` with `{ "stars": 1-5 }`. The review is saved under the signed Discord ID, never one sent in the body.

## 2026-11-23h: when bounty joined its larger servers

- New public route `GET /api/public/joined` → `{ joined: { <server id>: <ms> } }` for servers of 2,000 members and up.
  The website's server reviews are put on a server by its size; when new servers of the same size joined on
  2026-11-23, the site could no longer tell which one a review belonged to and hid it. With this it can: a review
  given before that day goes only to a server bounty was already in.

## 2026-11-23i: Spotify search for the website's music player

- `searchTracks(query, limit)` in `dist/core/lookup/providers/spotify.js`, and the public route
  `GET /api/public/spotify/search?q=` → `{ tracks: [{ id, title, artist, album, cover, ms, explicit }] }`.
  bounty.rest's music player plays through Spotify's own embedded player and uses this to search the catalogue,
  because the bot holds `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`. Answers are kept for an hour; at most 90 new
  searches a minute; 503 when the keys are missing or Spotify refuses (the site's player still plays its playlist).

## 2026-11-23j: a channel's messages for "My server" on the dashboard

- New `dist/modules/dashboard/channelview.js` and the signed route `GET /api/guilds/:id/channels/:channel/messages[?before=]`:
  the 50 messages before `before` (or the newest 50), oldest first, with each author's name colour and role icon,
  attachments, embeds, Components V2 cards, replies, reactions and stickers, rebuilt from known keys.
- Who may read: on top of the dashboard's Manage Server check, the person must be able to see that channel in Discord
  itself (View Channel and Read Message History from their own roles and the channel's overrides), and so must bounty.
  There is no dev or admin way round it. Pictures are only ever handed out on Discord's own hosts (embed pictures
  through Discord's proxy), so opening the page never contacts a third party.
- One REST call per page, remembered for four seconds; the bot's own caches are not touched.

## 2026-11-23k: the settings file is found whatever the phone called it

- `dist/core/env.js` now reads any file named like `.env` in the start folder, the bot's folder or `dist/`: `.env`, `env`,
  `.env.txt`, and the copies a phone makes when it already has one (`env_3`, `env 3`, `env (3)`, `.env(1)`, `env-2.txt`…).
  Before, only the four exact names counted, so an upload that came out as `env_3` was never read.
- When there is more than one, the most recently changed wins (the one just uploaded), and the console names the
  others it left alone. `ai.env`, `keys.env` and `.env.example` are never picked up as the settings file.
- The settings file itself stays out of the repository (`.gitignore`).

## 2026-11-23l: rating bounty without a Discord login

- bounty.rest's star rating works for anyone now. Someone not logged in is a rater: a random id the website keeps in
  a cookie, stored as `w` + 19 hex characters. New route `GET|PUT /api/ratings/rater`, signed by the website as itself
  (`RATER_SIGNER`, not a real account); the website's bot proxy cannot reach it from a browser.
- Held back instead of a login: at most 3 new raters a day from one connection (the website sends a keyed hash of the
  address, never the address) and 60 new raters an hour in all. Changing a rating already given is always allowed.
  Logged-in ratings keep working as before, one per Discord account.

## 2026-11-23m: the music search card

- `,play` no longer shows a bare "Searching…" line. It puts up the same kind of card as the other music replies
  (`searchingCard` in `dist/modules/music/player-card.js`): a small "Searching" label, what was asked for as the heading,
  and "Finding the best match…" (or, for a link, "Loading a Spotify link" with the link and "Getting the tracks…"), plus
  where it will play when a 24/7 channel is set. It is replaced by the queued or now-playing card as before.
- Nothing found is a card too (`notFoundCard`), with what to try next. If the search fails outright, the searching card
  is removed so it never stays up, and the error is shown as usual.

## 2026-11-23n: the website is told where bounty is every ten minutes

- `dist/modules/dashboard/sitelink.js` links every ten minutes (it was thirty) and tries again after two when the
  website could not reach bounty or could not keep the address, so a dashboard that says "settings link is offline"
  after a move or a restart comes back within minutes.
- With each link it also sends a few plain facts about itself (the port it listens on, the port the host gave it, its
  public IP, how long it has been up). The website only writes them into its private fault notes, so a failed link
  can be worked out without anyone reading the console. Nothing secret is sent and nothing acts on them.

## 2026-11-23o: the website finds bounty even through Cloudflare's check

- bounty.rest sits behind Cloudflare's bot challenge, which answers a script from a server with a "Just a moment…"
  page, so bounty's POST to `/api/public/bot-link` never reached the website and the dashboard never learned where
  bounty is. New `dist/modules/dashboard/sitestore.js` writes the same offer (the addresses to try, the port, the
  host's port, the IP) straight into the website's store, which the website reads and tries whenever it can't reach
  bounty. Signed with a proof made from `DASHBOARD_SHARED_SECRET`; the secret itself is never sent.
- The dashboard API leaves a note there when it starts listening (its port and where the number came from) or fails
  to open its port, so an "offline" dashboard can be worked out without reading the console.

## 2026-11-23p: long invite codes

- Joins through an invite code longer than 32 characters failed to record ("value too long for type character
  varying(32)"), so the inviter got no credit. Seen in the Wispbyte console at 20:51 with a 36-character code.
  `drizzle/0050_long_invite_codes.sql` widens `invite_codes.code` and `invite_attribution.code` to 100; it runs by
  itself at the next start.

## 2026-11-23q: Spotify search gives each song's ISRC

- `searchTracks` (the website's music search, `/api/public/spotify/search`) adds `isrc` to every track. The website's
  player is its own now and plays 30-second previews; Spotify stopped giving previews to apps, so the website finds the
  same recording's preview by its ISRC.

## 2026-11-23r: every command run against a real database

Every prefix command (2,120, each with eight kinds of argument, forwards and backwards) and every slash route
(2,063), in a server, in DMs and as a user app elsewhere, was run against a real Postgres built from the
migrations (before, the sweeps used an in-memory stand-in that accepted anything). What that found, all fixed:

- **Economy never worked outside a server.** In DMs, or as a user app where bounty isn't a member, the balance is
  kept under `dm-<user id>`, which did not fit its 20-character column and was tied to the guilds table.
  `drizzle/0051_economy_outside_servers.sql` drops the tie and widens the column.
- `,counting alternate|reset|disable` and `,honeypot action|age|logs` before the feature was set up failed as
  "Something broke". They now say to set it up first.
- `,sticky embed|plain|title|color` in a channel with no sticky made an empty one, which Discord refuses to post,
  and bounty then retried after every message there. They now say there is no sticky; an empty one is never posted.
- `,<platform> ping <handle>` with no role failed as "Something broke"; it now asks for a role or `none`.
- A huge number for a case, role menu or suggestion (`,case 999999999999`) failed as "Something broke". Those three
  check the number, and any other command that hits it now answers "Number too large".
- `core/errors.js` reads the database's error code from inside drizzle's wrapper; before, none of its database
  messages could ever match.

Left alone (the test world's gaps, not bugs): music and VoiceMaster need a real voice connection, webhooks a real
webhook, `vanity sync` real presences.

## 2026-11-23s: the generators checked picture by picture, the profile's buttons matched to iOS

No migration, no keys, no packages. Changed: `core/canvaskit.js`, `core/fakeprofilenew.js`, `core/fakevc.js`, `core/options.js`, `modules/fun/fakegen.js`, `modules/fun/commands/generate.js`.

Every documented `generate` example (92) was drawn with the real canvas and looked at; hesis then sent ten iOS screenshots of a real profile (the three button rows, the friend tick, the "..." menu and what it opens).

**Mobile profile, measured from those screenshots (390 pt wide, 3x):**
- Add Friend is the brand-coloured button (`#5b65e9`, white label); it was drawn grey. Message, Call and the two square buttons are `#222126` with a faint lighter rim. Corners 9 pt, label 14.5 medium, icons about 14 pt.
- New state: `--pending` (also `--pending-request`, `--requested`) draws **Pending Request** with the clock on the figure, as a sent request looks. Typed only: the slash form is at Discord's 25 options and that Customize row already holds five buttons.
- The sheet is `#121214` on the regular dark theme (it was `#1a1a1e`); the open tab is light blurple over a blurple line on a plain sheet, and keeps the theme's text colour on a coloured profile.
- The squares over a banner are 55% black (were 45%), with a smaller tick glyph and smaller dots.

**One add-friend glyph everywhere** (`drawPersonGlyph` in `core/canvaskit.js`): head over shoulders with the + in its own cut-out at the lower right, as Discord draws it. `extra` is `plus`, `check` (friends) or `clock` (pending). The old drawings put the + beside the figure, hanging under it (mobile, popout, full profile) or running into the shoulder (the invite button on `fake-vc --view mobile`). The full profile's Add Friend / Friends button now centres icon and label as one group.

**Other glitches found in the pictures:**
- On a profile gradient the avatar's ring was one flat colour, which showed as a disc on the slanted gradient, and the status badge's ring was sampled from the wrong place. The ring is now the gradient itself repainted in a circle; the badge takes the colour really behind it.
- Full profile: the empty Activity text was left-aligned inside a centred block. Each line is centred now.
- `fake-vc`: the deafened headphones lost their left ear cup to the slash and kept a stray corner. The cups start a little higher and the gap is narrower, so a clean stub stays.
- YouTube channel: counts read "1.2m subscribers"; YouTube writes "1.2M".

**Typed options (`core/options.js`), all found from the documented examples:**
- A whole text in quotes kept its quotes in the picture (`yt "I built a house"`, `fake-discord-apply "Why join?: ..."`, the Telegram and TikTok lists, where the stray quote also broke the first `#` pill and the last `(flag)`). One quoted piece is now the text without its quotes; quotes inside a longer text stay.
- `\n` inside quotes lost its backslash ("Mouth Music MannBusiness"). Only `\"`, `\'` and `\\` are escapes now, so `\n` reaches the generators, which read it as a line break. The Discord profile's About Me takes `\n` as well.
- `<text> [user]`: a mention after the text was drawn as `<@id>` (`fake-imposter idk @cav`, `yt cool video @cav`). A real mention at the very end is now the user; one in the middle stays text, and a bare number never counts.
- A `--word` that is not an option used to be swallowed by the option before it: `--layout popout --friend yes` gave `layout` the value "popout --friend yes" and fell back to the mobile layout without a word. An unknown `--word` now ends the value before it everywhere, and the generators answer with the closest real name ("`--friend` is not an option of this generator. Did you mean ...").
- The `roblox-switcher` example used `david.baszucki`, which the command itself refuses (no dots in Roblox usernames). It uses `builderman`.

Checked: all 92 examples again (the only failures are the stand-ins': a made-up user ID, a dead invite, the premium extra, the fake server's permissions); the three button rows side by side with the screenshots at the same scale; light, AMOLED and both kinds of gradient; 277 fuzz runs over the generators and 176 over `quote`, `poll` and `giveaway` with no new crash.

Not built: the screens the buttons open (the "..." menu, Remove Friend, Ignore, Report User Profile, Apps, Invite to Servers). The screenshots are in hand for them.

## 2026-11-23t: what the mobile profile's buttons open (six new screens)

No migration, no keys, no packages. New: `core/fakeprofilesheets.js`. Changed: `core/fakeprofilenew.js` (dispatch, `minHeight`), `modules/fun/fakegen.js` (options, data), `modules/fun/commands/generate.js` (usage, examples).

hesis sent iOS screenshots of everything the mobile profile's buttons open and asked for them as generators. `generate fake-profile @user --screen <name>` (also `--open`, `--sheet`) draws one, for the same person and theme as the profile:

- `menu`: the "..." menu over the dimmed profile (View Main Profile when run in a server, Invite to Server, Copy Username, Copy User ID, Apps, then Ignore, Block and Report User Profile in red).
- `remove`: the Remove Friend dialog over the blurred profile (what the friend tick opens). Use it with `--added on` so the profile behind is a friend's.
- `ignore`: the "Ignore <name>?" sheet.
- `report`: the first page of Report User Profile.
- `apps`: the Apps sheet. It lists bounty by default; `--apps "@bot | name"` lists other bots (a mentioned bot shows its real name and picture, a typed name gets a letter).
- `invite`: Invite to Servers. By default it lists the servers the person running the command owns that bounty is in, with their real icons and member counts (this server under "Your servers" if they own none); `--servers "Hioi:2 | DevAudit:3"` types the list.

The screen name is forgiving (`remove-friend`, `...`, `Report User Profile`); anything else is an error that lists the six. Typed only: the slash form is at Discord's 25 options and that Customize page has no row left.

Measured from the screenshots at 390 pt wide (positions, sizes, colours, corner radii). Text sizes are the ones that give Inter the widths Discord's own font has there, a step lighter where Inter's weight looked heavier. The profile behind the menu and the dialog is the real mobile layout, drawn at least as tall as the phone shows the sheet (741 pt), then dimmed 80% (menu) or blurred and dimmed 82% (dialog). Light theme has its own palette; it was not measured from a screenshot.

Checked: each screen side by side with its screenshot at the same scale, the light theme, the default lists, a long name in the dialog, and the generator fuzz run.

## 2026-11-23u: the Spotify-style music player

Migration `0052_music_player` (runs by itself at start): `guilds.music_player` (jsonb) and a new `music_likes` table. No keys, no packages. New: `modules/music/spotify-card.js`, `browse.js`, `liked.js`, `player-panel.js`, `player-style.js`, and 24 icons `assets/icons/sp_*.png` (uploaded at start like the others). Changed: `modules/music/commands/music.js`, `player-card.js`, `core/emoji.js` (stand-ins for the new icons), `db/schema.js`.

hesis sent screenshots of Spotify (the track list, Liked Songs, the control row, the mini player, the search bar) and asked for the now-playing card to look like being in the app, with a config to customise it, using Discord's own components rather than a drawn picture where possible. That is now the default card in every server:

- **The card**: "PLAYING FROM SEARCH / PLAYLIST / Liked Songs" with the ⋯ button, the real album cover large (from Apple's catalogue, so a YouTube upload gets its album art and its proper title and artist, with the explicit mark), the title, `0:42 ━━━━●──── -2:51`, and the app's control row in Spotify's icons: shuffle (green with the dot when on), previous, the white play/pause disc, next, sleep timer; then repeat (off, all, this song), lyrics, queue, volume. Next in queue underneath. No picture is drawn and nothing is uploaded with it.
- **⋯ menu** (for whoever pressed it): add to / remove from Liked Songs, lyrics, open on YouTube or wherever it came from, volume, queue, stop, and the sleep timer list.
- **Liked Songs**: the + beside the title saves the song for the person who pressed it (500 at most). `music liked` shows the playlist with the purple heart tile, Play, Shuffle, five songs a page and a list to play one.
- **Search**: `music search [words]` (or `play` with nothing after it) is the app's search page: a "What do you want to listen to?" button that opens a box, the top result with Play, Add to queue and Like, the songs under it with their covers, and a list to pick from.
- **Sleep timer**: the timer button or `music sleep 5|10|15|30|45|60|<minutes>|end|off`. The card says how long is left; "end" stops when the song finishes.
- **`music player`** (Manage Server to change, anyone can look): style (Spotify or the old drawn card), cover (large, at the side like the mini player, or none), colour (from the album, Spotify green, the server's colour, none, or your own hex), and toggles for the progress line, "requested by", the header, how many songs show under "next in queue" (0 to 5) and the buttons (two rows, one row, none). A live preview of the card sits under it, with the song playing or three sample songs. Changes save at once and reach the card that is playing.

Checked: 7,560 card variants (every setting, paused, shuffled, looping, sleep timer, empty queue, a live stream, a song with no picture, a 1-hour song with markdown in its name, the ended and preview forms) and the search, Liked Songs, menu, queue, sleep and panel screens, through bounty's payload checks and again through the real discord.js 14.28 builders, with and without the icons uploaded: no refusals, at most 40 components, no repeated custom id. The engine ran against a fake audio node: play, queue, every button and the ⋯ menu, previous, skip, shuffle on and back off (the order comes back), repeat's three states, volume, the sleep timer stopping at the end of a song, search and its modal from a message and from a slash command, Liked Songs saved in Postgres (like, unlike, pages, newest first), play/shuffle all, and every panel change saved and reset.

## 2026-11-24: music keeps going when an audio server stops answering

Changed: `modules/music/commands/music.js` only. No migration, no keys.

hesis: "Music isn't working rn… just crashing or saying this didn't work". The log had `play` and `music skip` failing with `AbortError: This operation was aborted`: the public Lavalink node his server's music sat on still had its connection open but stopped answering requests, so every request to it waited 12 s (`restTimeout`) and failed, and the error reached people as "this didn't work, it has been logged". Card buttons also answered Discord after that wait, past its 3 s limit.

- **Moves to another node.** Every request to the player (play, replay, skip, previous, pause, volume, stop) goes through `withPlayer`. When the node does not answer (timeout, connection refused, 5xx, lost session), `moveOff` moves the player to another node without leaving the voice channel, at the same spot in the song, and tries the request once more there. The silent node is kept off for ten minutes. With no node left, the music stops with "The music server stopped answering…" instead of an error.
- **Late messages from the old node are ignored** (`guardLateMessages`): Shoukaku hands every node's "track ended" to the server's player whichever node sent it, so a node waking up late could have skipped a song on the new one.
- **Leaving voice no longer waits for the node** (`leave`): Shoukaku's own leave waited 12 s for a silent node and then removed whatever player the server had by then, including a new one if someone had played again, whose songs then never moved on.
- **Search skips a silent node**: the node the session plays on is not asked first once it is being avoided, and a node that does not answer is not asked again for the next search words.
- **Card buttons answer Discord first** (pause, resume, volume, skip, previous), then talk to the node, and say why privately when it fails.

Checked with the real Shoukaku player on fake nodes whose requests hang (`/tmp/realfz/failover.mjs`, 25 checks): skip on a silent node moves the music and plays the next song, a late "ended" from the old node changes nothing, pause and volume work after the move, play searches past the silent node, with every node silent the music stops with the plain message and leaves voice at once, a new node takes the next play, and the new player stays the one events reach. The Spotify-player test (`sp.mjs`) still passes.

## 2026-11-24b: a smaller now-playing card, a new progress bar, no coloured edges

Changed: `modules/music/spotify-card.js` (compactCard, progressBar), `player-card.js`, `player-style.js`, `player-panel.js`, `browse.js`, `commands/music.js`, `core/emoji.js`. New icons: `assets/icons/sp_bar0-4.png`. No migration.

hesis, with a phone screenshot of the big-cover card: "Make the embed way smaller, use the embed from before actually just with the new features. And a better progress bar", then "Make all of them cv2", "No color on the side I mean of the embed".

- **The default card is the compact one.** The drawn picture from before (1200×360: the blurred cover behind the cover, title, artist, source, length), then the progress bar, one quiet line (time, who asked, volume, sleep timer), Spotify's controls in two rows (shuffle, previous, play/pause, next, repeat; like, lyrics, queue, sleep timer, ⋯) and the next song in one line. About a third of the big card's height on a phone. Volume and stop live in the ⋯ menu. With the picture off or not drawn, the cover sits at the side instead.
- **The big-cover card is still there** as "Big cover" in `music player`. Styles are now Compact (default) and Big cover; the cover choice is Picture / Small cover / No cover.
- **Progress bar:** ten rounded segments in Spotify green and grey, drawn as icons (`sp_bar0` empty … `sp_bar4` full), filling in 40 steps, with `1:23 / 3:41` under it. Both cards use it. Until the icons upload, the text bar stands in.
- **No coloured edge anywhere in music.** The default colour is now "No colour" (servers can still pick one in `music player`); Liked Songs lost its purple edge; every music reply (`music skip`, `sleep`, `home`, `status`, the empty queue…) is a plain Components V2 card that ignores the server's embed colour; `music queue` and the queue button always show the queue screen; `play` with nothing after it always opens the search page.
- The queued card and the drawn picture use the catalogue's title and artist (not "… (Official Video)").

Checked: 17,280 card variants (both styles, every setting, with and without the drawn picture) through bounty's payload checks and 8,667 through the real discord.js 14.28 builders with and without icons, no refusals; the engine test (`sp.mjs`) and the failover test pass; the compact card was rendered at phone and desktop width to look at.

## Server Boosts on the dashboard knows the extra perks (2026-12-03)

`boostersOf` in `modules/dashboard/channelview.js` (GET `guilds/:id/boosters`) also sends `features`: the server's Discord features that the Server Boosts screen shows, kept to GUILD_TAGS, GUILD_TAGS_BADGE_PACK, ENHANCED_ROLE_COLORS, VANITY_URL, BANNER, ANIMATED_BANNER, ANIMATED_ICON, ROLE_ICONS. The site's "Additional Perks" (Server Tag, Server Tag Badge Packs, Enhanced Role Styles) read "Enabled" from it. Nothing else changed.

## Cinema: watch YouTube together (2026-12-03, update 107)

hesis: "/cinema start makes an embed where people can join and leave … two boxes, the video and the joining … an emoji of their pfp for everyone who joins … only the creator can pause, make it smooth".

- `modules/cinema/commands/cinema.js`: `cinema start <link or words>` (a search shows a picker of up to 8 videos), `play`, `pause`, `resume`, `seek <time|+n|-n>`, `end`, `link`. One cinema per channel. Its buttons: Join, Leave, Host link (the host's private link with controls), and the host's back 10 s / pause-play / forward 30 s / End (End also for Manage Server).
- `modules/cinema/engine.js`: the room (pos at time `at`, playing, version `v`) kept in Redis for 12 hours and picked up after a restart; the message is two Components V2 boxes (the video's picture, title, time and bar with Watch; then everyone who joined as round avatar emoji in a heading, names under them, and the buttons), edited on every change and every 30 s while playing. Avatar emoji are application emoji named `cin<id><4 of avatar hash>` (no underscore, so the icon loader ignores them), made once per picture, at most 400 kept.
- `modules/cinema/api.js`, hooked at the top of `dashboard/server.js` (before the general limit, because every viewer comes through the website's one server): GET `/api/public/cinema/<id>?v=&wait=&host=` long-polls the room; POST `/api/public/cinema/<id>/control` takes the host token. The website plays it at bounty.rest/cinema/<id>.
- `modules/cinema/youtube.js`: YouTube Data API (YOUTUBE_API_KEY; searches cached six hours, 100 units each) with the results page and oEmbed as the fallback. Non-embeddable, age-restricted and upcoming videos are refused with the reason; Netflix and other paid links get an explanation.
- `core/slash.js`: `cinema` is a top-level command; `servericon` moved under `/server icon` to make room (still 100).

## Biolink lookups read guns.lol's page data (2026-12-03, update 108, quiet)

hesis: "Biolink commands don't work, make them look as shown. They aren't scraping from websites" (screenshots of heist's `/bio gunslol`).

- `modules/lookups/commands/biolink.js` `parseProfile`: understands guns.lol's Next.js data (`props.pageProps.data` with `config`): `alias`, `account_created`, `page_views`, `user_badges`, `custom_badges`, `discord_id`, `config.url` (background), `config.avatar`, `config.audio` (every track), `socials` as a name→address object (shown as connections), `premium.font`, `cursor_effects`, `second_tab` (an object becomes a link), `custom_cursor`, and colours/gradients under snake_case names (`page_color`, `gradient_1`…). Colours are only shown when they are real hex.
- Every song is a "~ (audio N)" link button (the first still goes out as a file Discord plays). The Customization / Discord toggles are Primary (blurple) while closed and grey once open.
- `SITE_APIS`: a site's own lookup API is tried first when its key is in .env. haunt.gg (`HAUNT_API_KEY`, from haunt.gg's dashboard with the lookup:user permission, which haunt's staff grant) answers bounty's server with 403 otherwise. Without the key the card says haunt.gg blocks bounty's server and links the page.
- Not tested against the live sites (they can't be reached from where this was written); tested with a guns.lol-shaped page and a stand-in haunt.gg API answer.

## Roblox verification, like RoWifi and Bloxlink (2026-12-04, update 109)

hesis: "We want a RoWifi type thing", with recordings of RoWifi's commands, its dashboard and its Roblox sign-in. He picked "Roblox sign-in + backup", and the core first.

- **Migration 0066** (`drizzle/0066_roblox_verification.sql`, runs on start): `roblox_links` (a Discord user's linked Roblox accounts: up to 10, one default, how each was linked), `roblox_server_links` (a different account for one server), `roblox_settings` (per server: verified and unverified role, nickname format, auto update, bypass roles, binds as JSON). Schema in `db/schema.js`.
- `modules/roverify/roblox.js`: Roblox's public APIs (users, groups and ranks, group info, headshots), cached in Redis.
- `modules/roverify/links.js`: link, default, per-server account, unlink; the code backup (`startCode`: five words kept 20 minutes, `checkCode` reads the Roblox About fresh).
- `modules/roverify/update.js`: `planUpdate` works out the nickname and the roles to add and remove (only roles a bind, or the verified/unverified role, hands out; roles above bounty are reported, not tried; bypass roles and the owner are left alone), `applyUpdate` does it. Binds: `{ id, type: rank|group|guest, groupId, min, max, roles, prefix, priority, nickname }`, 60 at most; the highest-priority matching bind decides the nickname and prefix. Nickname variables: {roblox-username} {display-name} {smart-name} {roblox-id} {discord-name} {discord-display} {prefix} {rank-name} {group-name}; a prefix goes in front in brackets unless the format places {prefix}; 32 characters at most.
- `modules/roverify/commands/roverify.js`: `verify` (Link Account button to bounty.rest/verify/<guild>, or "Use a code instead"), `update [member]` (others need Manage Roles), `account view|default|server|unlink`, `binds view|rank|group|guest|remove|verified|unverified|nickname|bypass|autoupdate|debug` (Manage Server; debug for anyone). `registerRoVerify` adds the button/modal handlers and the update on join.
- `modules/roverify/api.js` + `dashboard/server.js`: `/api/roblox/me|link|code|code/check|default|server|unlink` for the site's verify page (site-signed only; `link` is what the site calls after Roblox's sign-in, and runs an update in that server), `MODULES.roblox` for the simple settings, and guild routes `roblox/binds` (GET, PUT the whole list, checked) and `roblox/group?id=`.
- `core/slash.js`: still 100. `verify` and `update` are top-level; `account` and `binds` are under `/roblox`; `changelog` moved to `/info changelog` and `websecurity` to `/tools websecurity` to make room.
- Renames: the developer command that posts an update is `updatelog` (aliases postupdate, publishupdate; it was `update`), and the join gate's `verify` alias went to Roblox (`verification` keeps `verifygate` and `gate`).
- The Roblox sign-in needs a Roblox OAuth app: its ID and secret are the website's secrets ROBLOX_CLIENT_ID and ROBLOX_CLIENT_SECRET (hesis enters them). Without them the code backup still works.
- Tested offline with a stand-in server (adds, removes, a role above bounty, the nickname `[OF-9] jearpabr8`); not yet tried in Discord.
- Later: asset, gamepass and badge binds, custom binds, deny lists, update-all, setrank (needs the group's Open Cloud key), XP, events, analytics, backups.

## Roblox verification: item, badge and custom binds, deny lists, update-all (2026-12-04, update 110)

hesis: "continue" (the next part of the RoWifi-style verification).

- **Migration 0067**: `roblox_settings` gains `denylists` (jsonb), `deny_action` (none, kick, ban) and `log_channel_id`.
- `modules/roverify/roblox.js`: `ownsItem(robloxId, 'Asset'|'GamePass', id)` (true, false, or null when Roblox hides it: a private inventory; Roblox's inventory web API hides assets in private inventories since January 2026), `badgesOwned(robloxId, ids)` (badges are public), `itemInfo(kind, id)` (a name for showing a bind; a bind is kept without one).
- `modules/roverify/custom.js` (new): the condition language for custom binds and custom deny-list entries. A tokenizer and a small parser build a tree that is worked out against facts bounty already looked up; nothing is ever run as code. IsInGroup, GetRank, HasRank (exact or a range), HasAsset, HasGamepass, HasBadge, HasRole, IsUser, AccountAge, and/or/not, brackets, comparisons; 400 characters and 25 checks at most. Errors are sentences (ConditionError).
- `modules/roverify/update.js`: bind types `asset`, `pass`, `badge` (`targetId`) and `custom` (`code`); everything a server's binds and deny list need is looked up once per update (`factsFor`). A deny-list hit means no roles but the unverified role, no nickname change, and `punish` (kick or ban, never the owner or a bypass member) when the server set an action. Items hidden by a private inventory are listed in the checks and the result card. `logTo(guild, line)` posts to the log channel.
- `modules/roverify/massupdate.js` (new): `startUpdateAll(guild, { roleId, by, onProgress })`: every member (or everyone with a role), one at a time, 0.9 s after each change, 30 s and one retry when Roblox is busy; one run per server, three an hour (`bounty:rv:updall:<guild>`); `stopUpdateAll`. `links.js` `accountsForMany` finds everyone's account in two queries per 500 people.
- Commands: `binds asset|pass|badge|custom|prefix|priority|logs`, `denylist view|user|group|custom|remove|action` (Manage Server; kick and ban also need that permission), `updateall [role]` (progress card, Stop button for Manage Server). Slash: `/roblox denylist …` and `/roblox updateall` (still 100 top-level; /roblox has 23 options, its binds group 19).
- `dashboard/server.js`: binds PUT checks every kind (conditions included), GET adds `items`; `roblox/denylist` GET/PUT (a user may be given by username), `roblox/updateall` GET/POST/DELETE; MODULES.roblox gains bypassRoleIds, denyAction and logChannelId.
- Tested offline with stand-in Roblox answers: rank, item (owned, and hidden by a private inventory), gamepass, badge and custom binds; deny by user, group and condition with a kick; the unlinked path. Not tried in Discord yet. Item and gamepass ownership endpoints could not be reached from where this was written.
- `links.js`: a link code is also kept in the bot's own memory, so the code way in still works while Redis is out of reach (on 2026-12-04 the Upstash Redis had used its 500,000-request allowance and the bot was running on its in-process cache; `redis.set` then threw and "Use a code instead" failed).

## Updates without taking the bot offline (2026-12-04)

hesis: "Can u do updates without making the bot offline". Wispbyte's GitHub deploy restarts the whole server for every push (and on 2026-12-04 that restart hung for about 13 minutes, twice).

- `updater.js` (the supervisor index.js hands over to) now swaps versions instead of restarting: a second copy starts on the new files while the old one keeps answering, loads every module and runs the migrations, and waits; then the old copy is stopped and the new one logs in. The gap is the old copy closing plus one Discord login (a few seconds). Music playing at the time stops, as with any restart.
- Safety: if the new copy can't load, the old one keeps running and the old files are put back; if it stops within two minutes of taking over, the old files are put back and the old version started again.
- New source for a folder that isn't a git clone (Wispbyte's GitHub deploy uploads files without .git): GitHub's API with `BOUNTY_GITHUB_TOKEN` in .env (a fine-grained token with only Contents: read on h3sis/bountybot; hesis makes it and enters it himself). `BOUNTY_REPO` and `BOUNTY_BRANCH` change the repository and branch. It downloads the commit's tarball, writes only the files that changed (never .env, node_modules, .runtime, .wispbyte, .git), removes files the last applied version had and this one doesn't (`.bounty-release.json`), and runs npm install when package.json changed. `[skip deploy]` / `[skip update]` in a commit message skips it. Git clones work as before (fetch and fast-forward), with the same swap.
- `dist/index.js`: `waitForTurn()` after the modules are loaded (BOUNTY_STANDBY=1 copies say "standby" and wait for "go" before attaching anything, starting timers or logging in); a copy told "handover" skips the "Restarting" post.
- For this to be used, Wispbyte's GitHub deploy for the server should be set to deploy only on demand (otherwise every push still restarts the server), and the server restarted once so the new updater.js runs.
- Tested with a stand-in bot and a stand-in GitHub: a good version swaps in (old copy closed in 0.3 s, then the new one took over); a version that crashes while loading leaves the old one running and its files back as they were.

## Help's QR code is sticker-sized (2026-12-04)

hesis: "Make the image of our QR code a sticker not a full on massive image… big enough to scan". Plain `help` now attaches assets/brand/support-qr-sticker.png: 174 px with a rounded white edge and see-through corners (6 px per square of the code), so Discord shows it small. It still scans (checked with OpenCV: discord.gg/bountys). The full-size support-qr.png stays for the website.

## bounty is now rival (2026-12-04, update 111, version 6.0.0)

hesis: "We're renaming bounty to rival", with a new profile picture (a silhouette lit in teal) and "No banner yet". He was told a Discord bot called rival already exists (top.gg, discord.gg/rocks) and chose to go ahead; the website stays on bounty.rest for now.

- **Words people see** say rival: 704 strings in 148 files under dist/ were changed by a script that reads each file's tokens and only touches text inside strings and template literals (never identifiers, object keys, regexes or comments). Left alone on purpose, because they are keys and not words: Redis keys and button IDs (`bounty:…`), the `x-bounty-*` headers, the BYOK salt (`bounty-byok-v1`), the cinema secret's last fallback, the stats layout id `'bounty'`, file names (`bounty-…png`), `.env` names (`BOUNTY_…`), the repository name, bounty.rest and discord.gg/bountys. `index.js` and `updater.js` at the top level were not touched.
- **Not the bot's name:** the economy's bounty (the price on someone's head: `wanted`, "Bounty posted", "Someone put a bounty on you") keeps its word; the script had renamed four of those lines and they were put back by hand. `bounty` stays in the word game's list.
- **Still answers to the old name where it has to:** the name-colour role is made as "rival colour" but one called "bounty colour" is still found (`COLOUR_ROLE_NAMES` in botprofile.js); AI character names may not contain bounty or rival; `bounty` and `rival` both pick the bot as an opponent in the arcade; a site's robots.txt rule for either name is honoured.
- **Profile on start** (index.js, one request after another): `core/profilename.js` (new) sets the username to rival when it is something else (`BOT_USERNAME` in .env overrides it; `off` leaves it alone), then the picture from `assets/brand/profile-avatar.png` (now the new picture) and the banner from `assets/brand/profile-banner.jpg`. There is no real banner yet, so the banner files (`profile-banner.jpg`, `assets/banner.jpg`, `banner-thin.jpg`, `botinfo-banner.png`) are a plain dark-teal wash in the picture's colours until he sends one. Discord allows only a few profile changes an hour; a refused one is tried again on the next start.
- **Pictures in messages:** the cat on the VoiceMaster panel, the help menu and `/bot info` (`cat-santa.png`, `cat-wave.png`, `botinfo-pfp.png`) is the new picture cut round, under the same file names. The support QR code (`support-qr.png` and the sticker-sized one) has the new picture in its middle and still scans (checked: discord.gg/bountys). `bounty-strip.png` (the "bounty.rest" strip on sheets) is unchanged: the address is still true. `bounty-premium.png` is unchanged (Premium is off).
- The application's name in Discord's Developer Portal (what shows on the invite screen) is hesis's to change; the bot cannot.
- Checked: every changed file passes `node --check` and imports (casino.js's known circular import aside), all 178 command files load, the slash list is still 100. Not tried in Discord.

- 2026-12-04: the support server link is discord.gg/rivalbot (was discord.gg/bountys): status line, help QR code (new picture, checked it scans), members-only gate invite code, shop and generator examples, update 111.

- 2026-12-05: the website recap (bounty.rest "rival Recap"). New `dist/modules/dashboard/story.js`: `GET /api/public/story` (when rival was made, servers by the day it joined, people and commands all time, busiest day, five most-used commands, voice time; totals only) and `GET /api/story` (one person's own numbers; only for a request the website signed for them). Migration 0068 adds an index by person to activity_messages, activity_voice and level_users. Update 112 (quiet).

- 2026-12-05 (later): the recap counts who has opened it. New table recap_opens (migration 0069), one row per person (Discord ID, or a browser's random id without a login). `POST /api/story/open` counts one; `GET /api/public/story` carries `opened: { count, since }`. New browsers are held to 25 a day from one connection and 4,000 an hour in all; past that an open is not counted.
