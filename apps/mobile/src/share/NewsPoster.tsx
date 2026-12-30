/**
 * The MAVY NEWS share poster (the picture sent to WhatsApp for every news story).
 * Layout, top to bottom:
 *   photo (logo top-left, optional BREAKING NEWS banner top-right, "Photo: name" bottom-right)
 *   navy strip: 📍 place (Telugu + English) | 📅 incident date | 🕒 incident time
 *   category (Telugu / ENGLISH) on the left, optional status (EXCLUSIVE / DEVELOPING / OFFICIAL) on the right
 *   big red headline (size follows its length), the news text (up to 10 lines + "full story in the app")
 *   small footer: reporter photo, red "Reported by", name + tick, designation | 📅 Posted on <date>
 * Colours: red #D7262E, navy #0B1F3A, white, yellow highlights #FFD23F.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import type { ArticleCard } from '../api/types';
import { T } from '../components/ui';
import { Logo } from '../components/Logo';
import { LevelBadge } from '../components/LevelBadge';

export const RED = '#D7262E';
export const NAVY = '#0B1F3A';
export const YELLOW = '#FFD23F';
export const POSTER_W = 400;

const TE_MONTHS = ['జనవరి', 'ఫిబ్రవరి', 'మార్చి', 'ఏప్రిల్', 'మే', 'జూన్', 'జూలై', 'ఆగస్టు', 'సెప్టెంబర్', 'అక్టోబర్', 'నవంబర్', 'డిసెంబర్'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const clock = (d: Date) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
const dayTe = (h: number) => (h < 5 ? 'తెల్లవారుజామున' : h < 12 ? 'ఉదయం' : h < 16 ? 'మధ్యాహ్నం' : h < 19 ? 'సాయంత్రం' : 'రాత్రి');
export const dateText = (d: Date, te: boolean) => (te ? `${d.getDate()} ${TE_MONTHS[d.getMonth()]} ${d.getFullYear()}` : `${d.getDate()} ${EN_MONTHS[d.getMonth()]} ${d.getFullYear()}`);
export const timeText = (d: Date, te: boolean) => (te ? `${dayTe(d.getHours())} ${clock(d)} గంటలకు` : `${clock(d)} ${d.getHours() >= 12 ? 'PM' : 'AM'}`);

export const STATUS: Record<string, { te: string; en: string }> = {
  EXCLUSIVE: { te: 'ఎక్స్‌క్లూజివ్', en: 'EXCLUSIVE' },
  DEVELOPING: { te: 'డెవలపింగ్ స్టోరీ', en: 'DEVELOPING STORY' },
  OFFICIAL: { te: 'అధికారిక సమాచారం', en: 'OFFICIAL UPDATE' },
};
const SCOPE_CAT: Record<string, { te: string; en: string }> = {
  LOCAL: { te: 'స్థానిక వార్తలు', en: 'LOCAL NEWS' },
  STATE: { te: 'రాష్ట్ర వార్తలు', en: 'STATE NEWS' },
  NATIONAL: { te: 'జాతీయ వార్తలు', en: 'NATIONAL NEWS' },
  INTERNATIONAL: { te: 'అంతర్జాతీయ వార్తలు', en: 'INTERNATIONAL NEWS' },
};
export const LEVEL: Record<string, { te: string; en: string }> = {
  JUNIOR: { te: 'జూనియర్ జర్నలిస్ట్', en: 'Junior Journalist' },
  JOURNALIST: { te: 'జర్నలిస్ట్', en: 'Journalist' },
  SENIOR: { te: 'సీనియర్ జర్నలిస్ట్', en: 'Senior Journalist' },
};

/** The news category shown on the poster: the topic, or the news area for general / area stories. */
export function category(a: ArticleCard) {
  const slug = a.category?.slug ?? 'general';
  const area = (a.scope as string) || 'LOCAL';
  if (['general', 'local', 'andhra-pradesh', 'telangana', 'national', 'international'].includes(slug) || !a.category)
    return SCOPE_CAT[slug === 'national' ? 'NATIONAL' : slug === 'international' ? 'INTERNATIONAL' : area] ?? SCOPE_CAT.LOCAL;
  return { te: a.category.nameTe || a.category.nameEn, en: a.category.nameEn.toUpperCase() };
}

/** Headline size follows its length so it always fits in 2–3 lines. */
export const headSize = (n: number, te: boolean) => {
  const s = n <= 22 ? 32 : n <= 34 ? 28 : n <= 50 ? 25 : n <= 75 ? 22 : 20;
  return te ? s : s - 1;
};

