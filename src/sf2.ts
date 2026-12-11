// SoundFont 2 (.sf2) reader and player.
// The font supplies the timbre; the pitch always comes from the caller, so a
// quarter-tone degree plays at its exact frequency: rate = target / sampleRoot.

import { detectF0, freqOf, TuningRow } from './audio';

const GEN = {
    startAddrsOffset: 0,
    endAddrsOffset: 1,
    startloopAddrsOffset: 2,
    endloopAddrsOffset: 3,
    startAddrsCoarseOffset: 4,
    endAddrsCoarseOffset: 12,
    pan: 17,
    attackVolEnv: 34,
    releaseVolEnv: 38,
    instrument: 41,
    keyRange: 43,
    velRange: 44,
    startloopAddrsCoarseOffset: 45,
    initialAttenuation: 48,
    endloopAddrsCoarseOffset: 50,
    coarseTune: 51,
    fineTune: 52,
    sampleID: 53,
    sampleModes: 54,
    overridingRootKey: 58,
};

export type Sf2Layer = {
    keyLo: number;
    keyHi: number;
    velLo: number;
    velHi: number;
    rootKey: number;
    tuneCents: number;
    loop: boolean;
    start: number;
    end: number;
    loopStart: number;
    loopEnd: number;
    gain: number;
    pan: number;
    attack: number;
    release: number;
};

export type Sf2Preset = { name: string; bank: number; program: number; layers: Sf2Layer[] };

export type Sf2Font = {
    name: string;
    sampleRate: number;
    /** the whole smpl block as a zero-copy int16 view: no float copy is made at load time */
    pcm: Int16Array;
    presets: Sf2Preset[];
};

type Chunk = { id: string; start: number; end: number };

function readAscii(view: DataView, at: number, len: number): string {
    let s = '';
    for (let i = 0; i < len; i++) {
        const c = view.getUint8(at + i);
        if (c === 0) break;
        s += String.fromCharCode(c);
    }
    return s.trim();
}

function walk(view: DataView, start: number, end: number, out: Map<string, Chunk[]>) {
    let p = start;
    while (p + 8 <= end) {
        const id = readAscii(view, p, 4);
        const size = view.getUint32(p + 4, true);
        const body = p + 8;
        if (body + size > end + 1) break;
        if (id === 'LIST') {
            const type = readAscii(view, body, 4);
            walk(view, body + 4, body + size, out);
            void type;
        } else {
            const list = out.get(id) ?? [];
            list.push({ id, start: body, end: body + size });
            out.set(id, list);
        }
        p = body + size + (size % 2);
    }
}

type Gen = { oper: number; amount: number };

function gens(view: DataView, pgen: Chunk | undefined, from: number, to: number): Gen[] {
    if (!pgen) return [];
    const list: Gen[] = [];
    const total = (pgen.end - pgen.start) / 4;
    for (let i = from; i < to && i < total; i++) {
        const at = pgen.start + i * 4;
        const oper = view.getUint16(at, true);
        const amount = view.getInt16(at + 2, true);
        if (oper === 0) break;
        list.push({ oper, amount });
    }
    return list;
}

function pick(list: Gen[], oper: number): number | undefined {
    const g = list.find((x) => x.oper === oper);
    return g ? g.amount : undefined;
}

function tcToSec(tc: number): number {
    return Math.min(8, Math.max(0.0005, Math.pow(2, tc / 1200)));
}

