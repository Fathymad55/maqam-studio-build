// The أعمال list: Egyptian songs, one record each, with the maqam the song is in.
//
// SHAPE THE INCOMING LIST MUST MATCH
//   id        stable slug, unique in this file
//   title     the song title as it is known
//   year      year of release or first performance, when known
//   composer  the composer (ألحان)
//   lyricist  the lyricist (كلمات)
//   performer the singer (غناء)
//   maqam     the maqam name as written, e.g. راست
//   maqamId   one of the studio's maqam ids when the maqam is one of them
//             ('rast' | 'bayati' | 'hijaz' | 'kurd' | 'saba' | 'ajam');
//             omit for any other maqam, and the row shows the name without a link
//   link      the official link to the song, when the list carries one
//   src       where the maqam/composer attribution was checked
//
// TO DROP IN THE 1000-SONG LIST: replace the array below with the new records,
// nothing else in the app needs to change. Rows with a maqamId open that maqam
// in the studio; rows without one still list, search and filter.
//
// The seed below is the verified set built so far. Every row was checked
// against the source named in `src` for the maqam, the composer and the singer.

export type Song = {
    id: string;
    title: string;
    year?: string;
    composer?: string;
    lyricist?: string;
    performer?: string;
    maqam: string;
    maqamId?: string;
    link?: string;
    src?: string;
};

