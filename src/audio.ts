// Sound engine: plucked strings (Karplus-Strong, self-calibrated), blown nay,
// bowed kaman, and two percussion sets. Everything is synthesised in the browser,
// so no samples are downloaded and every pitch is computed from cents.

export type VoiceId = 'oud' | 'qanun' | 'nay' | 'kaman' | 'riq' | 'tabla';

export const C4 = 261.6255653;
export const freqOf = (centsFromC4: number) => C4 * Math.pow(2, centsFromC4 / 1200);
export const centsOf = (f: number) => 1200 * Math.log2(f / C4);

export type Instrument = {
    id: VoiceId;
    name: string;
    kind: 'pluck' | 'blow' | 'bow' | 'perc';
    /** octave shift applied to the maqam so the instrument sits in its own register */
    octave: number;
};

export const INSTRUMENTS: Instrument[] = [
    { id: 'oud', name: 'عود', kind: 'pluck', octave: -1 },
    { id: 'qanun', name: 'قانون', kind: 'pluck', octave: 0 },
    { id: 'nay', name: 'ناي', kind: 'blow', octave: 1 },
    { id: 'kaman', name: 'كمان', kind: 'bow', octave: 0 },
    { id: 'tabla', name: 'طبلة', kind: 'perc', octave: 0 },
    { id: 'riq', name: 'رق', kind: 'perc', octave: 0 },
];

export const DRUMS: Record<'tabla' | 'riq', string[]> = {
    tabla: ['دُم', 'تَك', 'كا', 'رول'],
    riq: ['طَق', 'تِك', 'جِلْجِل', 'شيك'],
};

type PluckParams = {
    dur: number;
    decay: number;
    damping: number;
    bright: number;
    pick: number;
    pickAmt: number;
    gain: number;
    bodyHz: number;
    bodyDb: number;
    hpHz: number;
};

const PLUCK: Record<'oud' | 'qanun', PluckParams> = {
    oud: { dur: 2.1, decay: 0.9988, damping: 0.28, bright: 0.34, pick: 0.22, pickAmt: 0.9, gain: 0.62, bodyHz: 250, bodyDb: 5, hpHz: 70 },
    qanun: { dur: 2.6, decay: 0.9993, damping: 0.1, bright: 0.7, pick: 0.16, pickAmt: 0.75, gain: 0.5, bodyHz: 420, bodyDb: 3, hpHz: 90 },
};

/** autocorrelation pitch detection, used for calibration and for the tuning check */
export function detectF0(data: Float32Array, sr: number, expected: number): number {
    const start = Math.min(Math.floor(data.length * 0.15), 8000);
    const len = Math.min(8192, data.length - start - Math.ceil(sr / expected) - 4);
    if (len < 256) return 0;
    const minLag = Math.max(2, Math.floor(sr / (expected * 1.3)));
    const maxLag = Math.min(Math.ceil(sr / (expected * 0.7)), data.length - start - 4);
    let best = -1;
    let bestLag = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
        let s = 0;
        let e1 = 0;
        let e2 = 0;
        for (let i = 0; i < len; i += 2) {
            const a = data[start + i];
            const b = data[start + i + lag] || 0;
            s += a * b;
            e1 += a * a;
            e2 += b * b;
        }
        const r = s / Math.sqrt(e1 * e2 + 1e-12);
        if (r > best) {
            best = r;
            bestLag = lag;
        }
    }
    if (bestLag <= 0 || best < 0.25) return 0;
    // parabolic refinement around the best lag
    const at = (lag: number) => {
        let s = 0;
        let e1 = 0;
        let e2 = 0;
        for (let i = 0; i < len; i += 2) {
            const a = data[start + i];
            const b = data[start + i + lag] || 0;
            s += a * b;
            e1 += a * a;
            e2 += b * b;
        }
        return s / Math.sqrt(e1 * e2 + 1e-12);
    };
    const r0 = at(bestLag - 1);
    const r1 = at(bestLag + 1);
    const denom = r0 - 2 * best + r1;
    const shift = denom !== 0 ? (0.5 * (r0 - r1)) / denom : 0;
    return sr / (bestLag + shift);
}