export function parseSf2(buffer: ArrayBuffer): Sf2Font {
    const view = new DataView(buffer);
    if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'sfbk') {
        throw new Error('not a SoundFont 2 file');
    }
    const chunks = new Map<string, Chunk[]>();
    walk(view, 12, view.byteLength, chunks);
    const one = (id: string) => (chunks.get(id) ?? [])[0];

    const phdr = one('phdr');
    const pbag = one('pbag');
    const pgen = one('pgen');
    const pinst = one('inst');
    const ibag = one('ibag');
    const igen = one('igen');
    const shdr = one('shdr');
    const smpl = one('smpl');
    const info = one('INAM');
    if (!phdr || !pbag || !pgen || !pinst || !ibag || !igen || !shdr || !smpl) {
        throw new Error('SoundFont is missing required sections');
    }

    const sampleCount = (shdr.end - shdr.start) / 46 - 1;
    const samples: { start: number; end: number; loopStart: number; loopEnd: number; rate: number; root: number; correction: number }[] = [];
    for (let i = 0; i < sampleCount; i++) {
        const at = shdr.start + i * 46;
        // the spec stores these as byte offsets into the 16-bit smpl block;
        // the player indexes frames, so halve them once, here
        samples.push({
            start: view.getUint32(at + 20, true) >> 1,
            end: view.getUint32(at + 24, true) >> 1,
            loopStart: view.getUint32(at + 28, true) >> 1,
            loopEnd: view.getUint32(at + 32, true) >> 1,
            rate: view.getUint32(at + 36, true) || 44100,
            root: view.getUint8(at + 40),
            correction: view.getInt8(at + 41),
        });
    }

    const sampleRate = samples.length ? samples[0].rate : 44100;
    const count = Math.floor((smpl.end - smpl.start) / 2);
    let pcm: Int16Array;
    if (smpl.start % 2 === 0) {
        pcm = new Int16Array(buffer, smpl.start, count);
    } else {
        pcm = new Int16Array(count);
        for (let i = 0; i < count; i++) pcm[i] = view.getInt16(smpl.start + i * 2, true);
    }

    const bagRange = (bagChunk: Chunk, bagIndex: number): [number, number] => {
        const a = view.getUint16(bagChunk.start + bagIndex * 4, true);
        const b = view.getUint16(bagChunk.start + (bagIndex + 1) * 4, true);
        return [a, b];
    };

    const presetCount = (phdr.end - phdr.start) / 38 - 1;
    const presets: Sf2Preset[] = [];
    for (let i = 0; i < presetCount; i++) {
        const at = phdr.start + i * 38;
        const name = readAscii(view, at, 20);
        const program = view.getUint16(at + 20, true);
        const bank = view.getUint16(at + 22, true);
        const bagStart = view.getUint16(at + 24, true);
        const bagEnd = view.getUint16(phdr.start + (i + 1) * 38 + 24, true);
        const layers: Sf2Layer[] = [];

        for (let b = bagStart; b < bagEnd; b++) {
            const [g0, g1] = bagRange(pbag, b);
            const pz = gens(view, pgen, g0, g1);
            const instId = pick(pz, GEN.instrument);
            if (instId === undefined || instId >= (pinst.end - pinst.start) / 22 - 1) continue;
            const pKey = pick(pz, GEN.keyRange);
            const pVel = pick(pz, GEN.velRange);
            const pCoarse = pick(pz, GEN.coarseTune) ?? 0;
            const pFine = pick(pz, GEN.fineTune) ?? 0;

            const iAt = pinst.start + instId * 22;
            const iBagStart = view.getUint16(iAt + 20, true);
            const iBagEnd = view.getUint16(pinst.start + (instId + 1) * 22 + 20, true);

            for (let ib = iBagStart; ib < iBagEnd; ib++) {
                const [ig0, ig1] = bagRange(ibag, ib);
                const iz = gens(view, igen, ig0, ig1);
                const sId = pick(iz, GEN.sampleID);
                if (sId === undefined || sId >= samples.length) continue;
                const s = samples[sId];

                let keyLo = 0;
                let keyHi = 127;
                let velLo = 0;
                let velHi = 127;
                const iKey = pick(iz, GEN.keyRange);
                const iVel = pick(iz, GEN.velRange);
                if (iKey !== undefined) {
                    keyLo = iKey & 0xff;
                    keyHi = (iKey >> 8) & 0xff;
                }
                if (iVel !== undefined) {
                    velLo = iVel & 0xff;
                    velHi = (iVel >> 8) & 0xff;
                }
                if (pKey !== undefined) {
                    keyLo = Math.max(keyLo, pKey & 0xff);
                    keyHi = Math.min(keyHi, (pKey >> 8) & 0xff);
                }
                if (pVel !== undefined) {
                    velLo = Math.max(velLo, pVel & 0xff);
                    velHi = Math.min(velHi, (pVel >> 8) & 0xff);
                }
                if (keyHi < keyLo) continue;

                const rootOverride = pick(iz, GEN.overridingRootKey);
                const coarse = pCoarse + (pick(iz, GEN.coarseTune) ?? 0);
                const fine = pFine + (pick(iz, GEN.fineTune) ?? 0);
                const att = pick(iz, GEN.initialAttenuation) ?? 0;
                const pan = pick(iz, GEN.pan) ?? 0;
                const attack = tcToSec(pick(iz, GEN.attackVolEnv) ?? -12000);
                const release = tcToSec(pick(iz, GEN.releaseVolEnv) ?? -12000);
                const mode = pick(iz, GEN.sampleModes) ?? 0;

                const start =
                    s.start +
                    (pick(iz, GEN.startAddrsOffset) ?? 0) +
                    (pick(iz, GEN.startAddrsCoarseOffset) ?? 0) * 32768;
                const end =
                    s.end +
                    (pick(iz, GEN.endAddrsOffset) ?? 0) +
                    (pick(iz, GEN.endAddrsCoarseOffset) ?? 0) * 32768;
                let loopStart =
                    s.loopStart +
                    (pick(iz, GEN.startloopAddrsOffset) ?? 0) +
                    (pick(iz, GEN.startloopAddrsCoarseOffset) ?? 0) * 32768;
                let loopEnd =
                    s.loopEnd +
                    (pick(iz, GEN.endloopAddrsOffset) ?? 0) +
                    (pick(iz, GEN.endloopAddrsCoarseOffset) ?? 0) * 32768;
                loopStart = Math.max(start, Math.min(loopStart, end - 1));
                loopEnd = Math.max(loopStart + 1, Math.min(loopEnd, end));

                layers.push({
                    keyLo,
                    keyHi,
                    velLo,
                    velHi,
                    rootKey: rootOverride !== undefined && rootOverride >= 0 ? rootOverride : s.root,
                    tuneCents: coarse * 100 + fine + s.correction,
                    loop: mode === 1 || mode === 3,
                    start,
                    end,
                    loopStart,
                    loopEnd,
                    gain: Math.pow(10, -att / 200),
                    pan: Math.max(-1, Math.min(1, pan / 500)),
                    attack,
                    release,
                });
                if (layers.length > 600) break;
            }
            if (layers.length > 600) break;
        }
        if (layers.length) presets.push({ name: name || `برنامج ${program}`, bank, program, layers });
    }

    const fontName = info ? readAscii(view, info.start, Math.min(40, info.end - info.start)) : 'SoundFont';
    return { name: fontName, sampleRate, pcm, presets };
}