/** Slanted red label (like TV news straps). */
export function Strap({ text, size = 14, te }: { text: string; size?: number; te?: boolean }) {
  return (
    <View style={[styles.row, { alignSelf: 'flex-start' }]}>
      <View style={[styles.slash, { backgroundColor: RED, opacity: 0.55 }]} />
      <View style={[styles.slash, { backgroundColor: RED, marginRight: 3 }]} />
      <View style={[styles.strap, { backgroundColor: RED }]}>
        <View style={{ transform: [{ skewX: '14deg' }] }}>
          {/* one line always: Android measures bold italic text too narrow and pushed "NEWS" off the strap */}
          <T bold size={size} color="#fff" numberOfLines={1} allowFontScaling={false}
            style={[{ fontStyle: te ? 'normal' : 'italic', fontWeight: '900', letterSpacing: 0.3, paddingRight: 4, flexShrink: 0 }, te ? { fontFamily: 'NotoSansTelugu_700Bold' } : null]}>
            {text.replace(/ /g, '\u00A0')}{' '}
          </T>
        </View>
      </View>
    </View>
  );
}

export function NewsPoster({ a, photo, onPhoto, onFace }: { a: ArticleCard; photo: string | null; onPhoto: () => void; onFace: () => void }) {
  const te = a.language === 'te';
  const fTe = (bold?: boolean) => (te ? { fontFamily: bold ? 'NotoSansTelugu_700Bold' : 'NotoSansTelugu_400Regular' } : null);
  const when = new Date(a.incidentAt ?? a.publishedAt); // date of the news; its time only if the reporter gave one
  const posted = new Date(a.publishedAt);
  const breaking = a.newsStatus === 'BREAKING' || a.isBreaking;
  const status = a.newsStatus && STATUS[a.newsStatus];
  const cat = category(a);
  const place = a.posterPlace ?? (a.placeLine ? { te: a.placeLine, en: a.placeLine } : null);
  const desk = !a.reporter || a.reporter === 'MAVY NEWS';
  const role = a.reporterLevel ? LEVEL[a.reporterLevel] : null;
  const credit = a.heroImageUrl ? a.heroImageCredit || a.reporter || 'MAVY NEWS' : null;

  return (
    <View style={styles.card}>
      {/* photo with logo, breaking banner and photo credit */}
      {photo ? (
        <View>
          <Image source={{ uri: photo }} style={{ width: '100%', height: 232 }} contentFit="cover" onLoad={onPhoto} onError={onPhoto} />
          <View style={styles.overTop}>
            <Logo height={34} />
            {breaking ? <Strap text="BREAKING NEWS" size={15} /> : null}
          </View>
          {credit ? (
            <View style={styles.credit}>
              <Ionicons name="camera-outline" size={12} color="#fff" />
              <T size={10.5} color="#fff" style={{ marginLeft: 4 }} numberOfLines={1}>Photo: {credit}</T>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={[styles.overTop, { position: 'relative', backgroundColor: NAVY, paddingVertical: 12 }]}>
          <Logo height={34} />
          {breaking ? <Strap text="BREAKING NEWS" size={15} /> : null}
        </View>
      )}

      {/* place · date · time strip */}
      <View style={styles.strip}>
        <Ionicons name="location" size={22} color={RED} style={{ marginRight: 5 }} />
        <View style={{ flex: 1.45 }}>
          {place ? (<>
            <T bold size={te ? 12.5 : 12} color="#fff" style={fTe(true)} numberOfLines={2}>{te ? place.te : place.en}</T>
            {te && place.en && place.en !== place.te ? <T size={9.5} color="rgba(255,255,255,0.8)" numberOfLines={2}>{place.en}</T> : null}
          </>) : <T bold size={12} color="#fff">MAVY NEWS</T>}
        </View>
        <View style={styles.vline} />
        <Ionicons name="calendar-outline" size={16} color="#fff" style={{ marginRight: 4 }} />
        <T bold size={te ? 11.5 : 11.5} color={YELLOW} style={[fTe(true), { flex: 1 }]} numberOfLines={2}>{dateText(when, te)}</T>
        {a.incidentTimeKnown ? (<>
          <View style={styles.vline} />
          <Ionicons name="time-outline" size={16} color="#fff" style={{ marginRight: 4 }} />
          <T bold size={te ? 11 : 11.5} color={YELLOW} style={[fTe(true), { flex: 1 }]} numberOfLines={2}>{timeText(when, te)}</T>
        </>) : null}
      </View>

      <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
        {/* category and status */}
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <View style={[styles.row, { flexShrink: 1 }]}>
            <View style={styles.cat}>
              <View style={{ transform: [{ skewX: '14deg' }] }}>
                <T bold size={te ? 12.5 : 12} color="#fff" style={fTe(true)} numberOfLines={1}>{te ? cat.te : cat.en}</T>
              </View>
            </View>
            {te ? <T bold size={11.5} color="#6B7280" style={{ marginLeft: 6 }} numberOfLines={1}>/ {cat.en}</T> : null}
          </View>
          {status ? <Strap text={te ? status.te : status.en} size={te ? 11.5 : 12} te={te} /> : null}
        </View>

        {/* headline */}
        <T bold size={headSize(a.headline.length, te)} color={RED}
          style={[fTe(true), { marginTop: 10, lineHeight: Math.round(headSize(a.headline.length, te) * (te ? 1.5 : 1.22)) }]}>{a.headline}</T>
        <View style={styles.row}>
          <View style={{ height: 3, width: 110, backgroundColor: RED, borderRadius: 2 }} />
          <View style={{ height: 3, width: 60, backgroundColor: RED, opacity: 0.35, borderRadius: 2 }} />
        </View>

        {/* the news */}
        <T size={te ? 14 : 14.5} color="#111827" numberOfLines={10}
          style={[fTe(false), { marginTop: 10, lineHeight: te ? 25 : 22 }]}>{a.summary}</T>
        <T bold size={11.5} color={RED} style={[fTe(true), { marginTop: 6 }]}>
          👉 {te ? 'పూర్తి వార్త MAVY NEWS యాప్‌లో చదవండి' : 'Read the full story on the MAVY NEWS app'}
        </T>
      </View>

      {/* reporter footer — kept small */}
      <View style={styles.footer}>
        <View style={[styles.row, { flex: 1.7 }]}>
          {a.reporterPhoto && !desk ? (
            <Image source={{ uri: a.reporterPhoto }} style={styles.face} contentFit="cover" onLoad={onFace} onError={onFace} />
          ) : (
            <View style={[styles.face, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#F3F4F6' }]}>
              <Ionicons name={desk ? 'newspaper' : 'person'} size={18} color={NAVY} />
            </View>
          )}
          <View style={{ flexShrink: 1 }}>
            <View style={styles.reported}><T bold size={9} color="#fff">Reported by</T></View>
            <View style={styles.row}>
              <T bold size={13} color="#111827" numberOfLines={2} style={{ flexShrink: 1 }}>{desk ? 'MAVY NEWS' : a.reporter}</T>
              {!desk ? <LevelBadge level={a.reporterLevel} size={14} /> : null}
            </View>
            {role && !desk ? <View style={styles.role}><T bold size={9} color={NAVY}>{role.en}</T></View> : null}
          </View>
        </View>
        <View style={styles.footLine} />
        <View style={[styles.row, { flex: 1 }]}>
          <Ionicons name="calendar-outline" size={16} color="#111827" style={{ marginRight: 6 }} />
          <View>
            <T size={9.5} color="#4B5563">Posted on</T>
            <T bold size={11} color="#111827">{dateText(posted, false)}</T>
            <T bold size={11} color="#111827">{timeText(posted, false)}</T>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  card: { width: POSTER_W, backgroundColor: '#fff', borderWidth: 3, borderColor: RED, borderRadius: 16, overflow: 'hidden' },
  overTop: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  credit: { position: 'absolute', right: 8, bottom: 8, maxWidth: 220, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  strip: { backgroundColor: NAVY, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 9 },
  vline: { width: 1, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.35)', marginHorizontal: 7 },
  slash: { width: 5, height: 26, transform: [{ skewX: '-14deg' }], marginRight: 2 },
  strap: { paddingHorizontal: 10, paddingVertical: 3, minHeight: 26, justifyContent: 'center', transform: [{ skewX: '-14deg' }], borderRadius: 2 },
  cat: { backgroundColor: NAVY, paddingHorizontal: 12, paddingVertical: 4, transform: [{ skewX: '-14deg' }], borderRadius: 2 },
  footer: { marginTop: 12, marginHorizontal: 16, borderTopWidth: 1, borderColor: '#E5E7EB', paddingVertical: 10, flexDirection: 'row', alignItems: 'center' },
  face: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: RED, marginRight: 8, backgroundColor: '#F3F4F6' },
  reported: { alignSelf: 'flex-start', backgroundColor: RED, borderRadius: 3, paddingHorizontal: 5, paddingVertical: 1 },
  role: { alignSelf: 'flex-start', backgroundColor: '#DCE8F8', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, marginTop: 2 },
  footLine: { width: 1, alignSelf: 'stretch', backgroundColor: '#D1D5DB', marginHorizontal: 10 },
});