function renderKS(out: Float32Array, sr: number, N: number, p: PluckParams) {
    const Ni = Math.max(3, Math.floor(N));
    const L = Ni + 4;
    const line = new Float32Array(L);
    let lp = 0;
    for (let i = 0; i < Ni; i++) {
        const w = Math.random() * 2 - 1;
        lp += p.bright * (w - lp);
        line[i] = lp;
    }
    const pos = Math.max(1, Math.floor(Ni * p.pick));
    for (let i = Ni - 1; i >= pos; i--) line[i] -= p.pickAmt * line[i - pos];

    let w = 0;
    let d = 0;
    let peak = 0;
    for (let i = 0; i < out.length; i++) {
        let r = w - N;
        while (r < 0) r += L;
        const i0 = Math.floor(r);
        const fr = r - i0;
        const a = line[i0 % L];
        const b = line[(i0 + 1) % L];
        const s = a + (b - a) * fr;
        d = (1 - p.damping) * s + p.damping * d;
        const y = p.decay * d;
        out[i] = y;
        if (Math.abs(y) > peak) peak = Math.abs(y);
        line[w] = y;
        w = (w + 1) % L;
    }
    if (peak > 0.001) {
        const norm = 0.72 / peak;
        for (let i = 0; i < out.length; i++) out[i] *= norm;
    }
    const fade = Math.min(Math.floor(sr * 0.06), out.length);
    for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
}

function makePluck(sr: number, freq: number, p: PluckParams): Float32Array {
    const out = new Float32Array(Math.floor(sr * p.dur));
    let N = sr / freq;
    for (let pass = 0; pass < 3; pass++) {
        renderKS(out, sr, N, p);
        const measured = detectF0(out, sr, freq);
        if (!measured) break;
        const err = Math.abs(1200 * Math.log2(measured / freq));
        if (err < 1) break;
        N *= measured / freq;
    }
    return out;
}

function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
}

function roomImpulse(ctx: AudioContext): AudioBuffer {
    const dur = 1.7;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) {
            const t = i / len;
            d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * (i < 40 ? i / 40 : 1);
        }
    }
    return buf;
}

type Release = () => void;

/** per-channel mixer effects */
export type Fx = {
    eq: { low: number; mid: number; high: number };
    hp: { on: boolean; freq: number; q: number };
    lp: { on: boolean; freq: number; q: number };
    comp: { on: boolean; threshold: number; ratio: number };
    rev: { size: number; mix: number };
    delay: { on: boolean; time: number; feedback: number; mix: number };
    chorus: { on: boolean; rate: number; depth: number; mix: number };
};

export const fxDefault = (): Fx => ({
    eq: { low: 0, mid: 0, high: 0 },
    hp: { on: false, freq: 40, q: 0.7 },
    lp: { on: false, freq: 16000, q: 0.7 },
    comp: { on: false, threshold: -20, ratio: 3 },
    rev: { size: 1.6, mix: 0.18 },
    delay: { on: false, time: 0.28, feedback: 0.3, mix: 0.22 },
    chorus: { on: false, rate: 0.8, depth: 0.4, mix: 0.3 },
});

export type Bus = { input: GainNode; analyser: AnalyserNode; setFx: (f: Fx) => void };

/** an exponentially decaying stereo noise burst: the reverb body */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * Math.min(6, Math.max(0.2, seconds))));
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < len; i++) {
            const t = i / len;
            d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6);
        }
    }
    return buf;
}

export class Engine {
    ctx: AudioContext | null = null;
    private dry!: GainNode;
    private send!: GainNode;
    private master!: GainNode;
    private cache = new Map<string, AudioBuffer>();
    private noise: AudioBuffer | null = null;

    ensure(): AudioContext {
        if (!this.ctx) {
            const Ctor: typeof AudioContext =
                window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const ctx = new Ctor();
            const master = ctx.createGain();
            master.gain.value = 0.85;
            const comp = ctx.createDynamicsCompressor();
            comp.threshold.value = -14;
            comp.ratio.value = 3;
            comp.attack.value = 0.004;
            comp.release.value = 0.22;
            master.connect(comp);
            comp.connect(ctx.destination);
            const dry = ctx.createGain();
            dry.gain.value = 1;
            dry.connect(master);
            const rev = ctx.createConvolver();
            rev.buffer = roomImpulse(ctx);
            const send = ctx.createGain();
            send.gain.value = 0.55;
            send.connect(rev);
            rev.connect(master);
            this.ctx = ctx;
            this.master = master;
            this.dry = dry;
            this.send = send;
            this.noise = noiseBuffer(ctx);
        }
        if (this.ctx.state === 'suspended') void this.ctx.resume();
        return this.ctx;
    }

    get now(): number {
        return this.ctx ? this.ctx.currentTime : 0;
    }

    setVolume(v: number) {
        if (this.master) this.master.gain.value = v;
    }

