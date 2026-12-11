// Example generator.
//
// Each maqam gets a set of distinct examples: phrases built from that maqam's own
// degrees, using its own ajnas (the tonic jins and the jins it continues to), with
// a sayr (the contour a performance takes) and a cadence that lands on the tonic.
// Nothing here invents pitches: every degree index points into the maqam's
// measured cents table, so an example is in tune by construction.
//
// Deterministic: example N of a maqam is the same phrase every time, and the
// edit options below reshape it audibly (register, ornament, rhythm, length,
// which jins it visits, tempo).

import { Demo, Maqam, padDegrees } from './maqamat';

export type Perf = Demo;

export type GenOpts = {
    sayr: 'up' | 'down' | 'round';
    register: number; // 0 or 7 (one cycle up)
    density: 'calm' | 'flow' | 'live';
    ornament: 0 | 1 | 2;
    length: 2 | 3 | 4;
    path: 'tonic' | 'branch' | 'branchFirst';
    tempo: number;
};

export const DEFAULT_OPTS: GenOpts = {
    sayr: 'round',
    register: 0,
    density: 'flow',
    ornament: 1,
    length: 3,
    path: 'branch',
    tempo: 88,
};

export const SAYR_LABEL: Record<GenOpts['sayr'], string> = {
    up: 'صاعد',
    down: 'هابط',
    round: 'ذهاب وعودة',
};
export const DENSITY_LABEL: Record<GenOpts['density'], string> = {
    calm: 'هادي',
    flow: 'سايل',
    live: 'نشيط',
};
export const ORN_LABEL = ['من غير زخرفة', 'زخرفة متوسطة', 'زخرفة كتير'];
export const PATH_LABEL: Record<GenOpts['path'], string> = {
    tonic: 'الجنس الأساسي بس',
    branch: 'مع الجنس اللي بيكمّل',
    branchFirst: 'يبدأ من الجنس التاني',
};

