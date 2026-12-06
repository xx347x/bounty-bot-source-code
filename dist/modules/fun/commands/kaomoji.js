/**
 * Kaomoji: one command per face, grouped by mood.
 *
 *   ,kaomoji happy joy           → (≧▽≦)
 *   ,kaomoji happy joy we won    → we won (≧▽≦)
 *   /kaomoji table flip text: when the build fails
 *
 * Text after the command is put in front of the face, like Discord's own /shrug and /tableflip.
 */
import { defineCommand } from '../../../core/command.js';

const SETS = {
    happy: ['Happy and excited', [
        ['joy', '(≧▽≦)'], ['smile', '(◕‿◕)'], ['grin', '(＾▽＾)'], ['yay', '\\(^o^)/'], ['cheer', 'ヽ(・∀・)ﾉ'], ['sparkle', '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧'],
        ['beam', '(⌒▽⌒)☆'], ['giggle', '(*^▽^*)'], ['proud', '( ˙▿˙ )'], ['excited', '(ﾉ´ヮ`)ﾉ*: ･ﾟ'], ['dance', '♪┏(・o･)┛♪'], ['party', '\\(★ω★)/'],
        ['blush', '(⁄ ⁄•⁄ω⁄•⁄ ⁄)'], ['content', '(￣▽￣)'], ['relief', '(´∀｀)'], ['wink', '(^_-)≡☆'], ['thumbsup', '( •̀ ω •́ )✧'], ['lenny', '( ͡° ͜ʖ ͡°)'],
    ]],
    love: ['Love and affection', [
        ['heart', '(｡♥‿♥｡)'], ['hug', '(づ｡◕‿‿◕｡)づ'], ['kiss', '(˘³˘)♥'], ['adore', '(♡°▽°♡)'], ['crush', '(*♡∀♡)'], ['cuddle', '(っ´▽`)っ'],
        ['loveletter', '( ˘ ³˘)♥'], ['hearts', '♡( ◡‿◡ )'], ['snuggle', '(つ≧▽≦)つ'], ['smitten', '(灬º‿º灬)♡'], ['pat', '(ｏ・_・)ノ”(ᴗ_ ᴗ。)'], ['bff', '(っ◔◡◔)っ ♥'],
    ]],
    sad: ['Sad and tired', [
        ['cry', '(╥﹏╥)'], ['sob', '(ಥ﹏ಥ)'], ['tear', '(っ˘̩╭╮˘̩)っ'], ['sigh', '(´-ω-`)'], ['lonely', '(︶︹︺)'], ['tired', '(－_－) zzZ'],
        ['sleepy', '(￣o￣) . z Z'], ['disappointed', '(._.)'], ['hurt', '(◞‸◟；)'], ['gloomy', '(´°̥̥̥̥̥̥̥̥ω°̥̥̥̥̥̥̥̥｀)'], ['defeated', '_(:3 」∠)_'], ['ded', '(×_×)'],
    ]],
    angry: ['Angry and annoyed', [
        ['rage', '(╬ Ò﹏Ó)'], ['grr', '(¬_¬")'], ['mad', '(＃`Д´)'], ['fume', '(ノಠ益ಠ)ノ'], ['glare', '(ಠ_ಠ)'], ['huff', '(｀ε´)'],
        ['punch', '(ง •̀_•́)ง'], ['fight', '(ง\'̀-\'́)ง'], ['annoyed', '(￢_￢;)'], ['pout', '(￣ヘ￣)'], ['seethe', '(╯°□°）╯'], ['disgust', '(≖_≖ )'],
    ]],
    shocked: ['Surprised, confused and awkward', [
        ['shock', '(⊙_⊙)'], ['gasp', 'Σ(°ロ°)'], ['wow', '(°o°)'], ['what', '(・・ ) ?'], ['confused', '(◎_◎;)'], ['sweat', '(^_^;)'],
        ['awkward', '(￣▽￣;)'], ['nervous', '(；・∀・)'], ['scared', '(((;ꏿ_ꏿ;)))'], ['facepalm', '(－‸ლ)'], ['shrug', '¯\\_(ツ)_/¯'], ['blank', '( ・_・)'],
    ]],
    table: ['Tables and things to throw', [
        ['flip', '(╯°□°）╯︵ ┻━┻'], ['unflip', '┬─┬ ノ( ゜-゜ノ)'], ['doubleflip', '┻━┻ ︵ヽ(`Д´)ﾉ︵ ┻━┻'], ['rageflip', '(ノಠ益ಠ)ノ彡┻━┻'], ['gentleflip', '(╯°□°)╯︵ ┬─┬'], ['tableback', '┬──┬◡ﾉ(° -°ﾉ)'],
        ['throw', '(ノ°▽°)ノ ︵ ───'], ['bearflip', 'ʕノ•ᴥ•ʔノ ︵ ┻━┻'], ['catflip', '(=^･ｪ･^=)ﾉ彡┻━┻'], ['chairflip', '(╯°Д°)╯︵ /(.□ . \\)'],
    ]],
    animals: ['Animals', [
        ['cat', '(=^･ω･^=)'], ['catsmile', '(=^‥^=)'], ['dog', '(ᵔᴥᵔ)'], ['bear', 'ʕ•ᴥ•ʔ'], ['bunny', '(\\(•ᴗ•)/)'], ['pig', '( ´(00)ˋ )'],
        ['bird', '(・θ・)'], ['fish', '<゜)))彡'], ['owl', '(⊙ө⊙)'], ['spider', '/╲/\\╭(ఠఠ益ఠఠ)╮/\\╱\\'], ['mouse', '<:3 )~~~'], ['seal', '(ᵔ ᵕ ᵔ)'],
        ['penguin', '(°ᴗ°)⊃'], ['frog', '(ఠ ͟ʖ ఠ)'], ['crab', '(\\/) (°,,,°) (\\/)'],
    ]],
    actions: ['Actions', [
        ['wave', '(*・ω・)ﾉ'], ['bye', '(￣▽￣)ノ'], ['salute', '(￣^￣)ゞ'], ['bow', 'm(_ _)m'], ['run', 'ε=ε=┌( >_<)┘'], ['hide', '|ω･)'],
        ['peek', '┬┴┬┴┤(･_├┬┴┬┴'], ['write', '(ᓀ ᓀ)✍'], ['music', 'ヾ(⌐■_■)ノ♪'], ['cool', '(⌐■_■)'], ['dealwithit', '(•_•) ( •_•)>⌐■-■ (⌐■_■)'], ['magic', '(∩ᄑ_ᄑ)⊃━☆ﾟ*･｡*･:≡( ε:)'],
        ['flex', 'ᕦ(ò_óˇ)ᕤ'], ['sword', '(ﾒ` ﾛ ´)︻デ═一'], ['eat', '(っ˘ڡ˘ς)'], ['coffee', '( ˘▽˘)っ旦'], ['sleep', '(－ω－) zzZ'], ['gun', '(•̪●)=ε/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿'],
        ['hi5', '( ‘-’)人(ﾟ_ﾟ )'], ['fistbump', '(っ•̀ω•́)っ✎⁾⁾'], ['point', '(☞ﾟヮﾟ)☞'], ['doubt', '(¬‿¬ )'], ['smug', '( ￣ー￣)'], ['shy', '(〃▽〃)'],
    ]],
    misc: ['Classic faces and more', [
        ['disapproval', 'ಠ_ಠ'], ['why', 'ლ(ಠ益ಠლ)'], ['donger', 'ヽ༼ຈل͜ຈ༽ﾉ'], ['finger', '(☞ຈل͜ຈ)☞'], ['owo', '(・`ω´・)'], ['uwu', '(ᵘʷᵘ)'],
        ['meh', '(-_-)'], ['zombie', '[¬º-°]¬'], ['robot', '[¬‿¬]'], ['alien', '(☉̃ₒ☉)'], ['bomb', '(　-_･) ︻デ═一 ▸'], ['rose', '@}->--'],
        ['star', '☆彡'], ['sun', '☼'], ['moon', '☾'], ['cheers', '(￣▽￣)ノ🍺'], ['popcorn', '( ・ω・)o—🍿'], ['salty', '(｀_´)ゞ🧂'],
    ]],
};

