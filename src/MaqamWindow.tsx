import { useMemo, useState } from 'react';
import { INSTRUMENTS } from './audio';
import { ar, Maqam, noteName, tonicCents } from './maqamat';
import { Song } from './songs';
import {
    DENSITY_LABEL,
    EXAMPLE_COUNT,
    GenOpts,
    PATH_LABEL,
    buildExample,
    SAYR_LABEL,
    seedOpts,
} from './generate';

type Props = {
    maqam: Maqam;
    degrees: number[];
    tune: number[];
    onTune: (i: number, delta: number) => void;
    onResetTune: () => void;
    oct: number;
    onOct: (delta: number) => void;
    selEx: number;
    onSelEx: (i: number) => void;
    opts: GenOpts;
    onOpts: (patch: Partial<GenOpts>) => void;
    playing: string | null;
    onPlayDemo: () => void;
    onPlayExample: (i: number) => void;
    onStop: () => void;
    onPlayScale: () => void;
    fonts: { id: string; name: string; presets: string[] }[];
    demoVoice: string;
    onDemoVoice: (v: string) => void;
    onResetExamples: () => void;
    songs: Song[];
    onPickMaqam: (id: string) => void;
    onClose: () => void;
    tab: 'id' | 'ex' | 'works';
    onTab: (t: 'id' | 'ex' | 'works') => void;
};

const Chips = <T extends string | number>({
    value,
    options,
    onPick,
    label,
}: {
    value: T;
    options: { v: T; t: string }[];
    onPick: (v: T) => void;
    label: string;
}) => (
    <div className="mq-field">
        <span className="mq-field-label">{label}</span>
        <div className="mq-chips">
            {options.map((o) => (
                <button
                    key={String(o.v)}
                    type="button"
                    className={`mq-chip${o.v === value ? ' is-on' : ''}`}
                    onClick={() => onPick(o.v)}
                >
                    {o.t}
                </button>
            ))}
        </div>
    </div>
);