function hash(s: string): number {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function mulberry32(a: number) {
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const RHYTHM: Record<GenOpts['density'], number[][]> = {
    calm: [[2, 1, 1], [2, 2], [3, 1], [1, 1, 2], [4]],
    flow: [[1, 1, 2], [2, 1, 1], [1, 2, 1], [1, 1, 1, 1], [2, 2]],
    live: [[0.5, 0.5, 1], [1, 0.5, 0.5], [0.5, 1, 0.5], [1, 1, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]],
};

const CELLS: number[][] = [
    [0, 1, 2, 1],
    [0, 1, 0, 2],
    [2, 1, 0, 1],
    [0, 2, 1, 0],
    [1, 0, 1, 2],
    [0, 1, 2, 3],
    [3, 2, 1, 0],
    [0, 1, 2, 0],
    [1, 2, 3, 2],
    [2, 3, 2, 1],
    [0, 3, 2, 1],
    [1, 0, 2, 1],
];

type Note = [number, number];

export function buildExample(m: Maqam, index: number, opts: GenOpts): Perf {
    const rnd = mulberry32(hash(m.id + ':' + index));
    const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length) % arr.length];
    const D = padDegrees(m);
    // Saba does not sit on the octave; cap the range below it.
    const cap = m.id === 'saba' ? 6 : 7;
    const top = Math.max(2, cap);
    const branch = Math.min(m.ajnas[1]?.degree ?? 3, 4);
    const rhythm = RHYTHM[opts.density];
    const reg = opts.register;
    const clamp = (d: number) => Math.max(0, Math.min(15, d));
    const pOrn = [0, 0.3, 0.62][opts.ornament];

    // one rhythmic cell carries the whole example, so a phrase has a pulse
    // instead of a new duration for every note
    const pattern = pick(rhythm);
    const rhythmFor = (n: number): number[] => {
        const out: number[] = [];
        while (out.length < n) out.push(...pattern);
        return out.slice(0, n);
    };
    // one melodic cell shape is the example's motif
    const shape = pick(CELLS);

    // grace notes before longer notes: the ornament control
    const orn = (notes: Note[]): Note[] => {
        const out: Note[] = [];
        notes.forEach(([deg, dur], i) => {
            if (i > 0 && dur >= 1 && rnd() < pOrn) {
                const g = clamp(deg + (rnd() < 0.6 ? 1 : -1));
                if (g !== deg) out.push([g, 0.25]);
            }
            out.push([deg, dur]);
        });
        return out;
    };

    // a run through consecutive degrees
    const run = (from: number, to: number): Note[] => {
        const dir = to >= from ? 1 : -1;
        const n = Math.abs(to - from) + 1;
        const durs = rhythmFor(n);
        return durs.map((dur, i) => [clamp(from + dir * i), dur] as Note);
    };

    // a short repeating cell on a jins, then a step away and back
    const cell = (base: number): Note[] => {
        const durs = rhythmFor(shape.length);
        return shape.map((s, i) => [clamp(base + s), durs[i]] as Note);
    };

    // a motif stated twice is the cheapest way to sound composed rather than random
    const cellTwice = (base: number): Note[] => [...cell(base), ...cell(base)];

    const rest = (dur: number): Note[] => [[-1, dur]];

    // the cadence: down onto the tonic and hold it
    const cadence = (): Note[] => {
        const kind = Math.floor(rnd() * 4) % 4;
        if (kind === 0) return [[clamp(2), 1], [clamp(1), 1], [0, 3]];
        if (kind === 1) return [[clamp(1), 1], [clamp(2), 0.5], [clamp(1), 0.5], [0, 3]];
        if (kind === 2) return [[clamp(3), 0.5], [clamp(2), 0.5], [clamp(1), 1], [0, 4]];
        return [[clamp(1), 1], [0, 2], [clamp(1), 0.5], [0, 3]];
    };

    // ---- the four areas a performance moves through ----
    const lowBase = reg + 0;
    const midBase = reg + (opts.path === 'tonic' ? 7 : branch);
    const highBase = Math.min(reg + top, 13);

    const areaA = (): Note[] => {
        const base = opts.path === 'branchFirst' ? midBase : lowBase;
        const span = Math.min(base + 3, 13);
        // the motif states the jins, then the run lifts out of it
        return rnd() < 0.5
            ? [...cellTwice(base), ...run(base + 2, span)]
            : [...run(base, span), ...cell(base + 1)];
    };

    const areaB = (): Note[] => {
        const base = opts.path === 'tonic' ? lowBase + 7 : midBase;
        const topB = Math.min(base + 3, 13);
        // statement, development, restatement of the same motif
        return [...cell(base), ...run(base, topB), ...cell(base)];
    };

    const areaC = (): Note[] => {
        const base = highBase;
        return [...run(base - 2, Math.min(base + 2, reg + top)), ...cell(base)];
    };

    const order: string[] =
        opts.sayr === 'up' ? ['A', 'B', 'C'] : opts.sayr === 'down' ? ['C', 'B', 'A'] : ['A', 'B', 'C', 'B', 'A'];
    const take = order.slice(0, Math.max(2, opts.length));

    const bodies: Record<string, () => Note[]> = { A: areaA, B: areaB, C: areaC };
    const labels: Record<string, string> = {
        A: opts.path === 'branchFirst' ? 'من الجنس التاني' : 'على الجنس الأساسي',
        B: opts.path === 'tonic' ? 'أوكتاف فوق' : 'الجنس اللي بيكمّل',
        C: 'الذروة',
    };

    const sections = take.map((k, i) => ({
        label: `${i + 1}. ${labels[k]}`,
        melody: orn(bodies[k]()),
    }));
    // a breath before the cadence, then the close
    sections.push({ label: `${sections.length + 1}. ختام`, melody: [...rest(1), ...orn(cadence())] });

    return {
        lead: m.demo.lead,
        accompany: m.demo.accompany,
        drums: m.demo.drums,
        bpm: opts.tempo,
        sections,
    };
}

export const EXAMPLE_COUNT = 67;

export function exampleLabel(m: Maqam, index: number, opts: GenOpts): string {
    return `مثال ${index + 1} · ${SAYR_LABEL[opts.sayr]} · ${PATH_LABEL[opts.path]}`;
}

/** the preset each example starts from: seeded, so example 17 is always example 17 */
export function seedOpts(m: Maqam, index: number): GenOpts {
    const rnd = mulberry32(hash(m.id + '#opts:' + index));
    const sayrs: GenOpts['sayr'][] = ['up', 'down', 'round'];
    const paths: GenOpts['path'][] = ['tonic', 'branch', 'branchFirst'];
    const dens: GenOpts['density'][] = ['calm', 'flow', 'live'];
    const lens: GenOpts['length'][] = [2, 3, 4];
    return {
        sayr: sayrs[Math.floor(rnd() * 3) % 3],
        register: m.id === 'saba' ? 0 : rnd() < 0.28 ? 7 : 0,
        density: dens[Math.floor(rnd() * 3) % 3],
        ornament: (Math.floor(rnd() * 3) % 3) as 0 | 1 | 2,
        length: lens[Math.floor(rnd() * 3) % 3],
        path: paths[Math.floor(rnd() * 3) % 3],
        tempo: 76 + Math.floor(rnd() * 9) * 4,
    };
}
