/**
 * Stepless — "Procurar um lugar" em LISTA (modo simples)
 *
 * Feedback do fórum Arc (Pedro Conopca, 15/12/2026): mapa é difícil para quem
 * tem baixa visão ou pouca prática com celular. Aqui a busca vira uma lista
 * dos lugares mais perto, com letra grande e o resultado em palavras:
 *   ✓ Dá para entrar   ⚠ Tem degrau baixo   ✗ Degrau alto
 *
 * Filtro por necessidade (botões grandes): Cadeira de rodas · Andador ou
 * bengala · Baixa visão · Todos. Cada necessidade lê os MESMOS dados do mapa
 * (estado de acesso, altura do degrau, categorias) e diz o que importa para
 * aquela pessoa. O mapa completo continua na aba "Mapa".
 *
 * Nada aqui fala de carteira ou blockchain.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, FlatList, ActivityIndicator, Linking, Platform, TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useTranslation } from 'react-i18next';
import { Colors } from '../config/colors';
import { categoryIdsFromMeta } from '../config/categories';
import { fetchAllOnchainLocations } from '../services/contracts';
import { fetchLocationMeta, fetchOsmPlaces } from '../services/api';
import { geocodeCity, shortLabel } from '../services/geocode';
import type { TabParamList } from '../navigation/types';

export type Need = 'wheelchair' | 'walker' | 'vision' | 'all';
type Verdict = 'good' | 'warn' | 'bad' | 'unknown';

interface Place {
  hash: string;
  name: string;
  lat: number;
  lng: number;
  distM: number;
  categories: number[];
  access: 'ok' | 'partial' | 'none';
  stepHeight: 'small' | 'medium' | 'high' | null;
  verified: boolean;
  changed: boolean;
  /** 'osm' = marcado por voluntários do OpenStreetMap, ainda não conferido pelo Stepless. */
  source: 'stepless' | 'osm';
}

function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** O que importa para cada necessidade, em palavras simples. */
export function verdictFor(p: Pick<Place, 'access' | 'stepHeight' | 'categories'>, need: Need): { v: Verdict; key: string } {
  const has = (id: number) => p.categories.includes(id);
  if (need === 'vision') {
    if (has(4) || has(5) || has(6)) return { v: 'good', key: 'search.vGoodVision' };
    return { v: 'unknown', key: 'search.vNoVisionInfo' };
  }
  const step = p.stepHeight;
  if (need === 'walker') {
    if (step === 'high') return { v: 'bad', key: 'search.vStairs' };
    if (step === 'medium') return { v: 'warn', key: 'search.vStepMedium' };
    if (step === 'small') return { v: 'warn', key: 'search.vStepSmall' };
    if (p.access === 'none') return { v: 'bad', key: 'search.vBad' };
    return { v: 'good', key: 'search.vGood' };
  }
  if (need === 'all') {
    // Visão geral: o estado registrado, sem focar numa necessidade.
    if (p.access === 'none') return { v: 'bad', key: 'search.vBad' };
    if (p.access === 'partial') return { v: 'warn', key: 'search.vPartial' };
    return { v: 'good', key: 'search.vAccessible' };
  }
  // Cadeira de rodas: qualquer degrau médio ou alto impede a entrada.
  // O texto sempre diz a altura REAL registrada (antes, "sem acessibilidade"
  // com degrau médio aparecia como "degrau alto" — feedback do teste 16/12).
  if (step === 'high') return { v: 'bad', key: 'search.vStepHigh' };
  if (step === 'medium') return { v: 'bad', key: 'search.vStepMedium' };
  if (step === 'small') return { v: p.access === 'none' ? 'bad' : 'warn', key: 'search.vStepSmall' };
  if (p.access === 'none') return { v: 'bad', key: 'search.vBad' };
  if (p.access === 'partial') return { v: 'warn', key: 'search.vPartial' };
  return { v: 'good', key: has(0) ? 'search.vRamp' : 'search.vGood' };
}

const VERDICT_STYLE: Record<Verdict, { color: string; bg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  good: { color: '#14532D', bg: '#DCFCE7', icon: 'checkmark-circle' },
  warn: { color: '#78350F', bg: '#FEF3C7', icon: 'alert-circle' },
  bad: { color: '#7F1D1D', bg: '#FEE2E2', icon: 'close-circle' },
  unknown: { color: '#334155', bg: '#F1F5F9', icon: 'help-circle' },
};

