/**
 * bounty's update history: `/info changelog` (typed, `,changelog`) shows it (newest first, with Older/Newer and a
 * picker), and `,updatelog` posts the newest one as an announcement (it was `,update` until update 109, when
 * `update` became Roblox verification's).
 *
 * Add a release by putting a new entry at the TOP of UPDATES: bump `number` and `version` (the same
 * numbering as bounty.rest/changelog), `tags` (New, Improvement, Fix), set `date`, a short
 * `title` (drawn on the header picture, keep it under ~40 characters), a one-line `headline`, and
 * `sections`. Each item is one feature; an item can be a string, or { text, how } where `how` is a
 * one-line "how to use it" shown in small print underneath. `{p}` becomes the server's prefix.
 * `emoji` is any icon name from core/emoji.js.
 *
 * `quiet: true` marks a small release (a fix, a tweak, a restyle): it is in `/changelog` and on the site like any
 * other, but bounty does not post it in the updates channel (core/feeds.js). Leave it off only for big updates:
 * a new feature people would want to hear about.
 *
 * Keep one update under ~3000 characters: Discord caps a Components V2 message at 4000 characters
 * of text in total, and the card adds its own lines.
 */
export const UPDATES = [
    {
        number: 118,
        version: '6.3.0',
        tags: ['New', 'Improvement'],
        date: '2026-12-05',
        title: 'A new help, TikTok videos, colour palettes and leaderboard boards',
        headline: 'A cleaner `,help`, TikTok links that play right in Discord, `,hex` for the colours in any picture, and leaderboards kept as pictures in a channel.',
        sections: [
            {
                emoji: 'search',
                title: 'A new help',
                items: [
                    '**`,help`** now opens with our server\'s invite, then a short overview with the support server\'s QR code, the popular commands, a category menu, and **Search**, **Dashboard**, **Support** and **Ask rival**.',
                    '**`,invite`** is one line with **Add me**, **Dashboard**, **Commands** and **Support**.',
                ],
            },
            {
                emoji: 'image',
                title: 'TikTok videos and colours',
                items: [
                    '**Post a TikTok link** and rival answers with the video itself (or the photos of a slideshow), with a **View on TikTok** button. `,reposter off` turns it off for a server.',
                    '**`,hex`** shows the colours in your avatar, someone else\'s, an emoji, a sticker, a picture or a link: up to five, how much of the picture each takes, the complement, swatches, **Copy a color** and **Palette as text**.',
                ],
            },
            {
                emoji: 'trophy',
                title: 'Leaderboard boards',
                items: [
                    '**`,boards`** keeps XP, Messages, Voice, Weekly messages and Weekly voice leaderboards as pictures in a channel you pick, refreshed about every 12 minutes.',
                    '**Pick the channel and the boards** from the menus, with **Update now** and **Turn off**.',
                ],
            },
        ],
    },
    {
        number: 117,
        version: '6.2.2',
        tags: ['New'],
        date: '2026-12-05',
        quiet: true,
        title: 'Ask rival',
        headline: 'The message rival sends when it joins a server now has an **Ask rival** button: ask whether rival can do something, and how.',
        sections: [
            {
                emoji: 'search',
                title: 'Ask rival',
                items: [
                    '**Press Ask rival** on the welcome message and type what you want, like "can I give roles by Roblox rank?" or "how do I stop raids?".',
                    '**rival answers privately:** whether it can, the exact commands to use, and a button to the dashboard page where it is set up.',
                    '**Only real commands:** the answer comes from rival\'s own command list, so it never makes one up.',
                ],
            },
        ],
    },
    {
        number: 116,
        version: '6.2.1',
        tags: ['New'],
        date: '2026-12-05',
        quiet: true,
        title: 'A verify panel for Roblox verification',
        headline: 'Post a verify panel in your server: your own title, text and colour, with Link Account and Update Roles buttons.',
        sections: [
            {
                emoji: 'verify',
                title: 'The verify panel',
                items: [
                    '**`,binds panel #verify`** posts it. Members press **Link Account** to link their Roblox account on rival.cx, then **Update Roles** to get their roles. Only they see the answer.',
                    '**Make it yours** with `,binds paneltext Title | Text`, `,binds panelcolor #F0B232`, `,binds panelimage <link>` and `,binds panelhelp <link>` for a **Need help?** button. The posted panel changes as you do.',
                    '**On the dashboard** too: Roblox → Verify panel, with a preview and a Post button.',
                ],
            },
        ],
    },
    {
        number: 115,
        version: '6.2.0',
        tags: ['New'],
        date: '2026-12-05',
        title: 'ModMail',
        headline: 'Members can now DM rival to reach your staff. A private channel opens for staff, and replies go back by DM. Tickets work exactly as before.',
        sections: [
            {
                emoji: 'inbox',
                title: 'How it works',
                items: [
                    '**Run `,modmail setup @Staff`** and rival makes a ModMail category and a log channel, then turns it on.',
                    '**Members just DM rival.** If they share more than one ModMail server with rival, they pick which one first.',
                    '**A private channel opens** for your staff with who they are, how old their account is and their past conversations. Their messages, pictures and files appear there.',
                    '**Whatever staff type there is sent to them by DM.** Start a line with `//` to keep it to staff, or use `,modmail note`.',
                    '**Closing** DMs them a closing message with a transcript on rival.cx, and logs it in your log channel.',
                ],
            },
            {
                emoji: 'settings',
                title: 'Everything else',
                items: [
                    '**Anonymous replies:** `,modmail areply`, or switch it on for every reply so members see "Staff".',
                    '**Saved replies:** `,modmail snippetadd thanks Thanks for waiting!`, then `,modmail snippet thanks`.',
                    '**Close later or quietly:** `,modmail close in 2h` (cancelled if they write again) and `,modmail close silent`.',
                    '**Start one yourself** with `,modmail contact @user`, and see someone\'s past ones with `,modmail history @user`.',
                    '**Block** people for a while or for good: `,modmail block @user 7d spam`.',
                    '**Claim, subscribe, move, edit and delete** your last reply, plus account age and time-in-server limits.',
                    '**Set it all up on the dashboard** under ModMail. On slash it is `/ticket modmail`.',
                ],
            },
        ],
    },
    {
        number: 114,
        version: '6.1.2',
        tags: ['Improved'],
        date: '2026-12-05',
        quiet: true,
        title: 'A new website address: rival.cx',
        headline: 'rival\'s website is moving to rival.cx. Every link in the bot now points there.',
        sections: [
            {
                emoji: 'settings',
                title: 'rival.cx',
                items: [
                    '**The website is at rival.cx now.** bounty.rest no longer works.',
                    '**Every link rival sends** goes to rival.cx: the dashboard, commands, updates, leaderboards, stats, ticket transcripts, cinema rooms and Roblox verification.',
                    '**The status under rival\'s name** says rival.cx too.',
                ],
            },
        ],
    },
    {
        number: 113,
        version: '6.1.1',
        tags: ['Improved'],
        date: '2026-12-05',
        quiet: true,
        title: 'The dashboard\'s new look',
        headline: 'The dashboard on bounty.rest now looks like the rest of the website. Every setting is where it was.',
        sections: [
            {
                emoji: 'image',
                title: 'A new dashboard',
                items: [
                    '**The same look as the homepage:** flat dark cards, pill tabs, round buttons and the same lettering, on every settings page.',
                    '**Overview** opens on your server: its picture, its name and its counts, then its numbers, activity and what is set up.',
                    '**On a phone** there is a bar along the bottom: back, overview, search, the assistant, My server, members, and the menu.',
                    '**Your servers** is a search field, tabs, and a card for each server rival is in.',
                    '**My server** keeps its Discord layout, and your appearance theme still applies.',
                ],
            },
        ],
    },
    {
        number: 112,
        version: '6.1.0',
        tags: ['New'],
        date: '2026-12-05',
        quiet: true,
        title: 'rival Recap',
        headline: 'The story of rival so far, on bounty.rest: how old it is, how it grew, every look it has had, and your own numbers when you log in.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'The story so far',
                items: [
                    '**Recap:** a full-screen story on bounty.rest, with music, that you scroll through at your own pace. How old rival is, the servers it is in and when it joined them, its most-used commands, and every name and look it has had.',
                    '**How many people have opened it** is counted for real, one per person, from 5 December 2026, and shown at the start.',
                    '**A board at the end** with every part of it, to open any of them again.',
                    '**A note from hesis** near the end.',
                ],
            },
            {
                emoji: 'gi_stats',
                title: 'Yours, when you log in',
                items: [
                    '**Your numbers:** the commands you have run, your top five, your longest streak, the messages rival has counted for you and your time in voice. Only you can see yours.',
                    { text: '**The same numbers in Discord** are on your usage card.', how: '{p}settings usage' },
                ],
            },
        ],
    },
    {
        number: 111,
        version: '6.0.0',
        tags: ['New'],
        date: '2026-12-04',
        title: 'bounty is now rival',
        headline: 'A new name and a new picture. Every command, setting and saved thing is exactly where it was, and the website has a new look.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'A new name',
                items: [
                    'bounty is called **rival** now, with a new picture. Nothing else about the bot changed: your settings, levels, tickets and everything saved carry on as before.',
                    'The website stays at **bounty.rest** for now, and the support server has a new link: **discord.gg/rivalbot**.',
                ],
            },
            {
                emoji: 'image',
                title: 'A new website',
                items: [
                    '**A new look:** dark and simple, with a bar along the bottom on a phone: back, the five sections, and the menu.',
                    '**Updates** is one list now, newest first, with a dot on the ones you haven\'t seen yet.',
                    '**Commands** opens on the search, with every category as a coloured tile to browse.',
                ],
            },
        ],
    },
    {
        number: 110,
        version: '5.76.0',
        tags: ['New'],
        date: '2026-12-04',
        title: 'Roblox: items, deny lists, everyone',
        headline: 'Roblox verification can give roles for items, gamepasses, badges and conditions, keep people out with a deny list, and update the whole server at once.',
        sections: [
            {
                emoji: 'roblox',
                title: 'More binds',
                items: [
                    { text: '**Items, gamepasses and badges:** give roles to people who own an item or a gamepass, or have a badge. A roblox.com link works in place of the ID.', how: '{p}binds pass 1234567 @VIP' },
                    { text: '**Conditions:** a custom bind gives its roles when its condition is true: `IsInGroup`, `GetRank`, `HasRank`, `HasAsset`, `HasGamepass`, `HasBadge`, `HasRole`, `AccountAge`, with and, or and not.', how: '{p}binds custom @Officer IsInGroup(964829128) and GetRank(964829128) >= 50' },
                    { text: '**Prefix and priority:** change an existing bind\'s nickname prefix, or which bind decides the nickname when several match.', how: '{p}binds priority <code> 500' },
                ],
            },
            {
                emoji: 'hammer',
                title: 'Deny list',
                items: [
                    { text: '**Keep people out:** Roblox accounts, everyone in a group, or a condition like `AccountAge < 7` get no roles here, and can be kicked or banned when they\'re updated.', how: '{p}denylist user <username> [reason]' },
                    { text: '**Logs:** deny-list kicks and bans, and every update-all run, in a channel of your choice.', how: '{p}binds logs #verify-logs' },
                ],
            },
            {
                emoji: 'users',
                title: 'Update everyone',
                items: [
                    { text: '**Update-all:** after changing binds, update every member (or everyone with one role) one at a time, with a progress card and a Stop button. Also on the dashboard.', how: '{p}updateall [role]' },
                    { text: '**Private inventories:** when an item can\'t be seen because someone\'s Roblox inventory is private, `/update` tells them how to open it.' },
                ],
            },
        ],
    },
    {
        number: 109,
        version: '5.75.0',
        tags: ['New'],
        date: '2026-12-04',
        title: 'Roblox verification',
        headline: 'Link your Roblox account with `/verify` and get roles and a nickname from your Roblox groups and ranks, like RoWifi and Bloxlink.',
        sections: [
            {
                emoji: 'roblox',
                title: 'Roblox verification',
                items: [
                    { text: '**Link once:** `/verify` opens bounty.rest/verify, where you sign in with Roblox. No sign-in? Put a few words rival gives you in your Roblox About instead. Up to 10 accounts, with a default and a different one per server if you like.', how: '{p}verify' },
                    { text: '**Binds:** give roles for a group rank or range of ranks (with a nickname prefix like `[OF-9]`), for anyone in a group, or for anyone not in it. Plus a verified and an unverified role.', how: '{p}binds rank 964829128 200-255 @Officer OF-9' },
                    { text: '**Nicknames:** `{roblox-username}`, `{display-name}`, `{smart-name}`, `{rank-name}` and more.', how: '{p}binds nickname {smart-name}' },
                    { text: '**Updating:** `/update` gives the roles your account earns now and takes away the ones it doesn\'t. Turn on auto update and people are updated as they join. `{p}binds debug` shows what an update would do and why.', how: '{p}update' },
                    { text: '**Dashboard:** a new Roblox page with the roles, the nickname format and every bind, with each group\'s ranks picked by name.' },
                ],
            },
            {
                emoji: 'settings',
                title: 'Also',
                items: [
                    '`/account` and `/binds` are under `/roblox` (`/roblox account`, `/roblox binds`); typed they are `{p}account` and `{p}binds`.',
                    '`/changelog` is now `/info changelog` and `/websecurity` is `/tools websecurity` (typed, both are the same as before).',
                    'The join gate\'s `{p}verify` alias went to Roblox verification; the gate is still `{p}verification` (or `{p}gate`).',
                ],
            },
        ],
    },
    {
        number: 108,
        quiet: true,
        version: '5.74.1',
        tags: ['Fix', 'Improvement'],
        date: '2026-12-03',
        title: 'Biolink lookups read more',
        headline: '`bio gunslol` and the other biolink lookups read guns.lol\'s own page data again, with every song, colour and the Discord section.',
        sections: [
            {
                emoji: 'search',
                title: 'Biolinks',
                items: [
                    { text: '**guns.lol:** views, join date, uid, alias, badges, connections, the background, every song as a button, the font, layout, cursor, colours and gradient, the second tab and custom badges are read from the page\'s own data.', how: '{p}bio gunslol <name>' },
                    { text: '**Customization and Discord:** the two buttons under a profile are blurple until opened, and open their section under the card.' },
                    { text: '**haunt.gg:** haunt.gg turns rival\'s server away, so it is read through haunt.gg\'s own API once a key is set; until then the card says so and links the page.' },
                ],
            },
        ],
    },
    {
        number: 107,
        version: '5.74.0',
        tags: ['New'],
        date: '2026-12-03',
        title: 'Cinema: watch together',
        headline: '`/cinema start` opens a watch party: everyone joins, the video plays in sync on bounty.rest, and only the host controls it.',
        sections: [
            {
                emoji: 'camera',
                title: 'Cinema',
                items: [
                    { text: '**Watch together:** `{p}cinema start` with a YouTube link or some words to search. rival posts the cinema: the video on top, and under it everyone who joined as a round picture of their avatar, side by side.', how: '{p}cinema start lofi hip hop' },
                    { text: '**In sync:** **Watch** opens the cinema on bounty.rest. Everyone sees the same second, and a player that falls behind or is paused catches up by itself.' },
                    { text: '**Host controls:** only the person who started it can pause, skip 10 or 30 seconds, change the video or end it, from the message or from their host link. Anyone with Manage Server can end it too.', how: '{p}cinema seek 1:02:30' },
                    { text: '**YouTube only:** Netflix, Disney+ and the other paid services lock their films to their own apps, so they can\'t be shown in a watch party.' },
                ],
            },
            {
                emoji: 'settings',
                title: 'Also',
                items: [
                    '`/servericon` is now `/server icon` (typed, it is still `{p}servericon`).',
                ],
            },
        ],
    },
    {
        number: 106,
        quiet: true,
        version: '5.73.0',
        tags: ['New', 'Improvement'],
        date: '2026-12-03',
        title: 'My server, like Discord',
        headline: 'The dashboard\'s My server now looks and works like Discord: voice members, unread channels, channel search and Server Boosts.',
        sections: [
            {
                emoji: 'settings',
                title: 'Dashboard',
                items: [
                    { text: '**Drawn like Discord:** My server uses Discord\'s dark colours, sizes and layout, on a computer and on a phone.' },
                    { text: '**Voice and unread:** who is in each voice channel (muted, deafened, live) shows under it, and channels with new messages turn white with Discord\'s mark.' },
                    { text: '**Channel menu and search:** hold or right-click a channel to mark it read, copy its link or ID, or open it in Discord. Search looks through a channel\'s newest 200 messages, pins and threads, by Messages, Media, Pins, Threads, Links and Files.' },
                    { text: '**Server Boosts:** the Boost Goal opens Discord\'s Server Boosts screen: boosts, level, boosters, each level\'s perks, the extra perks your server has and who boosted recently.' },
                    { text: '**Server tag:** your Discord server tag shows next to your name.' },
                ],
            },
        ],
    },
    {
        number: 105,
        quiet: true,
        version: '5.72.0',
        tags: ['New'],
        date: '2026-12-03',
        title: 'Free usernames',
        headline: '`lookup 4` lists Discord usernames of that length that rival found free, newest first.',
        sections: [
            {
                emoji: 'search',
                title: 'Lookups',
                items: [
                    { text: '**Free usernames:** `{p}lookup 4` (or `/lookup usernames`) lists the 4-character names rival\'s scanner found free in the last 30 days, ten a page, with when each was found. Any length from 2 to 32.', how: '{p}lookup 4' },
                ],
            },
        ],
    },
    {
        number: 104,
        quiet: true,
        version: '5.71.1',
        tags: ['Improvement'],
        date: '2026-12-03',
        title: 'Unlimited AI',
        headline: 'rival\'s AI has no daily limits any more, and the dashboard assistant has no credits: use them as much as you like.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'AI',
                items: [
                    { text: '**No daily limits:** `/ai ask`, images and every other `/ai` command are unlimited, and so are AI characters\' replies. `/ai limits` now says Unlimited.' },
                    { text: '**Assistant without credits:** the dashboard\'s assistant no longer counts credits, has no wait and can change every setting.' },
                    { text: '**Pick the model:** the assistant has a model picker with every AI rival can use, each with its company\'s logo. Auto picks for you.' },
                ],
            },
        ],
    },
    {
        number: 103,
        version: '5.71.0',
        tags: ['New'],
        date: '2026-12-03',
        title: 'Shops, order queues and ticket buttons',
        headline: 'Run your own shop in your server with an order queue for staff, and put ticket buttons on any embed.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Shops',
                items: [
                    { text: '**Your own shop:** `{p}shop add Simple bundle | 25€ | ticket system, queue system` adds an item, and `{p}shop post #channel` posts the shop with a menu to order from.' },
                    { text: '**Order queue:** set a channel with `{p}shop queue #channel`. Every order lands there with the customer, item, quantity, payment and fastpass, and buttons for staff: noted, working on, completed and paid.' },
                    { text: '**By hand:** staff add orders with `{p}shop order @customer item --fastpass`, and `{p}shop orders` lists what is still open.' },
                ],
            },
            {
                emoji: 'settings',
                title: 'Embeds',
                items: [
                    { text: '**Ticket buttons:** in `{p}embed create`, add a button and type `ticket` instead of a link. Pressing it opens a ticket from your panel, or from a topic you name (`ticket Orders`).' },
                ],
            },
        ],
    },
    {
        number: 102,
        quiet: true,
        version: '5.70.0',
        tags: ['New', 'Improvement'],
        date: '2026-12-03',
        title: 'Swear jar and staff on the dashboard',
        headline: 'rival keeps a swear jar for every server, server owners can let staff roles into the dashboard, and help carries the support server\'s QR code.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    { text: '**Swear jar:** rival counts the swear words everyone types, without posting anything. `{p}swear leaderboard` ranks the server, with a search for anyone\'s place; `{p}swear count @someone` shows one person. Staff can turn it off with `{p}swear toggle` and empty it with `{p}swear reset`.' },
                    { text: '**Staff on the dashboard:** the server owner can let roles into rival\'s dashboard with `{p}customise dashboard add @role`. Anyone with Manage Server could already use it.' },
                ],
            },
            {
                emoji: 'settings',
                title: 'Help',
                items: [
                    { text: '`{p}help` now comes with a QR code for rival\'s support server, so you can scan it with your phone.' },
                ],
            },
        ],
    },
    {
        number: 101,
        quiet: true,
        version: '5.69.4',
        tags: ['Improvement'],
        date: '2026-12-02',
        title: 'Unlimited AI chat',
        headline: 'Chatting with rival in a server has no daily limit any more, and its answers have more room so they don\'t get cut off.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'AI chat',
                items: [
                    { text: '**No daily limit:** the AI channel, mentioning rival and replying to its answers are unlimited. `/ai ask`, images and the other `/ai` commands keep the daily allowance.' },
                    { text: '**No more silence:** a message sent straight after another one waits its turn instead of being ignored.' },
                    { text: '**Longer answers:** replies have more room, so they finish instead of stopping partway.' },
                ],
            },
        ],
    },
    {
        number: 100,
        quiet: true,
        version: '5.69.3',
        tags: ['Improvement'],
        date: '2026-12-01',
        title: 'Clearer slash names',
        headline: 'Slash commands that are split up now have proper names instead of letters, like /fun jokes and /roleplay love.',
        sections: [
            {
                emoji: 'settings',
                title: 'Slash commands',
                items: [
                    { text: '**/fun:** jokes, party, meters, fortune and names, instead of a-j, k-s and s-w.' },
                    { text: '**/rate and /roleplay:** `/rate praise` and `/rate roast`; `/roleplay love`, `fight`, `mood` and `do`. The wanted poster, trading card and award are `/generate-cards`.' },
                    { text: 'Prefix commands are the same as before: `{p}joke`, `{p}hug`, `{p}rate chad`.' },
                ],
            },
        ],
    },
    {
        number: 99,
        quiet: true,
        version: '5.69.2',
        tags: ['Improvement'],
        date: '2026-12-01',
        title: 'Short commands',
        headline: 'The short forms you type in other bots work in rival too: ,skip ,q ,np ,es ,rr ,bi ,vcl ,gstart and more.',
        sections: [
            {
                emoji: 'settings',
                title: 'Shortcuts',
                items: [
                    { text: '**Music:** `{p}skip`, `{p}q`, `{p}pause`, `{p}resume`, `{p}stop`, `{p}vol`, `{p}loop` and `{p}ly` work without typing music first.' },
                    { text: '**Everything else:** `{p}np` and `{p}wk` (Last.fm), `{p}es` and `{p}rs` (snipe), `{p}rr` (role restore), `{p}um` (untimeout), `{p}bi` and `{p}ri`, `{p}vcl`, `{p}vcu` and `{p}vck` (your voice channel), `{p}gstart`, `{p}gend` and `{p}greroll`, `{p}8ball`, `{p}rps` and more. A server\'s own `{p}alias` still comes first.' },
                    { text: '**Reaction roles:** `{p}rr` is role restore now. Reaction roles are `{p}reactionrole`, `{p}reactrole` or `{p}rrole`.' },
                ],
            },
        ],
    },
    {
        number: 98,
        quiet: true,
        version: '5.69.1',
        tags: ['Improvement'],
        date: '2026-11-30',
        title: 'The cat moves in',
        headline: 'rival\'s cat now turns up on the VoiceMaster panel, the help menu and botinfo, and empty private voice channels go faster.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Look',
                items: [
                    { text: '**The cat:** rival\'s cat in the suit, in a few new poses. The VoiceMaster panel has it holding a glass of wine, and the help menu (`{p}help menu`) and `/botinfo` have it swinging on a rope. Panels that are already up are redrawn on their own.' },
                ],
            },
            {
                emoji: 'settings',
                title: 'VoiceMaster',
                items: [
                    { text: '**Faster clean-up:** a Join to Create channel that is locked or hidden is deleted almost as soon as the last person leaves. Others go after 2 seconds instead of 5, unless your server set its own wait on the dashboard.' },
                ],
            },
        ],
    },
    {
        number: 97,
        quiet: true,
        version: '5.69.0',
        tags: ['New'],
        date: '2026-11-28',
        title: 'Role restore',
        headline: '{p}r restore gives someone back the roles they had before they were banned.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Moderation',
                items: [
                    { text: '**Role restore:** `{p}role restore @user` (or `{p}r restore`) gives back the roles someone had when they were banned, once they are back in the server. rival saves their roles whenever it bans someone, and when anyone it has seen recently leaves, is kicked or is banned some other way.' },
                    { text: 'It only adds roles, and leaves out any you couldn\'t give by hand: roles above yours or rival\'s, roles held back by the role guard, and roles with dangerous permissions like Administrator or Ban Members unless you own the server. It tells you what it left out.' },
                ],
            },
        ],
    },
    {
        number: 96,
        quiet: true,
        version: '5.68.0',
        tags: ['New', 'Improved'],
        date: '2026-11-28',
        title: 'Bot clear, hidden notes, and colours that say how it went',
        headline: '{p}bc clears a channel of commands and bot replies, notes about a typed command stay in the chat for your eyes only, and replies are green when something worked and red when it did not.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Moderation',
                items: [
                    { text: '**Bot clear:** deletes the commands people typed (rival\'s and other bots\') and the bots\' replies in this channel, from the last two weeks. Pinned messages and panels with buttons that a bot put up on its own stay. Needs Manage Server.', how: '{p}bc · {p}bc 50 · {p}bot clear · /purge commands' },
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Replies',
                items: [
                    { text: '**Hidden notes instead of DMs:** when a typed command needs fixing ("Check the usage"), rival answers in the chat with a **Show me** button. Only you can open it, and only you see what it says. The short reply goes away once you have opened it, or after two minutes.' },
                    { text: '**Your panels the same way:** AI settings, saved messages and the to-do list, typed in a server, open with the same button instead of going to your DMs.' },
                    { text: '**Colours that say how it went:** done is green, a warning yellow, a failure red.' },
                ],
            },
        ],
    },
    {
        number: 95,
        quiet: true,
        version: '5.67.1',
        tags: ['Fixed'],
        date: '2026-11-28',
        title: 'Lyrics that never cut off',
        headline: 'Long songs show every word of their lyrics, and long lines in the live lyrics no longer end in "…".',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Music',
                items: [
                    { text: '**Every word:** lyrics too long for one message carry on in the next one, split between verses, instead of stopping with "…".', how: '{p}lyrics · {p}lyrics artist song · {p}lookup genius lyrics' },
                    { text: '**Whole lines while it plays:** a lyric too long for one row is shown in parts, one after another while it is sung, so nothing is cut and the card keeps its size. The same on the player card.', how: '{p}lyrics · the Lyrics button' },
                    { text: '**All synced lines:** the synced lyrics lookup lists the whole song, not only the first 40 lines.', how: '{p}lookup genius synced artist song' },
                ],
            },
        ],
    },
    {
        number: 94,
        quiet: true,
        version: '5.67.0',
        tags: ['New', 'Improved'],
        date: '2026-11-28',
        title: 'Elo, leaderboards and GIFs for every meter',
        headline: 'Chess, checkers and Connect Four have Elo with both players beside the board, you can type moves like {p}move pawn f5, and every joke meter has a GIF and a leaderboard picture.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Games',
                items: [
                    { text: '**Elo:** every rated game moves your rating, in every server, games against rival included. Everyone starts at 1200.', how: '{p}chess · {p}checkers · {p}c4' },
                    { text: '**Players beside the board:** both players\' pictures, names and Elo above and below the board, who is to move, and how much each rating changed when it ends.' },
                    { text: '**Type your move:** "pawn f5", "knight to c3", "Nf3", "e2 e4" or "castle" in chess, the squares in checkers, a column number in Connect Four. The board comes back under your message.', how: '{p}move pawn f5 · /games move' },
                    { text: '**Elo leaderboard:** the top ratings as a picture, with your own place under it.', how: '{p}elo · {p}elo checkers · /games elo' },
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Fun',
                items: [
                    { text: '**A GIF for every meter:** {p}aura, {p}iq and {p}dih now send a GIF that matches the number with the line written above it, like {p}bitches.' },
                    { text: '**Leaderboards as pictures:** each meter has a bounty-wide board of best rolls, drawn as a picture.', how: '{p}aura top · {p}iq top · {p}dih top · {p}bitches top' },
                    { text: '**Stay off the boards:** take yourself off every bounty-wide leaderboard (and the website) whenever you like.', how: '/games privacy' },
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Website',
                items: [
                    { text: '**bounty.rest/leaderboards:** every leaderboard in one place, plus games played, most wins, most games and the best win rates.' },
                ],
            },
        ],
    },
    {
        number: 93,
        quiet: true,
        version: '5.66.2',
        tags: ['Improved'],
        date: '2026-11-28',
        title: 'Fake messages that look real',
        headline: '/generate fake-message and fake-convo look like Discord: the real server tag, avatar decoration and name style, Discord-style lettering and times, and a sharper, larger picture.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Generators',
                items: [
                    { text: '**Their real look:** the person\'s server tag with its badge, their avatar decoration, and the name in their own display-name font and colours (their role colour in a server), as Discord shows them.', how: '/generate fake-message · /generate fake-convo' },
                    { text: '**Discord\'s lettering and times:** a much closer match to Discord\'s font, a bigger tag pill, and times as Discord writes them ("1:34 PM", "Yesterday at 11:14 PM").' },
                    { text: '**Sharper and bigger:** drawn at four times the size and cut to the width of the messages, so it shows large and crisp in Discord instead of a small strip in a wide empty picture.' },
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Stats',
                items: [
                    { text: '**Every command counts:** typed commands count on bounty.rest/stats the moment they start, like slash commands, including ones that end in an error message.' },
                ],
            },
        ],
    },
    {
        number: 92,
        quiet: true,
        version: '5.66.1',
        tags: ['Fixed', 'Improved'],
        date: '2026-11-28',
        title: 'Whole AI answers, your models, pictures that show',
        headline: '{p}ai ask answers are no longer cut short, /ai models lists only the models rival\'s AI service offers, and {p}ai image pictures always display.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'AI',
                items: [
                    { text: '**Whole answers:** when an answer stops at the length limit, rival asks the AI to carry on from where it stopped and joins the parts, instead of trimming it. Long answers spread over more than one card.', how: '{p}ai ask' },
                    { text: '**Only real models:** the model menu is exactly what rival\'s AI service offers, nothing left over from the old provider. A model picked before that it does not offer goes back to the default.', how: '/ai models' },
                    { text: '**Pictures that show:** every generated picture is checked and saved as a normal image before it is sent, so Discord can always display it. Anything that is not a real picture counts as a failure and the next image service is asked.', how: '{p}ai image' },
                ],
            },
        ],
    },
    {
        number: 91,
        quiet: true,
        version: '5.66.0',
        tags: ['New', 'Improved'],
        date: '2026-11-28',
        title: 'Bitches GIFs and a leaderboard',
        headline: '{p}bitches sends a GIF with your count written on it, the bigger the number the rarer it is, and the best rolls across every server have a leaderboard.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Fun',
                items: [
                    { text: '**A GIF for every count:** a lonely guy for 0, a couple for 1, a guy with loads of girls for a few, and crowds of screaming fans for 50 and up, with "Name has N bitches" in white on a box above it.', how: '{p}bitches · {p}bitches @someone' },
                    { text: '**Rarer as it grows:** 1, 2 or 3 is the most common answer, double digits are uncommon, and a number in the billions is under 1 in 100. Same for {p}dih, {p}iq and {p}aura.' },
                    { text: '**Bounty-wide leaderboard:** every roll counts towards your best, across every server rival is in. Beat your best or take #1 and rival says so.', how: '{p}bitches top · /fun a-j bitches top:True' },
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'AI',
                items: [
                    { text: '**New default AI:** rival uses its new main AI service first and picks a model it actually offers. If that service drops the connection, rival asks it once more before moving on to the others.' },
                ],
            },
        ],
    },
    {
        number: 90,
        quiet: true,
        version: '5.65.5',
        tags: ['Improved'],
        date: '2026-11-28',
        title: 'Unhinged meters',
        headline: 'bitches, dih, iq and aura usually say 1, 2 or 3, sometimes something like 200, and now and then a completely insane number.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Fun',
                items: [
                    { text: '**New odds:** 70% of the time 1, 2 or 3; 20% something huge like 200; 10% a number like 826381461872. A fresh roll every time.', how: '{p}bitches · {p}dih · {p}iq · {p}aura' },
                ],
            },
        ],
    },
    {
        number: 89,
        quiet: true,
        version: '5.65.4',
        tags: ['Fixed'],
        date: '2026-11-28',
        title: 'AI answers when providers are busy',
        headline: 'The AI keeps trying until something answers instead of saying every provider is busy.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'AI',
                items: [
                    { text: "**Gemini's lighter models:** when the main Gemini model is out of requests or overloaded, rival goes on to Gemini Flash-Lite and 2.5 Flash, which have far more free requests a day, instead of stopping after two busy models." },
                    { text: '**A last resort:** if everything else says no, a free AI that needs no key answers.' },
                    { text: '**Less waiting:** a provider whose plan is paused is asked again after an hour, not on every message.' },
                ],
            },
        ],
    },
    {
        number: 88,
        quiet: true,
        version: '5.65.3',
        tags: ['Fixed'],
        date: '2026-11-28',
        title: 'AI answers no longer cut off',
        headline: 'Replies in the AI channel, to mentions and from AI characters finish instead of stopping partway through a sentence.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'AI',
                items: [
                    { text: '**Whole answers:** an answer that hits its length limit is asked for again with more room, so it finishes. If it still runs long, it ends at its last full sentence instead of mid-word.' },
                    { text: '**More room:** AI channel replies could stop after about 400 tokens, which "thinking" models partly spend before they answer. The limit is now well above what a channel reply needs.', how: '{p}ai channel #channel' },
                    { text: '**Fewer "busy" answers:** a retired backup model is skipped and its replacement is used.' },
                ],
            },
        ],
    },
    {
        number: 87,
        quiet: true,
        version: '5.65.2',
        tags: ['Fixed', 'Improved'],
        date: '2026-11-28',
        title: 'rival thinks in the arcade',
        headline: 'rival now really thinks on its turn in chess, checkers and Connect Four, plays much stronger, and its moves always show up.',
        sections: [
            {
                emoji: 'game',
                title: 'Arcade',
                items: [
                    { text: "**Its move always shows:** the board is redrawn through your last press, so rival's reply appears even where it couldn't edit its own message." },
                    { text: '**It thinks:** "rival is thinking" shows on every turn, and it takes up to 2 seconds on normal and 4.5 on hard, without slowing the rest of rival.' },
                    { text: '**It plays better:** it looks further ahead, plays out exchanges before judging a position, and knows good squares for each piece. Easy still slips now and then.', how: '{p}chess bot hard' },
                ],
            },
        ],
    },
    {
        number: 86,
        quiet: true,
        version: '5.65.1',
        tags: ['Improved'],
        date: '2026-11-28',
        title: 'Easy controls for the arcade',
        headline: 'Every arcade game has an Easy controls button: Left and Right, numbered buttons and arrows instead of menus and typing.',
        sections: [
            {
                emoji: 'game',
                title: 'Easy controls',
                items: [
                    { text: '**Chess and checkers:** Left and Right choose a piece, then press the number drawn on the square it should go to.', how: '{p}chess bot --easy' },
                    { text: '**Connect Four:** Move left, Move right, Drop.' },
                    { text: '**Word tiles:** type just the word; it appears where it scores most, and the arrows and Turn move it before you place it.' },
                    { text: "**Hearts and Crazy Eights:** your cards are numbered; press the number. **Hold'em:** ready-made bet sizes instead of typing one." },
                    { text: 'Switch any game with the **Easy controls** button, or start with the `controls` option.', how: '/games chess controls:Easy' },
                ],
            },
        ],
    },
    {
        number: 85,
        version: '5.65.0',
        tags: ['New'],
        date: '2026-11-28',
        title: 'The arcade, raids and heists',
        headline: "Chess, checkers, Connect Four, word tiles, hold'em, Crazy Eights and Hearts, with coins on the line; a stash to raid, crew heists and eight new casino games.",
        sections: [
            {
                emoji: 'game',
                title: 'Arcade',
                items: [
                    { text: '**Board games:** chess, checkers and Connect Four on a drawn board, against someone or against rival (easy, normal or hard).', how: '/games chess @someone 500 · {p}chess bot hard' },
                    { text: "**Table games:** word tiles for 2 to 4, no-limit hold'em for 2 to 6, Crazy Eights for 2 to 4, and Hearts (rival fills empty seats). Your tiles and cards are only shown to you.", how: '/games holdem 1000 · /games hearts' },
                    { text: '**Stakes:** bet on any game; the winner takes the pot. Stakes are held safely and paid back if rival restarts mid-game.' },
                    { text: '**Records:** wins, losses and draws per game, and a leaderboard for each.', how: '/games record · /games leaderboard chess' },
                ],
            },
            {
                emoji: 'coin',
                title: 'Economy',
                items: [
                    { text: '**Hourly and crate:** an hourly reward with a streak bonus, and a free supply crate every 30 minutes, Common to Mythic.', how: '{p}hourly · {p}crate' },
                    { text: '**Stash:** fills with coins while you are away. Collect it, upgrade it, or lose part of it to a raid.', how: '{p}stash · {p}stash upgrade' },
                    { text: '**Raids:** hit someone\'s stash; they get an hour to take revenge. Shields block raids, and bounties pay whoever raids someone next.', how: '{p}raid @someone · {p}revenge · {p}shield · {p}wanted @someone 2000' },
                    { text: '**Heists:** 2 to 8 people hit the central bank together; more crew, better odds. Casino losses and fines fill the bank.', how: '{p}heist' },
                    { text: '**Timers:** `{p}timers` shows the new ones with "Claim everything ready" and "Remind me" (a DM when each is ready).' },
                    { text: '**World events** change the rules for 3 hours at a time: bigger claims, a crime wave, a lockdown, shorter cooldowns.', how: '/economy world' },
                ],
            },
            {
                emoji: 'dice',
                title: 'Casino',
                items: [
                    { text: '**Eight new games:** limbo, plinko, keno, baccarat, the prize wheel, horse racing, video poker (jacks or better) and duels against another member.', how: '/gamble limbo 500 2 · {p}duel @someone 1000' },
                ],
            },
        ],
    },
    {
        number: 84,
        quiet: true,
        version: '5.64.0',
        tags: ['New', 'Improved'],
        date: '2026-11-27',
        title: 'Stats boards, a new user card and plain-text fun',
        headline: 'Server, message, voice and member stats are four new boards under /stats, userinfo has tabs, and fun commands answer in plain text.',
        sections: [
            {
                emoji: 'chart',
                title: 'Stats',
                items: [
                    { text: '**Server board:** messages with a chart, voice hours, members, the top members and channels, and the busiest hour.', how: '/stats server' },
                    { text: '**Member board:** a calendar of someone\'s messages, their streak, where they rank, voice, top channels and their next milestone.', how: '/stats user @someone' },
                    { text: '**Messages and voice:** the busiest and quietest day against the average, days with voice, the top member in voice.', how: '/stats messages · /stats voice' },
                    { text: '**Four buttons** under every board: refresh, next chart, back to the board, and the lookback.' },
                    { text: '**Moved:** `/community activity` is now `/stats`. `{p}activity` still works when typed.' },
                    { text: '**New counts:** the busiest hour and the longest voice session are counted from this update on, so they fill in over time.' },
                ],
            },
            {
                emoji: 'users',
                title: 'User info',
                items: [
                    { text: '**Tabs:** Info, Level, Names and History under the picture. History (moderation cases) is for moderators only.', how: '{p}ui @someone' },
                    { text: '**Info** shows the account and join dates beside their picture, their roles, join position and mutual servers.' },
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Fun',
                items: [
                    { text: '**Plain text:** aura, bitches, dih, iq, lean, rate and the other one-line fun commands answer as normal messages, not cards.', how: '{p}dih @someone' },
                    { text: '**Roleplay:** a line of text ("mia hugged rin") with the anime GIF under it, and a button to send it back.', how: '{p}hug @someone' },
                ],
            },
        ],
    },
    {
        number: 83,
        quiet: true,
        version: '5.63.1',
        tags: ['Fix', 'Improved'],
        date: '2026-11-27',
        title: 'Biolinks work again, and a new look',
        headline: 'Biolink lookups no longer depend on the AI, rival has a new picture and banner, and bounty.rest has new colours and lettering.',
        sections: [
            {
                emoji: 'search',
                title: 'Lookups',
                items: [
                    { text: '**Fixed:** biolink lookups said the AI wasn\'t responding. rival now reads the page itself first, and only asks the AI when a site blocks it.', how: '{p}bio guns <user>' },
                ],
            },
            {
                emoji: 'gi_palette',
                title: 'New look',
                items: [
                    { text: '**New picture and banner:** the cat in sunglasses, and the cat on a deck chair in the shallows.' },
                    { text: '**bounty.rest:** sea colours from the new banner, softer text and new lettering, with the new cat as the logo.' },
                ],
            },
            {
                emoji: 'chart',
                title: 'Website',
                items: [
                    { text: '**Live stats:** under messages counted, how many came in during the last minute.', how: 'bounty.rest/stats' },
                    { text: '**For developers:** a security.txt for reporting problems, and free agent keys for the public API (`POST /agent/auth`), described in bounty.rest/auth.md.' },
                ],
            },
        ],
    },
    {
        number: 82,
        // Announced by hand in bounty's server, so the updates channel doesn't post it a second time.
        quiet: true,
        version: '5.63.0',
        tags: ['New'],
        date: '2026-11-27',
        title: 'Sports alerts, channel access, myban and more',
        headline: 'Live sports alerts, timed channel access, a ban only you can lift, dropdown roles and five new fun commands.',
        sections: [
            {
                emoji: 'bolt',
                title: 'Sports',
                items: [
                    { text: '**sports:** live score, upset and final alerts for a league or one team, posted in a channel, with an optional role ping. Also shows today\'s scores.', how: '{p}sports follow epl arsenal #sports' },
                ],
            },
            {
                emoji: 'hammer',
                title: 'Moderation',
                items: [
                    { text: '**access:** give a member or role access to channels, optionally for a while. It goes back to how it was by itself.', how: '{p}access @someone #staff 2h' },
                    { text: '**myban:** ban someone so only you can lift it. Unbans by anyone else are reversed.', how: '{p}myban @someone' },
                    { text: '**revokefiles:** take away (or give back) attaching files and embedding links in a channel.', how: '{p}revokefiles' },
                    { text: '**talk:** toggle whether a role can talk in a channel.', how: '{p}talk @Members' },
                    { text: '**antinsfw:** turn on Discord\'s explicit media filter for every member.', how: '{p}antinsfw on' },
                    { text: '**ownership:** the owner lets someone manage antinuke and role guard.', how: '{p}ownership @someone' },
                ],
            },
            {
                emoji: 'crown',
                title: 'Roles',
                items: [
                    { text: '**dropdownrole:** members pick their own roles from a dropdown menu.', how: '{p}dropdownrole @Red @Blue | Pick a colour' },
                ],
            },
            {
                emoji: 'star2',
                title: 'Fun',
                items: [
                    { text: '**aura**, **bitches**, **dih**, **iq** and **lean**: new joke commands. The answers stay the same all day.' },
                ],
            },
        ],
    },
    {
        number: 81,
        quiet: true,
        version: '5.62.1',
        tags: ['Fix'],
        date: '2026-11-27',
        title: 'No more leaving and rejoining voice',
        headline: 'rival stays in the voice channel when a song will not play.',
        sections: [
            {
                emoji: 'music2',
                title: 'Music',
                items: [
                    { text: '**Fixed:** when a song could not play, rival left the voice channel and joined again to try another music server. It now switches without leaving, and skips the song if nothing can play it.' },
                ],
            },
        ],
    },
    {
        number: 80,
        quiet: true,
        version: '5.62.0',
        tags: ['New'],
        date: '2026-11-27',
        title: 'Lyrics on the music card',
        headline: 'The now-playing card can show the lyrics as the song goes.',
        sections: [
            {
                emoji: 'music2',
                title: 'Lyrics',
                items: [
                    { text: '**Lyrics on the card:** turn it on and the now-playing card shows the line being sung, with the lines before and after it, under the song.', how: '{p}music player' },
                    { text: 'It works on both card styles, for songs that have timed lyrics. It is off until someone with Manage Server turns it on.' },
                ],
            },
        ],
    },
    {
        number: 79,
        quiet: true,
        version: '5.61.2',
        tags: ['Changed'],
        date: '2026-11-27',
        title: 'Steadier live lyrics',
        headline: 'The live lyrics card stays the same size while the song plays.',
        sections: [
            {
                emoji: 'music2',
                title: 'Lyrics',
                items: [
                    { text: '**One row per line:** a long lyric is cut short with "…" instead of wrapping, so the card stops jumping around.', how: '{p}music lyrics' },
                    { text: 'The line being sung is small text now, like the lines around it, and still bold.' },
                ],
            },
        ],
    },
    {
        number: 78,
        quiet: true,
        version: '5.61.1',
        tags: ['Changed'],
        date: '2026-11-27',
        title: 'Lyrics as real text',
        headline: 'The lyrics card is real text again, with the song\'s cover on the right.',
        sections: [
            {
                emoji: 'music2',
                title: 'Lyrics',
                items: [
                    { text: '**Real text, not a picture:** the line being sung in bold, with the lines before and after it in small grey text beside a quote bar.', how: '{p}music lyrics' },
                    { text: '**The cover sits on the right** of the words, on the live card and on the full lyrics.' },
                    { text: 'Every language shows the same way now, and the card keeps up with the song a little better.' },
                ],
            },
        ],
    },
    {
        number: 77,
        version: '5.61.0',
        tags: ['Changed'],
        date: '2026-11-27',
        title: 'Everything is free for now',
        headline: 'rival Premium is switched off for now, and everything it added is free for everyone until it comes back.',
        sections: [
            {
                emoji: 'gift',
                title: 'Free for everyone',
                items: [
                    { text: '**Every extra is unlocked:** the wanted poster, trading card and award generators, the stats layouts, deeper server stats and lookups, `/pro` tools, your own welcome cards and the dashboard themes.', how: '/generate wanted' },
                    { text: '**Higher limits for all:** 120 AI requests a day, the top AI models, longer AI memory, 25 backups, 500 tags, 100 reminders, 250 autoresponders and 10 AI characters a server.' },
                    { text: 'Premium is not for sale while it is off. It will be back later.' },
                ],
            },
        ],
    },
    {
        number: 76,
        version: '5.60.1',
        tags: ['Changed'],
        date: '2026-11-27',
        title: 'Lyrics, just the lyrics',
        headline: 'The lyrics card is now the song\'s cover and the words, and nothing else.',
        sections: [
            {
                emoji: 'music2',
                title: 'Lyrics',
                items: [
                    { text: '**The cover on the left, big and square,** with the line being sung beside it in bold and the lines around it in grey.', how: '{p}music lyrics' },
                    { text: '**Nothing else on the card.** The title, artist, timer and credit line are gone.' },
                    { text: 'Songs in languages rival can\'t draw yet (Korean, Chinese, Arabic and some others) show the same lines as text, with the cover on the right.' },
                ],
            },
        ],
    },
    {
        number: 75,
        version: '5.60.0',
        tags: ['Improvement'],
        date: '2026-11-27',
        title: 'Lyrics with the cover',
        headline: 'Song lyrics have a fresh look: the cover as a sticker, the words in a quote, and an equaliser that moves.',
        sections: [
            {
                emoji: 'music2',
                title: 'Lyrics',
                items: [
                    { text: '**The cover as a sticker.** The song\'s cover sits at the top of the lyrics, with the words beside a quote line under it. Lyrics for a song you name get its album cover.', how: '{p}music lyrics' },
                    { text: '**A moving equaliser** next to the song title, a microphone by the artist, and a music note by the time.' },
                    { text: 'Live lyrics keep following the song line by line, in the same new look.' },
                ],
            },
        ],
    },
    {
        number: 74,
        version: '5.59.2',
        tags: ['Improvement'],
        date: '2026-11-26',
        title: 'A cleaner voice leaderboard',
        headline: 'The voice leaderboard sits on its card instead of looking like a picture pasted into it.',
        sections: [
            {
                emoji: 'ring',
                title: 'Voice leaderboard',
                items: [
                    { text: '**No box behind the list.** The rows, pictures, nameplates and badges sit straight on the card, and nameplates fade out softly.' },
                    { text: 'The **ALT** label Discord put over the last person on phones is gone.' },
                ],
            },
        ],
    },
    {
        number: 73,
        version: '5.59.1',
        tags: ['Fix'],
        date: '2026-11-26',
        title: 'Faster AI, and a round of fixes',
        headline: 'AI answers in seconds again when one provider is busy, AI characters reply, and a handful of things that failed now work.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'AI',
                items: [
                    { text: '**Much faster when Google is busy.** When one AI provider is overloaded or out of requests, rival now moves to the next one straight away instead of trying every model first. Answers that took around 40 seconds take a few.' },
                    { text: '**AI characters reply again.** They were giving up before a working provider was reached.' },
                    { text: '**Pictures in slash commands.** `/ai ask` and `/ai describe` have an image box, so you can ask about a picture without typing the command.', how: '/ai describe' },
                    { text: 'The thinking card names the model that really answers.' },
                ],
            },
            {
                emoji: 'hammer',
                title: 'Fixed',
                items: [
                    { text: '**Giveaways** could fail to start when another one was starting at the same moment.' },
                    { text: '**Logs** in a channel without rival\'s webhook could be lost on a busy minute. They arrive now.' },
                    { text: '**`/image` edits** take a picture in their image box instead of always using your avatar, and say so when a picture can\'t be downloaded.', how: '/image edit resize' },
                    { text: 'The **Colour** form in `/customise namestyle`, the embed builder\'s **Import JSON** and the fake phone **status bar** form opened with an error. They open now.' },
                ],
            },
        ],
    },
    {
        number: 72,
        version: '5.59.0',
        tags: ['New'],
        date: '2026-11-26',
        title: 'AI characters',
        headline: 'Give your server its own AI characters: a name, a personality and a picture, chatting in the channels you pick.',
        sections: [
            {
                emoji: 'robot',
                title: 'AI characters',
                items: [
                    { text: '**Make a character.** Staff with Manage Server give it a name, describe its personality in a sentence or two, and add a picture if they like. It then talks in your server under that name and picture.', how: '{p}ai character create Captain Vex | a dramatic space pirate who narrates everything like a ship\'s log' },
                    { text: '**One card for everything.** Pick up to 5 channels from a menu, switch a character on or off, edit it, change its picture, clear its memory or delete it. 3 characters a server, 10 with Premium.', how: '{p}ai character' },
                    { text: '**It answers when called.** Say its name or reply to one of its messages. You can also set a character to answer every message in its channels; it still stays out of replies and mentions meant for someone else.' },
                    { text: '**It does not use your AI limit.** Each server has its own daily allowance for character replies (200 a day, 3× with Premium), separate from everyone\'s own.' },
                    { text: '**Some things it will not do.** A character says it is an AI when asked, never flirts or does romance, never pretends to be a real person or staff, and can never ping anyone. Its name cannot be a member\'s name.' },
                    { text: 'rival needs **Manage Webhooks** in a channel to give a character its own name and picture there.' },
                ],
            },
        ],
    },
    {
        number: 71,
        version: '5.58.0',
        tags: ['Changed'],
        date: '2026-11-26',
        title: 'Music plays where you are, with one player',
        headline: 'rival plays in the voice channel you are in, and the chat keeps one player instead of a card for every song.',
        sections: [
            {
                emoji: 'music2',
                title: 'Music',
                items: [
                    { text: '**Plays where you are.** Ask for a song from a voice channel and rival plays it there, even when your server has a 24/7 music channel. The 24/7 channel is where it waits, and where it plays when you ask from outside a voice channel.', how: '{p}play never gonna give you up' },
                    { text: '**It stays with listeners.** Music people are listening to is not pulled away: in the 24/7 channel your song joins its queue, anywhere else rival tells you where it is playing. Music playing to an empty channel comes to whoever asks.' },
                    { text: '**One player.** A new song no longer posts a new card and leaves the old one behind. The player changes to the new song where it stands; if people have chatted under it, it moves to the bottom of the chat. There is only ever one.' },
                ],
            },
        ],
    },
    {
        number: 70,
        version: '5.57.1',
        tags: ['Fix'],
        date: '2026-11-26',
        title: 'Website builder: the files show up',
        headline: 'The site `/ai build` makes now comes with its files listed in the finished card.',
        sections: [
            {
                emoji: 'hammer',
                title: 'Fixed',
                items: [
                    { text: '**`/ai build`** attached the site\'s files, but the finished card didn\'t show them. Each file is now listed in the card to download, with the whole site in one file first.', how: '{p}ai build a landing page for my Minecraft server' },
                    { text: 'The private view of a long file now carries the whole file to download, under the part it shows.' },
                ],
            },
        ],
    },
    {
        number: 69,
        version: '5.57.0',
        tags: ['New'],
        date: '2026-11-26',
        title: 'Your own AI key, and a website builder',
        headline: 'Link your own Claude, OpenAI or Gemini key and rival answers with your model. It can also build you a website, showing each step as it works.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Your own AI key',
                items: [
                    { text: '**Link a key.** Paste a key from your own AI account into a private box. rival works out who it belongs to (Claude, OpenAI, Gemini, Grok, Groq, OpenRouter, DeepSeek or Mistral), lists the models it can use and picks the best one.', how: '/ai key' },
                    { text: '**Answers from your model.** With a key linked, `/ai ask` answers with your model, with its name and its company\'s logo under the answer. It doesn\'t count against rival\'s daily AI limit.', how: '{p}ai what is a black hole' },
                    { text: '**Pick the model, or switch it off.** Choose any model your key can use from a menu, turn your key off to go back to rival\'s own AI, or remove it. Keys are stored encrypted and never shown again.', how: '/ai key' },
                ],
            },
            {
                emoji: 'hammer',
                title: 'Website builder',
                items: [
                    { text: '**Build a site from one line.** Say what you want and your model plans it, writes the page, the styles and the script, takes a screenshot, looks it over and fixes what it sees. You get the files, plus the whole site as one file you can open.', how: '{p}ai build a landing page for my Minecraft server' },
                    { text: '**Watch it think.** Each step arrives as its own small line: what it thought, what it planned, each file it created, each change it made. Press the thought bubble under a step to see the whole thought, the code or the change. Only you see it.' },
                    { text: '**Screenshots in the steps.** A screenshot step shows the picture small in the line. Use its menu to see it full size.' },
                ],
            },
        ],
    },
    {
        number: 68,
        version: '5.56.2',
        tags: ['Fix'],
        date: '2026-11-26',
        title: 'Server Settings opens everywhere',
        headline: 'Server Settings on the dashboard now opens on servers with a banner or their own emoji.',
        sections: [
            {
                emoji: 'settings',
                title: 'Fixed',
                items: [
                    { text: '**Server Settings** on the dashboard failed to open on servers with a banner or custom emoji. It opens on every server now.', how: 'bounty.rest/dashboard → your server → Server Settings' },
                ],
            },
        ],
    },
    {
        number: 67,
        version: '5.56.1',
        tags: ['Fix'],
        date: '2026-11-26',
        title: 'Valorant, Last.fm and more lookups work',
        headline: 'Lookups that said "not set up yet" now work: Valorant, Last.fm, Spotify, YouTube, Twitch and Genius.',
        sections: [
            {
                emoji: 'search',
                title: 'Fixed',
                items: [
                    { text: '**Lookups are back.** rival was skipping some of its own settings when it started, so Valorant, Last.fm, Spotify, YouTube, Twitch and Genius lookups said they weren\'t set up. They read their settings properly now.', how: '{p}valorant name#tag' },
                ],
            },
        ],
    },
    {
        number: 66,
        version: '5.56.0',
        tags: ['New'],
        date: '2026-11-26',
        title: 'Design cards, panels and rival itself',
        headline: 'Three new editors on the dashboard: welcome cards, ticket panels and rival\'s profile in your server.',
        sections: [
            {
                emoji: 'settings',
                title: 'On the dashboard',
                items: [
                    { text: '**Welcome card designer.** Pick a font, colours, how strong the colour overlay is, a background and your own title, and see the real card with your own avatar as you change it.', how: 'Dashboard → New members → Picture card' },
                    { text: '**Ticket panel editor.** Change a posted panel\'s title, text, button words, emoji and colour, its topics, pictures and link buttons, with the panel drawn beside it. Saving updates it in Discord straight away.', how: 'Dashboard → Tickets → Panels → Edit' },
                    { text: '**Bot profile.** Give rival its own nickname, picture, banner, bio and name colour in your server.', how: 'Dashboard → Bot profile' },
                ],
            },
        ],
    },
    {
        number: 65,
        version: '5.55.0',
        tags: ['New'],
        date: '2026-11-26',
        title: 'AI answers with maps and pictures',
        headline: 'Ask rival\'s AI where something is, what something looks like or about a Roblox player, and the answer shows it.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Richer AI answers',
                items: [
                    { text: '**Maps.** Ask where a place is and the answer comes with a map, the place circled, plus Google Maps and Apple Maps buttons.', how: '{p}ai where is England' },
                    { text: '**Pictures and links.** Ask what something looks like and you get its picture from Wikipedia. Links in an answer are checked first, so they open.', how: '{p}ai what does a red panda look like' },
                    { text: '**Roblox.** Ask about a Roblox player and you see their avatar and a button to their profile.', how: '{p}ai who is builderman on roblox' },
                ],
            },
        ],
    },
    {
        number: 64,
        version: '5.54.0',
        tags: ['New'],
        date: '2026-11-26',
        title: 'Server Settings on the dashboard',
        headline: 'Your server\'s settings, laid out like Discord\'s, on the dashboard.',
        sections: [
            {
                emoji: 'settings',
                title: 'Server Settings',
                items: [
                    { text: '**Server Settings on the dashboard.** Open your server on bounty.rest and pick Server Settings from the server menu: Overview, Channels, Roles, Emoji, Stickers, Invites, Bans, AutoMod, the Audit Log, Webhooks, Templates and Security, in the same order as Discord, in rival\'s colours.', how: 'bounty.rest/dashboard → your server → Server Settings' },
                    '**Change things from there.** Rename the server, change its picture, upload and rename emoji and stickers, create and edit channels and roles, delete invites, unban people, pause invites or DMs during a raid, and edit AutoMod words. rival checks your permissions and its own first, and asks before deleting anything.',
                ],
            },
        ],
    },
    {
        number: 63,
        version: '5.53.0',
        tags: ['Improvement'],
        date: '2026-11-26',
        title: 'VoiceMaster in rose, and settings one tap away',
        headline: 'The VoiceMaster panel wears rival\'s colours, and posting something with settings tells you where they are.',
        sections: [
            {
                emoji: 'settings',
                title: 'Easier to set up',
                items: [
                    '**"You can configure this."** Post a giveaway, the VoiceMaster panel or an applications panel with a slash command and rival tells you, privately, where its settings are, with a button that opens them. Ticket panels point to the dashboard.',
                    { text: '**VoiceMaster in rival\'s colours.** The panel now starts in rival\'s rose, with rose icons and rival\'s cat beside the controls. Panels already posted switch over by themselves, unless you picked your own colour or picture.', how: '{p}voicemaster config' },
                ],
            },
        ],
    },
    {
        number: 62,
        version: '5.52.0',
        tags: ['New'],
        date: '2026-11-26',
        title: 'Design your giveaways, and winner forms',
        headline: 'Write your own giveaway card on the dashboard, and ask winners what you need to send their prize.',
        sections: [
            {
                emoji: 'gift',
                title: 'Giveaway message',
                items: [
                    { text: '**Your own giveaway card.** Title, description, colour, picture, thumbnail and footer, with a live preview as you type. Variables like {prize}, {host}, {ends} and {requirements} fill themselves in.', how: 'Dashboard → Giveaways → Message' },
                    '**Only new giveaways change.** Ones already running keep the card they started with.',
                ],
            },
            {
                emoji: 'pen',
                title: 'Winner form',
                items: [
                    { text: '**Ask winners what you need.** Up to five questions: a short answer, a paragraph, a dropdown, a choice or a checkbox. When a giveaway ends, the result gets a **Fill in winner form** button that only the winners can open.', how: 'Dashboard → Giveaways → Winner form' },
                    '**Answers come straight to you.** The host gets them by DM, or they go to a channel you pick. Sending again replaces the old answers.',
                    { text: '**See every answer** for a giveaway, in Discord or on the dashboard.', how: '{p}giveaway claims' },
                ],
            },
        ],
    },
    {
        number: 61,
        version: '5.51.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-26',
        title: 'Gift links, ban messages and Black Tea',
        headline: 'Giveaways hand out Nitro gift links by themselves, you write what people get when they are banned or kicked, and there is a new word game.',
        sections: [
            {
                emoji: 'gift',
                title: 'Giveaways',
                items: [
                    { text: '**Gift links, sent for you.** Add Nitro gift links to a giveaway in a private form. When it ends, each winner gets one by DM, a private thread or a private channel, from whoever hosted it. Spare links go back to you.', how: '{p}giveaway gift' },
                    { text: '**Pick who it is from.** The giveaway says it is hosted by them, and the gifts come from them.', how: '{p}giveaway start 1d Nitro --from @user' },
                    '**Links stay secret.** A gift link typed in chat is deleted straight away, so snipers never see it.',
                ],
            },
            {
                emoji: 'hammer',
                title: 'Moderation',
                items: [
                    { text: '**Your own ban and kick messages.** Plain text or an embed, with {user}, {reason}, {moderator} and more. Test it on yourself first.', how: '{p}ban message You were banned from {guild.name}. Reason: {reason}' },
                ],
            },
            {
                emoji: 'coffee',
                title: 'Black Tea',
                items: [
                    { text: '**A word game for the whole chat.** Join with the button or ☕, then type a word with the three letters you get before time runs out. Miss and you lose a life; last one standing wins.', how: '{p}blacktea' },
                    '**Your rules.** Lives, seconds a turn, easy to hard letters, and strict mode with no plurals or -ing words.',
                ],
            },
            {
                emoji: 'gi_palette',
                title: 'Your server, your rival',
                items: [
                    { text: '**Cards or classic embeds.** Pick how every reply looks in your server, or switch on the dashboard.', how: '{p}customise cards embeds' },
                    { text: '**Pronouns** on rival\'s profile in your server.', how: '{p}botprofile pronouns it/its' },
                    { text: '**A new voice leaderboard,** drawn like Discord\'s member list: everyone\'s picture, nameplate, name style, role colour and server tag, their time in voice, and their badges.', how: '{p}voicemaster config' },
                    { text: '**Global and Server** buttons on `avatar` and `banner`, to see the picture someone uses everywhere or only here.', how: '{p}banner @user' },
                    { text: '**Premium in rival\'s rose,** with a clearer way to buy: each plan with its own button.', how: '{p}premium buy' },
                ],
            },
        ],
    },
    {
        number: 60,
        version: '5.50.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-25',
        title: 'Spotify, new cards and stats looks',
        headline: 'Play a song as a voice note, lyrics that follow along, new lookup cards, four new server stats looks and Premium you can gift.',
        sections: [
            {
                emoji: 'music2',
                title: 'Music',
                items: [
                    { text: '**Play a song in chat.** A song card with a Play button that posts the preview as a voice note, or plays the whole song in your voice channel.', how: '{p}spotify play <song>' },
                    { text: '**Lyrics that follow the song.** The line being sung in bold, the next one above it.', how: '{p}lyrics' },
                ],
            },
            {
                emoji: 'search',
                title: 'Lookups',
                items: [
                    '**Smaller cards** with a picture strip at the top, for every lookup.',
                    { text: '**New Valorant, Last.fm, Minecraft and Roblox cards.** Rank and last game, now playing, skins, and what someone is wearing.', how: '{p}valorant name#tag' },
                    { text: '**`/bot info`** is one clean picture with rival\'s stats.', how: '{p}botinfo' },
                ],
            },
            {
                emoji: 'chart',
                title: 'Server and Premium',
                items: [
                    { text: '**Four new server stats looks:** Podium, Bars, Midnight and Light (Premium).', how: '{p}server stats config' },
                    { text: '**Gift Premium.** Buy a month or a year for someone else; it waits in your gift storage until you give it.', how: '{p}premium gift @someone' },
                    '**Talk as rival from the dashboard.** The message box in My server sends in the real channel, as rival, if you can post there yourself.',
                ],
            },
        ],
    },
    {
        number: 59,
        version: '5.49.0',
        tags: ['New', 'Improvement', 'Fix'],
        date: '2026-11-22',
        title: 'A new antinuke, and a nuke shield',
        headline: 'Antinuke is rebuilt from the ground up, and every server now has a nuke shield: if someone wrecks your server, rival stops them and puts it back.',
        sections: [
            {
                emoji: 'gi_shield',
                title: 'Nuke shield, on for everyone',
                items: [
                    '**Spots a nuke.** Five channels or roles deleted in a minute, ten channels made, ten members removed, five webhooks, or ten @everyone pings in one channel.',
                    '**Stops it.** Whoever did it loses their roles straight away (or gets your antinuke punishment). Nuke bots are banned, and so is whoever added them.',
                    '**Cleans up.** Deletes the spam channels, roles and webhooks they made, and the @everyone pings.',
                    '**Puts it back.** Remakes the channels and roles they deleted, with their permissions and categories, and gives people their roles back. The owner gets a DM saying what happened.',
                    { text: '**Backups.** rival backs your server\'s layout up when it joins and every few hours after. Restore one any time; nothing is deleted.', how: '{p}antinuke restore' },
                ],
            },
            {
                emoji: 'hammer',
                title: 'Antinuke',
                items: [
                    { text: '**17 rules.** Channel and role deletes, creates and edits, dangerous permissions, bans, kicks, prunes, bots, webhooks, emojis, the server\'s name and icon, integrations, AutoMod and @everyone pings.', how: '{p}antinuke setup' },
                    '**Undone on the spot.** A role given Administrator gets its old permissions back, a renamed server gets its name back, and a bot added by someone untrusted is removed.',
                    '**Quarantine.** A new punishment: takes their roles and gives one that can\'t see anything.',
                    { text: '**Trusted admins.** Let people you trust change antinuke. Only the owner picks them.', how: '{p}antinuke admin @user' },
                    { text: '**One compact panel** for all of it.', how: '{p}antinuke' },
                    '**Fixed:** bots added by someone untrusted now get them punished, a limit of 1 now means the first time, and bans are counted again.',
                ],
            },
            {
                emoji: 'gi_palette',
                title: 'Everything else',
                items: [
                    { text: '**Your logs, your look.** Detailed, compact or one line each, your own colour, pictures, time and footer.', how: '{p}log look' },
                    '**Smaller panels.** The embed builder and `settings` keep every option and take a fraction of the space.',
                    '**Updates and status** now post by themselves in rival\'s server.',
                ],
            },
        ],
    },
    {
        number: 58,
        version: '5.48.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-22',
        title: 'Role guard',
        headline: 'Decide who can hand out your important roles. A role given by anyone else is taken straight back. Also: premium ticket transcripts, a new premium panel and a new VoiceMaster look.',
        sections: [
            {
                emoji: 'gi_shield',
                title: 'Role guard',
                items: [
                    { text: '**Protected roles.** Only you and the people or roles you allow can hand them out. Anyone else\'s grant is taken straight back and reported.', how: '{p}roleguard protect @Admin' },
                    { text: '**Quarantined roles.** Nobody can be given them, so a role that should never be handed out stays that way.', how: '{p}roleguard quarantine @Owner' },
                    { text: '**Allowances.** Let members or roles hand out one protected role, or every one.', how: '{p}roleguard allow all @Mods' },
                    { text: '**One panel for all of it.** Pick roles, allowances and the log channel from menus.', how: '{p}roleguard' },
                    '-# Server owner only, like antinuke. On slash it is `/antinuke roleguard`. rival needs View Audit Log, and Manage Roles with its role above the guarded ones.',
                    '**Also fixed:** antinuke now counts bans, ban and unban logs show up, and hardbans are put back when someone unbans.',
                ],
            },
            {
                emoji: 'prem_diamond',
                title: 'Premium',
                items: [
                    '**Ticket transcripts.** When a premium ticket closes, you get a DM with a link to read the whole ticket on bounty.rest.',
                    '**New purchase panel.** The banner, what each button does and the prices, each on its own card, with Purchase, Transfer and Support under them.',
                ],
            },
            {
                emoji: 'vm_lock',
                title: 'VoiceMaster',
                items: [
                    '**A new default look.** The panel points people to your Join to Create channel, shows your server\'s picture beside the button guide, and the icons are white with a light blue centre.',
                    '-# Posted panels are redrawn by themselves. A panel you customised keeps your words.',
                ],
            },
        ],
    },
    {
        number: 57,
        version: '5.47.0',
        tags: ['Improvement'],
        date: '2026-11-22',
        title: 'Name styles are free',
        headline: 'Everything about how rival looks in your server is now free: name styles, Discord\'s name effects and the profile preview.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Free for every server',
                items: [
                    { text: '**Name styles.** Holographic, and the named gradients: sunset, ocean, candy, toxic, ice, fire, gold, blood, vapor, mint, rose, midnight, galaxy, peach and lava.', how: '{p}botprofile color holographic' },
                    { text: '**Discord\'s name effects.** Gradient, Neon, Toon, Pop, Glow, Prism and Gummy on rival\'s name.', how: '{p}customise namestyle' },
                    { text: '**Profile preview.** A drawn picture of how rival looks to people in your server.', how: '{p}botprofile view' },
                    '**Still free, as before:** rival\'s nickname, avatar, banner, bio and plain name colours in your server.',
                    '-# Gradient and holographic names need the server\'s Enhanced Role Styles (Boost level 2). That is Discord\'s rule.',
                ],
            },
            {
                emoji: 'settings',
                title: 'Cards',
                items: [
                    '**Text only for now.** The bunny is off rival\'s cards, footers and pictures until rival has its new logo.',
                ],
            },
        ],
    },
    {
        number: 56,
        version: '5.46.1',
        tags: ['Improvement'],
        date: '2026-11-22',
        title: 'A new banner',
        headline: 'rival\'s cards have a new banner: snowy purple mountains, to match the new look of bounty.rest.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New look',
                items: [
                    { text: '**New banner** on rival\'s info card, the changelog and the website preview.', how: '{p}botinfo' },
                    '**Starts on more hosts.** rival now checks its image tools when it starts and repairs them itself if the host left part of them out.',
                ],
            },
        ],
    },
    {
        number: 55,
        version: '5.46.0',
        tags: ['Improvement'],
        date: '2026-11-22',
        title: 'A cleaner voice leaderboard',
        headline: 'The live voice leaderboard is now a plain numbered list with a total underneath, and two buttons anyone can press.',
        sections: [
            {
                emoji: 'trophy',
                title: 'Voice leaderboard',
                items: [
                    '**Easier to read.** A numbered list of names with one clear time each (21 hours, 54 minutes), the server\'s total for the period, and when it was last refreshed.',
                    '**My Stats.** Press it under the leaderboard to see your own place and time. Only you see the answer.',
                    '**Switch the period for yourself.** The second button opens your own copy, where you can look at today, 7, 14, 30 or 90 days, or all time, without changing the posted one.',
                    { text: '**Two new periods for the posted leaderboard:** 14 days and 90 days.', how: '{p}voicemaster config' },
                    'Leaderboards already posted change to the new look by themselves within two minutes of the update.',
                ],
            },
        ],
    },
    {
        number: 54,
        version: '5.45.0',
        tags: ['New'],
        date: '2026-11-21',
        title: 'Ping on join',
        headline: 'Mention new members in the channels you pick, then have the mention delete itself a few seconds later.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Ping on join',
                items: [
                    { text: '**Point newcomers at the right channels.** rival mentions each new member in the channels you choose (rules, roles, introductions) and deletes the mention after a few seconds. They get the notification; nobody else sees a wall of pings.', how: '{p}pingonjoin channel #rules #roles' },
                    { text: '**Your own message.** Say anything with the same variables as welcome messages. `{user}` is the ping.', how: '{p}pingonjoin message {user} start here' },
                    { text: '**Your own timing.** From 1 to 60 seconds, or keep the ping.', how: '{p}pingonjoin delafter 3' },
                    { text: '**Try it on yourself.**', how: '{p}pingonjoin test' },
                    '**Only the new member is pinged.** `@everyone` and role mentions in the message never ping, bots that join are skipped, and pings pause during a raid.',
                    '**On the dashboard too.** New members, then Ping on join: channels, message, timing and a test button. On slash it is `/welcome pingonjoin`.',
                    '**Up to 3 channels, or 10 with Premium.**',
                ],
            },
        ],
    },
    {
        number: 53,
        version: '5.44.1',
        tags: ['Fix'],
        date: '2026-11-21',
        title: 'AI that keeps answering',
        headline: 'The assistant and the AI commands no longer say every provider is busy when only one AI model had run out of requests.',
        sections: [
            {
                emoji: 'settings',
                title: 'Fixed',
                items: [
                    '**The assistant and AI commands answer far more often.** When one AI model ran out of requests, rival stopped trying all the others for a while and said every provider was busy. Each model is now counted on its own, so the rest keep answering.',
                    '**More models to fall back on.** rival checks which AI models it can use and tries them in turn, newest first, so a model being retired or filling up no longer takes the AI down.',
                    '**Honest messages.** If the AI really has used up its requests for now, rival says so, instead of telling you to try again in a minute.',
                ],
            },
        ],
    },
    {
        number: 52,
        version: '5.44.0',
        tags: ['New', 'Fix'],
        date: '2026-11-19',
        title: 'The assistant does it for you',
        headline: 'The dashboard assistant works again and can now make channels, roles and events and do almost anything you can in your server. The dashboard looks more like Discord and gets colour themes.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'The assistant does it for you',
                items: [
                    '**Ask the assistant to do things in your server.** Make channels, categories, roles and events, choose who can see a channel, give roles, change nicknames, time people out, post or pin a message, add an emoji, make an invite or a webhook, or rename the server.',
                    '**It can only do what you can.** You need the permission for what you ask, rival needs it too, and roles above yours or rival\'s are left alone. Every change is in the audit log with your name.',
                    '**Anything that removes something asks first.** Deleting a channel, role, event or emoji, kicking and banning wait for you to press Confirm, and nothing is charged until you do.',
                    '**It knows your server.** It sees your channels, roles, events and emojis, so "the mods role" or "#general" is enough.',
                ],
            },
            {
                emoji: 'settings',
                title: 'Fixed',
                items: [
                    '**The assistant answers again.** Bigger plans were cut off on the way to the dashboard, so they failed. Answers now have room to finish, and a garbled answer changes nothing and costs nothing.',
                ],
            },
            {
                emoji: 'prem_crown',
                title: 'Dashboard',
                items: [
                    '**More like Discord.** A title bar with your server on wide screens, and Discord\'s tab bar (Servers, Search, Updates, You) under the channel list on phones.',
                    '**Appearance.** Pick Graphite, Onyx or Ash for the dashboard with the palette button by your name.',
                    '**Colour themes with Premium.** Twelve gradient themes, or two colours of your own. Anyone can try them on first.',
                ],
            },
        ],
    },
    {
        number: 51,
        version: '5.43.1',
        tags: ['Fix'],
        date: '2026-11-19',
        title: 'Welcome messages and a bug sweep',
        headline: 'Welcome, goodbye and boost messages work properly again, plus fixes across logging, reaction roles, levels, DMs and more.',
        sections: [
            {
                emoji: 'settings',
                title: 'Welcome, goodbye and boosts',
                items: [
                    { text: '**Goodbye messages post in big servers.** They only posted for people rival happened to have in memory, which in a busy server was almost nobody.', how: '{p}goodbye test' },
                    '**Boost thank-yous only go out for real boosts.** Someone who boosted months ago no longer gets thanked again whenever their roles change.',
                    { text: '**The test shows the real thing.** It posts in the channel you set, says if rival can\'t post there or Discord refused the message, and sends you the DM too.', how: '{p}welcome test' },
                    '**Goodbye and boost messages with no text set** say the right thing instead of "Welcome".',
                    { text: '**Embeds from Discohook work.** Pasting a whole Discohook message used to save an empty embed.', how: '{p}welcome embed <json>' },
                    '**Announcement channels** can be used, and rival checks it can attach the picture card there.',
                    'Emojis in cards built on the dashboard are kept.',
                ],
            },
            {
                emoji: 'settings',
                title: 'Fixed',
                items: [
                    '**Logs in big servers were full of noise.** A member rival hadn\'t seen recently changing anything was logged as gaining every role they have, a nickname change, a new boost and a server avatar change. Now only what really changed is logged.',
                    '**Booster roles** are taken away when someone stops boosting, in big servers too.',
                    { text: '**Reaction roles with animated emojis** give the role. A message link works too, so the message can be in another channel.', how: '{p}reactionrole add <link> <emoji> @role' },
                    '**Level roles** you add later reach people already past that level when they next level up, and jumping several levels gives every role on the way.',
                    { text: '**Commands that should be open to everyone** asked for a permission: your own embed colour, the stolen-emoji list and the honeypot counter.', how: '{p}embedcolor me #ffffff' },
                    '**In DMs and as an app in other servers,** naming someone (balance, give, avatar…) and the AI commands no longer fail with "Something broke".',
                    '**Member counts in big servers:** the people and bots split, `inrole`, role info and picking a random member cover the whole server, not just who rival had in memory.',
                    '**Last.fm who knows** no longer stalls the bot in big servers.',
                    '**Giveaways** in threads announce their winners, and one can\'t be announced twice.',
                    { text: '**Purge between** takes message links and explains instead of failing on anything else.', how: '{p}purge between <link> <link>' },
                ],
            },
        ],
    },
    {
        number: 50,
        version: '5.43.0',
        tags: ['New', 'Fix'],
        date: '2026-11-19',
        title: 'More in Premium',
        headline: 'Premium gets a coin boost, weekly and monthly payouts, three new cards, a security check and bigger limits. Economy commands work for everyone again.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New in Premium',
                items: [
                    { text: '**Premium economy.** 25% more coins from daily, work and crime, a weekly payout of 15,000 and a monthly one of 75,000.', how: '{p}weekly' },
                    { text: '**Wanted posters.** A poster of anyone with a reward and what they are wanted for.', how: '{p}generate wanted @user stealing the last slice --reward 250000' },
                    { text: '**Trading cards.** A collectable card for any member. The older the account, the rarer the card.', how: '{p}generate trading-card @user' },
                    { text: '**Awards.** A certificate for whatever you say someone earned.', how: '{p}generate award Most messages at 4am @user' },
                    { text: '**Security check.** A score out of 100 and a list of what to tighten: who has Administrator, bots with too much power, channels that let everyone ping, 2FA. It changes nothing.', how: '{p}pro audit' },
                    { text: '**Application stats.** How many apply, how many get in, how long they wait and who reviews the most.', how: '{p}apply stats' },
                    { text: '**Two more exports.** Members with new accounts, and everyone boosting, as spreadsheets.', how: '{p}pro newaccounts 7' },
                    '**Bigger limits.** 25 server backups instead of 10, 500 tags instead of 200, and 100 reminders at once instead of 25.',
                ],
            },
            {
                emoji: 'settings',
                title: 'Fixed',
                items: [
                    { text: '**Economy commands asked for Manage Server.** Daily, work, balance and the rest are open to everyone again. Only adding, removing and resetting coins needs Manage Server.', how: '{p}daily' },
                ],
            },
        ],
    },
    {
        number: 49,
        version: '5.42.0',
        tags: ['New'],
        date: '2026-11-18',
        title: 'Staff applications',
        headline: 'Make staff applications people fill in with a pop-up form, in DMs with rival, or in a ticket.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    { text: '**Application forms.** Up to 10 per server (staff, moderator, partner…), each with up to 25 questions, some optional. Set everything up in one panel: questions, how people apply, the log channel, reviewers, roles given on accept, who can apply, and rules.', how: '{p}apply config' },
                    '**Three ways to apply.** A pop-up form right in the channel, rival asking each question in DMs, or a private ticket where rival asks the questions and staff can talk to them afterwards.',
                    { text: '**Accept or deny with a reason.** Every application goes to your log channel with all the answers. Accepting gives the roles you picked, and rival DMs them the result and the reason.', how: '{p}apply accept 12 Welcome to the team!' },
                    '**Rules.** A wait after a denial, a minimum account age, a minimum time in the server, a role people need, and how long they get for each question.',
                    { text: '**An Apply button** for any channel.', how: '{p}apply panel staff #applications' },
                ],
            },
        ],
    },
    {
        number: 48,
        version: '5.41.0',
        tags: ['New'],
        date: '2026-11-18',
        title: 'Profiles on the dashboard',
        headline: 'Clicking a member on the dashboard now opens their full profile, laid out like Discord\'s.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    '**Full profiles.** Banner, custom status, badges (the same ones rival\'s own profile card shows), what they\'re playing or listening to with the cover art and a live timer or progress bar, when they joined Discord and your server, and their roles.',
                    '**Mutual servers.** See which of the servers you manage with rival they\'re also in. Tap it for the list.',
                    '**Moderator actions** are a list on the profile now: manage roles, timeout, kick and ban.',
                ],
            },
        ],
    },
    {
        number: 47,
        version: '5.40.0',
        tags: ['New'],
        date: '2026-11-18',
        title: 'Moderate from the member list',
        headline: 'Time out, kick and change roles straight from a member\'s card on the dashboard.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    '**Timeout from the dashboard.** Pick one of Discord\'s lengths and a reason, or end a timeout early. Timed-out members get a clock in the list.',
                    '**Kick from the dashboard**, with a reason. Like the commands, rival DMs them first, opens a case and counts kicks toward antinuke.',
                    '**Give and take roles.** Tap the × on a role to take it away, or + to give one. You only see roles below yours and rival\'s.',
                    '**Clearer when you can\'t.** A button you can\'t use is greyed out and tells you why when you press it.',
                ],
            },
        ],
    },
    {
        number: 46,
        version: '5.39.0',
        tags: ['New', 'Fix'],
        date: '2026-11-18',
        title: 'Your members, on the dashboard',
        headline: 'The dashboard now shows your server\'s own member list, and you can ban from it.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    '**Your member list on the dashboard.** The right-hand column now shows your server\'s members the way Discord does: grouped by role, names in their role colours (gradient roles too), role icons, profile pictures, online, idle, do not disturb or on their phone, and their custom status or what they\'re playing. Search finds anyone, offline too.',
                    '**Ban from the dashboard.** Click a member to see their roles and when they joined, then ban them with a reason and how much of their message history to delete. It needs Ban Members and a role above theirs, opens a case, DMs them like the ban command does and counts toward antinuke.',
                ],
            },
            {
                emoji: 'settings',
                title: 'Fixed',
                items: [
                    { text: '**Spotify** now finds what people are listening to. It used to say nobody was.', how: '{p}spotify [user]' },
                ],
            },
        ],
    },
    {
        number: 45,
        version: '5.38.0',
        tags: ['New'],
        date: '2026-11-18',
        title: 'Move your premium',
        headline: 'Moving premium to another server is now a form in your ticket.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    '**Transfer tickets have a form.** Open a Transfer ticket, press **Transfer** and paste the invite for the server you want premium on. Staff see both servers and move it with one button. Who it belongs to and when it ends stay the same.',
                ],
            },
        ],
    },
    {
        number: 44,
        version: '5.37.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-18',
        title: 'Lookups, redrawn',
        headline: 'Every lookup now shares one clean card, and you can hear 30 seconds of any song.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    { text: '**Song previews.** 30 seconds of any song as a file you can play in Discord. Give a Spotify link or just the song\'s name.', how: '{p}lookup spotify preview <song>' },
                ],
            },
            {
                emoji: 'chart',
                title: 'Better',
                items: [
                    '**Lookups look like the rest of rival.** Every lookup (Spotify, Reddit, YouTube, Twitch, TikTok, Instagram, crypto, GitHub and the rest) has the same card: the name as a link with the picture beside it, who made it, the details, a numbered list where there is one, an Open button and who asked.',
                    '**Urban Dictionary and the dictionary** use the same card.',
                ],
            },
        ],
    },
    {
        number: 43,
        version: '5.36.0',
        tags: ['Improvement'],
        date: '2026-11-18',
        title: 'Spotify cards and a smoother player',
        headline: 'See what someone is listening to in a card laid out like Discord\'s own, and the music player\'s progress bar now moves about once a second.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Better',
                items: [
                    { text: '**Listening to Spotify.** The card is laid out like the one on a Discord profile: the song and artist beside the cover, a bar with the time played and the length, and a Play on Spotify button.', how: '{p}spotify [user] · {p}listening' },
                    '**A smoother player.** The now-playing bar is one straight line, and it moves about once a second instead of every 10 seconds.',
                ],
            },
        ],
    },
    {
        number: 42,
        version: '5.35.0',
        tags: ['Fix', 'Improvement'],
        date: '2026-11-18',
        title: 'Lookups read by rival AI',
        headline: 'Biolinks like guns.lol, TV shows, Reddit and Spotify are now looked up by rival\'s AI with its own browser, so a site blocking bots or changing its layout no longer breaks them.',
        sections: [
            {
                emoji: 'chart',
                title: 'Fixed',
                items: [
                    { text: '**guns.lol and other biolinks work again.** rival\'s AI opens the profile and reads it, so a site\'s bot check no longer stops the lookup.', how: '{p}bio guns <user>' },
                    { text: '**TV shows** come from the AI searching the web: rating, status, the next episode, cast and who made it.', how: '{p}search tv <show>' },
                    { text: '**Reddit** subreddits, posts, search and single posts are read by the AI, so Reddit blocking servers no longer matters.', how: '{p}lookup reddit subreddit <name>' },
                    { text: '**Spotify lookups** work on every bot, with or without Spotify keys. With keys they use Spotify\'s own API; if Spotify refuses, the AI reads the page instead.', how: '{p}lookup spotify track <link>' },
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Good to know',
                items: [
                    'Each AI lookup says it was read by rival AI. Numbers are what the page showed when it was read, kept for a little while.',
                ],
            },
        ],
    },
    {
        number: 41,
        version: '5.34.0',
        tags: ['New'],
        date: '2026-11-18',
        title: 'The assistant sets it up',
        headline: 'Tell the dashboard\'s assistant what you want and rival changes your server\'s settings for you, then shows exactly what it did.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    '**It does the work.** "Welcome new members in #welcome" or "log deleted messages" on bounty.rest, and the settings are changed for you. Before, it only pointed you at the right page.',
                    '**You see its thinking.** Each step it took, what every change cost, and a finished card listing each setting before and after.',
                    '**Two modes.** Interact changes settings. Chat answers questions and changes nothing.',
                    '**Credits.** 75 a month free, 500 with rival Premium, 1,000 on the yearly plan. A settings change is 5 credits, a designed card 10, an answer 1.',
                    '**Pro is instant.** The free assistant takes about 10 seconds and leaves Antinuke, Verification and card designs alone. With Premium there is no wait and it can change everything.',
                ],
            },
        ],
    },
    {
        number: 40,
        version: '5.33.0',
        tags: ['New', 'Improvement', 'Fix'],
        date: '2026-11-17',
        title: 'Fairer economy, sturdier music',
        headline: 'The economy pays properly, its short commands work, and there is a leaderboard across every server. Music now finds another way to play a song before it gives up on it.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    { text: '**Global leaderboard.** The ten richest people across every server, where you stand, and the whole economy in numbers. Take your name off it with `{p}economy global hide`.', how: '/economy global · {p}gtop' },
                    { text: '**A bank that grows.** It was stuck at 25,000. Each upgrade doubles it.', how: '/economy bank upgrade · {p}bank upgrade' },
                    { text: '**Music status.** Which music servers are up, and which one your server is on.', how: '/music status' },
                    '**Economy in rival\'s numbers.** Coins out there, earned and bet, pets, businesses and the records, on the bot card and at bounty.rest/status.',
                ],
            },
            {
                emoji: 'chart',
                title: 'Better',
                items: [
                    '**Short commands work.** `{p}fish`, `{p}hunt`, `{p}dig`, `{p}beg`, `{p}shop`, `{p}buy`, `{p}sell`, `{p}inventory`, `{p}use`, `{p}slots`, `{p}coinflip`, `{p}blackjack` and the rest of the casino no longer need `earn`, `items` or `gamble` in front.',
                    '**Work is worth it.** 600 to 1,400 an hour, more with a job (`{p}job list`). Daily is 1,000 plus 100 for each day of your streak.',
                    '**Losing costs less.** A crime fine is 15% of your wallet, never all of it. A failed robbery costs 10%. Coins in the bank are never touched.',
                    '**A business earns while you are away:** 450 an hour per level, holding up to 12 hours until you collect.',
                    '**The daily challenge counts by itself** and pays 1,500 the moment you finish. Nothing to claim.',
                    '**Prestige pays.** +10% on everything you earn for each level, and it asks before it resets you.',
                    '**Every reply shows your wallet,** and `{p}cooldowns` lists everything that is ready.',
                    '**Music that recovers.** A song that will not play is tried from another source, then on another music server, before it is skipped. There are ten music servers to fall back on instead of two.',
                ],
            },
            {
                emoji: 'settings',
                title: 'Fixed',
                items: [
                    'Lockpicks and padlocks did nothing. A lockpick now makes your next robbery work 70% of the time, and a padlock stops the next one against you.',
                    'Work and crime shared one timer, so doing one locked the other for an hour.',
                    'Feeding a pet you could not afford, or collecting from a business you did not own, still started the timer.',
                    'The challenge said "already claimed" the second time you looked at it.',
                    'The inventory listed your pet, job and shares as items.',
                    'A balance near two billion made economy commands fail.',
                ],
            },
        ],
    },
    {
        number: 39,
        version: '5.32.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-17',
        title: 'rival in numbers',
        headline: 'Every total rival keeps, across every server it is in, with the records for each. And rival\'s new logo on its cards.',
        sections: [
            {
                emoji: 'chart',
                title: 'New',
                items: [
                    { text: '**rival in numbers.** Pick an area from the menu on the bot card: commands, servers, tickets, giveaways, moderation, server activity, levels and economy, community, or utility. Each one opens with its biggest total, then the rest.', how: '/bot info' },
                    '**Commands.** How many have been run, how many each command has had, the busiest day, and how they split between moderation, utility, fun and the rest. Counted since usage tracking began in 5.31.0.',
                    '**Tickets and giveaways.** Tickets opened ever, open right now and closed. Giveaways run, running now, entries ever, and the most entries one giveaway has had.',
                    '**Records.** Every area lists its highest numbers: the most in one day, the biggest single one, the longest. Numbers and dates only. No server and no person is ever named.',
                    '**On the website too.** The same numbers, with a 30-day chart of commands, at bounty.rest/status.',
                ],
            },
            {
                emoji: 'image',
                title: 'Better',
                items: [
                    '**New logo on rival\'s cards.** The casino tables, welcome cards, quote cards, the bot card and the logo emoji use the new bunny.',
                ],
            },
        ],
    },
    {
        number: 38,
        version: '5.31.1',
        tags: ['Improvement'],
        date: '2026-11-17',
        title: 'Security update',
        headline: 'A security pass over bounty.rest and the link between the website and rival. Nothing changes in how you use either.',
        sections: [
            {
                emoji: 'shield2',
                title: 'Safer',
                items: [
                    '**The dashboard\'s link to rival is sealed.** Every change you make on bounty.rest now reaches rival signed for you, for that one setting, and only once, so a request cannot be copied, altered or replayed on the way.',
                    '**Other sites can\'t act as you.** bounty.rest refuses to be shown inside another site, and refuses any change that did not start on its own pages.',
                    '**Support staff are checked by Discord ID.** Nobody can pass as staff on support.bounty.rest by taking a name.',
                    '**Screenshots are checked.** An attachment on a support question has to be a real picture, uploaded by the person posting it.',
                    '**Limits on repeat requests**, so one person or one script can\'t flood the site.',
                ],
            },
        ],
    },
    {
        number: 37,
        version: '5.31.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-17',
        title: 'New cards, AI settings and your own lists',
        headline: 'A new look for rival\'s personal cards, with the bunny on them, plus AI settings, a usage card, saved messages, a to-do list and two right-click commands.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'New',
                items: [
                    { text: '**AI settings.** Choose how long the AI\'s answers are, its tone, its language, and give it a few lines to always keep in mind.', how: '/ai config' },
                    { text: '**Your usage.** How many commands you have run, your streak, the last 7 days, your most used commands and what is left of today\'s AI.', how: '/settings usage' },
                    { text: '**Save Message.** Right-click (or long-press) any message, then Apps › Save Message. Read them back any time, even if the message is deleted later.', how: '/tools saved' },
                    { text: '**Remind Me.** Right-click a message, then Apps › Remind Me, and say when. The reminder comes by DM with a button back to the message.' },
                    { text: '**A to-do list** that follows you everywhere: add, tick off and clear, all on the card.', how: '/tools todo' },
                    { text: '**Is Discord down?** The live status in one card.', how: '/discord status' },
                    { text: '**Song links.** Paste a song or album link and get it on every platform.', how: '/tools songlink' },
                ],
            },
            {
                emoji: 'bolt',
                title: 'Better',
                items: [
                    { text: '**Reminders read real times**: `in 2h`, `tomorrow 9am`, `friday 8pm`, `25 dec 18:30`, in your own time zone, up to a year ahead. A reminder that goes off has snooze buttons.', how: '/remind' },
                    { text: '**Website security is a graded report** (A+ to F) with a dropdown: HTTPS and certificate, headers, cookies, DNS and email, domain and hosting, published files.', how: '/websecurity' },
                    { text: '**Weather** shows the next hours or the week ahead, with a °C / °F switch it remembers.', how: '/lookup weather' },
                    { text: 'Your AI allowance is shown as bars.', how: '/ai limits' },
                ],
            },
            {
                emoji: 'info',
                title: 'Good to know',
                items: [
                    'AI settings, saved messages and the to-do list are private: on slash only you see them, and typed with the prefix in a server they go to your DMs.',
                    'Usage is counted from this update on.',
                    'The right-click commands can take up to an hour to appear, like any new slash command.',
                ],
            },
        ],
    },
    {
        number: 36,
        version: '5.30.0',
        tags: ['Changed'],
        date: '2026-11-17',
        title: 'New logo',
        headline: 'rival has a new logo: a plain bunny, in the same white and grey as everything else.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'What changed',
                items: [
                    { text: "**The logo** on rival's own cards is the new bunny: bot info, the changelog, card games, welcome cards and quotes.", how: '/botinfo' },
                    'It shows up on its own, with no background, the same as before.',
                ],
            },
            {
                emoji: 'info',
                title: 'Good to know',
                items: [
                    'Nothing else moved: the banners, icons, colours and every setting are as they were.',
                ],
            },
        ],
    },
    {
        number: 35,
        version: '5.29.0',
        tags: ['Changed'],
        date: '2026-11-16',
        title: 'New look',
        headline: 'rival has a new logo and a cleaner look: white and grey everywhere, no blue.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'What changed',
                items: [
                    { text: "**New logo and banner** on rival's own cards: bot info, the changelog, card games and stats.", how: '/botinfo' },
                    { text: '**Icons**: every icon is white with grey details. The help menu uses the same set as everything else.', how: '/help' },
                    '**Buttons** are grey instead of blue. Green and red stay for confirm and delete.',
                    { text: '**Premium** cards wear silver instead of gold, with a new banner.', how: '/premium' },
                    '**Cards**: welcome cards are graphite unless you set your own colour, and the Avatars stats layout, poll cards, ticket transcripts and the growth chart lost their blue and purple.',
                ],
            },
            {
                emoji: 'info',
                title: 'Good to know',
                items: [
                    'The three status lights (working, slow, down) keep their green, amber and red.',
                    "Discord's own profile badges keep their colours.",
                    'Your own choices are untouched: embed colours, welcome card colours, name effects and quote themes.',
                    'New ticket panels get a grey button. A panel saved from the dashboard keeps the colour it was saved with.',
                ],
            },
        ],
    },
    {
        number: 34,
        version: '5.28.0',
        tags: ['Changed'],
        date: '2026-11-16',
        title: 'Every command is free',
        headline: 'No command needs Premium any more. Premium is now the extras on top: more looks, your own colours, bigger limits, faster timers.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Now free for everyone',
                items: [
                    { text: '**Pro tools**: emoji packs, transcripts and member, role, channel, invite and ban exports.', how: '/pro emojis' },
                    { text: '**Auto-posting**: pfp and banner channels on a timer, and username drops.', how: '/pfps channel' },
                    'Free runs two auto-post channels of each kind, every 10 minutes or slower; transcripts hold 100 messages and member lists 500 rows.',
                ],
            },
            {
                emoji: 'crown',
                title: 'What Premium adds',
                items: [
                    { text: '**Stats layouts**: the Compact and Avatars looks for the server stats card.', how: '/server stats config' },
                    { text: '**Your own welcome cards**: your colour and background picture.', how: '{p}welcome card color #5865f2' },
                    { text: "**Name effects**: Discord's Gradient, Neon, Toon, Pop, Glow, Prism and Gummy on rival's name. Fonts, lettering and frames stay free.", how: '/customise namestyle effect:Neon' },
                    { text: '**Telegram extras**: bubble colours, the phone keyboard and a typed draft.', how: '/generate-social fake-telegram-chat keyboard:True' },
                    '**Faster auto-posting**: ten channels of each kind, as often as every minute.',
                    '**Full exports**: the sticker pack, transcripts up to 2,000 messages and whole member lists.',
                    'Everything Premium already had stays: Realism on generators, deep lookups, AI models, longer stats history and the rest.',
                ],
            },
        ],
    },
    {
        number: 33,
        version: '5.27.0',
        tags: ['New'],
        date: '2026-11-16',
        title: 'Stats, your way',
        headline: 'The server stats card now comes in three layouts, picked per server, and voice channels are ranked too.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Server stats layouts',
                items: [
                    { text: '**Pick a layout** for your server: a panel shows the card with your real numbers and saves as you choose. Needs Manage Server.', how: '/server stats config' },
                    { text: '**Rival**: the near-black card with the activity chart and three top-5 lists (the one you know).', how: '/server stats config layout:Bounty' },
                    { text: '**Compact**: a small grey card with the numbered top 3 for messages and voice.', how: '/server stats config layout:Compact' },
                    { text: '**Avatars**: a slate card with profile pictures, the leader of each list lit up, and the view and lookback in the corner.', how: '/server stats config layout:Avatars' },
                    { text: '**Opening lookback**: choose whether the card opens on 24 hours, 7, 14 or 30 days.', how: '{p}server stats config avatars 30d' },
                    '**Top voice channels** are counted from this update on, and shown on the Compact and Avatars layouts.',
                    'On the slash menu the card itself is now `/server stats view`. Typed, `{p}server stats` works too.',
                ],
            },
        ],
    },
    {
        number: 32,
        version: '5.26.0',
        tags: ['New'],
        date: '2026-11-16',
        title: 'Telegram, faked',
        headline: 'Five Telegram generators: a conversation with the text bar and keyboard, the chat list, a channel, profile pages and the call history.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Telegram generators',
                items: [
                    { text: '**Conversation**: full iPhone screen with the header, wallpaper, gradient bubbles, read ticks and the text bar. `>` is you, `^` replies to the message before, `#` is a date pill.', how: '/generate-social fake-telegram-chat messages:yo | >what | >^one sec' },
                    { text: '**Keyboard and draft**: show the phone keyboard with text typed in the bar, not sent yet.', how: '{p}generate telegram-chat hey | >hi --keyboard --draft "typing this"' },
                    { text: '**Chat list**: the Chats tab with unread counts, muted chats, verified ticks, read ticks and the audio bar.', how: '/generate-social fake-telegram-chats' },
                    { text: '**Channel**: posts with views, grey pills like Channel created, and the Broadcast, Mute or Join bar.', how: '/generate-social fake-telegram-channel' },
                    { text: '**Profile**: a person or a channel, with a round picture or the full photo header, share link, description and the owner rows.', how: '/generate-social fake-telegram-profile type:Channel' },
                    { text: '**Call history**: the Calls tab with outgoing, incoming, missed and video calls.', how: '/generate-social fake-telegram-calls' },
                    'Every one has **Customize**: bubble colour, keyboard, read ticks, just-the-bubbles, clock, audio bar, owner or visitor view.',
                ],
            },
        ],
    },
    {
        number: 31,
        version: '5.25.0',
        tags: ['New'],
        date: '2026-11-16',
        title: 'Cards on the table',
        headline: 'Blackjack and poker are now played with real cards and buttons, and welcome messages can come with a picture card.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Casino',
                items: [
                    { text: '**Blackjack** is a picture of the table now: a real shuffled deck, Hit, Stand and Double, dealer stands on 17, blackjack pays 3 to 2.', how: '/gamble blackjack 500' },
                    { text: "**Poker**: heads-up Texas hold'em against rival. See your cards and the flop, then Call, Raise or Fold. Best five of seven wins.", how: '/gamble poker 250' },
                    '**Play again** with the same bet in one tap. An idle hand finishes itself after two minutes.',
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Welcome cards',
                items: [
                    { text: '**Picture cards** for welcome, goodbye and boost messages: avatar, server name, @username and member number, over your server banner.', how: '{p}welcome card on' },
                    { text: '**Your colours**: pick the accent and a background image.', how: '{p}welcome card color #5865f2' },
                ],
            },
        ],
    },
    {
        number: 30,
        version: '5.24.0',
        tags: ['New'],
        date: '2026-11-15',
        title: 'Style rival\'s name',
        headline: 'A new /customise namestyle: give rival Discord\'s own name fonts and effects in your server, plus lettering, frames and colours, with a live preview.',
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Name style',
                items: [
                    { text: '**Discord name styles**: Discord\'s own 12 fonts (Tempo, Sakura, Jellybean, Modern, Medieval, 8Bit, Vampyre, Monkey Bars, Mainframe, Headbang, Journal) and 8 effects (Solid, Gradient, Neon, Toon, Pop, Glow, Prism, Gummy) on rival\'s name.', how: '/customise namestyle discord_font:8Bit effect:Neon color:#00ffcc' },
                    { text: '**25 lettering styles**: script, gothic, bubble, outline, small caps, monospace, wide, tiny, upside down and more. They show for everyone, Nitro or not.', how: '/customise namestyle font:Bold script' },
                    { text: '**25 frames**: sparkles, wings, hearts, brackets, crowns, flames…', how: '/customise namestyle frame:Wings' },
                    { text: '**Colour**: any hex, a two-colour gradient on servers with role styles, or holographic and named styles with Premium.', how: '/customise namestyle color:#ff0080 color2:#7928ca' },
                    { text: '**Builder**: run it with no options for menus, a live preview, Random, Apply and Reset.', how: '/customise namestyle' },
                    { text: '**Reset**: put the name, style and colour back.', how: '/customise namestyle reset:True' },
                    '**Moved**: /botprofile is now /customise profile on the slash menu. Typed `{p}botprofile` still works.',
                ],
            },
        ],
    },
    {
        number: 29,
        version: '5.23.3',
        tags: ['Improvement'],
        date: '2026-11-15',
        title: 'Roblox\'s new top bar',
        headline: 'The fake Roblox player list and chat now show Roblox\'s redesigned top bar, with the menu open, voice chat and Studio\'s white playtest bar as options.',
        sections: [
            {
                emoji: 'roblox',
                title: 'Roblox generators',
                items: [
                    { text: '**New top bar**: the Roblox button and the rounded bar with the menu and chat buttons, like the game today.', how: '/generate fake-roblox-chat' },
                    { text: '**Menu open**: the menu panel with Report, Self View, Capture, Leaderboard, Emotes, Inventory and Respawn.', how: '{p}generate roblox-players Roblox builderman --topbar menu' },
                    { text: '**Playtesting**: the white bar, with or without the "Ready to playtest?" card.', how: '{p}generate roblox-chat builderman: hi --topbar popup' },
                    { text: '**Voice chat**: adds the muted mic to the bar.', how: '{p}generate roblox-chat builderman: hi --voice' },
                ],
            },
        ],
    },
    {
        number: 28,
        version: '5.23.2',
        tags: ['Fix', 'Improvement'],
        date: '2026-11-15',
        title: 'Lookups are back',
        headline: 'Every lookup now runs on rival\'s own lookup engine, talking to each platform directly, so profiles, music, crypto and more work again.',
        sections: [
            {
                emoji: 'search',
                title: 'Lookups',
                items: [
                    { text: '**Social profiles and posts**: Instagram, TikTok, Snapchat, X, Bluesky, Reddit and Telegram.', how: '{p}tiktok khaby.lame' },
                    { text: '**Music**: Spotify, Apple Music, SoundCloud and Genius, with plain and synced lyrics.', how: '{p}lookup genius lyrics bohemian rhapsody' },
                    { text: '**Streams and video**: Twitch, Kick clips and YouTube channels, videos and comments.', how: '{p}lookup twitch profile shroud' },
                    { text: '**Games and crypto**: Valorant ranks and matches, Minecraft profiles, live coin prices and charts.', how: '{p}lookup crypto chart bitcoin 30' },
                    { text: '**Direct media links** from TikTok, X, Reddit and Bluesky posts.', how: '{p}lookup media <link>' },
                    '**Retired**: Instagram reels, trending, comments, downloads and search, X timelines, video transcripts, Spotify featured playlists and scroll recordings. No free source offers them any more.',
                ],
            },
        ],
    },
    {
        number: 27,
        version: '5.23.1',
        tags: ['Improvement'],
        date: '2026-11-15',
        title: 'New look for server activity',
        headline: 'The /activity server cards have a design of their own: headline figures, one smooth chart and ranked lists that show how far behind the leader everyone is.',
        sections: [
            {
                emoji: 'chart',
                title: 'Activity',
                items: [
                    { text: '**Overview**: messages (with the change against the first half of the window), voice hours, messages per day and the busiest day, then the activity chart and the top members, channels and voice.', how: '/activity server' },
                    { text: '**Every view** (messages, voice, reactions, growth, one channel) uses the same cards, with a bar under each name.', how: '/activity messages' },
                    { text: '**Controls**: the view menu has icons and a line about each view, and the clock button now says the lookback it is on.', how: '/activity server 30d' },
                ],
            },
        ],
    },
    {
        number: 26,
        version: '5.23.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-15',
        title: 'Polls that look like Discord\'s',
        headline: 'A new /poll: the same card as Discord\'s own poll, with every kind of poll on top. Single or multiple choice, yes or no, star ratings and quizzes, anonymous or hidden results, and a builder with a live preview.',
        sections: [
            {
                emoji: 'poll',
                title: 'Polls',
                items: [
                    { text: '**Looks like Discord\'s poll**: the question, answers with result bars and percentages, your vote outlined in blurple, and the winner in green when it ends.', how: '/poll create' },
                    { text: '**Every kind**: single choice, multiple choice (with a limit), yes or no, 1 to 5 star ratings with the average, quizzes that reveal the right answer, or Discord\'s own poll.', how: '/poll create type:quiz answer:2' },
                    { text: '**Settings**: anonymous, results hidden until the end, votes locked once cast, only one role can vote, ping a role, post in another channel, a thread for discussion, and no end date.', how: '/poll create anonymous:true hide_results:true' },
                    { text: '**Poll builder**: pick the type, write the answers and change any setting from a private panel with a live preview, then post it.', how: '/poll config' },
                    { text: '**Voters, Results and End poll** buttons on the card, and the result posted as a reply when it ends.', how: '/poll end' },
                ],
            },
        ],
    },
    {
        number: 25,
        version: '5.22.1',
        tags: ['Improvement', 'Fix'],
        date: '2026-11-15',
        title: 'A new /settings',
        headline: 'Every personal setting in one panel you can change without typing a command, and private replies that actually stay private.',
        sections: [
            {
                emoji: 'settings',
                title: 'Settings',
                items: [
                    { text: '**New panel**: privacy, look & time and connections in one place. Toggle private replies, media consent and history, set your colour, timezone and Last.fm, and pick your AI model.', how: '/settings' },
                    { text: '**Hide your name & avatar history** from other people, or delete it all.', how: '/settings history' },
                    { text: '**Private replies** now hide every slash answer, not just slow ones. Polls, would-you-rather and the music player stay public.', how: '/settings private on' },
                ],
            },
        ],
    },
    {
        number: 24,
        version: '5.22.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-15',
        title: 'Social generators',
        headline: 'Fake X posts and profiles, TikTok inboxes, chats and videos, and Roblox profiles, player lists, Esc menus and in-game chat. All editable after they are made.',
        sections: [
            {
                emoji: 'twitter',
                title: 'X (Twitter)',
                items: [
                    { text: '**Fake posts**: just the post, or the full page with a reply box and threaded replies. Light, dim and dark, blue, gold or grey tick.', how: '/generate-social fake-tweet' },
                    { text: '**Fake profiles** with banner, bio, follower counts and a pinned post.', how: '/generate-social fake-twitter-profile' },
                ],
            },
            {
                emoji: 'music2',
                title: 'TikTok',
                items: [
                    { text: '**Inbox and chats**: the message list with unread badges and "Send a wave" buttons, or one conversation.', how: '/generate-social fake-tiktok-messages' },
                    { text: '**Videos** as they look while you scroll, with likes, comments, saves and shares.', how: '/generate-social fake-tiktok-video' },
                ],
            },
            {
                emoji: 'roblox',
                title: 'Roblox',
                items: [
                    { text: '**Profiles** with the real avatar, connections and followers, all editable.', how: '/generate-social fake-roblox-profile' },
                    { text: '**Player lists**: the top-right list with leaderboard columns and teams, a player card (Friend Request, Examine Avatar, Block, Report Abuse) or the Esc menu.', how: '/generate-social fake-roblox-players' },
                    { text: '**In-game chat** with Roblox name colours and system lines.', how: '/generate-social fake-roblox-chat' },
                    { text: '**Verified badge** now uses Roblox\'s own blue badge.', how: '/roblox user name' },
                ],
            },
            {
                emoji: 'settings',
                title: 'Customize panel',
                items: [
                    { text: '**Every generator** has a colourless Customize panel with white icons: change anything after the picture is made.', how: 'Press Customize under any generated picture' },
                    { text: '**/generate** was getting full, so the social ones live under **/generate-social**. The typed commands are the same as before.', how: '{p}generate fake-tweet hello' },
                ],
            },
        ],
    },
    {
        number: 23,
        version: '5.21.0',
        tags: ['New', 'Improvement', 'Fix'],
        date: '2026-11-15',
        title: 'VoiceMaster, 24/7 music & a new site',
        headline: 'A new VoiceMaster panel you can fully customise, music that lives in one channel, new player cards and a rebuilt bounty.rest.',
        sections: [
            {
                emoji: 'volume',
                title: 'VoiceMaster',
                items: [
                    { text: '**New interface** with custom icons for lock, ghost, claim, limit, rename, permit, reject and transfer.', how: '{p}voicemaster interface' },
                    { text: '**Make it yours**: buttons, a select menu or reactions, pick which controls show and in what order.', how: '{p}voicemaster config (or {p}voicemod config)' },
                    { text: '**Live voice leaderboard** that updates itself with the top talkers.', how: '{p}voicemaster config → Leaderboard' },
                ],
            },
            {
                emoji: 'music2',
                title: 'Music',
                items: [
                    { text: '**24/7 music home**: pick a channel and rival stays there and plays, instead of following people into their own rooms.', how: '{p}music home #channel' },
                    { text: '**New player cards**: album cover and title on a clean see-through card, a real progress bar with a live countdown, and matching grey buttons with white icons.', how: '/play a song' },
                ],
            },
            {
                emoji: 'roblox',
                title: 'Lookups & info',
                items: [
                    { text: '**/roblox user** shows verified, Premium and Roblox badges with proper icons.', how: '/roblox user name' },
                    { text: '**/botinfo** really updates live now, and switching tabs no longer stacks images.', how: '/botinfo' },
                ],
            },
            {
                emoji: 'globe',
                title: 'bounty.rest',
                items: [
                    { text: '**Rebuilt website**: new home page, a live status page with performance charts, every command straight from the bot, and much bigger docs.', how: 'bounty.rest' },
                    { text: '**Dashboard fixed**: logging in on bounty.rest now reaches the bot securely, and the overview shows live 24h, 7d, 30d and 90d stats.', how: 'bounty.rest/dashboard' },
                ],
            },
        ],
    },
    {
        number: 22,
        version: '5.20.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-14',
        title: 'Premium gets loaded',
        headline: 'No new commands: Premium now adds a lot more to the ones you already use. Free stays exactly as it was.',
        sections: [
            {
                emoji: 'chart',
                title: 'Server stats',
                items: [
                    { text: '**Members**: 90-day and yearly movement, how many new joiners stayed, the busiest join hour and day, new-account joins and when you hit the next milestone.', how: '{p}server members' },
                    { text: '**Growth** becomes a 30-day chart with the member line and join/leave bars. **Joins** shows the whole week with account ages; **leaves** shows how long people stayed.', how: '{p}server growth · {p}server joins' },
                    { text: '**Server health** in server info, **90-day and 6-month** activity, backfill up to 180 days, and **20 counters** with messages today, joins this week, leaves today and emojis.', how: '{p}activity server 90d · {p}counters add messages' },
                ],
            },
            {
                emoji: 'search',
                title: 'Lookups',
                items: [
                    { text: '**15 more biolink sites** (feds.lol, miwa.lol, ysn.lol, slat.cc, Carrd, Lnk.Bio, AllMyLinks, Taplink…), or paste any biolink.', how: '{p}bio link https://feds.lol/name' },
                    { text: '**Deep look** on /discord user: server tag, avatar decoration, nameplate, name style, name history and their activity here.', how: '{p}discord user @someone, then the menu' },
                ],
            },
            {
                emoji: 'game',
                title: 'Roblox (everyone)',
                items: [
                    { text: '**/roblox user** checks email verification properly, falls back to Rolimons for online status, shows Premium from Rolimons too, and gets **Avatar Details**, **Outfits** and **Recent Game Badges** in its menu.', how: '/roblox user name, then the View menu' },
                    { text: 'Groups show rank and owner, games show descriptions and dates, and previous usernames go back 500 names. New: **devex**, **tax** and clothing **template**.', how: '/roblox devex 30k · /roblox tax 1000' },
                ],
            },
            {
                emoji: 'image',
                title: 'Generators, embeds, bot & AI',
                items: [
                    { text: '**Realism** on every /generate image: iPhone or Android status bar with your clock and battery, phone resolution, screenshot compression.', how: 'Customize → ⭐ Realism' },
                    { text: '**Embed builder**: import JSON from Discohook, send under any name and avatar, or let AI write it.', how: '{p}embed create → JSON & tools' },
                    { text: '**Bot styles**: holographic or gradient presets for rival\'s name, and a drawn preview of how it looks in your server.', how: '/botprofile color holographic · /botprofile view' },
                    { text: '**AI** remembers 3× more for 3 hours, answers run about twice as long, and catch-ups read up to 500 messages.', how: '{p}ai tldr 500' },
                ],
            },
        ],
    },
    {
        number: 21,
        version: '5.19.0',
        tags: ['New', 'Improvement'],
        date: '2026-11-14',
        title: 'Premium, pfps & drops',
        headline: 'Three new fakes, auto-posting pfp and banner channels, username drops, a brand new Premium, and this changelog.',
        sections: [
            {
                emoji: 'image',
                title: 'New generators',
                items: [
                    { text: '**Fake report**: Discord\'s "You broke Discord\'s rules" notice, made to look exactly like the real one.', how: '/generate fake-report message: test reason: Spam, then Customize' },
                    { text: '**Fake member list**: real avatars, status dots and role colours, with an optional ONLINE heading.', how: '/generate fake-member-list users: @a @b status: Online' },
                    { text: '**Fake Discord server**: any server from an invite, as the iPhone server sheet, the iPhone invite screen, the desktop invite or the desktop profile.', how: '/generate fake-discord-server invite: discord.gg/bountys view: Mobile invite' },
                ],
            },
            {
                emoji: 'camera',
                title: 'Pfp & banner channels',
                items: [
                    { text: 'Girl, boy, anime, edgy, aesthetic, cartoon and matching pfps and banners, posted on their own from Pinterest and Google, each in its own channel.', how: '/pfps channel category: Girl channel: #girl-pfps every: 2 minutes' },
                    { text: 'Grab one right now, any time.', how: '/pfps random category: Boy · /banners random category: Anime' },
                ],
            },
            {
                emoji: 'prem_target',
                title: 'Username drops',
                items: [
                    { text: 'Free Discord usernames (4+ letters) and unused vanity URLs, dropped into a channel as they are found.', how: '/username drop channel: #drops · /username check name: kavo' },
                ],
            },
            {
                emoji: 'prem_crown',
                title: 'rival Premium',
                items: [
                    { text: 'Premium commands now have a ⭐ in their description. Run one without premium and you get a private card with buy buttons.', how: '{p}premium to see your status, perks and prices' },
                    'A brand new premium panel and buy card with the bounty.rest banner and custom icons.',
                ],
            },
            {
                emoji: 'chat',
                title: 'Support & suggestion forums',
                items: [
                    { text: 'rival now answers posts in the support forum itself: answers with **Fixed it** / **Still broken**, command cards, a live status card, and a handoff to the team with Claim, Mark known issue, Hand back and Close. Suggestions get a number, votes and a status.', how: '{p}helper settings (rival developers)' },
                ],
            },
            {
                emoji: 'brush',
                title: 'Make rival yours',
                items: [
                    { text: 'Change the colour of rival\'s name in your server, gradients included on boosted servers.', how: '/botprofile color color: #ff0080 · /botprofile nick name: Sheriff' },
                    { text: '`/changelog` (you are reading it) shows every recent update.', how: '/changelog, then Older / Newer' },
                ],
            },
        ],
    },
    {
        number: 20,
        version: '5.18.0',
        tags: ['Improvement', 'Fix'],
        date: '2026-11-07',
        title: 'Discord badges & bounty.rest',
        headline: "Discord's own badges (account age too), a new home at bounty.rest, and commands that answer everywhere.",
        sections: [
            {
                emoji: 'sparkle2',
                title: 'Discord badges',
                items: [
                    "`{p}userinfo`, `{p}badges` and `/discord user` show Discord's real badge icons: HypeSquad houses, early supporter, bug hunter, active developer, Nitro, your server-boost level, and your **account age** badge, from Seed at 1 year to Primordial at 10+.",
                    '`{p}badges` also says when your next account age badge arrives.',
                    '`{p}discord badgelist` shows all 84, including the new streaming, game time, game variety and gifting badges. `{p}discord badgelist age` lists one group in full. Put one in a tag or a vanity message with `{badge:age_primordial}`.',
                ],
            },
            {
                emoji: 'sparkle2',
                title: 'Fake messages',
                items: ['`{p}generate fake-message` and `convo` fetch emoji by name: `:pepe:` from this server or any server rival is in, every Discord shortcode, and emoji links. No more watermark.'],
            },
            {
                emoji: 'link2',
                title: 'bounty.rest',
                items: ["rival's website and dashboard live at **bounty.rest** now, and its status says so."],
            },
            {
                emoji: 'check2',
                title: 'Fixes',
                items: [
                    'Added rival to your account? `/tools`, `/search` and the rest now answer in every server and DM, not only ones rival is in.',
                    '`/log set` picks what to log from a list, and `/log pause`, `resume`, `test` and `reset` are back.',
                    '`{p}embedcolor` now colours the help menu and role menus too, and `{p}embedcolor reset` undoes it.',
                ],
            },
        ],
    },
    {
        number: 19,
        version: '5.17.0',
        tags: ['New'],
        date: '2026-11-06',
        title: 'Tools, tags & vanity roles',
        headline: 'Everyday tools in one place, reusable replies, and a reward for members who rep your server.',
        sections: [
            {
                emoji: 'puzzle',
                title: 'New commands',
                items: [
                    { text: '`{p}tools` groups DNS, screenshots, time and more under one command.', how: '{p}tools' },
                    { text: '`{p}tag` saves replies your server uses again and again.', how: '{p}tag add rules Read #rules first' },
                    { text: '`{p}vanity` gives a role to members with your vanity in their status.', how: '{p}vanity' },
                    { text: '`{p}webhook` manages this server\'s webhooks.', how: '{p}webhook' },
                ],
            },
        ],
    },
];

/** The newest update (what `,updatelog` posts). */
export const UPDATE_LOG = UPDATES[0];