/** the layers a given pitch and velocity should use */
export function layersFor(preset: Sf2Preset, freq: number, velocity = 100): Sf2Layer[] {
    const key = Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(freq / 440))));
    const hits = preset.layers.filter((l) => key >= l.keyLo && key <= l.keyHi && velocity >= l.velLo && velocity <= l.velHi);
    return hits.length ? hits : preset.layers.filter((l) => key >= l.keyLo && key <= l.keyHi);
}

function rootFreq(layer: Sf2Layer): number {
    return 440 * Math.pow(2, (layer.rootKey - 69) / 12) * Math.pow(2, layer.tuneCents / 1200);
}

function makeBuffer(ctx: BaseAudioContext, font: Sf2Font): AudioBuffer {
    const key = '__sf2buf';
    const cached = (font as unknown as Record<string, AudioBuffer>)[key];
    if (cached && cached.sampleRate === font.sampleRate) return cached;
    const buf = ctx.createBuffer(1, font.pcm.length, font.sampleRate);
    const ch = buf.getChannelData(0);
    const src = font.pcm;
    for (let i = 0; i < src.length; i++) ch[i] = src[i] / 32768;
    (font as unknown as Record<string, AudioBuffer>)[key] = buf;
    return buf;
}

/** play one maqam pitch with this preset; returns a release function */
export function playSample(
    ctx: BaseAudioContext,
    font: Sf2Font,
    preset: Sf2Preset,
    freq: number,
    when: number,
    velocity: number,
    dest: AudioNode,
): () => void {
    const layers = layersFor(preset, freq, Math.round(velocity * 127));
    if (!layers.length) return () => undefined;
    const buffer = makeBuffer(ctx, font);
    const stops: { stop: (t?: number) => void }[] = [];
    const gains: GainNode[] = [];

    layers.slice(0, 4).forEach((layer) => {
        const rate = freq / rootFreq(layer);
        if (!Number.isFinite(rate) || rate <= 0) return;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = rate;
        if (layer.loop) {
            src.loop = true;
            src.loopStart = layer.loopStart / font.sampleRate;
            src.loopEnd = layer.loopEnd / font.sampleRate;
        }
        const g = ctx.createGain();
        const peak = Math.max(0.0001, Math.min(1, layer.gain * velocity));
        g.gain.setValueAtTime(0.0001, when);
        g.gain.exponentialRampToValueAtTime(peak, when + Math.max(0.002, layer.attack));
        const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        if (panner) panner.pan.value = layer.pan;
        src.connect(g);
        if (panner) {
            g.connect(panner);
            panner.connect(dest);
        } else {
            g.connect(dest);
        }
        const offset = layer.start / font.sampleRate;
        const dur = Math.max(0.02, (layer.end - layer.start) / font.sampleRate);
        src.start(when, offset, layer.loop ? undefined : dur);
        gains.push(g);
        stops.push(src);
        if (layer.loop) {
            // release handled by the caller
        } else {
            stops.push({ stop: (t?: number) => src.stop(t) });
        }
    });

    return () => {
        const at = Math.max(ctx.currentTime, when + 0.02);
        const rel = Math.max(0.05, layers[0].release);
        gains.forEach((g) => {
            try {
                g.gain.cancelScheduledValues(at);
                g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), at);
                g.gain.exponentialRampToValueAtTime(0.0001, at + rel);
            } catch {
                /* ignore */
            }
        });
        stops.forEach((s) => {
            try {
                s.stop(at + rel + 0.05);
            } catch {
                /* ignore */
            }
        });
    };
}

/** render the preset at each maqam pitch and measure what comes out */
export async function measureSampleTuning(font: Sf2Font, preset: Sf2Preset, centsList: number[]): Promise<TuningRow[]> {
    const rows: TuningRow[] = [];
    const sr = 44100;
    for (const c of centsList) {
        const target = freqOf(c);
        const off = new OfflineAudioContext(1, Math.floor(sr * 1.1), sr);
        const dest = off.createGain();
        dest.gain.value = 1;
        dest.connect(off.destination);
        playSample(off, font, preset, target, 0.03, 0.9, dest);
        const rendered = await off.startRendering();
        const measured = detectF0(rendered.getChannelData(0), sr, target);
        rows.push({ cents: c, target, measured, error: measured ? 1200 * Math.log2(measured / target) : Number.NaN });
    }
    return rows;
}
