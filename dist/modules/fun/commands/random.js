/**
 * Random: generators (numbers, dice, cards, names, colours…) and party prompts (would you rather, truth,
 * dare, topics, jokes, facts…). Everything is local: no keys, no network, and crypto-grade randomness.
 */
import { randomInt, randomUUID } from 'node:crypto';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';

const pick = (list) => list[randomInt(list.length)];
const num = (raw, fallback) => {
    if (raw === undefined || raw === '')
        return fallback;
    const n = Number(String(raw).replace(/,/g, ''));
    if (!Number.isInteger(n))
        throw new UsageError('Use whole numbers.');
    return n;
};
const clean = (s) => String(s).replace(/@/g, '@​');
const words = (ctx) => ctx.args.join(' ').split(/\s*[,|]\s*|\s+/).map((x) => x.trim()).filter(Boolean);

const NAMES = ['Alex', 'Sam', 'Jordan', 'Riley', 'Casey', 'Morgan', 'Taylor', 'Jamie', 'Avery', 'Quinn', 'Rowan', 'Charlie', 'Skyler', 'Harper', 'Ellis', 'Reese', 'Finley', 'Sage', 'Remy', 'Nova', 'Kai', 'Milo', 'Luna', 'Theo', 'Iris', 'Ezra', 'Maya', 'Leo', 'Zara', 'Felix'];
const ADJ = ['silent', 'cosmic', 'frosty', 'neon', 'lucky', 'sneaky', 'golden', 'midnight', 'crimson', 'electric', 'fuzzy', 'rapid', 'ancient', 'tiny', 'mighty', 'velvet', 'pixel', 'shadow', 'solar', 'wild'];
const NOUN = ['falcon', 'otter', 'panda', 'comet', 'wizard', 'ninja', 'pirate', 'tiger', 'phoenix', 'raven', 'lynx', 'dragon', 'sloth', 'koala', 'wolf', 'gecko', 'turtle', 'rocket', 'cactus', 'waffle'];
const COUNTRIES = ['Japan', 'Brazil', 'Canada', 'Kenya', 'Norway', 'Peru', 'Vietnam', 'Morocco', 'Iceland', 'New Zealand', 'Portugal', 'Mexico', 'Egypt', 'South Korea', 'Chile', 'Greece', 'India', 'Ireland', 'Argentina', 'Thailand', 'Finland', 'Ghana', 'Croatia', 'Australia'];
const ANIMALS = ['axolotl', 'capybara', 'red panda', 'pangolin', 'otter', 'quokka', 'narwhal', 'fennec fox', 'snow leopard', 'manatee', 'hedgehog', 'octopus', 'penguin', 'sloth', 'chameleon', 'koala', 'platypus', 'tapir', 'meerkat', 'seal'];
const FOODS = ['pizza', 'sushi', 'tacos', 'ramen', 'burgers', 'pasta', 'curry', 'pancakes', 'dumplings', 'nachos', 'falafel', 'pho', 'fish and chips', 'paella', 'kebab', 'burritos', 'waffles', 'mac and cheese', 'pad thai', 'shawarma'];
const POWERS = ['teleportation', 'invisibility', 'time travel (only 5 minutes back)', 'talking to animals', 'never needing sleep', 'perfect aim', 'flight (but only 2 metres up)', 'reading minds (only of cats)', 'super speed', 'instant learning', 'controlling the weather', 'shapeshifting', 'unlimited wifi anywhere', 'pausing time', 'breathing underwater'];
const JOBS = ['astronaut', 'chef', 'game developer', 'marine biologist', 'detective', 'pilot', 'architect', 'zookeeper', 'DJ', 'firefighter', 'video editor', 'baker', 'park ranger', 'stunt double', 'museum curator', 'race engineer', 'tattoo artist', 'volcanologist'];
const EMOJI = ['😀', '😂', '🥹', '😎', '🤔', '🤯', '🥶', '🤠', '👻', '👽', '🤖', '🐸', '🦄', '🐙', '🍕', '🌮', '🍩', '⚡', '🔥', '🌈', '🎮', '🎲', '🚀', '🪐', '💎', '🧃', '🫠', '🦖', '🐧', '🍉'];
const SUITS = ['♠️', '♥️', '♦️', '♣️'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

const GEN = [
    ['number', 'A random number (default 1 to 100)', 'random gen number [min] [max]', (ctx) => {
        let lo = num(ctx.args[0], 1), hi = num(ctx.args[1], ctx.args[0] !== undefined && ctx.args[1] === undefined ? undefined : 100);
        if (hi === undefined) { hi = lo; lo = 1; }
        if (lo > hi) [lo, hi] = [hi, lo];
        if (hi - lo > 1e12) throw new UsageError('Keep the range under a trillion.');
        return `🎯 **${(lo + randomInt(hi - lo + 1)).toLocaleString('en-GB')}** (${lo.toLocaleString('en-GB')} to ${hi.toLocaleString('en-GB')})`;
    }],
    ['coin', 'Flip a coin (or several)', 'random gen coin [count]', (ctx) => {
        const n = Math.min(Math.max(num(ctx.args[0], 1), 1), 100);
        const flips = Array.from({ length: n }, () => (randomInt(2) ? 'Heads' : 'Tails'));
        return n === 1 ? `🪙 **${flips[0]}**` : `🪙 ${flips.map((f) => f[0]).join(' ')}\n**${flips.filter((f) => f === 'Heads').length}** heads, **${flips.filter((f) => f === 'Tails').length}** tails`;
    }],
    ['d4', 'Roll a 4-sided die', null, () => `🎲 **${1 + randomInt(4)}** on a d4`],
    ['d6', 'Roll a 6-sided die', null, () => `🎲 **${1 + randomInt(6)}** on a d6`],
    ['d8', 'Roll an 8-sided die', null, () => `🎲 **${1 + randomInt(8)}** on a d8`],
    ['d10', 'Roll a 10-sided die', null, () => `🎲 **${1 + randomInt(10)}** on a d10`],
    ['d12', 'Roll a 12-sided die', null, () => `🎲 **${1 + randomInt(12)}** on a d12`],
    ['d20', 'Roll a 20-sided die', null, () => { const r = 1 + randomInt(20); return `🎲 **${r}** on a d20${r === 20 ? ' — natural 20!' : r === 1 ? ' — critical fail' : ''}`; }],
    ['d100', 'Roll percentile dice', null, () => `🎲 **${1 + randomInt(100)}** on a d100`],
    ['card', 'Draw cards from a shuffled deck', 'random gen card [count]', (ctx) => {
        const n = Math.min(Math.max(num(ctx.args[0], 1), 1), 13);
        const deck = SUITS.flatMap((s) => RANKS.map((r) => `${r}${s}`));
        const hand = [];
        while (hand.length < n) hand.push(deck.splice(randomInt(deck.length), 1)[0]);
        return `🃏 ${hand.join('  ')}`;
    }],
    ['color', 'A random colour', null, () => { const h = randomInt(0x1000000).toString(16).padStart(6, '0'); return `🎨 **#${h.toUpperCase()}** · rgb(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4), 16)})`; }],
    ['uuid', 'A random UUID (v4)', null, () => `🆔 \`${randomUUID()}\``],
    ['letter', 'A random letter', null, () => `🔤 **${String.fromCharCode(65 + randomInt(26))}**`],
    ['hex', 'Random hex bytes', 'random gen hex [bytes]', (ctx) => { const n = Math.min(Math.max(num(ctx.args[0], 16), 1), 64); return `\`${Array.from({ length: n }, () => randomInt(256).toString(16).padStart(2, '0')).join('')}\``; }],
    ['ip', 'A random IPv4 address (made up)', null, () => `🌐 \`${[10 + randomInt(213), randomInt(256), randomInt(256), 1 + randomInt(254)].join('.')}\``],
    ['mac', 'A random MAC address (made up)', null, () => `🖧 \`${Array.from({ length: 6 }, (_, i) => (i === 0 ? (randomInt(64) * 4 + 2) : randomInt(256)).toString(16).padStart(2, '0')).join(':')}\``],
    ['date', 'A random date (default this year)', 'random gen date [year]', (ctx) => { const y = num(ctx.args[0], new Date().getUTCFullYear()); const d = new Date(Date.UTC(y, 0, 1) + randomInt(365) * 86_400_000); return `📅 **${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}**`; }],
    ['time', 'A random time of day', null, () => `🕐 **${String(randomInt(24)).padStart(2, '0')}:${String(randomInt(60)).padStart(2, '0')}**`],
    ['emoji', 'A random emoji', 'random gen emoji [count]', (ctx) => Array.from({ length: Math.min(Math.max(num(ctx.args[0], 1), 1), 20) }, () => pick(EMOJI)).join(' ')],
    ['name', 'A random first name', null, () => `👤 **${pick(NAMES)}**`],
    ['username', 'A random username idea', null, () => `🏷️ **${pick(ADJ)}${pick(NOUN)}${randomInt(2) ? randomInt(100) : ''}**`],
    ['country', 'A random country', null, () => `🌍 **${pick(COUNTRIES)}**`],
    ['animal', 'A random animal', null, () => `🐾 **${pick(ANIMALS)}**`],
    ['food', 'What to eat', null, () => `🍽️ **${pick(FOODS)}**`],
    ['superpower', 'Your random superpower', null, () => `🦸 Your superpower is **${pick(POWERS)}**`],
];
const PICKERS = [
    ['choose', 'Pick one of your options', 'random pick choose <options>', (ctx) => { const o = words(ctx); if (o.length < 2) throw new UsageError('Give at least two options, separated by commas or spaces.'); return `🤔 I pick **${clean(pick(o))}**`; }],
    ['shuffle', 'Shuffle a list', 'random pick shuffle <items>', (ctx) => { const o = words(ctx); if (o.length < 2) throw new UsageError('Give at least two items.'); for (let i = o.length - 1; i > 0; i--) { const j = randomInt(i + 1); [o[i], o[j]] = [o[j], o[i]]; } return `🔀 ${o.map((x, i) => `${i + 1}. ${clean(x)}`).join('\n')}`; }],
    ['teams', 'Split names into random teams', 'random pick teams <count> <names>', (ctx) => {
        const n = num(ctx.args[0], 2); const names = ctx.args.slice(1).join(' ').split(/\s*[,|]\s*|\s+/).filter(Boolean);
        if (n < 2 || names.length < n) throw new UsageError('Give the number of teams, then at least that many names.', 'Example: `random pick teams 2 alex sam jo kai`');
        for (let i = names.length - 1; i > 0; i--) { const j = randomInt(i + 1); [names[i], names[j]] = [names[j], names[i]]; }
        const teams = Array.from({ length: n }, () => []); names.forEach((x, i) => teams[i % n].push(clean(x)));
        return teams.map((t, i) => `**Team ${i + 1}:** ${t.join(', ')}`).join('\n');
    }],
    ['yesno', 'Yes or no', null, () => pick(['✅ **Yes**', '❌ **No**'])],
    ['member', 'Pick a random member of this server', null, async (ctx) => {
        if (!ctx.guild) throw new UsageError('Use this in a server.');
        // The whole server when it is small enough to fetch, not just the members bounty has in memory.
        if (ctx.guild.members.cache.size < ctx.guild.memberCount && ctx.guild.memberCount <= 5000)
            await ctx.guild.members.fetch().catch(() => undefined);
        const list = [...ctx.guild.members.cache.filter((m) => !m.user.bot).values()];
        if (!list.length) throw new UsageError('I can’t see any members here yet.');
        return `🎯 ${pick(list).toString()}`;
    }],
    ['job', 'A random dream job', null, () => `💼 You should be a **${pick(JOBS)}**`],
];

const P = {
    wyr: ['Would you rather', ['be able to fly or be invisible?', 'always be 10 minutes late or 20 minutes early?', 'have unlimited pizza or unlimited tacos?', 'live without music or without games?', 'know every language or play every instrument?', 'explore space or the deep ocean?', 'never use social media again or never watch another film?', 'have a rewind button or a pause button for life?', 'be famous on TikTok or rich and unknown?', 'only whisper or only shout?', 'fight one horse-sized duck or ten duck-sized horses?', 'have free Wi-Fi everywhere or free food everywhere?', 'live in a treehouse or a houseboat?', 'be the best player on a bad team or the worst on a great one?', 'lose your phone or your wallet?']],
    truth: ['Truth', ['What is the most embarrassing thing in your search history?', 'Who in this server would you trust with a secret?', 'What is a habit you are secretly proud of?', 'What was your worst fashion phase?', 'What is the pettiest reason you stopped talking to someone?', 'What is a song you love but would never admit to?', 'What is the longest you have gone without showering?', 'Have you ever pretended to laugh at a joke you didn’t get?', 'What is your most irrational fear?', 'What is the weirdest dream you remember?', 'Which app do you waste the most time on?', 'What is your guilty-pleasure TV show?', 'What is something you have never told your parents?', 'What is the silliest thing you have cried over?', 'Who was your first online friend?']],
    dare: ['Dare', ['Change your nickname to something the group picks for 1 hour.', 'Send the 5th photo in your gallery (if it is safe!).', 'Type your next 3 messages with your elbows.', 'Talk only in emojis for the next 10 minutes.', 'Send a voice message singing the chorus of any song.', 'Use a pfp the group chooses for a day.', 'Compliment the last person who messaged.', 'Write a two-line poem about the server.', 'Do 10 push-ups and report back.', 'Send your most used emoji 10 times.', 'Speak like a pirate until your next turn.', 'Post your phone’s battery percentage and screen time.', 'Describe yourself in three words, honestly.', 'Rate everyone online out of 10 (nicely).', 'Let someone else write your next status.']],
    nhie: ['Never have I ever', ['stayed up all night gaming.', 'fallen asleep in a class or meeting.', 'sent a message to the wrong chat.', 'pretended to be busy to avoid someone.', 'forgotten a friend’s birthday.', 'eaten food off the floor.', 'rage-quit a game.', 'binge-watched a whole series in one day.', 'lied about my age online.', 'laughed so hard I cried.', 'broken something and hidden it.', 'cut my own hair.', 'got lost in my own city.', 'replied “lol” without laughing.', 'talked to myself in the mirror.']],
    topic: ['Conversation starter', ['What is a small thing that made you happy this week?', 'If you could live in any game world, which would it be?', 'What is the best snack of all time?', 'What skill would you learn instantly if you could?', 'What is an underrated film everyone should watch?', 'If you had a podcast, what would it be about?', 'What is the best purchase you made under £20?', 'What is your go-to comfort food?', 'What is the most useless talent you have?', 'Which fictional character would be your best friend?', 'Cats or dogs, and why?', 'What would your perfect day look like?', 'What is a hill you will die on?', 'What was your favourite toy as a kid?', 'Beach holiday or city break?']],
    mostlikely: ['Who is most likely to', ['become famous?', 'survive a zombie apocalypse?', 'forget their own birthday?', 'get lost on the way to the shop?', 'win the lottery and lose the ticket?', 'start a business?', 'adopt ten cats?', 'stay up until 5am?', 'cry at a film?', 'become a streamer?', 'eat something off the floor?', 'go viral by accident?', 'be late to their own party?', 'win a hot dog eating contest?', 'reply to a message a week later?']],
    thisorthat: ['This or that', ['Morning or night?', 'Pizza or burgers?', 'Summer or winter?', 'Books or films?', 'Coffee or tea?', 'Xbox or PlayStation?', 'Mountains or beach?', 'Texting or calling?', 'Sweet or savoury?', 'iPhone or Android?', 'Netflix or YouTube?', 'Cats or dogs?', 'Rain or sun?', 'Hoodies or jackets?', 'Pancakes or waffles?']],
    hottake: ['Hot take', ['Pineapple on pizza is objectively good.', 'Sequels are often better than the original.', 'Breakfast for dinner beats dinner.', 'Cereal is a soup.', 'The best seat on a plane is the aisle.', 'Light mode is underrated.', 'Group projects should be banned.', 'Socks with sandals are fine.', 'Mint chocolate chip is the best ice cream.', 'Phones should not be at the dinner table.', 'Audiobooks count as reading.', 'Water is the best drink.', 'Speedrunning is a sport.', 'Raisins should never be in cookies.', 'The first season is always the best.']],
};
const FUN = {
    compliment: ['Compliment', ['Your vibe is immaculate today.', 'You make this server better just by being here.', 'Your taste in music is elite.', 'You have main character energy, in a good way.', 'You are funnier than you think.', 'Your patience deserves an award.', 'You are the friend everyone needs.', 'Your ideas are genuinely creative.', 'You light up every chat you join.', 'Your profile picture goes hard.', 'You are smarter than your search history suggests.', 'Talking to you is always the highlight.']],
    roast: ['Friendly roast', ['You’re the reason they put instructions on shampoo.', 'Your Wi-Fi has more personality than your status.', 'You type like your keyboard owes you money.', 'Even your shadow leaves early.', 'You bring everyone so much joy… when you log off.', 'Your aim is so bad you’d miss the ground falling over.', 'You have the confidence of someone who reads the terms and conditions.', 'You’re like a cloud: when you disappear, it’s a beautiful day.', 'Your playlist is just loading sounds.', 'You’re not lazy, you’re on energy-saving mode.', 'You laugh at your own jokes so nobody else has to.', 'Your rank says “participation trophy”.']],
    pickup: ['Pickup line', ['Are you a keyboard? Because you’re just my type.', 'Are you Wi-Fi? Because I’m feeling a connection.', 'Do you have a map? I keep getting lost in this conversation.', 'Are you a loading screen? Because I’d wait for you.', 'Is your name Google? You have everything I’m searching for.', 'Are you a bank loan? Because you have my interest.', 'You must be a high score, because I can’t stop thinking about you.', 'Are you a campfire? Because you’re hot and I want s’more.', 'Do you believe in lag at first sight?', 'Are you a 90° angle? Because you look just right.']],
    joke: ['Joke', ['I told my computer I needed a break, and it said “No problem, I’ll go to sleep.”', 'Why don’t skeletons fight each other? They don’t have the guts.', 'I’m reading a book about anti-gravity. It’s impossible to put down.', 'Why did the scarecrow win an award? He was outstanding in his field.', 'Parallel lines have so much in common. It’s a shame they’ll never meet.', 'Why do programmers prefer dark mode? Because light attracts bugs.', 'I would tell you a UDP joke, but you might not get it.', 'Why was the maths book sad? It had too many problems.', 'What do you call fake spaghetti? An impasta.', 'Why can’t you trust atoms? They make up everything.', 'I used to hate facial hair, but then it grew on me.', 'There are 10 kinds of people: those who understand binary and those who don’t.']],
    dadjoke: ['Dad joke', ['I only know 25 letters of the alphabet. I don’t know y.', 'What do you call a fish with no eyes? A fsh.', 'I’m afraid for the calendar. Its days are numbered.', 'Why do cows wear bells? Because their horns don’t work.', 'What do you call a sleeping bull? A bulldozer.', 'Dad, can you put my shoes on? No, I don’t think they’ll fit me.', 'I made a pencil with two erasers. It was pointless.', 'Why did the bicycle fall over? It was two-tired.', 'How does a penguin build its house? Igloos it together.', 'What’s brown and sticky? A stick.', 'I don’t trust stairs. They’re always up to something.', 'Want to hear a joke about construction? I’m still working on it.']],
    fact: ['Fun fact', ['Octopuses have three hearts and blue blood.', 'Honey never spoils: edible honey has been found in ancient Egyptian tombs.', 'Bananas are berries, but strawberries are not.', 'A day on Venus is longer than its year.', 'Wombat poop is cube-shaped.', 'The Eiffel Tower can be about 15 cm taller in summer.', 'Sharks existed before trees.', 'There are more possible chess games than atoms in the observable universe.', 'Cows have best friends and get stressed when separated.', 'Sea otters hold hands when they sleep so they don’t drift apart.', 'The first computer bug was an actual moth.', 'A group of flamingos is called a flamboyance.', 'Hot water can freeze faster than cold water in some conditions.', 'Your brain uses about 20% of your body’s energy.']],
    riddle: ['Riddle', ['What has keys but can’t open locks? ||A piano||', 'What gets wetter the more it dries? ||A towel||', 'What has a neck but no head? ||A bottle||', 'I speak without a mouth and hear without ears. What am I? ||An echo||', 'What can travel around the world while staying in a corner? ||A stamp||', 'What has many teeth but can’t bite? ||A comb||', 'The more you take, the more you leave behind. What are they? ||Footsteps||', 'What goes up but never comes down? ||Your age||', 'What has one eye but can’t see? ||A needle||', 'What can you catch but not throw? ||A cold||']],
    tonguetwister: ['Tongue twister', ['She sells seashells by the seashore.', 'Red lorry, yellow lorry.', 'Unique New York, you know you need unique New York.', 'Irish wristwatch, Swiss wristwatch.', 'Six slippery snails slid slowly seaward.', 'Toy boat. Toy boat. Toy boat.', 'Fresh fried fish, fish fresh fried.', 'Pad kid poured curd pulled cod.', 'Lesser leather never weathered wetter weather better.', 'A proper copper coffee pot.']],
    fortune: ['Fortune cookie', ['A pleasant surprise is waiting for you.', 'Your hard work is about to pay off.', 'Today is a good day to try something new.', 'Someone is thinking of you right now.', 'The best is yet to come.', 'A small act of kindness will return to you.', 'You will find what you lost when you stop looking.', 'An exciting opportunity lies ahead.', 'Trust your gut on the next decision.', 'Good news will come from far away.']],
    advice: ['Advice', ['Drink some water. Seriously.', 'Sleep on big decisions.', 'Back up your files today, not tomorrow.', 'Say thank you more than you think you need to.', 'Take the break before you need it.', 'Write the idea down before you forget it.', 'Done is better than perfect.', 'Ask the question; someone else wanted to know too.', 'Unsubscribe from things that annoy you.', 'Be kind to people learning something new.']],
    excuse: ['Excuse', ['My Wi-Fi was haunted.', 'My cat sat on my keyboard and I didn’t want to disturb her.', 'I was busy being productive in my head.', 'Mercury is in retrograde.', 'My alarm clock is on strike.', 'I got stuck in a tutorial.', 'The game said “one more round” and I believed it.', 'My charger and I had a disagreement.', 'A bird stole my motivation.', 'I was updating Windows.']],
    motivate: ['Motivation', ['Small steps still move you forward.', 'You’ve survived every bad day so far. That’s a 100% record.', 'Start before you feel ready.', 'Progress, not perfection.', 'Future you will thank you for this.', 'You don’t need to be great to start, but you need to start to be great.', 'One page, one rep, one line of code. Go.', 'Discipline is remembering what you want.', 'It always seems impossible until it’s done.', 'You’ve got this.']],
};

const leaf = (group, [name, description, usage, fn]) => [name, {
    name, module: 'Fun', dmSafe: true, description, usage: usage ?? `random ${group} ${name}`,
    examples: [usage ? usage.replace(/[<[][^>\]]*[>\]]/g, '').trim() : `random ${group} ${name}`],
    execute: async (ctx) => ctx.say(await fn(ctx)),
}];
const promptLeaf = (group, [name, [title, list]]) => [name, {
    name, module: 'Fun', dmSafe: true, description: `A random ${title.toLowerCase()} line`, usage: `random ${group} ${name}`,
    examples: [`random ${group} ${name}`],
    execute: async (ctx) => ctx.say(title.endsWith('to') || title === 'Would you rather' || title === 'Never have I ever' ? `**${title}** ${pick(list)}` : `**${title}:** ${pick(list)}`),
}];

export const random = defineCommand({
    name: 'random',
    aliases: ['rand', 'rng'],
    module: 'Fun',
    dmSafe: true,
    description: 'Random numbers, dice, cards, names and party prompts',
    cooldown: { uses: 10, windowMs: 20_000, scope: 'user' },
    subcommands: {
        gen: { name: 'gen', module: 'Fun', description: 'Generators: numbers, dice, cards, colours, names', subcommands: Object.fromEntries(GEN.map((x) => leaf('gen', x))) },
        pick: { name: 'pick', module: 'Fun', description: 'Choose, shuffle, split into teams', subcommands: Object.fromEntries(PICKERS.map((x) => leaf('pick', x))) },
        prompt: { name: 'prompt', module: 'Fun', description: 'Party prompts: would you rather, truth, dare, topics', subcommands: Object.fromEntries(Object.entries(P).map((x) => promptLeaf('prompt', x))) },
        fun: { name: 'fun', module: 'Fun', description: 'Jokes, facts, riddles, compliments, roasts', subcommands: Object.fromEntries(Object.entries(FUN).map((x) => promptLeaf('fun', x))) },
    },
});
