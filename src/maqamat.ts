// Maqam data, 24-EDO reference realization.
// Cents values cross-checked against two independent sources:
//   khayyats.com (learn pages for rast, bayati, hijaz, kurd, saba, ajam)
//   vikramrojo.github.io/maqam-dev (52 scales table, al-Sabbagh 1954 / 24-step EQUAL grid)
// Agreement on every degree below.
// Ajnas, family, the continuation ajnas and the example pieces come from
// maqamworld.com (Johnny Farraj) pages for the same six maqamat.

import { VoiceId } from './audio';

export type Jins = { name: string; degree: number };
export type DemoSection = { label: string; melody: [number, number][] };

export type Demo = {
    lead: VoiceId;
    accompany: VoiceId;
    drums: 'maqsum' | 'none';
    bpm: number;
    sections: DemoSection[];
};

export type Maqam = {
    id: string;
    name: string;
    latin: string;
    /** tonic pitch class in cents above C */
    tonicPc: number;
    /** octave of the tonic, C4 = 261.63 Hz */
    tonicOctave: number;
    /** cents above the tonic for each degree of one cycle; last entry is the cycle end */
    degrees: number[];
    note: string;
    family: string;
    ajnas: Jins[];
    branch: string;
    demo: Demo;
};

export const MAQAMAT: Maqam[] = [
    {
        id: 'rast',
        name: 'راست',
        latin: 'Rast',
        tonicPc: 0,
        tonicOctave: 4,
        degrees: [0, 200, 350, 500, 700, 900, 1050, 1200],
        note: 'الثالثة والسابعة نصف بيمول',
        family: 'عائلة الراست',
        ajnas: [
            { name: 'جنس راست', degree: 0 },
            { name: 'جنس راست (أو نهاوند)', degree: 4 },
        ],
        branch: 'بيمشي على جنس راست تاني على الخامسة، أو جنس نهاوند على الخامسة.',
        demo: {
            lead: 'oud',
            accompany: 'qanun',
            drums: 'maqsum',
            bpm: 88,
            sections: [
                {
                    label: 'افتتاح',
                    melody: [[0, 1], [1, 1], [2, 1], [3, 2], [4, 3], [4, 1], [3, 1], [2, 1], [1, 2], [0, 3]],
                },
                {
                    label: 'سير',
                    melody: [[4, 1], [5, 1], [6, 2], [7, 1], [6, 1], [5, 2], [4, 1], [3, 1], [2, 2], [1, 1], [0, 2]],
                },
                {
                    label: 'ختام',
                    melody: [[2, 1], [1, 1], [0, 4]],
                },
            ],
        },
    },
    {
        id: 'bayati',
        name: 'بياتي',
        latin: 'Bayati',
        tonicPc: 200,
        tonicOctave: 4,
        degrees: [0, 150, 300, 500, 700, 800, 1000, 1200],
        note: 'الثانية نصف بيمول',
        family: 'عائلة البياتي',
        ajnas: [
            { name: 'جنس بياتي', degree: 0 },
            { name: 'جنس نهاوند (أو راست)', degree: 3 },
        ],
        branch: 'بيمشي على جنس نهاوند أو راست على الرابعة. ومقام الحسيني نسخة بتبدأ من الأوكتاف.',
        demo: {
            lead: 'nay',
            accompany: 'oud',
            drums: 'maqsum',
            bpm: 84,
            sections: [
                {
                    label: 'افتتاح',
                    melody: [[0, 2], [1, 2], [2, 1], [1, 1], [0, 2], [3, 2], [2, 2]],
                },
                {
                    label: 'سير',
                    melody: [[3, 2], [4, 3], [4, 1], [3, 1], [2, 2], [1, 1], [2, 1], [1, 1], [0, 2]],
                },
                {
                    label: 'ختام',
                    melody: [[1, 1], [2, 1], [1, 1], [0, 4]],
                },
            ],
        },
    },
    {
        id: 'hijaz',
        name: 'حجاز',
        latin: 'Hijaz',
        tonicPc: 200,
        tonicOctave: 4,
        degrees: [0, 100, 400, 500, 700, 800, 1000, 1200],
        note: 'الثانية بيمول والثالثة دييز',
        family: 'عائلة الحجاز',
        ajnas: [
            { name: 'جنس حجاز', degree: 0 },
            { name: 'جنس نهاوند (أو راست)', degree: 3 },
        ],
        branch: 'بيمشي على جنس نهاوند أو راست على الرابعة.',
        demo: {
            lead: 'qanun',
            accompany: 'kaman',
            drums: 'maqsum',
            bpm: 92,
            sections: [
                {
                    label: 'افتتاح',
                    melody: [[0, 1], [1, 2], [2, 2], [3, 2], [4, 3], [3, 1], [2, 1], [1, 2]],
                },
                {
                    label: 'سير',
                    melody: [[4, 1], [5, 1], [6, 1], [7, 2], [6, 1], [5, 1], [4, 2], [3, 1], [2, 1], [1, 2], [0, 2]],
                },
                {
                    label: 'ختام',
                    melody: [[2, 1], [1, 1], [0, 4]],
                },
            ],
        },
    },
    {
        id: 'kurd',
        name: 'كرد',
        latin: 'Kurd',
        tonicPc: 200,
        tonicOctave: 4,
        degrees: [0, 100, 300, 500, 700, 800, 1000, 1200],
        note: 'من غير أرباع صوت',
        family: 'عائلة الكرد',
        ajnas: [
            { name: 'جنس كرد', degree: 0 },
            { name: 'جنس نهاوند', degree: 3 },
        ],
        branch: 'بيمشي على جنس نهاوند على الرابعة.',
        demo: {
            lead: 'oud',
            accompany: 'kaman',
            drums: 'maqsum',
            bpm: 86,
            sections: [
                {
                    label: 'افتتاح',
                    melody: [[0, 2], [1, 2], [0, 1], [1, 1], [2, 3], [3, 3]],
                },
                {
                    label: 'سير',
                    melody: [[3, 1], [4, 2], [5, 1], [4, 1], [3, 2], [2, 1], [1, 2], [0, 3]],
                },
                {
                    label: 'ختام',
                    melody: [[1, 1], [2, 1], [1, 1], [0, 4]],
                },
            ],
        },
    },
    {
        id: 'saba',
        name: 'صبا',
        latin: 'Saba',
        tonicPc: 200,
        tonicOctave: 4,
        degrees: [0, 150, 300, 400, 700, 800, 1000, 1100],
        note: 'الرابعة بيمول، ومش بترجع للأوكتاف',
        family: 'مش من عائلة',
        ajnas: [
            { name: 'جنس صبا', degree: 0 },
            { name: 'جنس حجاز', degree: 2 },
            { name: 'جنس عجم (أو نكريز)', degree: 5 },
        ],
        branch: 'جنس حجاز بيركب على الثالثة، وبعده جنس عجم أو نكريز على السادسة.',
        demo: {
            lead: 'nay',
            accompany: 'oud',
            drums: 'none',
            bpm: 80,
            sections: [
                {
                    label: 'افتتاح',
                    melody: [[0, 2], [1, 2], [2, 2], [3, 2], [2, 3], [1, 2]],
                },
                {
                    label: 'سير',
                    melody: [[2, 1], [3, 1], [4, 2], [5, 1], [4, 2], [3, 1], [2, 2], [1, 1], [0, 3]],
                },
                {
                    label: 'ختام',
                    melody: [[1, 1], [2, 1], [1, 1], [0, 4]],
                },
            ],
        },
    },
    {
        id: 'ajam',
        name: 'عجم',
        latin: 'Ajam',
        tonicPc: 1000,
        tonicOctave: 3,
        degrees: [0, 200, 400, 500, 700, 900, 1100, 1200],
        note: 'زي الماجور، من غير أرباع صوت',
        family: 'عائلة العجم',
        ajnas: [
            { name: 'جنس عجم', degree: 0 },
            { name: 'جنس عجم علوي (أو نهاوند)', degree: 4 },
        ],
        branch: 'بيمشي على جنس عجم علوي على الخامسة، أو نهاوند على الخامسة.',
        demo: {
            lead: 'qanun',
            accompany: 'kaman',
            drums: 'maqsum',
            bpm: 96,
            sections: [
                {
                    label: 'افتتاح',
                    melody: [[0, 1], [1, 1], [2, 1], [3, 2], [4, 3], [4, 1], [5, 1], [6, 2], [7, 2]],
                },
                {
                    label: 'سير',
                    melody: [[7, 1], [6, 1], [5, 2], [4, 1], [3, 1], [2, 2], [1, 1], [0, 3]],
                },
                {
                    label: 'ختام',
                    melody: [[2, 1], [1, 1], [0, 4]],
                },
            ],
        },
    },
];

