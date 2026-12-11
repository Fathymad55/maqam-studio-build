import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bus, DRUMS, Engine, freqOf, Fx, fxDefault, INSTRUMENTS, measureTuning, TuningRow, VoiceId } from './audio';
import { measureSampleTuning, parseSf2, playSample, Sf2Font } from './sf2';
import { ar, MAQAMAT, maqamById, noteName, padDegrees, tonicCents } from './maqamat';
import { buildExample, GenOpts, Perf, seedOpts } from './generate';
import { MaqamWindow } from './MaqamWindow';
import { SONGS } from './songs';

type Note = { step: number; degree: number };
type ChVoice = VoiceId | 'sf2';
type Sf2Ref = { fontId: string; presetIdx: number };
type Channel = { id: string; voice: ChVoice; notes: Note[]; degree: number; gain: number; muted: boolean; fx: Fx; sf2?: Sf2Ref };
type LoadedFont = { id: string; name: string; font: Sf2Font };
type PerfEvent = { t: number; kind: 'n' | 'd'; ch: Channel; degree: number; vel: number };

const STEPS = 16;
const STORE_KEY = 'maqam-studio:v1';
/** the sampled bank the app ships with: FluidR3 GM cut down to the presets it needs (MIT, Frank Wen) */
import bankUrl from './maqam-core.zip?url';
import { unzipFirstSf2 } from './bank';

const BANK_URL = bankUrl;
/** maqam voice -> General MIDI program in the shipped bank */
const CORE_MAP: Partial<Record<VoiceId, number>> = { oud: 104, qanun: 46, nay: 73, kaman: 40 };

type Store = {
    tuneMap: Record<string, number[]>;
    octMap: Record<string, number>;
    exMap: Record<string, GenOpts>;
    demoVoice: string;
    fxMap: Record<string, Fx>;
};

function loadStore(): Partial<Store> {
    try {
        return JSON.parse(window.localStorage.getItem(STORE_KEY) || '{}') as Partial<Store>;
    } catch {
        return {};
    }
}

const INIT = loadStore();
const fxOf = (id: string): Fx => {
    const saved = INIT.fxMap?.[id];
    const d = fxDefault();
    if (!saved) return d;
    const s2 = saved as Partial<Fx>;
    return {
        eq: { ...d.eq, ...(s2.eq ?? {}) },
        hp: { ...d.hp, ...(s2.hp ?? {}) },
        lp: { ...d.lp, ...(s2.lp ?? {}) },
        comp: { ...d.comp, ...(s2.comp ?? {}) },
        rev: { ...d.rev, ...(s2.rev ?? {}) },
        delay: { ...d.delay, ...(s2.delay ?? {}) },
        chorus: { ...d.chorus, ...(s2.chorus ?? {}) },
    };
};

type FxSection = 'eq' | 'flt' | 'cmp' | 'rev' | 'dly' | 'ch';

type FxCtrl = {
    id: string;
    lbl: string;
    sec: FxSection;
    path: [keyof Fx] | [keyof Fx, string];
    min: number;
    max: number;
    step: number;
    unit?: string;
    fmt: (v: number) => string;
};

const FX_SECTIONS: { id: FxSection; lbl: string; toggle?: [keyof Fx, string] }[] = [
    { id: 'eq', lbl: 'EQ' },
    { id: 'flt', lbl: 'فلتر', toggle: ['hp', 'on'] },
    { id: 'cmp', lbl: 'ضغط', toggle: ['comp', 'on'] },
    { id: 'rev', lbl: 'ريفيرب' },
    { id: 'dly', lbl: 'صدى', toggle: ['delay', 'on'] },
    { id: 'ch', lbl: 'كورس', toggle: ['chorus', 'on'] },
];

const n0 = (v: number) => ar(Math.round(v));
const n1 = (v: number) => ar(v.toFixed(1));
const n2 = (v: number) => ar(v.toFixed(2));

const FX_CTRLS: FxCtrl[] = [
    { id: 'eqLow', lbl: 'غليظ', sec: 'eq', path: ['eq', 'low'], min: -18, max: 18, step: 0.5, fmt: n1 },
    { id: 'eqMid', lbl: 'وسط', sec: 'eq', path: ['eq', 'mid'], min: -18, max: 18, step: 0.5, fmt: n1 },
    { id: 'eqHigh', lbl: 'حاد', sec: 'eq', path: ['eq', 'high'], min: -18, max: 18, step: 0.5, fmt: n1 },
    { id: 'hpF', lbl: 'قطع غليظ', sec: 'flt', path: ['hp', 'freq'], min: 20, max: 2000, step: 5, fmt: n0 },
    { id: 'hpQ', lbl: 'رنين غليظ', sec: 'flt', path: ['hp', 'q'], min: 0.3, max: 8, step: 0.1, fmt: n1 },
    { id: 'lpF', lbl: 'قطع حاد', sec: 'flt', path: ['lp', 'freq'], min: 500, max: 20000, step: 50, fmt: n0 },
    { id: 'lpQ', lbl: 'رنين حاد', sec: 'flt', path: ['lp', 'q'], min: 0.3, max: 8, step: 0.1, fmt: n1 },
    { id: 'cTh', lbl: 'عتبة', sec: 'cmp', path: ['comp', 'threshold'], min: -40, max: 0, step: 1, fmt: n0 },
    { id: 'cRa', lbl: 'نسبة', sec: 'cmp', path: ['comp', 'ratio'], min: 1, max: 8, step: 0.5, fmt: n1 },
    { id: 'revS', lbl: 'حجم', sec: 'rev', path: ['rev', 'size'], min: 0.2, max: 6, step: 0.1, fmt: n1 },
    { id: 'revM', lbl: 'مزج', sec: 'rev', path: ['rev', 'mix'], min: 0, max: 1, step: 0.01, fmt: n0 },
    { id: 'dTi', lbl: 'زمن', sec: 'dly', path: ['delay', 'time'], min: 0.02, max: 1.5, step: 0.01, fmt: n2 },
    { id: 'dFb', lbl: 'ارتجاع', sec: 'dly', path: ['delay', 'feedback'], min: 0, max: 0.85, step: 0.01, fmt: n0 },
    { id: 'dMx', lbl: 'مزج', sec: 'dly', path: ['delay', 'mix'], min: 0, max: 0.8, step: 0.01, fmt: n0 },
    { id: 'chR', lbl: 'سرعة', sec: 'ch', path: ['chorus', 'rate'], min: 0.1, max: 6, step: 0.1, fmt: n1 },
    { id: 'chD', lbl: 'عمق', sec: 'ch', path: ['chorus', 'depth'], min: 0, max: 1, step: 0.01, fmt: n0 },
    { id: 'chM', lbl: 'مزج', sec: 'ch', path: ['chorus', 'mix'], min: 0, max: 1, step: 0.01, fmt: n0 },
];