export function MaqamWindow(p: Props) {
    const { maqam: m, degrees } = p;
    const [q, setQ] = useState('');
    const [scope, setScope] = useState<'maqam' | 'all'>('maqam');
    const rows = useMemo(() => {
        const needle = q.trim();
        return p.songs.filter((s) => {
            if (scope === 'maqam' && s.maqamId !== m.id) return false;
            if (!needle) return true;
            const hay = `${s.title} ${s.performer ?? ''} ${s.composer ?? ''} ${s.lyricist ?? ''} ${s.maqam}`;
            return hay.includes(needle);
        });
    }, [p.songs, q, scope, m.id]);
    const instName = (id: string) => INSTRUMENTS.find((i) => i.id === id)?.name ?? id;

    const perf = useMemo(() => buildExample(m, p.selEx, p.opts), [m, p.selEx, p.opts]);
    const playId = `ex:${p.selEx}`;
    const isPlayingThis = p.playing === playId;

    const uniqueCount = useMemo(() => {
        const seen = new Set<string>();
        for (let i = 0; i < EXAMPLE_COUNT; i++) {
            const built = buildExample(m, i, i === p.selEx ? p.opts : seedOpts(m, i));
            seen.add(JSON.stringify([built.bpm, built.sections.map((x) => x.melody)]));
        }
        return seen.size;
    }, [m, p.opts, p.selEx]);

    const notes = perf.sections.reduce((n, s) => n + s.melody.length, 0);
    const beats = perf.sections.reduce((n, s) => n + s.melody.reduce((x, [, d]) => x + d, 0), 0);
    const secs = Math.round((beats * 60) / perf.bpm);

    return (
        <div className="mq-window mq-maqam" dir="rtl">
            <div className="mq-window-bar">
                <span className="mq-window-title">مقام {m.name}</span>
                <span className="mq-window-sub">{m.family}</span>
                <button type="button" className="mq-window-x" onClick={p.onClose} aria-label="قفل">×</button>
            </div>

            <div className="mq-tabs">
                {([
                    ['id', 'المقام'],
                    ['ex', `الأمثلة (${ar(EXAMPLE_COUNT)})`],
                    ['works', 'أعمال'],
                ] as const).map(([k, t]) => (
                    <button
                        key={k}
                        type="button"
                        className={`mq-tab${p.tab === k ? ' is-on' : ''}`}
                        onClick={() => p.onTab(k)}
                    >
                        {t}
                    </button>
                ))}
            </div>

            <div className="mq-maqam-body">
                {p.tab === 'id' && (
                    <>
                        <div className="mq-callout">
                            <b>{m.family}</b> · <b>الطابع:</b> {m.note}
                        </div>
                        <div className="mq-block">
                            <div className="mq-block-title">الأجنة</div>
                            <div className="mq-ajnas">
                                {m.ajnas.map((j) => (
                                    <span key={j.name} className="mq-jins">
                                        {j.name}
                                        <i>من الدرجة {ar(j.degree + 1)}</i>
                                    </span>
                                ))}
                            </div>
                            <p className="mq-note-p">{m.branch}</p>
                        </div>

                        <div className="mq-block">
                            <div className="mq-block-title">السلّم والضبط</div>
                            <div className="mq-oct">
                                <span>الأوكتاف</span>
                                <button type="button" className="mq-nudge" onClick={() => p.onOct(-1)}>−</button>
                                <b dir="ltr">{p.oct > 0 ? `+${p.oct}` : ar(p.oct)}</b>
                                <button type="button" className="mq-nudge" onClick={() => p.onOct(1)}>+</button>
                                <button type="button" className="mq-chip mq-chip-sm" onClick={p.onResetTune}>صفّر الضبط</button>
                            </div>
                            <table className="mq-deg-table">
                                <thead>
                                    <tr><th>الدرجة</th><th>النوتة</th><th>سنت</th><th>تعديل</th></tr>
                                </thead>
                                <tbody>
                                    {degrees.slice(0, 8).map((d, i) => {
                                        const nm = noteName(((tonicCents(m) + d) % 1200 + 1200) % 1200);
                                        return (
                                            <tr key={i}>
                                                <td>{ar(i + 1)}</td>
                                                <td>{nm.full}</td>
                                                <td dir="ltr">{ar(Math.round(d))}</td>
                                                <td>
                                                    <div className="mq-deg-ctl">
                                                        <button type="button" className="mq-nudge" onClick={() => p.onTune(i, -5)}>−</button>
                                                        <span dir="ltr">{p.tune[i] ? (p.tune[i] > 0 ? `+${ar(p.tune[i])}` : ar(p.tune[i])) : '٠'}</span>
                                                        <button type="button" className="mq-nudge" onClick={() => p.onTune(i, 5)}>+</button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                            <p className="mq-note-p">
                                التعديل بالسنت على كل درجة لوحدها. الصفر هو ضبط المرجع (٢٤ ربع صوت) اللي اتقاس على مصدرين.
                            </p>
                        </div>

                        <div className="mq-block">
                            <div className="mq-block-title">صوت الأمثلة والأداء</div>
                            <select
                                className="mq-select mq-select-wide"
                                value={p.demoVoice}
                                onChange={(e) => p.onDemoVoice(e.target.value)}
                            >
                                <option value="builtin">الآلات المدمجة</option>
                                {p.fonts.map((f) =>
                                    f.presets.map((name, i) => (
                                        <option key={`${f.id}:${i}`} value={`${f.id}:${i}`}>
                                            {f.name} · {name}
                                        </option>
                                    )),
                                )}
                            </select>
                            <p className="mq-note-p">
                                لما تختار برنامج من SoundFont، الأمثلة والأداء بيطلعوا بصوته.
                                المقام هو اللي بيحدد الدرجات، البرنامج بيدّي الصوت بس.
                            </p>
                        </div>

                        <div className="mq-actions">
                            <button type="button" className="mq-btn mq-btn-wide" onClick={p.onPlayScale}>اسمع السلّم</button>
                            <button
                                type="button"
                                className={`mq-btn mq-btn-wide mq-btn-accent${p.playing === 'demo' ? ' is-on' : ''}`}
                                onClick={() => (p.playing === 'demo' ? p.onStop() : p.onPlayDemo())}
                            >
                                {p.playing === 'demo' ? '■ وقّف' : '▶ أداء المقام كامل'}
                            </button>
                        </div>
                        <p className="mq-note-p">
                            الأداء الكامل بيتشغّل بـ {instName(m.demo.lead)} و{instName(m.demo.accompany)}
                            {m.demo.drums === 'maqsum' ? ' والطبلة' : ''} — افتتاح وسير وختام.
                        </p>
                    </>
                )}

                {p.tab === 'ex' && (
                    <>
                        <div className="mq-ex-head">
                            <div className="mq-ex-title">
                                مثال {ar(p.selEx + 1)} من {ar(EXAMPLE_COUNT)}
                                <span>{SAYR_LABEL[p.opts.sayr]} · {PATH_LABEL[p.opts.path]}</span>
                            </div>
                            <button
                                type="button"
                                className={`mq-btn mq-btn-accent${isPlayingThis ? ' is-on' : ''}`}
                                onClick={() => (isPlayingThis ? p.onStop() : p.onPlayExample(p.selEx))}
                            >
                                {isPlayingThis ? '■ وقّف' : '▶ اسمع'}
                            </button>
                        </div>
                        <p className="mq-ex-meta">
                            {ar(notes)} نوتة · {ar(secs)} ثانية · بيتشغّل بـ {instName(perf.lead)} و{instName(perf.accompany)}
                            {perf.drums === 'maqsum' ? ' والطبلة' : ''} · {ar(perf.sections.length)} مقاطع
                        </p>

                        <div className="mq-ex-ctrls">
                            <Chips
                                label="السير"
                                value={p.opts.sayr}
                                options={[
                                    { v: 'up', t: 'صاعد' },
                                    { v: 'down', t: 'هابط' },
                                    { v: 'round', t: 'ذهاب وعودة' },
                                ]}
                                onPick={(v) => p.onOpts({ sayr: v })}
                            />
                            <Chips
                                label="الأجنة"
                                value={p.opts.path}
                                options={[
                                    { v: 'tonic', t: 'الأساسي' },
                                    { v: 'branch', t: 'مع التاني' },
                                    { v: 'branchFirst', t: 'يبدأ بالتاني' },
                                ]}
                                onPick={(v) => p.onOpts({ path: v })}
                            />
                            <Chips
                                label="الكثافة"
                                value={p.opts.density}
                                options={[
                                    { v: 'calm', t: DENSITY_LABEL.calm },
                                    { v: 'flow', t: DENSITY_LABEL.flow },
                                    { v: 'live', t: DENSITY_LABEL.live },
                                ]}
                                onPick={(v) => p.onOpts({ density: v })}
                            />
                            <Chips
                                label="الزخرفة"
                                value={p.opts.ornament}
                                options={[
                                    { v: 0, t: 'من غير' },
                                    { v: 1, t: 'متوسطة' },
                                    { v: 2, t: 'كتير' },
                                ]}
                                onPick={(v) => p.onOpts({ ornament: v })}
                            />
                            <Chips
                                label="الطول"
                                value={p.opts.length}
                                options={[
                                    { v: 2, t: 'قصير' },
                                    { v: 3, t: 'متوسط' },
                                    { v: 4, t: 'طويل' },
                                ]}
                                onPick={(v) => p.onOpts({ length: v })}
                            />
                            <Chips
                                label="الأوكتاف"
                                value={p.opts.register}
                                options={[
                                    { v: 0, t: 'زي ما هو' },
                                    { v: 7, t: 'فوق أوكتاف' },
                                ]}
                                onPick={(v) => p.onOpts({ register: v })}
                            />
                            <div className="mq-field">
                                <span className="mq-field-label">السرعة</span>
                                <div className="mq-chips">
                                    <button type="button" className="mq-nudge" onClick={() => p.onOpts({ tempo: Math.max(50, p.opts.tempo - 4) })}>−</button>
                                    <span className="mq-tempo-val">{ar(p.opts.tempo)}</span>
                                    <button type="button" className="mq-nudge" onClick={() => p.onOpts({ tempo: Math.min(180, p.opts.tempo + 4) })}>+</button>
                                </div>
                            </div>
                        </div>

                        <div className="mq-ex-grid">
                            {Array.from({ length: EXAMPLE_COUNT }, (_, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    className={`mq-ex-cell${i === p.selEx ? ' is-on' : ''}${p.playing === `ex:${i}` ? ' is-playing' : ''}`}
                                    onClick={() => p.onSelEx(i)}
                                    aria-label={`مثال ${i + 1}`}
                                >
                                    {ar(i + 1)}
                                </button>
                            ))}
                        </div>
                        <div className="mq-field">
                            <span className="mq-field-label">تعديلات</span>
                            <button type="button" className="mq-chip mq-chip-sm" onClick={p.onResetExamples}>
                                رجّع أمثلة {m.name} زي الأصل
                            </button>
                        </div>
                        <p className="mq-note-p">
                            {ar(uniqueCount)} جملة مختلفة من {ar(EXAMPLE_COUNT)}. كل مثال بيتولّد من درجات المقام نفسه
                            بنفس الأجنة والسير، فمفيش مثال خارج المقام. التعديلات فوق بتغيّر الجملة اللي بتسمعها،
                            والمثال بيتحفظ بتعديلاته.
                        </p>
                    </>
                )}

                {p.tab === 'works' && (
                    <>
                        <div className="mq-field">
                            <input
                                className="mq-input"
                                placeholder="دوّر باسم الأغنية أو المطرب أو الملحن"
                                value={q}
                                onChange={(e) => setQ(e.target.value)}
                            />
                        </div>
                        <div className="mq-chips">
                            <button
                                type="button"
                                className={`mq-chip${scope === 'maqam' ? ' is-on' : ''}`}
                                onClick={() => setScope('maqam')}
                            >
                                في مقام {m.name}
                            </button>
                            <button
                                type="button"
                                className={`mq-chip${scope === 'all' ? ' is-on' : ''}`}
                                onClick={() => setScope('all')}
                            >
                                كل الأغاني
                            </button>
                            <span className="mq-count">{ar(rows.length)} أغنية</span>
                        </div>
                        <ul className="mq-works">
                            {rows.map((s) => (
                                <li key={s.id}>
                                    <b>
                                        {s.title}
                                        {s.year ? ` (${ar(s.year)})` : ''}
                                    </b>
                                    <span>
                                        {s.performer ? `غناء ${s.performer}` : ''}
                                        {s.composer ? ` · ألحان ${s.composer}` : ''}
                                        {s.lyricist ? ` · كلمات ${s.lyricist}` : ''}
                                    </span>
                                    <div className="mq-song-row">
                                        <button
                                            type="button"
                                            className="mq-chip mq-chip-sm"
                                            onClick={() => s.maqamId && p.onPickMaqam(s.maqamId)}
                                            disabled={!s.maqamId}
                                        >
                                            {s.maqam}
                                            {s.maqamId ? ' ←' : ''}
                                        </button>
                                        {s.link && (
                                            <a className="mq-song-link" href={s.link} target="_blank" rel="noreferrer">
                                                الأغنية
                                            </a>
                                        )}
                                        {s.src && <i className="mq-src">{s.src}</i>}
                                    </div>
                                </li>
                            ))}
                        </ul>
                        {rows.length === 0 && <p className="mq-note-p">مفيش أغنية بالاسم ده في القائمة.</p>}
                        <p className="mq-note-p">
                            القائمة بتتغذّى من ملف الأغاني المصري، وكل أغنية بتفتح مقامها هنا. الستوديو بيعزف أمثلة المقام،
                            مش لحن الأغنية.
                        </p>
                        <div className="mq-block">
                            <div className="mq-block-title">بيكمّل على إيه</div>
                            <p className="mq-note-p">{m.branch}</p>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