export const SONGS: Song[] = [
    // ---- راست ----
    { id: 'el-hob-kollo', title: 'الحب كله', year: '1971', composer: 'بليغ حمدي', lyricist: 'أحمد شفيق كامل', performer: 'أم كلثوم', maqam: 'راست', maqamId: 'rast', src: 'alarabiya.net' },
    { id: 'aruh-lemeen', title: 'أروح لمين', year: '1958', composer: 'رياض السنباطي', lyricist: 'عبد المنعم السباعي', performer: 'أم كلثوم', maqam: 'راست', maqamId: 'rast', src: 'alarabiya.net' },
    { id: 'ya-msaharni', title: 'يا مسهرني', year: '1972', composer: 'سيد مكاوي', lyricist: 'أحمد رامي', performer: 'أم كلثوم', maqam: 'راست', maqamId: 'rast', src: 'ummkulthum.com' },
    { id: 'ansak', title: 'أنساك', year: '1961', composer: 'بليغ حمدي', lyricist: 'مأمون الشناوي', performer: 'أم كلثوم', maqam: 'راست', maqamId: 'rast', src: 'classicarabmusic' },
    { id: 'ya-shadi-alhan', title: 'يا شادي الألحان', composer: 'سيد درويش', performer: 'صباح فخري', maqam: 'راست', maqamId: 'rast', src: 'maqamworld.com' },

    // ---- بياتي ----
    { id: 'ala-balad-el-mahbub', title: 'على بلد المحبوب', year: '1935', composer: 'رياض السنباطي', performer: 'أم كلثوم', maqam: 'بياتي', maqamId: 'bayati', src: 'maqamworld.com' },
    { id: 'akun-said', title: 'أكون سعيد', year: '1932', composer: 'زكريا أحمد', performer: 'أم كلثوم', maqam: 'بياتي', maqamId: 'bayati', src: 'maqamworld.com' },
    { id: 'lamma-nta-nawi', title: 'لما انت ناوي', year: '1929', composer: 'محمد عبد الوهاب', performer: 'محمد عبد الوهاب', maqam: 'بياتي', maqamId: 'bayati', src: 'maqamworld.com' },
    { id: 'nura-nura', title: 'نورا نورا', year: '1953', composer: 'فريد الأطرش', performer: 'فريد الأطرش', maqam: 'بياتي', maqamId: 'bayati', src: 'maqamworld.com' },
    { id: 'gana-el-hawa', title: 'جانا الهوى', year: '1966', composer: 'بليغ حمدي', lyricist: 'محمد حمزة', performer: 'عبد الحليم حافظ', maqam: 'بياتي', maqamId: 'bayati', src: 'arabicmusiclibrary.com' },

    // ---- حجاز ----
    { id: 'mudnaka', title: 'مضناك جفاه مرقده', year: '1938', composer: 'محمد عبد الوهاب', performer: 'محمد عبد الوهاب', maqam: 'حجاز', maqamId: 'hijaz', src: 'maqamworld.com' },
    { id: 'hibbina', title: 'حبينا', year: '1975', composer: 'فريد الأطرش', performer: 'فريد الأطرش', maqam: 'حجاز', maqamId: 'hijaz', src: 'maqamworld.com' },
    { id: 'el-hilwa-di', title: 'الحلوة دي', composer: 'سيد درويش', lyricist: 'بديع خيري', performer: 'سيد درويش', maqam: 'حجاز', maqamId: 'hijaz', src: 'arabicmusiclibrary.com' },
    { id: 'bahlam-bik', title: 'بحلم بيك', year: '1959', composer: 'منير مراد', lyricist: 'مرسي جميل عزيز', performer: 'عبد الحليم حافظ', maqam: 'حجاز', maqamId: 'hijaz', src: 'izif.com' },
    { id: 'samai-hijaz', title: 'سماعي حجاز', composer: 'محمد عبده', performer: 'آل التراث', maqam: 'حجاز', maqamId: 'hijaz', src: 'maqamworld.com' },

    // ---- كرد ----
    { id: 'awwedti-ayni', title: 'عودت عيني', year: '1958', composer: 'رياض السنباطي', performer: 'أم كلثوم', maqam: 'كرد', maqamId: 'kurd', src: 'maqamworld.com' },
    { id: 'ya-zalimni', title: 'يا ظالمني', year: '1951', composer: 'رياض السنباطي', performer: 'أم كلثوم', maqam: 'كرد', maqamId: 'kurd', src: 'maqamworld.com' },
    { id: 'enta-omri', title: 'أنت عمري', year: '1964', composer: 'محمد عبد الوهاب', lyricist: 'أحمد شفيق كامل', performer: 'أم كلثوم', maqam: 'كرد', maqamId: 'kurd', src: 'ummkulthum.com' },
    { id: 'amal-hayati', title: 'أمل حياتي', year: '1965', composer: 'محمد عبد الوهاب', lyricist: 'أحمد شفيق كامل', performer: 'أم كلثوم', maqam: 'كرد', maqamId: 'kurd', src: 'ummkulthum.com' },
    { id: 'hayyart-albi', title: 'حيرت قلبي معاك', year: '1961', composer: 'رياض السنباطي', lyricist: 'أحمد رامي', performer: 'أم كلثوم', maqam: 'كرد', maqamId: 'kurd', src: 'arabicmusiclibrary.com' },

    // ---- صبا ----
    { id: 'el-atlal', title: 'الأطلال', year: '1966', composer: 'رياض السنباطي', lyricist: 'إبراهيم ناجي', performer: 'أم كلثوم', maqam: 'صبا', maqamId: 'saba', src: 'maqamworld.com' },
    { id: 'huwwa-sahih', title: 'هو صحيح الهوى غلاب', year: '1960', composer: 'زكريا أحمد', performer: 'أم كلثوم', maqam: 'صبا', maqamId: 'saba', src: 'maqamworld.com' },
    { id: 'tishuf-umuri', title: 'تشوف عموري', year: '1930', composer: 'محمد القصبجي', performer: 'أم كلثوم', maqam: 'صبا', maqamId: 'saba', src: 'maqamworld.com' },
    { id: 'ana-atub', title: 'أنا أتوب عن حبك أنا', composer: 'الشيخ إمام', lyricist: 'أحمد فؤاد نجم', performer: 'الشيخ إمام', maqam: 'صبا', maqamId: 'saba', src: 'arabicmusiclibrary.com' },
    { id: 'samai-saba', title: 'سماعي صبا', composer: 'يوسف كساب', maqam: 'صبا', maqamId: 'saba', src: 'maqamworld.com' },

    // ---- عجم ----
    { id: 'aghadan-alqak', title: 'أغدا ألقاك', year: '1971', composer: 'محمد عبد الوهاب', lyricist: 'الهادي آدم', performer: 'أم كلثوم', maqam: 'عجم', maqamId: 'ajam', src: 'maqamworld.com' },
    { id: 'fi-youm-wi-leila', title: 'في يوم وليلة', year: '1978', composer: 'محمد عبد الوهاب', performer: 'وردة', maqam: 'عجم', maqamId: 'ajam', src: 'maqamworld.com' },
    { id: 'zuruni', title: 'زروني كل سنة مرة', composer: 'سيد درويش', lyricist: 'محمد يونس القاضي', performer: 'كارم محمود', maqam: 'عجم', maqamId: 'ajam', src: 'maqamworld.com' },
    { id: 'el-bahr-biyidhak', title: 'البحر بيضحك', composer: 'الشيخ إمام', lyricist: 'أحمد فؤاد نجم', performer: 'الشيخ إمام', maqam: 'عجم', maqamId: 'ajam', src: 'maqamworld.com' },
];