export function maqamById(id: string): Maqam {
    return MAQAMAT.find((m) => m.id === id) ?? MAQAMAT[0];
}

/** cents above C4 of the maqam tonic */
export function tonicCents(m: Maqam): number {
    return m.tonicPc + (m.tonicOctave - 4) * 1200;
}

/** the two-cycle pad set: degrees 1-8, then the same cycle repeated one cycle up */
export function padDegrees(m: Maqam): number[] {
    const cycle = m.degrees[m.degrees.length - 1];
    return [...m.degrees, ...m.degrees.map((d) => d + cycle)];
}

const NAMES: { base: string; acc: string; sym: string }[] = [
    { base: 'دو', acc: '', sym: '' },
    { base: 'دو', acc: 'نصف دييز', sym: '½♯' },
    { base: 'دو', acc: 'دييز', sym: '♯' },
    { base: 'ري', acc: 'نصف بيمول', sym: '½♭' },
    { base: 'ري', acc: '', sym: '' },
    { base: 'ري', acc: 'نصف دييز', sym: '½♯' },
    { base: 'مي', acc: 'بيمول', sym: '♭' },
    { base: 'مي', acc: 'نصف بيمول', sym: '½♭' },
    { base: 'مي', acc: '', sym: '' },
    { base: 'فا', acc: 'نصف بيمول', sym: '½♭' },
    { base: 'فا', acc: '', sym: '' },
    { base: 'فا', acc: 'نصف دييز', sym: '½♯' },
    { base: 'فا', acc: 'دييز', sym: '♯' },
    { base: 'صول', acc: 'نصف بيمول', sym: '½♭' },
    { base: 'صول', acc: '', sym: '' },
    { base: 'صول', acc: 'نصف دييز', sym: '½♯' },
    { base: 'لا', acc: 'بيمول', sym: '♭' },
    { base: 'لا', acc: 'نصف بيمول', sym: '½♭' },
    { base: 'لا', acc: '', sym: '' },
    { base: 'لا', acc: 'نصف دييز', sym: '½♯' },
    { base: 'سي', acc: 'بيمول', sym: '♭' },
    { base: 'سي', acc: 'نصف بيمول', sym: '½♭' },
    { base: 'سي', acc: '', sym: '' },
    { base: 'سي', acc: 'نصف دييز', sym: '½♯' },
];

export type NoteName = { base: string; acc: string; sym: string; quarter: boolean; full: string };

/** name a pitch given its cents above C (any octave) */
export function noteName(centsAboveC: number): NoteName {
    const pc = ((Math.round(centsAboveC) % 1200) + 1200) % 1200;
    const step = Math.round(pc / 50) % 24;
    const n = NAMES[step];
    const quarter = step % 2 === 1;
    return { ...n, quarter, full: n.acc ? `${n.base} ${n.acc}` : n.base };
}

export const AR_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function ar(n: number | string): string {
    return String(n).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);
}
