/**
 * MP3 → a Discord voice note, without ffmpeg (the host has none). Used by `spotify play` (2026-11-25).
 *
 * Discord plays a message as a voice note when it carries flag 8192 (IS_VOICE_MESSAGE) and a single
 * OGG/Opus attachment with its length (`duration_secs`) and a base64 waveform of up to 256 bytes. Nothing
 * else may be on that message. This file makes the three: the MP3 is decoded with mpg123-decoder
 * (WebAssembly), folded to mono, moved to 48 kHz, encoded to Opus 20 ms frames with opusscript, and wrapped
 * in an Ogg stream written here (OpusHead, OpusTags, then audio pages, as RFC 7845 lays out).
 * Both libraries are MIT and pure JS/WebAssembly, so nothing needs building on the host.
 */
const RATE = 48_000;
const FRAME = 960; // 20 ms
const PRE_SKIP = 312; // the usual Opus encoder lookahead at 48 kHz
const BITRATE = 64_000;
const PACKETS_PER_PAGE = 50; // one second a page

/* --------------------------------------------------------------- Ogg pages */
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let r = i << 24;
        for (let j = 0; j < 8; j++)
            r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
        t[i] = r >>> 0;
    }
    return t;
})();
function crc(buf) {
    let c = 0;
    for (let i = 0; i < buf.length; i++)
        c = ((c << 8) ^ CRC_TABLE[((c >>> 24) & 0xff) ^ buf[i]]) >>> 0;
    return c >>> 0;
}
function page(packets, { granule, serial, seq, bos = false, eos = false }) {
    const lacing = [];
    for (const p of packets) {
        let n = p.length;
        while (n >= 255) {
            lacing.push(255);
            n -= 255;
        }
        lacing.push(n);
    }
    const head = Buffer.alloc(27 + lacing.length);
    head.write('OggS', 0, 'ascii');
    head[4] = 0;
    head[5] = (bos ? 0x02 : 0) | (eos ? 0x04 : 0);
    head.writeBigUInt64LE(BigInt(granule), 6);
    head.writeUInt32LE(serial, 14);
    head.writeUInt32LE(seq, 18);
    head.writeUInt32LE(0, 22);
    head[26] = lacing.length;
    Buffer.from(lacing).copy(head, 27);
    const out = Buffer.concat([head, ...packets]);
    out.writeUInt32LE(crc(out), 22);
    return out;
}
function opusHead(inputRate) {
    const b = Buffer.alloc(19);
    b.write('OpusHead', 0, 'ascii');
    b[8] = 1; // version
    b[9] = 1; // mono
    b.writeUInt16LE(PRE_SKIP, 10);
    b.writeUInt32LE(inputRate, 12);
    b.writeInt16LE(0, 16);
    b[18] = 0; // mapping family 0
    return b;
}
function opusTags() {
    const vendor = Buffer.from('bounty', 'utf8');
    const b = Buffer.alloc(8 + 4 + vendor.length + 4);
    b.write('OpusTags', 0, 'ascii');
    b.writeUInt32LE(vendor.length, 8);
    vendor.copy(b, 12);
    b.writeUInt32LE(0, 12 + vendor.length);
    return b;
}

/* ------------------------------------------------------------------ audio */
let libs = null;
async function load() {
    if (!libs) {
        const [{ MPEGDecoder }, opus] = await Promise.all([import('mpg123-decoder'), import('opusscript')]);
        libs = { MPEGDecoder, OpusScript: opus.default ?? opus };
    }
    return libs;
}

function toMono48k(channelData, sampleRate, maxSeconds) {
    const chans = channelData.length;
    const inLen = Math.min(channelData[0]?.length ?? 0, Math.floor(sampleRate * maxSeconds));
    const mono = new Float32Array(inLen);
    for (let c = 0; c < chans; c++) {
        const ch = channelData[c];
        for (let i = 0; i < inLen; i++)
            mono[i] += ch[i] / chans;
    }
    if (sampleRate === RATE)
        return mono;
    const outLen = Math.floor((inLen * RATE) / sampleRate);
    const out = new Float32Array(outLen);
    const step = sampleRate / RATE;
    for (let i = 0; i < outLen; i++) {
        const x = i * step;
        const j = Math.floor(x);
        const f = x - j;
        out[i] = (mono[j] ?? 0) * (1 - f) + (mono[j + 1] ?? mono[j] ?? 0) * f;
    }
    return out;
}