    private pluckBuffer(ctx: BaseAudioContext, voice: 'oud' | 'qanun', freq: number, useCache: boolean): AudioBuffer {
        const key = `${voice}:${freq.toFixed(2)}`;
        if (useCache) {
            const hit = this.cache.get(key);
            if (hit) return hit;
        }
        const data = makePluck(ctx.sampleRate, freq, PLUCK[voice]);
        const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
        buf.getChannelData(0).set(data);
        if (useCache) this.cache.set(key, buf);
        return buf;
    }

    /** one mixer strip: gain -> filters -> 3-band EQ -> compressor -> chorus -> delay -> out, with its own reverb */
    createBus(gain = 1, fx: Fx = fxDefault()): Bus {
        const ctx = this.ensure();
        const g = ctx.createGain();
        g.gain.value = gain;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        const low = ctx.createBiquadFilter();
        low.type = 'lowshelf';
        low.frequency.value = 220;
        const mid = ctx.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1100;
        mid.Q.value = 0.9;
        const high = ctx.createBiquadFilter();
        high.type = 'highshelf';
        high.frequency.value = 4200;

        const comp = ctx.createDynamicsCompressor();
        comp.knee.value = 6;
        comp.attack.value = 0.005;
        comp.release.value = 0.18;

        // chorus: a short modulated delay mixed against the dry signal
        const chDry = ctx.createGain();
        const chWet = ctx.createGain();
        const chDelay = ctx.createDelay(0.1);
        chDelay.delayTime.value = 0.022;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.8;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.004;
        lfo.connect(lfoGain);
        lfoGain.connect(chDelay.delayTime);
        lfo.start();
        const chSum = ctx.createGain();

        // delay
        const dDry = ctx.createGain();
        const dWet = ctx.createGain();
        const delay = ctx.createDelay(2);
        const fb = ctx.createGain();
        const dSum = ctx.createGain();

        const out = ctx.createGain();
        const rev = ctx.createConvolver();
        let revSize = 0;
        const revWet = ctx.createGain();
        const a = ctx.createAnalyser();
        a.fftSize = 256;

        g.connect(hp);
        hp.connect(lp);
        lp.connect(low);
        low.connect(mid);
        mid.connect(high);
        high.connect(comp);
        comp.connect(chDry);
        comp.connect(chDelay);
        chDelay.connect(chWet);
        chDry.connect(chSum);
        chWet.connect(chSum);
        chSum.connect(dDry);
        chSum.connect(delay);
        delay.connect(dWet);
        delay.connect(fb);
        fb.connect(delay);
        dDry.connect(dSum);
        dWet.connect(dSum);
        dSum.connect(out);
        out.connect(this.dry);
        out.connect(revWet);
        revWet.connect(rev);
        rev.connect(this.dry);
        out.connect(a);

        const setFx = (f: Fx) => {
            const t = ctx.currentTime;
            const at = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.02);
            at(hp.frequency, f.hp.on ? f.hp.freq : 20);
            at(hp.Q, f.hp.on ? f.hp.q : 0.7);
            at(lp.frequency, f.lp.on ? f.lp.freq : 20000);
            at(lp.Q, f.lp.on ? f.lp.q : 0.7);
            at(low.gain, f.eq.low);
            at(mid.gain, f.eq.mid);
            at(high.gain, f.eq.high);
            at(comp.threshold, f.comp.on ? f.comp.threshold : 0);
            at(comp.ratio, f.comp.on ? f.comp.ratio : 1);
            at(chWet.gain, f.chorus.on ? f.chorus.mix : 0);
            at(chDry.gain, f.chorus.on ? 1 - f.chorus.mix * 0.4 : 1);
            at(lfo.frequency, f.chorus.rate);
            at(lfoGain.gain, 0.0008 + f.chorus.depth * 0.006);
            at(delay.delayTime, Math.min(1.9, Math.max(0.02, f.delay.time)));
            at(fb.gain, f.delay.on ? Math.min(0.85, Math.max(0, f.delay.feedback)) : 0);
            at(dWet.gain, f.delay.on ? Math.max(0, f.delay.mix) : 0);
            at(dDry.gain, f.delay.on ? 1 - Math.max(0, f.delay.mix) * 0.45 : 1);
            const size = Math.round(Math.max(0.2, Math.min(6, f.rev.size)) * 10) / 10;
            if (Math.abs(size - revSize) > 0.05) {
                rev.buffer = impulse(ctx, size);
                revSize = size;
            }
            at(revWet.gain, Math.max(0, Math.min(1, f.rev.mix)));
        };
        setFx(fx);