const groups = {};
for (const [key, [label, faces]] of Object.entries(SETS)) {
    const subcommands = {};
    for (const [name, face] of faces) {
        // Discord would read _ * ~ ` | in a face as formatting, so they are escaped (a face that already escapes one keeps it).
        const shown = face.replace(/(?<!\\)([*_~`|])/g, '\\$1');
        subcommands[name] = {
            name, module: 'Fun', dmSafe: true,
            description: `${face.replace(/\\/g, '')}`.slice(0, 100),
            usage: `kaomoji ${key} ${name} [text]`,
            optionHints: { text: 'Text to put before the face' },
            examples: [`kaomoji ${key} ${name}`],
            // Plain text, so it reads like someone typed it (Discord's /shrug works the same way).
            execute: async (ctx) => {
                const text = ctx.args.join(' ').trim().replace(/@/g, '@\u200b').slice(0, 1800);
                return ctx.reply(text ? `${text} ${shown}` : shown);
            },
        };
    }
    groups[key] = { name: key, module: 'Fun', dmSafe: true, description: label, subcommands };
}

export const kaomoji = defineCommand({
    name: 'kaomoji',
    aliases: ['kao', 'face', 'faces'],
    module: 'Fun',
    dmSafe: true,
    description: 'Over 100 text faces, from (╯°□°）╯︵ ┻━┻ to ʕ•ᴥ•ʔ',
    cooldown: { uses: 10, windowMs: 20_000, scope: 'user' },
    subcommands: groups,
});