const readFx = (f: Fx, c: FxCtrl): number => {
    const grp = f[c.path[0]] as unknown as Record<string, number>;
    return grp[c.path[1] ?? ''] ?? 0;
};

const writeFx = (f: Fx, c: FxCtrl, v: number): Fx => {
    const grp = f[c.path[0]] as unknown as Record<string, unknown>;
    return { ...f, [c.path[0]]: { ...grp, [c.path[1] ?? '']: v } } as Fx;
};

const toggleFx = (f: Fx, [g, k]: [keyof Fx, string]): Fx => {
    const grp = f[g] as unknown as Record<string, unknown>;
    return { ...f, [g]: { ...grp, [k]: !grp[k] } } as Fx;
};

const fxCount = (f: Fx): number =>
    (f.hp.on ? 1 : 0) + (f.lp.on ? 1 : 0) + (f.comp.on ? 1 : 0) + (f.delay.on ? 1 : 0) + (f.chorus.on ? 1 : 0) + (f.rev.mix > 0.01 ? 1 : 0);

function Knob({ value, min, max, step, label, onChange }: { value: number; min: number; max: number; step: number; label: string; onChange: (v: number) => void }) {
    const drag = useRef<{ y: number; v: number } | null>(null);
    const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(v / step) * step));
    const pct = (value - min) / (max - min || 1);
    const ang = -135 + pct * 270;
    return (
        <div
            className="mq-knob"
            role="slider"
            tabIndex={0}
            aria-label={label}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={Number(value.toFixed(2))}
            onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                drag.current = { y: e.clientY, v: value };
            }}
            onPointerMove={(e) => {
                if (!drag.current) return;
                const dy = drag.current.y - e.clientY;
                onChange(clamp(drag.current.v + (dy / 150) * (max - min)));
            }}
            onPointerUp={() => {
                drag.current = null;
            }}
            onPointerCancel={() => {
                drag.current = null;
            }}
            onWheel={(e) => {
                e.preventDefault();
                onChange(clamp(value + (e.deltaY < 0 ? step : -step)));
            }}
            onKeyDown={(e) => {
                if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(clamp(value + step));
                if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(clamp(value - step));
            }}
        >
            <span className="mq-knob-face" />
            <span className="mq-knob-ptr" style={{ transform: `rotate(${ang}deg)` }} />
        </div>
    );
}

const instOf = (v: ChVoice) => INSTRUMENTS.find((i) => i.id === v);
const isPerc = (v: ChVoice) => instOf(v)?.kind === 'perc';
const uid = () => Math.random().toString(36).slice(2, 8);

function Meter({ analyser }: { analyser: AnalyserNode | null }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (!analyser) return;
        const data = new Uint8Array(analyser.fftSize);
        let raf = 0;
        let last = 0;
        const loop = (t: number) => {
            if (t - last > 70) {
                last = t;
                analyser.getByteTimeDomainData(data);
                let sum = 0;
                for (let i = 0; i < data.length; i++) {
                    const v = (data[i] - 128) / 128;
                    sum += v * v;
                }
                const rms = Math.sqrt(sum / data.length);
                const h = Math.min(1, rms * 3.2);
                if (ref.current) ref.current.style.transform = `scaleY(${Math.max(0.02, h)})`;
            }
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, [analyser]);
    return <div className="mq-meter"><div className="mq-meter-fill" ref={ref} /></div>;
}