        return { input: g, analyser: a, setFx };
    }

    play(voice: VoiceId, cents: number, when?: number, vel = 0.9, dest?: AudioNode): Release {
        const ctx = this.ensure();
        const at = when ?? ctx.currentTime + 0.01;
        return buildVoice(this, ctx, voice, freqOf(cents), at, vel, dest ?? this.dry, dest ? null : this.send, true);
    }

    drum(voice: 'tabla' | 'riq', index: number, when?: number, vel = 1, dest?: AudioNode): void {
        const ctx = this.ensure();
        const at = when ?? ctx.currentTime + 0.01;
        playDrum(this, ctx, voice, index, at, vel, dest ?? this.dry, dest ? null : this.send);
    }
}

function buildVoice(
    engine: Engine,
    ctx: BaseAudioContext,
    voice: VoiceId,
    freq: number,
    when: number,
    vel: number,
    dry: AudioNode,
    send: AudioNode | null,
    useCache: boolean,
): Release {
    if (voice === 'oud' || voice === 'qanun') {
        const p = PLUCK[voice];
        const buf = (engine as unknown as { pluckBuffer: Engine['pluckBuffer'] }).pluckBuffer;
        const buffer = buf.call(engine, ctx, voice, freq, useCache);
        const out = ctx.createGain();
        out.gain.value = vel * p.gain;
        const body = ctx.createBiquadFilter();
        body.type = 'peaking';
        body.frequency.value = p.bodyHz;
        body.Q.value = 1;
        body.gain.value = p.bodyDb;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = p.hpHz;
        out.connect(body);
        body.connect(hp);
        hp.connect(dry);
        if (send) hp.connect(send);
        const sources: AudioBufferSourceNode[] = [];
        const add = (rate: number, delay: number, g: number) => {
            const s = ctx.createBufferSource();
            s.buffer = buffer;
            s.playbackRate.value = rate;
            const gg = ctx.createGain();
            gg.gain.value = g;
            s.connect(gg);
            gg.connect(out);
            s.start(when + delay);
            s.stop(when + delay + p.dur + 0.05);
            sources.push(s);
        };
        add(1, 0, 1);
        add(voice === 'oud' ? 1.0035 : 0.9985, voice === 'oud' ? 0.008 : 0.005, 0.55);
        return () => sources.forEach((s) => { try { s.stop(); } catch { /* already stopped */ } });
    }

    if (voice === 'nay') {
        const out = ctx.createGain();
        out.gain.value = 0.0001;
        const trim = ctx.createGain();
        trim.gain.value = vel * 0.55;
        out.connect(trim);
        trim.connect(dry);
        if (send) trim.connect(send);
        const level = 0.95;
        out.gain.setValueAtTime(0.0001, when);
        out.gain.exponentialRampToValueAtTime(level, when + 0.09);
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 5.1;
        const lfoGain = ctx.createGain();
        lfoGain.gain.setValueAtTime(0, when);
        lfoGain.gain.linearRampToValueAtTime(11, when + 0.45);
        lfo.connect(lfoGain);
        const stops: { stop: (t: number) => void }[] = [];
        const partials: [number, number][] = [[1, 1], [2, 0.2], [3, 0.09], [4, 0.04]];
        for (const [mult, amp] of partials) {
            const o = ctx.createOscillator();
            o.type = 'sine';
            o.frequency.value = freq * mult;
            const g = ctx.createGain();
            g.gain.value = amp;
            o.detune.setValueAtTime(-32, when);
            o.detune.linearRampToValueAtTime(0, when + 0.07);
            lfoGain.connect(o.detune);
            o.connect(g);
            g.connect(out);
            o.start(when);
            stops.push(o);
        }
        const n = ctx.createBufferSource();
        n.buffer = noiseBuffer(ctx);
        n.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = Math.min(freq * 2.2, 7000);
        bp.Q.value = 1.3;
        const ng = ctx.createGain();
        ng.gain.value = 0.1;
        n.connect(bp);
        bp.connect(ng);
        ng.connect(out);
        n.start(when);
        stops.push(n);
        lfo.start(when);
        stops.push(lfo);
        return () => {
            const at = Math.max(ctx.currentTime, when + 0.04);
            try {
                out.gain.cancelScheduledValues(at);
                out.gain.setValueAtTime(level, at);
            } catch { /* ignore */ }
            out.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
            stops.forEach((s) => { try { s.stop(at + 0.2); } catch { /* ignore */ } });
        };
    }

    // bowed kaman / violin
    const out = ctx.createGain();
    out.gain.value = 0.0001;
    const trim = ctx.createGain();
    trim.gain.value = vel * 0.4;
    out.connect(trim);
    trim.connect(dry);
    if (send) trim.connect(send);
    const level = 0.85;
    out.gain.setValueAtTime(0.0001, when);
    out.gain.exponentialRampToValueAtTime(level, when + 0.13);
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(freq * 4.2, 5200);
    lp.Q.value = 0.9;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.4;
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0, when);
    lfoGain.gain.linearRampToValueAtTime(9, when + 0.5);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.detune);
    osc.detune.setValueAtTime(-18, when);
    osc.detune.linearRampToValueAtTime(0, when + 0.06);
    osc.connect(lp);
    lp.connect(out);
    osc.start(when);
    lfo.start(when);
    const bow = ctx.createBufferSource();
    bow.buffer = noiseBuffer(ctx);
    bow.loop = true;
    const bhp = ctx.createBiquadFilter();
    bhp.type = 'bandpass';
    bhp.frequency.value = Math.min(freq * 3, 6000);
    bhp.Q.value = 0.8;
    const bg = ctx.createGain();
    bg.gain.value = 0.05;
    bow.connect(bhp);
    bhp.connect(bg);
    bg.connect(out);
    bow.start(when);
    return () => {
        const at = Math.max(ctx.currentTime, when + 0.05);
        try {
            out.gain.cancelScheduledValues(at);
            out.gain.setValueAtTime(level, at);
        } catch { /* ignore */ }
        out.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
        [osc, lfo, bow].forEach((s) => { try { s.stop(at + 0.24); } catch { /* ignore */ } });
    };
}