/** Short fades so the note never starts or stops with a click. */
function fade(pcm) {
    const inN = Math.min(pcm.length, Math.round(RATE * 0.015));
    const outN = Math.min(pcm.length, Math.round(RATE * 0.4));
    for (let i = 0; i < inN; i++)
        pcm[i] *= i / inN;
    for (let i = 0; i < outN; i++)
        pcm[pcm.length - 1 - i] *= i / outN;
}

/** Up to 256 bars, 0-255, louder taller: what Discord draws on the note. */
function waveform(pcm, bars = 256) {
    const n = Math.max(1, Math.min(bars, Math.floor(pcm.length / 480)));
    const per = Math.floor(pcm.length / n);
    const peaks = new Float32Array(n);
    let top = 1e-6;
    for (let b = 0; b < n; b++) {
        let sum = 0;
        for (let i = b * per; i < (b + 1) * per; i++)
            sum += pcm[i] * pcm[i];
        peaks[b] = Math.sqrt(sum / per);
        top = Math.max(top, peaks[b]);
    }
    return Buffer.from(Array.from(peaks, (p) => Math.round(Math.min(1, Math.sqrt(p / top)) * 255))).toString('base64');
}

/**
 * mp3 Buffer → { ogg: Buffer, duration: seconds, waveform: base64 }. Throws when the MP3 can't be read.
 * maxSeconds keeps a long file from turning into a long note (previews are 30 s).
 */
export async function mp3ToVoiceNote(mp3, { maxSeconds = 30 } = {}) {
    const { MPEGDecoder, OpusScript } = await load();
    const decoder = new MPEGDecoder();
    await decoder.ready;
    let decoded;
    try {
        decoded = decoder.decode(new Uint8Array(mp3));
    }
    finally {
        decoder.free();
    }
    if (!decoded?.samplesDecoded || !decoded.channelData?.length)
        throw new Error('The preview had no audio in it.');
    const pcm = toMono48k(decoded.channelData, decoded.sampleRate, maxSeconds);
    if (pcm.length < RATE / 2)
        throw new Error('The preview was too short to play.');
    fade(pcm);
    const encoder = new OpusScript(RATE, 1, OpusScript.Application.AUDIO);
    try {
        encoder.setBitrate?.(BITRATE);
    }
    catch { /* the default bitrate is fine too */ }
    const serial = (Math.random() * 0xffffffff) >>> 0;
    const pages = [page([opusHead(decoded.sampleRate)], { granule: 0, serial, seq: 0, bos: true }), page([opusTags()], { granule: 0, serial, seq: 1 })];
    let seq = 2;
    let pending = [];
    let encoded = 0;
    const frame = Buffer.alloc(FRAME * 2);
    try {
        for (let start = 0; start < pcm.length; start += FRAME) {
            frame.fill(0);
            const end = Math.min(start + FRAME, pcm.length);
            for (let i = start; i < end; i++)
                frame.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), (i - start) * 2);
            pending.push(Buffer.from(encoder.encode(frame, FRAME)));
            encoded = end;
            const last = end >= pcm.length;
            if (pending.length >= PACKETS_PER_PAGE || last) {
                const granule = last ? PRE_SKIP + pcm.length : PRE_SKIP + encoded;
                pages.push(page(pending, { granule, serial, seq: seq++, eos: last }));
                pending = [];
            }
        }
    }
    finally {
        encoder.delete?.();
    }
    return { ogg: Buffer.concat(pages), duration: Math.round((pcm.length / RATE) * 100) / 100, waveform: waveform(pcm) };
}