function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
}

export default function SimpleSearchScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<BottomTabNavigationProp<TabParamList>>();
  // Centro da busca: null = perto de mim (GPS); ou uma cidade digitada (ex.: Paris).
  const [center, setCenter] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [altCenter, setAltCenter] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [cityInput, setCityInput] = useState('');
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [need, setNeed] = useState<Need>('wheelchair');
  const [places, setPlaces] = useState<Place[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<'location' | 'network' | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async (c: { lat: number; lng: number } | null) => {
    setLoading(true);
    setProblem(null);
    let here: { lat: number; lng: number } | null = c;
    if (!here) try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const last = await Location.getLastKnownPositionAsync();
        const pos = last ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      }
    } catch { /* sem GPS: lista sem distância */ }
    if (!here) setProblem('location');

    try {
      const onchain = await fetchAllOnchainLocations(100);
      const meta = await fetchLocationMeta(onchain.map((l) => l.locationHash));
      const list: Place[] = [];
      onchain.forEach((l) => {
        const m = meta[l.locationHash.toLowerCase()];
        if (!m || typeof m.lat !== 'number' || typeof m.lng !== 'number') return;
        // Outra cidade: só o que fica perto dela (sem misturar com o Brasil).
        if (c && distanceM(c.lat, c.lng, m.lat, m.lng) > 30000) return;
        list.push({
          hash: l.locationHash,
          name: m.name || t('search.unnamed'),
          lat: m.lat,
          lng: m.lng,
          distM: here ? distanceM(here.lat, here.lng, m.lat, m.lng) : Number.POSITIVE_INFINITY,
          categories: categoryIdsFromMeta(m.categories),
          access: m.access === 'partial' || m.access === 'none' ? m.access : 'ok',
          stepHeight: m.stepHeight ?? null,
          verified: l.verifications > 0,
          changed: m.check?.status === 'changed',
          source: 'stepless',
        });
      });

      // OpenStreetMap: completa o mapa enquanto o Stepless ainda tem poucos
      // locais. Fica marcado como "não conferido" e não repete o que já existe.
      if (here) {
        const osm = await fetchOsmPlaces(here.lat, here.lng);
        osm.forEach((o) => {
          const dist = distanceM(here!.lat, here!.lng, o.lat, o.lng);
          if (dist > 3000) return;
          if (list.some((s) => s.source === 'stepless' && distanceM(s.lat, s.lng, o.lat, o.lng) <= 35)) return;
          list.push({
            hash: `osm:${o.osmId}`,
            name: o.name,
            lat: o.lat,
            lng: o.lng,
            distM: dist,
            categories: o.toilets === 'yes' ? [2] : [],
            access: o.wheelchair === 'yes' ? 'ok' : o.wheelchair === 'no' ? 'none' : 'partial',
            stepHeight: null,
            verified: false,
            changed: false,
            source: 'osm',
          });
        });
      }
      list.sort((a, b) => a.distM - b.distM);
      setPlaces(list);
    } catch {
      setProblem('network');
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(center); }, [load, center]);

  const searchCity = async () => {
    const q = cityInput.trim();
    if (!q) return;
    setGeoBusy(true);
    setGeoError(null);
    try {
      const { best, alt } = await geocodeCity(q, i18n.language || 'pt');
      if (!best) { setGeoError(t('search.cityNotFound')); return; }
      setCenter({ lat: best.lat, lng: best.lng, label: shortLabel(best.label) });
      setAltCenter(alt ? { lat: alt.lat, lng: alt.lng, label: shortLabel(alt.label) } : null);
    } catch {
      setGeoError(t('search.networkError'));
    } finally {
      setGeoBusy(false);
    }
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return places
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .filter((p) => need !== 'vision' || verdictFor(p, 'vision').v === 'good')
      .slice(0, 40);
  }, [places, need, query]);

  const openDirections = (p: Place) => {
    const label = encodeURIComponent(p.name);
    const url = Platform.OS === 'android'
      ? `geo:${p.lat},${p.lng}?q=${p.lat},${p.lng}(${label})`
      : `https://maps.google.com/?q=${p.lat},${p.lng}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://maps.google.com/?q=${p.lat},${p.lng}`).catch(() => {}));
  };

  const NEEDS: { key: Need; icon: keyof typeof Ionicons.glyphMap; label: string }[] = [
    { key: 'wheelchair', icon: 'accessibility', label: t('search.needWheelchair') },
    { key: 'walker', icon: 'walk', label: t('search.needWalker') },
    { key: 'vision', icon: 'eye', label: t('search.needVision') },
    { key: 'all', icon: 'apps', label: t('search.needAll') },
  ];

  const header = (
    <View style={{ gap: 14 }}>
      <View style={styles.titleRow}>
        <TouchableOpacity
          onPress={() => navigation.navigate('Home')}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel={t('wizard.back')}
        >
          <Ionicons name="arrow-back" size={30} color={Colors.light.text} />
        </TouchableOpacity>
        <Text style={styles.title} accessibilityRole="header">{t('search.title')}</Text>
      </View>

      <Text style={styles.question}>{t('search.needQ')}</Text>
      <View style={styles.needGrid}>
        {NEEDS.map((n) => {
          const sel = need === n.key;
          return (
            <TouchableOpacity
              key={n.key}
              style={[styles.needBtn, sel && styles.needBtnSel]}
              onPress={() => setNeed(n.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: sel }}
              accessibilityLabel={n.label}
            >
              <Ionicons name={n.icon} size={28} color={sel ? Colors.light.onPrimary : Colors.light.primary} />
              <Text style={[styles.needLabel, sel && { color: Colors.light.onPrimary }]}>{n.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <TextInput
        style={styles.input}
        value={query}
        onChangeText={setQuery}
        placeholder={t('search.namePlaceholder')}
        placeholderTextColor={Colors.light.textMuted}
        accessibilityLabel={t('search.namePlaceholder')}
      />

      <View style={styles.cityBox}>
        <Text style={styles.cityTitle}>
          {center ? t('search.nearCity', { city: center.label }) : t('search.nearMe')}
        </Text>
        <View style={styles.cityRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={cityInput}
            onChangeText={setCityInput}
            onSubmitEditing={searchCity}
            returnKeyType="search"
            placeholder={t('search.cityPlaceholder')}
            placeholderTextColor={Colors.light.textMuted}
            accessibilityLabel={t('search.cityPlaceholder')}
          />
          <TouchableOpacity
            style={styles.cityBtn}
            onPress={searchCity}
            disabled={geoBusy}
            accessibilityRole="button"
            accessibilityLabel={t('search.cityGo')}
          >
            {geoBusy
              ? <ActivityIndicator color={Colors.light.onPrimary} />
              : <Ionicons name="search" size={28} color={Colors.light.onPrimary} />}
          </TouchableOpacity>
        </View>
        {geoError && <Text style={styles.notice}>{geoError}</Text>}
        {center && altCenter && (
          <TouchableOpacity
            onPress={() => { const prev = center; setCenter(altCenter); setAltCenter(prev); }}
            accessibilityRole="button"
          >
            <Text style={styles.link}>{t('search.cityAlt', { city: altCenter.label })}</Text>
          </TouchableOpacity>
        )}
        {center && (
          <TouchableOpacity
            style={styles.meBtn}
            onPress={() => { setCenter(null); setAltCenter(null); setCityInput(''); setGeoError(null); }}
            accessibilityRole="button"
          >
            <Ionicons name="locate" size={24} color={Colors.light.primary} />
            <Text style={styles.link}>{t('search.backToMe')}</Text>
          </TouchableOpacity>
        )}
      </View>

      {problem === 'location' && !loading && !center && (
        <Text style={styles.notice}>{t('search.noLocation')}</Text>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {loading ? (
        <View style={{ padding: 20 }}>
          {header}
          <View style={styles.center}>
            <ActivityIndicator size="large" color={Colors.light.primary} />
            <Text style={styles.body}>{t('search.loading')}</Text>
          </View>
        </View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(p) => p.hash}
          contentContainerStyle={{ padding: 20, gap: 14, paddingBottom: 40 }}
          ListHeaderComponent={header}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.body}>
                {problem === 'network' ? t('search.networkError')
                  : need === 'vision' && places.length > 0 ? t('search.emptyVision')
                  : t('search.empty')}
              </Text>
              <TouchableOpacity style={styles.retry} onPress={() => load(center)} accessibilityRole="button">
                <Ionicons name="refresh" size={26} color={Colors.light.primary} />
                <Text style={styles.retryText}>{t('search.retry')}</Text>
              </TouchableOpacity>
            </View>
          }
          renderItem={({ item }) => {
            const vd = verdictFor(item, need);
            const vs = VERDICT_STYLE[vd.v];
            const distance = Number.isFinite(item.distM) ? t('search.away', { d: formatDistance(item.distM) }) : '';
            const verdictText = t(vd.key);
            return (
              <View
                style={styles.card}
                accessible
                accessibilityLabel={[item.name, distance, verdictText, item.changed ? t('search.changedWarn') : ''].filter(Boolean).join('. ')}
              >
                <Text style={styles.cardName}>{item.name}</Text>
                {distance ? <Text style={styles.cardDist}>{distance}</Text> : null}
                <View style={[styles.verdict, { backgroundColor: vs.bg }]}>
                  <Ionicons name={vs.icon} size={28} color={vs.color} />
                  <Text style={[styles.verdictText, { color: vs.color }]}>{verdictText}</Text>
                </View>
                {item.changed && <Text style={styles.changed}>⚠️ {t('search.changedWarn')}</Text>}
                {item.source === 'osm'
                  ? <Text style={styles.pending}>{t('search.fromOsm')}</Text>
                  : !item.verified && <Text style={styles.pending}>{t('search.notVerified')}</Text>}
                <TouchableOpacity
                  style={styles.dirBtn}
                  onPress={() => openDirections(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('search.directions')}: ${item.name}`}
                >
                  <Ionicons name="navigate" size={24} color={Colors.light.primary} />
                  <Text style={styles.dirText}>{t('search.directions')}</Text>
                </TouchableOpacity>
              </View>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.light.background },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  backBtn: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', marginLeft: -12 },
  title: { fontSize: 28, fontWeight: '800', color: Colors.light.text },
  question: { fontSize: 21, fontWeight: '700', color: Colors.light.textSecondary },
  needGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  needBtn: {
    flexGrow: 1, flexBasis: '45%', flexDirection: 'row', alignItems: 'center', gap: 10,
    minHeight: 64, paddingHorizontal: 14, borderRadius: 16, borderWidth: 2, borderColor: Colors.light.primary,
    backgroundColor: Colors.light.background,
  },
  needBtnSel: { backgroundColor: Colors.light.primary },
  needLabel: { flex: 1, fontSize: 18, fontWeight: '700', color: Colors.light.primary },
  input: {
    minHeight: 60, borderWidth: 2, borderColor: Colors.light.border, borderRadius: 14,
    paddingHorizontal: 16, fontSize: 20, color: Colors.light.text, backgroundColor: Colors.light.surface,
  },
  cityBox: { gap: 8, padding: 12, borderRadius: 16, backgroundColor: Colors.light.surface },
  cityTitle: { fontSize: 20, fontWeight: '800', color: Colors.light.text },
  cityRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  cityBtn: { width: 60, height: 60, borderRadius: 14, backgroundColor: Colors.light.primary, alignItems: 'center', justifyContent: 'center' },
  meBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  link: { fontSize: 18, fontWeight: '700', color: Colors.light.primary, textDecorationLine: 'underline' },
  notice: { fontSize: 17, color: Colors.light.warning, fontWeight: '600' },
  body: { fontSize: 19, color: Colors.light.textSecondary, textAlign: 'center', lineHeight: 26 },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingHorizontal: 20, borderRadius: 14, borderWidth: 2, borderColor: Colors.light.primary },
  retryText: { fontSize: 19, fontWeight: '700', color: Colors.light.primary },
  card: { borderWidth: 2, borderColor: Colors.light.border, borderRadius: 18, padding: 16, gap: 8 },
  cardName: { fontSize: 22, fontWeight: '800', color: Colors.light.text },
  cardDist: { fontSize: 18, color: Colors.light.textSecondary },
  verdict: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  verdictText: { flex: 1, fontSize: 20, fontWeight: '800' },
  changed: { fontSize: 17, color: Colors.light.warning, fontWeight: '700' },
  pending: { fontSize: 16, color: Colors.light.textMuted },
  dirBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, alignSelf: 'flex-start' },
  dirText: { fontSize: 19, fontWeight: '700', color: Colors.light.primary, textDecorationLine: 'underline' },
});