export function App() {
    const engine = useRef<Engine | null>(null);
    if (!engine.current) engine.current = new Engine();
    const buses = useRef(new Map<string, Bus>());

    const [maqamId, setMaqamId] = useState('rast');
    const [channels, setChannels] = useState<Channel[]>([
        { id: 'c1', voice: 'oud', notes: [], degree: 0, gain: 0.85, muted: false, fx: fxOf('c1') },
        { id: 'c2', voice: 'qanun', notes: [], degree: 2, gain: 0.72, muted: false, fx: fxOf('c2') },
        { id: 'c3', voice: 'nay', notes: [], degree: 4, gain: 0.68, muted: false, fx: fxOf('c3') },
        { id: 'c4', voice: 'tabla', notes: [], degree: 0, gain: 0.9, muted: false, fx: fxOf('c4') },
    ]);
    const [selId, setSelId] = useState('c1');
    const [bpm, setBpm] = useState(92);
    const [playing, setPlaying] = useState(false);
    const [rec, setRec] = useState(false);
    const [step, setStep] = useState(-1);
    const [rollOpen, setRollOpen] = useState(false);
    const [tuneOpen, setTuneOpen] = useState(false);
    const [tune, setTune] = useState<{ voice: ChVoice; rows: TuningRow[] } | null>(null);
    const [tuneMap, setTuneMap] = useState<Record<string, number[]>>(() => INIT.tuneMap ?? {});
    const [octMap, setOctMap] = useState<Record<string, number>>(() => INIT.octMap ?? {});
    const [exMap, setExMap] = useState<Record<string, GenOpts>>(() => INIT.exMap ?? {});
    const [demoVoice, setDemoVoice] = useState<string>(() => INIT.demoVoice ?? 'builtin');
    const [selEx, setSelEx] = useState(0);
    const [maqamOpen, setMaqamOpen] = useState(false);
    const [maqamTab, setMaqamTab] = useState<'id' | 'ex' | 'works'>('ex');
    const [perfPlaying, setPerfPlaying] = useState<string | null>(null);
    const [tuning, setTuning] = useState(false);
    const [master, setMaster] = useState(0.85);
    const [fxTab, setFxTab] = useState<FxSection>('eq');
    const [coreBank, setCoreBank] = useState<{ name: string; font: Sf2Font } | null>(null);
    const [bankState, setBankState] = useState<'loading' | 'ready' | 'error'>('loading');
    const coreRef = useRef<{ name: string; font: Sf2Font } | null>(null);
    coreRef.current = coreBank;
    const [flash, setFlash] = useState<string | null>(null);
    const [fonts, setFonts] = useState<LoadedFont[]>([]);
    const [fontBusy, setFontBusy] = useState(false);
    const [, setBusTick] = useState(0);

    const maqam = useMemo(() => maqamById(maqamId), [maqamId]);
    const degTune = tuneMap[maqamId] ?? [0, 0, 0, 0, 0, 0, 0, 0];
    const degOct = octMap[maqamId] ?? 0;
    const degrees = useMemo(
        () => padDegrees(maqam).map((d, i) => d + (degTune[i < 8 ? i : i - 7] ?? 0) + degOct * 1200),
        [maqam, degTune, degOct],
    );
    const sel = channels.find((c) => c.id === selId) ?? channels[0];

    const setFx = useCallback((patch: (f: Fx) => Fx) => {
        const id = selRef.current.id;
        setChannels((cs) => cs.map((c) => (c.id === id ? { ...c, fx: patch(c.fx) } : c)));
    }, []);

    const maqamRef = useRef(maqam);
    const bpmRef = useRef(bpm);
    const channelsRef = useRef(channels);
    const recRef = useRef(rec);
    const selRef = useRef(sel);
    const fontsRef = useRef<LoadedFont[]>(fonts);
    fontsRef.current = fonts;
    maqamRef.current = maqam;
    bpmRef.current = bpm;
    channelsRef.current = channels;
    recRef.current = rec;
    selRef.current = sel;

    const sched = useRef({ nextTime: 0, nextStep: 0, timer: 0, start: 0 });

    const busFor = useCallback((id: string) => {
        let b = buses.current.get(id);
        if (!b) {
            const fx = channelsRef.current.find((c) => c.id === id)?.fx ?? fxDefault();
            b = engine.current!.createBus(1, fx);
            buses.current.set(id, b);
            setBusTick((t) => t + 1);
        }
        return b;
    }, []);

    useEffect(() => {
        channels.forEach((ch) => {
            const b = buses.current.get(ch.id);
            if (!b) return;
            b.input.gain.value = ch.muted ? 0 : ch.gain;
            b.setFx(ch.fx);
        });
    }, [channels]);

    useEffect(() => {
        engine.current?.setVolume(master);
    }, [master]);

    // edits survive a reload: per-maqam tuning, octave, every example's options, the demo voice, every channel's fx
    useEffect(() => {
        try {
            const fxMap: Record<string, Fx> = {};
            channels.forEach((c) => (fxMap[c.id] = c.fx));
            window.localStorage.setItem(STORE_KEY, JSON.stringify({ tuneMap, octMap, exMap, demoVoice, fxMap }));
        } catch {
            /* private mode or a full quota: edits stay in the session */
        }
    }, [tuneMap, octMap, exMap, demoVoice, channels]);

    // the shipped bank loads once, in the background, and never blocks a click
    useEffect(() => {
        let alive = true;
        const run = () => {
            unzipFirstSf2(BANK_URL)
                .then((buf) => {
                    const font = parseSf2(buf);
                    if (!alive) return;
                    setCoreBank({ name: font.name, font });
                    setBankState('ready');
                })
                .catch(() => {
                    if (alive) setBankState('error');
                });
        };
        const id = window.setTimeout(run, 400);
        return () => {
            alive = false;
            window.clearTimeout(id);
        };
    }, []);

    const pitchOf = useCallback((ch: Channel, degree: number) => {
        const m = maqamRef.current;
        const set = padDegrees(m);
        return tonicCents(m) + (set[degree] ?? 0) + (instOf(ch.voice)?.octave ?? 0) * 1200;
    }, []);

    const labelOf = useCallback((ch: Channel) => {
        if (ch.sf2) {
            const f = fontsRef.current.find((x) => x.id === ch.sf2!.fontId);
            return f?.font.presets[ch.sf2.presetIdx]?.name ?? 'SoundFont';
        }
        return instOf(ch.voice)?.name ?? 'صوت';
    }, []);

    const trigger = useCallback((ch: Channel, degree: number, when?: number, vel = 0.9) => {
        const e = engine.current!;
        const bus = busFor(ch.id).input;
        if (isPerc(ch.voice)) {
            e.drum(ch.voice as 'tabla' | 'riq', degree, when, vel, bus);
            return;
        }
        const cents = pitchOf(ch, degree);
        if (ch.sf2) {
            const font = fontsRef.current.find((f) => f.id === ch.sf2!.fontId);
            const preset = font?.font.presets[ch.sf2.presetIdx];
            if (!font || !preset) return;
            const ctx = e.ensure();
            playSample(ctx, font.font, preset, freqOf(cents), when ?? ctx.currentTime + 0.01, vel, bus);
            return;
        }
        const core = coreRef.current;
        const program = CORE_MAP[ch.voice as VoiceId];
        const corePreset = core && program !== undefined ? core.font.presets.find((p) => p.bank === 0 && p.program === program) : undefined;
        if (core && corePreset) {
            const ctx = e.ensure();
            playSample(ctx, core.font, corePreset, freqOf(cents), when ?? ctx.currentTime + 0.01, vel, bus);
            return;
        }
        e.play(ch.voice as VoiceId, cents, when, vel, bus);
    }, [busFor, pitchOf]);

    const tick = useCallback(() => {
        const e = engine.current!;
        const ctx = e.ctx;
        if (!ctx) return;
        const stepDur = 60 / bpmRef.current / 4;
        while (sched.current.nextTime < ctx.currentTime + 0.12) {
            const s = sched.current.nextStep;
            const t = sched.current.nextTime;
            channelsRef.current.forEach((ch) => {
                if (ch.muted) return;
                ch.notes.forEach((n) => {
                    if (n.step === s) trigger(ch, n.degree, t);
                });
            });
            setStep(s);
            sched.current.nextStep = (s + 1) % STEPS;
            sched.current.nextTime += stepDur;
        }
    }, [trigger]);

    const stop = useCallback(() => {
        window.clearInterval(sched.current.timer);
        sched.current.timer = 0;
        setPlaying(false);
        setRec(false);
        setStep(-1);
    }, []);

    const perfRef = useRef<{ timer: number; ev: PerfEvent[]; i: number; t0: number; beat: number } | null>(null);
    const perfStop = useRef<() => void>(() => {});

    const stopPerf = useCallback(() => {
        if (perfRef.current) {
            window.clearInterval(perfRef.current.timer);
            perfRef.current = null;
        }
        setPerfPlaying(null);
    }, []);
    perfStop.current = stopPerf;

    const demoLead = useMemo<Sf2Ref | null>(() => {
        if (demoVoice === 'builtin') return null;
        const [fontId, idxStr] = demoVoice.split(':');
        const font = fonts.find((f) => f.id === fontId);
        const presetIdx = Number(idxStr);
        if (!font || !font.font.presets[presetIdx]) return null;
        return { fontId, presetIdx };
    }, [demoVoice, fonts]);

    const buildPerfEvents = useCallback((p: Perf, leadSf2: Sf2Ref | null): PerfEvent[] => {
        const leadCh: Channel = leadSf2
            ? { id: 'perf-lead', voice: 'sf2', sf2: leadSf2, notes: [], degree: 0, gain: 0.95, muted: false, fx: fxDefault() }
            : { id: 'perf-lead', voice: p.lead, notes: [], degree: 0, gain: 0.9, muted: false, fx: fxDefault() };
        const accCh: Channel = { id: 'perf-acc', voice: p.accompany, notes: [], degree: 0, gain: 0.5, muted: false, fx: fxDefault() };
        const drCh: Channel = { id: 'perf-dr', voice: 'tabla', notes: [], degree: 0, gain: 0.7, muted: false, fx: fxDefault() };
        const ev: PerfEvent[] = [];
        let t = 0;
        p.sections.forEach((sec) => {
            let local = 0;
            sec.melody.forEach(([deg, dur]) => {
                if (deg >= 0) ev.push({ t: t + local, kind: 'n', ch: leadCh, degree: deg, vel: 0.95 });
                local += dur;
            });
            for (let b = 0; b < local; b += 4) {
                ev.push({ t: t + b, kind: 'n', ch: accCh, degree: 0, vel: 0.45 });
                if (b + 2 < local) ev.push({ t: t + b + 2, kind: 'n', ch: accCh, degree: 4, vel: 0.38 });
            }
            t += local;
        });
        if (p.drums === 'maqsum') {
            const pat = [0, 1, -1, 1, 0, -1, 1, -1];
            for (let e = 0; e < t - 4; e += 0.5) {
                const d = pat[Math.round(e * 2) % 8];
                if (d >= 0) ev.push({ t: e, kind: 'd', ch: drCh, degree: d, vel: d === 0 ? 0.8 : 0.45 });
            }
        }
        // a light shuffle: the second eighth of every beat lands a hair late
        const swing = (x: number) => (((x * 2) % 1) > 0.4 ? x + 0.05 : x);
        ev.forEach((x) => {
            x.t = swing(x.t);
        });
        return ev.sort((a, b) => a.t - b.t);
    }, []);

    const playPerf = useCallback((p: Perf, id: string, name: string) => {
        const e = engine.current!;
        const ctx = e.ensure();
        window.clearInterval(sched.current.timer);
        sched.current.timer = 0;
        setPlaying(false);
        setRec(false);
        setStep(-1);
        stopPerf();
        const ev = buildPerfEvents(p, demoLead);
        const beat = 60 / p.bpm;
        const t0 = ctx.currentTime + 0.18;
        const st = { timer: 0, ev, i: 0, t0, beat };
        st.timer = window.setInterval(() => {
            const c = e.ctx;
            if (!c) return;
            while (st.i < ev.length && t0 + ev[st.i].t * beat < c.currentTime + 0.3) {
                const x = ev[st.i];
                trigger(x.ch, x.degree, Math.max(c.currentTime + 0.01, t0 + x.t * beat), x.vel);
                st.i++;
            }
            if (st.i >= ev.length) {
                window.clearInterval(st.timer);
                perfRef.current = null;
                setPerfPlaying(null);
            }
        }, 25);
        perfRef.current = st;
        setPerfPlaying(id);
        setFlash(name);
        window.setTimeout(() => setFlash(null), 1800);
    }, [buildPerfEvents, demoLead, stopPerf, trigger]);

    const play = useCallback(() => {
        const e = engine.current!;
        const ctx = e.ensure();
        perfStop.current();
        window.clearInterval(sched.current.timer);
        sched.current.start = ctx.currentTime + 0.12;
        sched.current.nextTime = sched.current.start;
        sched.current.nextStep = 0;
        sched.current.timer = window.setInterval(tick, 25);
        setPlaying(true);
    }, [tick]);

    useEffect(() => () => window.clearInterval(sched.current.timer), []);

    const toggleNote = useCallback((chId: string, stepIdx: number, degree: number) => {
        setChannels((cs) =>
            cs.map((c) => {
                if (c.id !== chId) return c;
                const has = c.notes.some((n) => n.step === stepIdx && n.degree === degree);
                return {
                    ...c,
                    notes: has
                        ? c.notes.filter((n) => !(n.step === stepIdx && n.degree === degree))
                        : [...c.notes, { step: stepIdx, degree }],
                };
            }),
        );
    }, []);

    const recordHit = useCallback((degree: number) => {
        if (!recRef.current || !playing) return;
        const e = engine.current!;
        const ctx = e.ctx;
        if (!ctx) return;
        const stepDur = 60 / bpmRef.current / 4;
        const idx = Math.round((ctx.currentTime - sched.current.start) / stepDur) % STEPS;
        if (idx < 0) return;
        const ch = selRef.current;
        if (ch.notes.some((n) => n.step === idx && n.degree === degree)) return;
        setChannels((cs) =>
            cs.map((c) => (c.id === ch.id ? { ...c, notes: [...c.notes, { step: idx, degree }] } : c)),
        );
    }, [playing]);

    const hitPad = useCallback((ch: Channel, degree: number) => {
        trigger(ch, degree);
        recordHit(degree);
    }, [trigger, recordHit]);

    const hearScale = useCallback(() => {
        const e = engine.current!;
        const ctx = e.ensure();
        perfStop.current();
        const ch = selRef.current;
        const up = [...degrees, ...degrees.slice(0, 7).map((d) => d + degrees[degrees.length - 1])];
        const seq = [...up, ...up.slice(0, -1).reverse()];
        const t0 = ctx.currentTime + 0.08;
        seq.forEach((_, i) => {
            const deg = i < up.length ? i : up.length * 2 - 2 - i;
            trigger(ch, isPerc(ch.voice) ? 0 : deg, t0 + i * 0.26);
        });
        setFlash('سمعك المقام');
        window.setTimeout(() => setFlash(null), 1400);
    }, [degrees, trigger]);

    const addChannel = useCallback((voice: ChVoice, sf2?: Sf2Ref) => {
        const existing = sf2
            ? channelsRef.current.find((c) => c.sf2 && c.sf2.fontId === sf2.fontId && c.sf2.presetIdx === sf2.presetIdx)
            : channelsRef.current.find((c) => c.voice === voice && !c.sf2);
        if (existing) {
            setSelId(existing.id);
            return;
        }
        const id = uid();
        setChannels((cs) => [...cs, { id, voice, sf2, notes: [], degree: 0, gain: 0.8, muted: false, fx: fxDefault() }]);
        setSelId(id);
    }, []);

    const loadFont = useCallback(async (file: File) => {
        setFontBusy(true);
        try {
            const buf = await file.arrayBuffer();
            const font = parseSf2(buf);
            const id = uid();
            setFonts((fs) => [...fs, { id, name: font.name || file.name, font }]);
            setFlash(`اتقري ${font.presets.length} برنامج`);
        } catch {
            setFlash('الملف مش SoundFont 2 صالح');
        } finally {
            setFontBusy(false);
            window.setTimeout(() => setFlash(null), 2400);
        }
    }, []);

    const runTune = useCallback(async () => {
        const ch = selRef.current;
        if (isPerc(ch.voice)) {
            setTune(null);
            setFlash('الطبلة والرق مالهمش ضبط نغمي');
            window.setTimeout(() => setFlash(null), 1600);
            return;
        }
        setTuning(true);
        try {
            let rows: TuningRow[];
            if (ch.sf2) {
                const f = fontsRef.current.find((x) => x.id === ch.sf2!.fontId);
                const preset = f?.font.presets[ch.sf2.presetIdx];
                if (!f || !preset) return;
                rows = await measureSampleTuning(f.font, preset, degrees);
            } else {
                rows = await measureTuning(engine.current!, ch.voice as VoiceId, degrees);
            }
            setTune({ voice: ch.voice, rows });
        } finally {
            setTuning(false);
        }
    }, [degrees]);

    const maxErr = tune
        ? Math.max(...tune.rows.map((r) => (Number.isNaN(r.error) ? 999 : Math.abs(r.error))))
        : 0;

    const stepDurMs = (60 / bpm / 4) * 1000;

    return (
        <div className="mq-app" dir="rtl" lang="ar">
            {/* ---------------- tool bar ---------------- */}
            <div className="mq-toolbar">
                <div className="mq-brand">
                    <span className="mq-logo">مقام</span>
                    <span className="mq-brand-sub">ستوديو</span>
                </div>
                <div className="mq-transport">
                    <button
                        type="button"
                        className={`mq-btn mq-btn-play${playing ? ' is-on' : ''}`}
                        onClick={() => (playing ? stop() : play())}
                        aria-label={playing ? 'إيقاف' : 'تشغيل'}
                    >
                        {playing ? '■' : '▶'}
                    </button>
                    <button
                        type="button"
                        className={`mq-btn mq-btn-rec${rec ? ' is-rec' : ''}`}
                        onClick={() => {
                            if (!playing) play();
                            setRec((r) => !r);
                        }}
                        aria-label="تسجيل"
                    >
                        ●
                    </button>
                    <div className="mq-tempo">
                        <button type="button" className="mq-nudge" onClick={() => setBpm((b) => Math.max(50, b - 2))}>−</button>
                        <span className="mq-tempo-val">{ar(bpm)}</span>
                        <button type="button" className="mq-nudge" onClick={() => setBpm((b) => Math.min(180, b + 2))}>+</button>
                    </div>
                    <span className="mq-pattern">نمط {ar(1)}</span>
                </div>
                <div className="mq-tools">
                    <label className="mq-select-wrap">
                        <span>المقام</span>
                        <select value={maqamId} onChange={(e) => setMaqamId(e.target.value)} className="mq-select">
                            {MAQAMAT.map((m) => (
                                <option key={m.id} value={m.id}>{m.name}</option>
                            ))}
                        </select>
                    </label>
                    <button type="button" className="mq-btn mq-btn-ghost" onClick={hearScale} aria-label="اسمع السلّم">♪</button>
                    <button
                        type="button"
                        className={`mq-btn mq-btn-ghost${perfPlaying ? ' is-on' : ''}`}
                        onClick={() => setMaqamOpen(true)}
                        aria-label="تفاصيل المقام والأمثلة"
                    >
                        ✎
                    </button>
                    <button type="button" className="mq-btn mq-btn-ghost" onClick={() => setTuneOpen(true)} aria-label="فحص الضبط">⚙</button>
                </div>
            </div>

            {/* ---------------- body ---------------- */}
            <div className="mq-body" dir="ltr">
                {/* browser (physically left, like the reference) */}
                <div className="mq-panel mq-browser" dir="rtl">
                    <div className="mq-panel-title">المتصفح</div>
                    <div className="mq-browser-scroll">
                        <div className="mq-bgroup">المقامات</div>
                        {MAQAMAT.map((m) => (
                            <button
                                key={m.id}
                                type="button"
                                className={`mq-bitem${m.id === maqamId ? ' is-on' : ''}`}
                                onClick={() => setMaqamId(m.id)}
                            >
                                {m.name}
                            </button>
                        ))}
                        <div className="mq-bgroup">الآلات</div>
                        {INSTRUMENTS.map((i) => {
                            const on = channels.some((c) => c.voice === i.id);
                            return (
                                <button
                                    key={i.id}
                                    type="button"
                                    className={`mq-bitem${on ? ' is-on' : ''}`}
                                    onClick={() => addChannel(i.id)}
                                >
                                    {i.name}
                                </button>
                            );
                        })}
                        <div className="mq-bgroup">الأنماط</div>
                        <button type="button" className="mq-bitem is-on">نمط {ar(1)}</button>
                        <div className="mq-bgroup">SoundFont</div>
                        <label className={`mq-bitem mq-file${fontBusy ? ' is-busy' : ''}`}>
                            {fontBusy ? 'بيقرا…' : 'استيراد sf2'}
                            <input
                                type="file"
                                accept=".sf2,.SF2"
                                onChange={(e) => {
                                    const f = e.target.files && e.target.files[0];
                                    if (f) void loadFont(f);
                                    e.currentTarget.value = '';
                                }}
                            />
                        </label>
                        {fonts.map((f) => (
                            <div key={f.id}>
                                <div className="mq-bfont">{f.name}</div>
                                {f.font.presets.slice(0, 16).map((p, i) => (
                                    <button
                                        key={i}
                                        type="button"
                                        className="mq-bitem mq-bpreset"
                                        onClick={() => addChannel('sf2', { fontId: f.id, presetIdx: i })}
                                    >
                                        {p.name}
                                    </button>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>

                {/* right top: channel rack + mixer */}
                <div className="mq-top" dir="rtl">
                    <div className="mq-panel mq-rack">
                        <div className="mq-panel-title">
                            <span>رف القنوات</span>
                            <span className="mq-hint">البلاطات = درجات المقام</span>
                        </div>
                        <div className="mq-rack-scroll">
                            {channels.map((ch) => (
                                <div
                                    key={ch.id}
                                    className={`mq-ch${ch.id === selId ? ' is-sel' : ''}${ch.muted ? ' is-muted' : ''}`}
                                    onClick={() => setSelId(ch.id)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => { if (e.key === 'Enter') setSelId(ch.id); }}
                                >
                                    <div className="mq-ch-head">
                                        <span className="mq-ch-name">{labelOf(ch)}</span>
                                        {!isPerc(ch.voice) && (
                                            <button
                                                type="button"
                                                className="mq-ch-deg"
                                                onClick={(ev) => {
                                                    ev.stopPropagation();
                                                    setChannels((cs) => cs.map((c) => (c.id === ch.id ? { ...c, degree: (c.degree + 1) % degrees.length } : c)));
                                                }}
                                            >
                                                {noteName(((tonicCents(maqam) + degrees[ch.degree]) % 1200 + 1200) % 1200).base}
                                                <i>{noteName(((tonicCents(maqam) + degrees[ch.degree]) % 1200 + 1200) % 1200).sym}</i>
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className={`mq-ch-mute${ch.muted ? ' is-on' : ''}`}
                                            onClick={(ev) => { ev.stopPropagation(); setChannels((cs) => cs.map((c) => (c.id === ch.id ? { ...c, muted: !c.muted } : c))); }}
                                            aria-label="كتم"
                                        >
                                            M
                                        </button>
                                        <button
                                            type="button"
                                            className="mq-ch-open"
                                            onClick={(ev) => { ev.stopPropagation(); setSelId(ch.id); setRollOpen(true); }}
                                            aria-label="بيانو رول"
                                        >
                                            ⌗
                                        </button>
                                    </div>
                                    <div className="mq-steps-row">
                                        {Array.from({ length: STEPS }).map((_, s) => {
                                            const on = ch.notes.some((n) => n.step === s && n.degree === (isPerc(ch.voice) ? 0 : ch.degree));
                                            const beat = s % 4 === 0;
                                            return (
                                                <button
                                                    key={s}
                                                    type="button"
                                                    className={`mq-step${on ? ' is-on' : ''}${beat ? ' is-beat' : ''}${step === s && playing ? ' is-now' : ''}`}
                                                    onClick={(ev) => {
                                                        ev.stopPropagation();
                                                        setSelId(ch.id);
                                                        toggleNote(ch.id, s, isPerc(ch.voice) ? 0 : ch.degree);
                                                        trigger(ch, isPerc(ch.voice) ? 0 : ch.degree);
                                                    }}
                                                    aria-label={`خطوة ${ar(s + 1)}`}
                                                />
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="mq-panel mq-mixer">
                        <div className="mq-panel-title">
                            <span>المكسر</span>
                            <span className={`mq-bank is-${bankState}`}>
                                {bankState === 'ready' && coreBank ? coreBank.name : bankState === 'error' ? 'بنك مش محمّل' : 'بيت حمّل'}
                            </span>
                        </div>
                        <div className="mq-mixer-strips">
                            {channels.map((ch) => (
                                <div key={ch.id} className={`mq-strip${ch.id === selId ? ' is-sel' : ''}`} onClick={() => setSelId(ch.id)}>
                                    <Meter analyser={buses.current.get(ch.id)?.analyser ?? null} />
                                    <div className="mq-strip-body">
                                        <span className="mq-strip-name">{labelOf(ch)}</span>
                                        <span className={`mq-strip-fx${fxCount(ch.fx) ? ' is-on' : ''}`}>{ar(fxCount(ch.fx))}</span>
                                        <input
                                            className="mq-fader"
                                            type="range"
                                            min={0}
                                            max={100}
                                            value={Math.round(ch.gain * 100)}
                                            onChange={(e) => setChannels((cs) => cs.map((c) => (c.id === ch.id ? { ...c, gain: Number(e.target.value) / 100 } : c)))}
                                            aria-label={`مستوى ${labelOf(ch)}`}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div className="mq-fx" dir="rtl">
                            <div className="mq-fx-head">
                                <span>تأثيرات {labelOf(sel)}</span>
                                <span className="mq-fx-count">{ar(fxCount(sel.fx))} من {ar(6)}</span>
                            </div>
                            <div className="mq-fx-tabs">
                                {FX_SECTIONS.map((sec) => (
                                    <button
                                        key={sec.id}
                                        type="button"
                                        className={`mq-fx-tab${fxTab === sec.id ? ' is-on' : ''}`}
                                        onClick={() => setFxTab(sec.id)}
                                    >
                                        {sec.lbl}
                                    </button>
                                ))}
                            </div>
                            {(() => {
                                const sec = FX_SECTIONS.find((x) => x.id === fxTab) ?? FX_SECTIONS[0];
                                const on = sec.toggle
                                    ? Boolean((sel.fx[sec.toggle[0]] as unknown as Record<string, unknown>)[sec.toggle[1]])
                                    : true;
                                return (
                                    <>
                                        {sec.toggle && (
                                            <div className="mq-fx-row">
                                                <button
                                                    type="button"
                                                    className={`mq-fx-btn${on ? ' is-on' : ''}`}
                                                    aria-pressed={on}
                                                    onClick={() => setFx((f) => toggleFx(f, sec.toggle as [keyof Fx, string]))}
                                                >
                                                    {on ? 'مفعّل' : 'مقفول'}
                                                </button>
                                                <span className="mq-fx-lbl">القسم</span>
                                                <span className="mq-fx-val" />
                                            </div>
                                        )}
                                        {FX_CTRLS.filter((c) => c.sec === fxTab).map((c) => {
                                            const v = readFx(sel.fx, c);
                                            return (
                                                <div className="mq-fx-row" key={c.id}>
                                                    <Knob
                                                        value={v}
                                                        min={c.min}
                                                        max={c.max}
                                                        step={c.step}
                                                        label={c.lbl}
                                                        onChange={(nv) => setFx((f) => writeFx(f, c, nv))}
                                                    />
                                                    <span className="mq-fx-lbl">{c.lbl}</span>
                                                    <input
                                                        className="mq-fx-num"
                                                        type="number"
                                                        min={c.min}
                                                        max={c.max}
                                                        step={c.step}
                                                        value={Number(v.toFixed(2))}
                                                        aria-label={c.lbl}
                                                        onChange={(e) => {
                                                            const nv = Number(e.target.value);
                                                            if (Number.isFinite(nv)) {
                                                                setFx((f) => writeFx(f, c, Math.max(c.min, Math.min(c.max, nv))));
                                                            }
                                                        }}
                                                    />
                                                </div>
                                            );
                                        })}
                                    </>
                                );
                            })()}
                        </div>
                        <div className="mq-master">
                            <span>الماستر</span>
                            <input
                                className="mq-fader"
                                type="range"
                                min={0}
                                max={100}
                                value={Math.round(master * 100)}
                                onChange={(e) => setMaster(Number(e.target.value) / 100)}
                                aria-label="الماستر"
                            />
                        </div>
                    </div>
                </div>

                {/* bottom: playlist */}
                <div className="mq-panel mq-playlist" dir="rtl">
                    <div className="mq-panel-title">
                        <span>الترتيب</span>
                        <span className="mq-hint">نمط {ar(1)} · {ar(STEPS)} خطوة</span>
                    </div>
                    <div className="mq-pl-ruler">
                        {Array.from({ length: STEPS }).map((_, s) => (
                            <span key={s} className={`mq-pl-tick${s % 4 === 0 ? ' is-beat' : ''}`} />
                        ))}
                    </div>
                    <div className="mq-pl-lanes">
                        {channels.map((ch) => (
                            <div key={ch.id} className={`mq-pl-lane${ch.id === selId ? ' is-sel' : ''}`} onClick={() => setSelId(ch.id)}>
                                <span className="mq-pl-name">{labelOf(ch)}</span>
                                <div className="mq-pl-clip" onClick={() => { setSelId(ch.id); setRollOpen(true); }}>
                                    <div className="mq-pl-mini">
                                        {ch.notes.map((n, i) => (
                                            <i
                                                key={`${n.step}-${n.degree}-${i}`}
                                                style={{
                                                    left: `${(n.step / STEPS) * 100}%`,
                                                    width: `${100 / STEPS}%`,
                                                    bottom: `${8 + (n.degree / 15) * 70}%`,
                                                }}
                                            />
                                        ))}
                                    </div>
                                    <span>نمط {ar(1)}</span>
                                    {playing && step >= 0 && (
                                        <span className="mq-pl-head" style={{ left: `${((step + 0.5) / STEPS) * 100}%` }} />
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            {/* ---------------- piano roll window ---------------- */}
            {rollOpen && (
                <div className="mq-window mq-roll" dir="rtl">
                    <div className="mq-window-bar">
                        <span className="mq-window-title">بيانو رول · {labelOf(sel)}</span>
                        <span className="mq-window-sub">درجات {maqam.name}</span>
                        <button type="button" className="mq-window-x" onClick={() => setRollOpen(false)} aria-label="قفل">×</button>
                    </div>
                    <div className="mq-roll-grid">
                        <div className="mq-roll-keys">
                            {Array.from({ length: isPerc(sel.voice) ? 4 : degrees.length }).map((_, i) => {
                                const degree = isPerc(sel.voice) ? 3 - i : degrees.length - 1 - i;
                                const nm = isPerc(sel.voice)
                                    ? { base: DRUMS[sel.voice as 'tabla' | 'riq'][degree], sym: '' }
                                    : noteName(((tonicCents(maqam) + degrees[degree]) % 1200 + 1200) % 1200);
                                return (
                                    <button
                                        key={`k${i}`}
                                        type="button"
                                        className="mq-roll-key"
                                        onClick={() => hitPad(sel, degree)}
                                    >
                                        <span>{nm.base}</span>
                                        <i>{nm.sym}</i>
                                    </button>
                                );
                            })}
                        </div>
                        <div className="mq-roll-cells">
                            {Array.from({ length: isPerc(sel.voice) ? 4 : degrees.length }).map((_, r) => {
                                const degree = isPerc(sel.voice) ? 3 - r : degrees.length - 1 - r;
                                return (
                                    <div key={r} className={`mq-roll-row${r % 2 ? ' is-alt' : ''}`}>
                                        {Array.from({ length: STEPS }).map((_, s) => {
                                            const on = sel.notes.some((n) => n.step === s && n.degree === degree);
                                            return (
                                                <button
                                                    key={s}
                                                    type="button"
                                                    className={`mq-roll-cell${on ? ' is-on' : ''}${s % 4 === 0 ? ' is-beat' : ''}${step === s && playing ? ' is-now' : ''}`}
                                                    onClick={() => {
                                                        toggleNote(sel.id, s, degree);
                                                        trigger(sel, degree);
                                                        recordHit(degree);
                                                    }}
                                                    aria-label={`خطوة ${ar(s + 1)}`}
                                                />
                                            );
                                        })}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                    <div className="mq-roll-foot">
                        <div className="mq-keyboard">
                            {degrees.map((d, i) => {
                                const w = (i === degrees.length - 1 ? 100 : degrees[i + 1] - d) / 1200;
                                return (
                                    <button
                                        key={`p${i}`}
                                        type="button"
                                        className="mq-key"
                                        style={{ width: `${Math.max(6, w * 100)}%` }}
                                        onPointerDown={() => hitPad(sel, i)}
                                    >
                                        <span>{noteName(((tonicCents(maqam) + d) % 1200 + 1200) % 1200).base}</span>
                                    </button>
                                );
                            })}
                        </div>
                        <span className="mq-roll-hint">دوس على الخلية تضيف نوتة، دوس تاني تشيلها</span>
                    </div>
                </div>
            )}

            {/* ---------------- maqam window ---------------- */}
            {maqamOpen && (
                <MaqamWindow
                    maqam={maqam}
                    degrees={degrees}
                    tune={degTune}
                    onTune={(i, delta) =>
                        setTuneMap((m) => {
                            const cur = m[maqamId] ?? [0, 0, 0, 0, 0, 0, 0, 0];
                            const next = cur.slice();
                            next[i] = Math.max(-50, Math.min(50, (next[i] ?? 0) + delta));
                            return { ...m, [maqamId]: next };
                        })
                    }
                    onResetTune={() => {
                        setTuneMap((m) => ({ ...m, [maqamId]: [0, 0, 0, 0, 0, 0, 0, 0] }));
                        setOctMap((m) => ({ ...m, [maqamId]: 0 }));
                    }}
                    oct={degOct}
                    onOct={(delta) => setOctMap((m) => ({ ...m, [maqamId]: Math.max(-2, Math.min(2, (m[maqamId] ?? 0) + delta)) }))}
                    selEx={selEx}
                    onSelEx={setSelEx}
                    opts={exMap[`${maqamId}:${selEx}`] ?? seedOpts(maqam, selEx)}
                    onOpts={(patch) =>
                        setExMap((m) => {
                            const key = `${maqamId}:${selEx}`;
                            const base = m[key] ?? seedOpts(maqam, selEx);
                            return { ...m, [key]: { ...base, ...patch } };
                        })
                    }
                    playing={perfPlaying}
                    onPlayDemo={() => playPerf(maqam.demo, 'demo', `أداء مقام ${maqam.name}`)}
                    onPlayExample={(i) =>
                        playPerf(
                            buildExample(maqam, i, exMap[`${maqamId}:${i}`] ?? seedOpts(maqam, i)),
                            `ex:${i}`,
                            `مثال ${ar(i + 1)} · ${maqam.name}`,
                        )
                    }
                    onStop={stopPerf}
                    onPlayScale={hearScale}
                    fonts={fonts.map((f) => ({
                        id: f.id,
                        name: f.name,
                        presets: f.font.presets.slice(0, 16).map((pr) => pr.name),
                    }))}
                    demoVoice={demoVoice}
                    onDemoVoice={setDemoVoice}
                    songs={SONGS}
                    onPickMaqam={(id) => {
                        setMaqamId(id);
                        setMaqamTab('ex');
                    }}
                    onResetExamples={() =>
                        setExMap((m) => {
                            const next = { ...m };
                            Object.keys(next).forEach((k) => {
                                if (k.startsWith(`${maqamId}:`)) delete next[k];
                            });
                            return next;
                        })
                    }
                    onClose={() => setMaqamOpen(false)}
                    tab={maqamTab}
                    onTab={setMaqamTab}
                />
            )}

            {/* ---------------- tuning window ---------------- */}
            {tuneOpen && (
                <div className="mq-window mq-tune" dir="rtl">
                    <div className="mq-window-bar">
                        <span className="mq-window-title">فحص الضبط</span>
                        <span className="mq-window-sub">{labelOf(sel)} · {maqam.name}</span>
                        <button type="button" className="mq-window-x" onClick={() => setTuneOpen(false)} aria-label="قفل">×</button>
                    </div>
                    <div className="mq-tune-body">
                        <p className="mq-tune-p">
                            بيشغّل كل درجة لوحدها على الصوت المختار، ويقيس التردد اللي طلع فعلًا ويقارنه بالتردد المطلوب.
                            الفرق بالسنت، وأقل من ٥ سنت مش مسموع.
                        </p>
                        <button type="button" className="mq-btn mq-btn-wide" onClick={runTune} disabled={tuning}>
                            {tuning ? 'بيقس…' : 'افحص الآلة المختارة'}
                        </button>
                        {tune && (
                            <>
                                <div className={`mq-tune-sum${maxErr < 5 ? ' is-good' : ' is-bad'}`}>
                                    أقصى فرق: {ar(maxErr.toFixed(1))} سنت
                                </div>
                                <table className="mq-tune-table">
                                    <thead>
                                        <tr><th>الدرجة</th><th>النوتة</th><th>المطلوب</th><th>اللي طلع</th><th>الفرق</th></tr>
                                    </thead>
                                    <tbody>
                                        {tune.rows.map((r, i) => {
                                            const nm = noteName(((tonicCents(maqam) + degrees[i]) % 1200 + 1200) % 1200);
                                            return (
                                                <tr key={i}>
                                                    <td>{ar(i + 1)}</td>
                                                    <td>{nm.full}</td>
                                                    <td dir="ltr">{r.target.toFixed(2)}</td>
                                                    <td dir="ltr">{r.measured ? r.measured.toFixed(2) : '—'}</td>
                                                    <td dir="ltr">{Number.isNaN(r.error) ? '—' : r.error.toFixed(1)}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </>
                        )}
                        <p className="mq-tune-foot">
                            الأرقام على شبكة ٢٤ ربع صوت. مقام {maqam.name}: {maqam.note}.
                        </p>
                    </div>
                </div>
            )}

            {flash && <div className="mq-flash">{flash}</div>}
            <span className="mq-hidden-step" data-stepdur={stepDurMs} />
        </div>
    );
}