function playDrum(
    engine: Engine,
    ctx: BaseAudioContext,
    voice: 'tabla' | 'riq',
    index: number,
    when: number,
    vel: number,
    dry: AudioNode,
    send: AudioNode | null,
) {
    const noise = () => {
        const s = ctx.createBufferSource();
        s.buffer = noiseBuffer(ctx);
        s.loop = true;
        return s;
    };
    const burst = (freq: number, q: number, dur: number, gain: number, delay = 0) => {
        const n = noise();
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = freq;
        bp.Q.value = q;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, when + delay);
        g.gain.exponentialRampToValueAtTime(gain * vel, when + delay + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, when + delay + dur);
        n.connect(bp);
        bp.connect(g);
        g.connect(dry);
        if (send) g.connect(send);
        n.start(when + delay);
        n.stop(when + delay + dur + 0.05);
    };
    const tone = (f0: number, f1: number, dur: number, gain: number, delay = 0) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(f0, when + delay);
        o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), when + delay + dur * 0.7);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, when + delay);
        g.gain.exponentialRampToValueAtTime(gain * vel, when + delay + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, when + delay + dur);
        o.connect(g);
        g.connect(dry);
        if (send) g.connect(send);
        o.start(when + delay);
        o.stop(when + delay + dur + 0.05);
    };

    if (voice === 'tabla') {
        if (index === 0) {
            tone(126, 56, 0.42, 0.85);
            burst(180, 0.9, 0.06, 0.28);
        } else if (index === 1) {
            burst(2600, 1.4, 0.085, 0.7);
            tone(880, 620, 0.05, 0.2);
        } else if (index === 2) {
            burst(1400, 1.8, 0.05, 0.55);
        } else {
            for (let i = 0; i < 3; i++) burst(2600, 1.4, 0.07, 0.42 - i * 0.08, i * 0.075);
        }
        return;
    }

    if (index === 0) {
        burst(1500, 1.2, 0.13, 0.55);
        tone(3100, 2900, 0.16, 0.08);
        tone(4700, 4500, 0.12, 0.05);
    } else if (index === 1) {
        burst(5200, 1.6, 0.055, 0.5);
    } else if (index === 2) {
        for (let i = 0; i < 5; i++) burst(6600, 2.2, 0.035, 0.34 - i * 0.04, i * 0.032);
    } else {
        burst(6200, 0.9, 0.42, 0.3);
        burst(4200, 0.9, 0.34, 0.18, 0.03);
    }
}

export type TuningRow = { cents: number; target: number; measured: number; error: number };

/** render each degree offline with the real voice and measure the pitch it produces */
export async function measureTuning(engine: Engine, voice: VoiceId, centsList: number[]): Promise<TuningRow[]> {
    const rows: TuningRow[] = [];
    const sr = 44100;
    for (const c of centsList) {
        const target = freqOf(c);
        const off = new OfflineAudioContext(1, Math.floor(sr * 1.3), sr);
        const dest = off.createGain();
        dest.gain.value = 1;
        dest.connect(off.destination);
        buildVoice(engine, off, voice, target, 0.05, 0.9, dest, null, false);
        const rendered = await off.startRendering();
        const measured = detectF0(rendered.getChannelData(0), sr, target);
        rows.push({
            cents: c,
            target,
            measured,
            error: measured ? 1200 * Math.log2(measured / target) : Number.NaN,
        });
    }
    return rows;
}
