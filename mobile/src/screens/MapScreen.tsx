/**
 * Stepless — Map Screen
 *
 * Location mapping screen with GPS, photo upload to IPFS,
 * and on-chain location registration via SteplessOracle.
 *
 * Flow: Map view → Add Location → Form (name, category, GPS, photo)
 *       → Upload to IPFS → registerLocation() → Confirmation + reward status
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  TextInput,
  ScrollView,
  Alert,
  ActivityIndicator,
  PermissionsAndroid,
  Platform,
  Linking,
  Image,
  Dimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import MapView, { Marker, Callout, Region, MapMarker } from 'react-native-maps';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useRoute, type RouteProp } from '@react-navigation/native';
import type { TabParamList, MapAction } from '../navigation/types';
import RegisterWizard from '../components/RegisterWizard';
import { format } from 'date-fns';
import { Colors } from '../config/colors';
import {
  CATEGORY_FORM_ORDER, BARRIER_FORM_ORDER,
  metaForId,
  metaOrDefault,
  categoryIdsFromMeta,
} from '../config/categories';
import { useWallet } from '../services/wallet';
import {
  SteplessOracle,
  packCoordinate,
  ArcContractError,
  fetchAllOnchainLocations,
} from '../services/contracts';
import {
  registerLocation as apiRegisterLocation,
  fetchLocationMeta,
} from '../services/api';

const { width, height } = Dimensions.get('window');

// ─── Types ────────────────────────────────────────────────────────────
interface AccessibleLocation {
  id: bigint;
  name: string;
  /** Ids canônicos 0-8 (config/categories.ts); vazio = sem meta legível */
  categories: number[];
  lat: number;
  lng: number;
  verified: boolean;
  contributor: string;
  photoUri?: string;
  dataHash?: string;
}

// Categorias do formulário = ids numéricos da taxonomia canônica (0-8),
// MESMOS valores que a web envia. Multi-select: um local pode ter várias
// features (rampa + banheiro + vaga...). id 7 = "Outros" + texto livre.
interface AddLocationForm {
  name: string;
  categories: number[];
  customCategory: string;
  lat: number;
  lng: number;
  photoUri: string | null;
  /**
   * Data URL base64 da mesma foto ("data:image/jpeg;base64,...."), capturada
   * junto com photoUri via `ImagePicker.launchCameraAsync({ base64: true })`.
   * É isto que sobe pro /api/upload — photoUri sozinho não basta porque o
   * backend precisa dos BYTES, não de um caminho de arquivo local.
   */
  photoBase64: string | null;
  /**
   * Prova de captura da foto — medida NO MOMENTO em que a câmera dispara, e
   * independente de lat/lng do formulário.
   *
   * Antes, o app mandava `exifLat: input.exifLat ?? lat`, ou seja, devolvia a
   * própria coordenada declarada como se fosse a prova dela mesma. A checagem
   * de distância no relayer dava sempre 0m e o anti-fraude não existia de fato
   * no mobile. Agora, se estes campos vierem nulos, o backend sabe que não há
   * prova nenhuma — e trata como tal, em vez de receber um zero falso.
   */
  photoLat: number | null;
  photoLng: number | null;
  photoTimestamp: string | null;
  /** 'exif' = veio dos metadados da imagem; 'device' = GPS lido no disparo. */
  photoGpsSource: 'exif' | 'device' | null;
  /** Precisão do GPS em metros no momento da captura (quando conhecida). */
  photoAccuracyM: number | null;
  /** Posição do celular no disparo da câmera (prova de presença para campanhas). */
  deviceLat: number | null;
  deviceLng: number | null;
  deviceAccuracyM: number | null;
  /** Estado de acessibilidade: registrar BARREIRAS vale tanto quanto recursos. */
  access: 'ok' | 'partial' | 'none';
  barriers: number[];
  stepHeight: 'small' | 'medium' | 'high' | null;
  termsAccepted: boolean;
}

const TERMS_VERSION = '1.0';

// Esconde ícones de lojas/pontos do Google: o mapa fica limpo e os pins do
// Stepless (acessível / barreira) se destacam — importante para baixa visão.
const MAP_STYLE_NO_POI = [
  { featureType: 'poi', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
];

// ─── Category Metadata ────────────────────────────────────────────────
// Taxonomia canônica mora em config/categories.ts (mesma da web, ids 0-8).
// O marker usa a PRIMEIRA categoria resolvível; o callout mostra todas.

/** Rótulos traduzidos de TODAS as categorias, unidos por " · " (callout). */
function categoryLabelsText(cats: number[], t: (key: string) => string): string {
  return cats
    .map((id) => metaForId(id)?.labelKey)
    .filter((k): k is string => Boolean(k))
    .map((k) => t(k))
    .join(' · ');
}

// ─── Component ────────────────────────────────────────────────────────
export default function MapScreen() {
  const { t } = useTranslation();
  const { walletAddress, signMessage } = useWallet();
  const insets = useSafeAreaInsets();

  const [region, setRegion] = useState<Region>({
    latitude: -23.5505,  // Default: São Paulo
    longitude: -46.6333,
    latitudeDelta: 0.05,
    longitudeDelta: 0.05,
  });
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [nearbyLocations, setNearbyLocations] = useState<AccessibleLocation[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionStatus, setSubmissionStatus] = useState<'idle' | 'uploading' | 'registering' | 'success' | 'error'>('idle');
  const [pendingReward, setPendingReward] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  // Modo simples: cadastro em passos (uma pergunta por tela). Ligado quando o
  // cadastro vem do botão "Registrar um lugar" da tela inicial; o botão "+"
  // do mapa continua abrindo o formulário completo.
  const [wizardMode, setWizardMode] = useState(false);
  const [wizardKey, setWizardKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const mapRef = useRef<MapView>(null);

  // Form state
  const [formData, setFormData] = useState<AddLocationForm>({
    name: '',
    categories: [],
    customCategory: '',
    lat: 0,
    lng: 0,
    photoUri: null,
    photoBase64: null,
    photoLat: null,
    photoLng: null,
    photoTimestamp: null,
    photoGpsSource: null,
    photoAccuracyM: null,
    deviceLat: null,
    deviceLng: null,
    deviceAccuracyM: null,
    access: 'ok',
    barriers: [],
    stepHeight: null,
    termsAccepted: false,
  });

  // ─── Request location permissions ─────────────────────────────────
  useEffect(() => {
    requestLocationPermission();
    // Locais são globais — carrega mesmo sem permissão de GPS
    fetchNearbyLocations();
  }, []);

  const requestLocationPermission = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          t('errors.locationPermissionTitle'),
          t('errors.locationPermissionMessage'),
          [{ text: t('common.ok') }]
        );
        return;
      }

      const location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const newRegion = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      };

      setUserLocation({
        lat: location.coords.latitude,
        lng: location.coords.longitude,
      });
      setRegion(newRegion);

      if (mapRef.current && mapReady) {
        mapRef.current.animateToRegion(newRegion, 1000);
      }

      // Fetch nearby locations
      fetchNearbyLocations(location.coords.latitude, location.coords.longitude);
    } catch (error) {
      console.error('Location error:', error);
    }
  };

  // ─── Fetch ALL mapped locations (global — mesmo caminho do dApp web) ──
  // Chain: locationCount → allLocationHashes → getLocation(hash).
  // Backend (/api/location-meta): nome, categorias e lat/lng confiáveis,
  // salvos no momento do registro. Locais sem coordenadas ficam fora do mapa
  // mas os demais aparecem em qualquer cidade — 100% sincronizado com o web.
  const fetchNearbyLocations = useCallback(async (_lat?: number, _lng?: number) => {
    try {
      const onchain = await fetchAllOnchainLocations(100);
      if (onchain.length === 0) {
        setNearbyLocations([]);
        return;
      }

      const meta = await fetchLocationMeta(onchain.map((l) => l.locationHash));

      const locations: AccessibleLocation[] = [];
      onchain.forEach((l, i) => {
        const m = meta[l.locationHash.toLowerCase()];
        if (!m || typeof m.lat !== 'number' || typeof m.lng !== 'number') {
          return; // sem coordenadas salvas — não dá pra plotar
        }
        locations.push({
          id: BigInt(i + 1),
          name: m.name || `Location #${i + 1}`,
          categories: categoryIdsFromMeta(m.categories),
          lat: m.lat,
          lng: m.lng,
          verified: l.verifications > 0,
          contributor: l.contributor,
          dataHash: l.locationHash,
        });
      });

      setNearbyLocations(locations);
    } catch (error) {
      console.error('Failed to fetch locations:', error);
      // Non-critical — map still works without locations
    }
  }, []);

  // ─── Handle map region change ─────────────────────────────────────
  const handleRegionChange = (newRegion: Region) => {
    setRegion(newRegion);
  };

  // ─── Open Add Location modal ──────────────────────────────────────
  const handleAddLocation = () => {
    if (!userLocation) {
      Alert.alert(t('errors.noLocationTitle'), t('errors.noLocationMessage'));
      return;
    }

    setFormData({
      name: '',
      categories: [],
      customCategory: '',
      lat: userLocation.lat,
      lng: userLocation.lng,
      photoUri: null,
      photoBase64: null,
      photoLat: null,
      photoLng: null,
      photoTimestamp: null,
      photoGpsSource: null,
      photoAccuracyM: null,
      deviceLat: null,
      deviceLng: null,
      deviceAccuracyM: null,
      access: 'ok',
      barriers: [],
      stepHeight: null,
      termsAccepted: false,
    });
    setSubmissionStatus('idle');
    setPendingReward(null);
    setShowAddModal(true);
  };

  // ─── Ação vinda da tela inicial simples (SimpleHomeScreen) ─────────
  // "Procurar um lugar" abre a busca; "Registrar um lugar" abre o cadastro.
  // O cadastro precisa da localização: se ela ainda não chegou, a ação fica
  // guardada e roda assim que o GPS responder.
  const route = useRoute<RouteProp<TabParamList, 'Map'>>();
  const pendingAction = useRef<MapAction | null>(null);
  const actionNonce = route.params?.nonce;

  useEffect(() => {
    const action = route.params?.action;
    if (!action) return;
    if (action === 'search') {
      setShowSearch(true);
      setSearchQuery('');
      return;
    }
    pendingAction.current = action;
    // Sem GPS em 20 s (permissão negada, sinal fraco): avisa em vez de
    // deixar a pessoa esperando sem saber o que houve.
    const timer = setTimeout(() => {
      if (pendingAction.current === 'add') {
        pendingAction.current = null;
        Alert.alert(t('errors.noLocationTitle'), t('errors.noLocationMessage'));
      }
    }, 20000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionNonce]);

  useEffect(() => {
    if (pendingAction.current === 'add' && userLocation) {
      pendingAction.current = null;
      setWizardMode(true);
      setWizardKey((k) => k + 1);
      handleAddLocation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userLocation, actionNonce]);

  // ─── Take photo with camera ───────────────────────────────────────
  const handleTakePhoto = async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(t('errors.cameraPermissionTitle'), t('errors.cameraPermissionMessage'));
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        // allowsEditing dispara o recorte nativo, que reescreve o arquivo e
        // DESCARTA o bloco EXIF — inclusive o GPS. Como o EXIF é justamente a
        // prova de onde a foto foi tirada, o recorte fica desligado.
        allowsEditing: false,
        quality: 0.7,
        // base64:true é o que permite subir a foto pro /api/upload sem
        // depender de expo-file-system (não instalado neste projeto). Sem
        // isto o app não tinha como enviar os BYTES da imagem — só o caminho
        // local (photoUri), que o servidor não consegue ler.
        base64: true,
        exif: true,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];

        // ── Prova de captura ────────────────────────────────────────────
        // Preferimos o EXIF da própria imagem: ele é gravado pela câmera do
        // sistema, fora do alcance do JS do app. O GPS do dispositivo lido
        // agora é o plano B — vale menos como prova (um app malicioso pode
        // falsificar a posição), mas ainda amarra a submissão a onde o
        // aparelho estava, e é o que temos quando o usuário mantém a
        // geolocalização da câmera desligada.
        let photoLat: number | null = null;
        let photoLng: number | null = null;
        let photoGpsSource: 'exif' | 'device' | null = null;
        let photoAccuracyM: number | null = null;
        let photoTimestamp: string | null = null;

        const exif = (asset as any).exif as Record<string, any> | undefined;
        if (exif) {
          const lat = Number(exif.GPSLatitude);
          const lng = Number(exif.GPSLongitude);
          if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
            // iOS entrega o valor já com sinal; Android costuma entregar o
            // módulo mais uma referência N/S e E/W separada. Sem aplicar a
            // referência, uma foto em São Paulo (lat negativa) viraria uma
            // coordenada no hemisfério norte e a distância explodiria.
            const latRef = String(exif.GPSLatitudeRef || '').toUpperCase();
            const lngRef = String(exif.GPSLongitudeRef || '').toUpperCase();
            photoLat = latRef === 'S' ? -Math.abs(lat) : lat;
            photoLng = lngRef === 'W' ? -Math.abs(lng) : lng;
            photoGpsSource = 'exif';
          }
          // DateTimeOriginal vem como "2026:08:05 14:32:10" (dois-pontos na
          // data), que o construtor de Date não entende — normalizamos.
          const raw = exif.DateTimeOriginal || exif.DateTime || exif.CreateDate;
          if (typeof raw === 'string') {
            const iso = raw.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').replace(' ', 'T');
            const d = new Date(iso);
            if (!Number.isNaN(d.getTime())) photoTimestamp = d.toISOString();
          }
        }

        // Localização do CELULAR no disparo — lida sempre, mesmo quando a foto
        // tem GPS no EXIF: a cópia que sobe para o servidor pode perder esses
        // metadados, e aí é esta posição que serve de prova para a campanha.
        let deviceLat: number | null = null;
        let deviceLng: number | null = null;
        let deviceAccuracyM: number | null = null;
        try {
          const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
          deviceLat = loc.coords.latitude;
          deviceLng = loc.coords.longitude;
          deviceAccuracyM = loc.coords.accuracy ?? null;
        } catch {
          // Sem GPS do celular: seguimos sem essa prova — mentir seria pior.
        }
        if (photoGpsSource === null && deviceLat !== null && deviceLng !== null) {
          photoLat = deviceLat;
          photoLng = deviceLng;
          photoAccuracyM = deviceAccuracyM;
          photoGpsSource = 'device';
        }

        // MIME real da captura da câmera. `asset.mimeType` existe no SDK 51+;
        // se vier ausente por algum motivo, jpeg é o formato de saída padrão
        // da câmera em ambas as plataformas.
        const mime = (asset as any).mimeType || 'image/jpeg';
        const photoBase64 = asset.base64 ? `data:${mime};base64,${asset.base64}` : null;

        if (!photoBase64) {
          // Sem base64 não há como subir a foto pro /api/upload — melhor
          // avisar aqui do que deixar o usuário preencher tudo e falhar
          // só no envio.
          Alert.alert(t('errors.cameraError'), t('errors.cameraErrorMessage'));
          return;
        }

        setFormData((prev) => ({
          ...prev,
          photoUri: asset.uri,
          photoBase64,
          photoLat,
          photoLng,
          photoTimestamp: photoTimestamp ?? new Date().toISOString(),
          photoGpsSource,
          photoAccuracyM,
          deviceLat,
          deviceLng,
          deviceAccuracyM,
        }));
      }
    } catch (error) {
      console.error('Camera error:', error);
      Alert.alert(t('errors.cameraError'), t('errors.cameraErrorMessage'));
    }
  };

  // ─── Submit location to on-chain oracle ───────────────────────────
  const handleSubmitLocation = async () => {
    if (!formData.name.trim()) {
      Alert.alert(t('errors.nameRequired'), t('errors.nameRequiredMessage'));
      return;
    }

    const features = formData.access === 'none' ? [] : formData.categories;
    const barriers = formData.access === 'ok' ? [] : formData.barriers;
    if (formData.access !== 'ok' && barriers.length === 0) {
      Alert.alert(t('map.accessQuestion'), t('map.selectBarrier'));
      return;
    }
    if (features.length + barriers.length === 0) {
      Alert.alert(t('map.category'), t('map.select_category'));
      return;
    }
    if (!formData.termsAccepted) {
      Alert.alert(t('profile.termsOfUse'), t('map.termsRequired'));
      return;
    }

    if (!formData.photoUri || !formData.photoBase64) {
      Alert.alert(t('errors.photoRequired'), t('errors.photoRequiredMessage'));
      return;
    }

    if (!walletAddress) {
      Alert.alert(t('errors.walletNotConnected'), t('errors.walletNotConnectedMessage'));
      return;
    }

    setIsSubmitting(true);

    try {
      // Registro via backend REAL (relayer). O usuário não assina nada: o
      // relayer autorizado registra o local e paga o gas em USDC. A foto e as
      // coordenadas seguem no corpo; o backend valida o anti-fraude e cria a
      // contribuição pagável (0.10 USDC) atribuída ao endereço do usuário.
      setSubmissionStatus('registering');

      // Categorias: array numérico (0-8), MESMO formato que a web envia —
      // a web e o mobile leem os mesmos dados do Upstash. "Outros" (id 7)
      // com texto entra no NOME ("Local — texto"), como o dashboard web faz.
      const custom = formData.customCategory.trim();
      const categories = [...features, ...barriers].sort((a, b) => a - b);
      const finalName = (categories.includes(7) || categories.includes(26)) && custom
        ? `${formData.name.trim()} — ${custom}`
        : formData.name.trim();

      const result = await apiRegisterLocation({
        userAddress: walletAddress,
        signMessage,
        lat: formData.lat,
        lng: formData.lng,
        name: finalName,
        categories,
        // A foto sobe pro /api/upload dentro de apiRegisterLocation(); é o
        // servidor quem extrai o EXIF real dos bytes e calcula o dataHash —
        // não o app. photoLat/photoLng não são mais enviados por isso (eram
        // ignorados pelo backend desde a v4; ver nota em api.ts).
        photoBase64: formData.photoBase64,
        gpsSource: formData.photoGpsSource,
        gpsAccuracyM: formData.photoAccuracyM,
        deviceLat: formData.deviceLat,
        deviceLng: formData.deviceLng,
        deviceAccuracyM: formData.deviceAccuracyM,
        access: formData.access,
        stepHeight: barriers.includes(20) ? formData.stepHeight : null,
        termsVersion: TERMS_VERSION,
      });

      console.log('[Stepless] Local registrado. TX:', result.txHash, 'contrib:', result.contributionId);

      setSubmissionStatus('success');
      // Nesta fase não há pagamento por cadastro: só agradecimento + status.
      setPendingReward(t('map.thanksPending'));

      // Refresh nearby locations
      fetchNearbyLocations(formData.lat, formData.lng);

      // Auto-close after showing success
      setTimeout(() => {
        setShowAddModal(false);
        setIsSubmitting(false);
        setSubmissionStatus('idle');
      }, 3000);

    } catch (error) {
      console.error('Submit location error:', error);
      setSubmissionStatus('error');

      let errorMessage = t('errors.submitFailed');
      if (error instanceof ArcContractError) {
        errorMessage = error.message;
      } else if (error instanceof Error) {
        errorMessage = error.message;
      }

      Alert.alert(t('errors.submitFailed'), errorMessage, [
        { text: t('common.ok'), onPress: () => setSubmissionStatus('idle') },
      ]);
      setIsSubmitting(false);
    }
  };

  // ─── Render location marker ───────────────────────────────────────
  const renderMarker = (location: AccessibleLocation) => {
    const meta = metaOrDefault(location.categories);
    return (
      <Marker
        key={location.id.toString()}
        coordinate={{ latitude: location.lat, longitude: location.lng }}
        pinColor={meta.color}
      >
        <Callout>
          <View style={styles.calloutContainer}>
            <Text style={styles.calloutTitle}>{location.name}</Text>
            <Text style={styles.calloutCategory}>
              {categoryLabelsText(location.categories, t)}
            </Text>
            <View style={styles.calloutStatusRow}>
              <Ionicons
                name={location.verified ? 'checkmark-circle' : 'time-outline'}
                size={14}
                color={location.verified ? Colors.light.success : Colors.light.warning}
              />
              <Text style={[
                styles.calloutStatus,
                { color: location.verified ? Colors.light.success : Colors.light.warning }
              ]}>
                {location.verified ? t('map.verified') : t('map.pending')}
              </Text>
            </View>
          </View>
        </Callout>
      </Marker>
    );
  };

  // ─── Render category selector ─────────────────────────────────────
  // Multi-select: um local pode ter rampa E banheiro E vaga, etc. — mesmo
  // comportamento dos checkboxes do dashboard web.
  const renderCategorySelector = () => {
    return (
      <>
        <Text style={styles.categoryHint}>{t('map.category_hint')}</Text>
        <View style={styles.categoryGrid}>
          {CATEGORY_FORM_ORDER.map((id) => {
            const meta = metaForId(id);
            if (!meta) return null;
            const isSelected = formData.categories.includes(id);
            return (
              <TouchableOpacity
                key={id}
                style={[
                  styles.categoryButton,
                  {
                    borderColor: isSelected ? meta.color : Colors.light.border,
                    backgroundColor: isSelected ? `${meta.color}15` : Colors.light.surface,
                  },
                ]}
                onPress={() =>
                  setFormData((prev) => ({
                    ...prev,
                    categories: prev.categories.includes(id)
                      ? prev.categories.filter((c) => c !== id)
                      : [...prev.categories, id],
                  }))
                }
                accessibilityRole="checkbox"
                accessibilityLabel={t(meta.labelKey)}
                accessibilityState={{ selected: isSelected }}
              >
                <Ionicons name={meta.icon} size={24} color={meta.color} />
                <Text style={[styles.categoryLabel, { color: Colors.light.text }]}>
                  {t(meta.labelKey)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {formData.categories.includes(7) && (
          <TextInput
            style={[styles.textInput, { marginTop: 10 }]}
            value={formData.customCategory}
            onChangeText={(text) =>
              setFormData((prev) => ({ ...prev, customCategory: text }))
            }
            placeholder={t('map.otherCategoryPlaceholder')}
            placeholderTextColor={Colors.light.textMuted}
            maxLength={60}
            accessibilityLabel={t('map.otherCategoryPlaceholder')}
            editable={!isSubmitting}
          />
        )}
      </>
    );
  };

  // ─── Estado de acessibilidade + barreiras ─────────────────────────
  const renderAccessSelector = () => {
    const opts: { key: 'ok' | 'partial' | 'none'; label: string; hint: string; color: string }[] = [
      { key: 'ok', label: t('map.accessOk'), hint: t('map.accessOkHint'), color: Colors.light.success },
      { key: 'partial', label: t('map.accessPartial'), hint: t('map.accessPartialHint'), color: '#D97706' },
      { key: 'none', label: t('map.accessNone'), hint: t('map.accessNoneHint'), color: '#DC2626' },
    ];
    return (
      <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
        {opts.map((o) => {
          const sel = formData.access === o.key;
          return (
            <TouchableOpacity
              key={o.key}
              onPress={() => setFormData((prev) => ({ ...prev, access: o.key }))}
              accessibilityRole="radio"
              accessibilityState={{ selected: sel }}
              accessibilityLabel={`${o.label}. ${o.hint}`}
              style={[styles.accessOption, { borderColor: sel ? o.color : Colors.light.border, backgroundColor: sel ? `${o.color}15` : Colors.light.surface }]}
            >
              <Ionicons name={sel ? 'radio-button-on' : 'radio-button-off'} size={22} color={sel ? o.color : Colors.light.textMuted} />
              <View style={{ flex: 1 }}>
                <Text style={styles.accessLabel}>{o.label}</Text>
                <Text style={styles.accessHint}>{o.hint}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  const renderBarrierSelector = () => (
    <>
      <Text style={styles.categoryHint}>{t('map.barriersTitle')}</Text>
      <View style={styles.categoryGrid}>
        {BARRIER_FORM_ORDER.map((id) => {
          const meta = metaForId(id);
          if (!meta) return null;
          const isSelected = formData.barriers.includes(id);
          return (
            <TouchableOpacity
              key={id}
              style={[styles.categoryButton, { borderColor: isSelected ? meta.color : Colors.light.border, backgroundColor: isSelected ? `${meta.color}15` : Colors.light.surface }]}
              onPress={() => setFormData((prev) => ({
                ...prev,
                barriers: prev.barriers.includes(id) ? prev.barriers.filter((c) => c !== id) : [...prev.barriers, id],
              }))}
              accessibilityRole="checkbox"
              accessibilityLabel={t(meta.labelKey)}
              accessibilityState={{ checked: isSelected }}
            >
              <Ionicons name={meta.icon} size={24} color={meta.color} />
              <Text style={[styles.categoryLabel, { color: Colors.light.text }]}>{t(meta.labelKey)}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {formData.barriers.includes(20) && (
        <>
          <Text style={[styles.fieldLabel, { marginTop: 12 }]}>{t('map.stepHeight')}</Text>
          <View style={{ gap: 8 }} accessibilityRole="radiogroup">
            {(['small', 'medium', 'high'] as const).map((h) => {
              const sel = formData.stepHeight === h;
              const label = t(h === 'small' ? 'map.stepSmall' : h === 'medium' ? 'map.stepMedium' : 'map.stepHigh');
              return (
                <TouchableOpacity
                  key={h}
                  onPress={() => setFormData((prev) => ({ ...prev, stepHeight: h }))}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: sel }}
                  accessibilityLabel={label}
                  style={[styles.accessOption, { paddingVertical: 10, borderColor: sel ? '#DC2626' : Colors.light.border }]}
                >
                  <Ionicons name={sel ? 'radio-button-on' : 'radio-button-off'} size={20} color={sel ? '#DC2626' : Colors.light.textMuted} />
                  <Text style={styles.accessLabel}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      )}
      {formData.barriers.includes(26) && !formData.categories.includes(7) && (
        <TextInput
          style={[styles.textInput, { marginTop: 10 }]}
          value={formData.customCategory}
          onChangeText={(text) => setFormData((prev) => ({ ...prev, customCategory: text }))}
          placeholder={t('map.otherCategoryPlaceholder')}
          placeholderTextColor={Colors.light.textMuted}
          maxLength={60}
          accessibilityLabel={t('map.otherCategoryPlaceholder')}
          editable={!isSubmitting}
        />
      )}
    </>
  );

  const renderTerms = () => (
    <View style={styles.termsRow}>
      <TouchableOpacity
        onPress={() => setFormData((prev) => ({ ...prev, termsAccepted: !prev.termsAccepted }))}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: formData.termsAccepted }}
        accessibilityLabel={t('map.termsAccept')}
        style={{ flexDirection: 'row', gap: 10, flex: 1, alignItems: 'flex-start' }}
      >
        <Ionicons name={formData.termsAccepted ? 'checkbox' : 'square-outline'} size={24} color={Colors.light.primary} />
        <Text style={styles.termsText}>{t('map.termsAccept')}</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => Linking.openURL('https://www.stepless.lat/termos.html')} accessibilityRole="link">
        <Text style={styles.termsLink}>{t('map.termsOpen')}</Text>
      </TouchableOpacity>
    </View>
  );

  // ─── Render submission status ─────────────────────────────────────
  const renderSubmissionStatus = () => {
    if (submissionStatus === 'idle') return null;

    const statusConfig = {
      uploading: { icon: 'cloud-upload', text: t('map.uploadingPhoto'), color: Colors.light.primary },
      registering: { icon: 'link', text: t('map.registeringOnchain'), color: Colors.light.primary },
      success: { icon: 'checkmark-circle', text: t('map.locationRegistered'), color: Colors.light.success },
      error: { icon: 'alert-circle', text: t('errors.submitFailed'), color: Colors.light.error },
    } as const;

    const config = statusConfig[submissionStatus];

    return (
      <View style={[styles.statusBanner, { backgroundColor: `${config.color}15`, borderColor: config.color }]}>
        <ActivityIndicator
          size="small"
          color={config.color}
          animating={submissionStatus === 'uploading' || submissionStatus === 'registering'}
        />
        <Ionicons
          name={config.icon as any}
          size={20}
          color={config.color}
          style={{ display: submissionStatus === 'uploading' || submissionStatus === 'registering' ? 'none' : undefined }}
        />
        <Text style={[styles.statusText, { color: config.color }]}>{config.text}</Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Map */}
      <MapView
        ref={mapRef}
        showsPointsOfInterest={false}
        customMapStyle={MAP_STYLE_NO_POI}
        style={styles.map}
        initialRegion={region}
        onRegionChangeComplete={handleRegionChange}
        onMapReady={() => setMapReady(true)}
        showsUserLocation
        showsMyLocationButton
        accessibilityLabel={t('map.mapViewLabel')}
      >
        {nearbyLocations.map(renderMarker)}
      </MapView>

      {/* Top bar — nearby count */}
      <View style={[styles.topBar, { top: insets.top + 8 }]}>
        <View style={styles.topBarInner}>
          <Ionicons name="location" size={16} color={Colors.light.primary} />
          <Text style={styles.topBarText}>
            {nearbyLocations.length} {t('map.locationsNearby')}
          </Text>
        </View>
        <View style={styles.topBarActions}>
          <TouchableOpacity
            style={styles.refreshButton}
            onPress={() => {
              setShowSearch((v) => !v);
              setSearchQuery('');
            }}
            accessibilityRole="button"
            accessibilityLabel={t('map.search')}
          >
            <Ionicons
              name={showSearch ? 'close' : 'search'}
              size={20}
              color={Colors.light.primary}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshButton}
            onPress={() => userLocation && fetchNearbyLocations(userLocation.lat, userLocation.lng)}
            accessibilityLabel={t('map.refresh')}
          >
            <Ionicons name="refresh" size={20} color={Colors.light.primary} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Search panel */}
      {showSearch && (
        <View style={[styles.searchPanel, { top: insets.top + 56 }]}>
          <View style={styles.searchInputRow}>
            <Ionicons name="search" size={18} color={Colors.light.textMuted} />
            <TextInput
              style={styles.searchInput}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t('map.searchPlaceholder')}
              placeholderTextColor={Colors.light.textMuted}
              autoFocus
              accessibilityLabel={t('map.search')}
            />
          </View>
          {searchQuery.trim().length > 0 && (
            <ScrollView
              style={styles.searchResults}
              keyboardShouldPersistTaps="handled"
            >
              {(() => {
                const q = searchQuery.trim().toLowerCase();
                const results = nearbyLocations.filter((l) => {
                  const meta = metaOrDefault(l.categories);
                  return (
                    l.name.toLowerCase().includes(q) ||
                    t(meta.labelKey).toLowerCase().includes(q) ||
                    l.categories.some((id) =>
                      t(metaForId(id)?.labelKey || '').toLowerCase().includes(q)
                    )
                  );
                });
                if (results.length === 0) {
                  return (
                    <Text style={styles.searchEmpty}>{t('map.noResults')}</Text>
                  );
                }
                return results.slice(0, 20).map((l) => {
                  const meta = metaOrDefault(l.categories);
                  return (
                    <TouchableOpacity
                      key={l.id.toString()}
                      style={styles.searchResultRow}
                      onPress={() => {
                        setShowSearch(false);
                        setSearchQuery('');
                        mapRef.current?.animateToRegion(
                          {
                            latitude: l.lat,
                            longitude: l.lng,
                            latitudeDelta: 0.005,
                            longitudeDelta: 0.005,
                          },
                          800
                        );
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={l.name}
                    >
                      <Ionicons name={meta.icon} size={20} color={meta.color} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.searchResultName} numberOfLines={1}>
                          {l.name}
                        </Text>
                        <Text style={styles.searchResultCategory}>
                          {categoryLabelsText(l.categories, t) || t(meta.labelKey)}
                        </Text>
                      </View>
                      <Ionicons
                        name={l.verified ? 'checkmark-circle' : 'time-outline'}
                        size={16}
                        color={l.verified ? Colors.light.success : Colors.light.warning}
                      />
                    </TouchableOpacity>
                  );
                });
              })()}
            </ScrollView>
          )}
        </View>
      )}

      {/* Add Location FAB */}
      <TouchableOpacity
        style={[styles.fab, { bottom: insets.bottom + 80 }]}
        onPress={() => { setWizardMode(false); handleAddLocation(); }}
        accessibilityRole="button"
        accessibilityLabel={t('map.addLocation')}
      >
        <Ionicons name="add" size={28} color={Colors.light.onPrimary} />
        <Text style={styles.fabLabel}>{t('map.addLocation')}</Text>
      </TouchableOpacity>

      {/* Add Location Modal */}
      <Modal
        visible={showAddModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => !isSubmitting && setShowAddModal(false)}
      >
        {wizardMode ? (
          <RegisterWizard
            key={wizardKey}
            name={formData.name}
            onNameChange={(name) => setFormData((prev) => ({ ...prev, name }))}
            photoUri={formData.photoUri}
            onTakePhoto={handleTakePhoto}
            termsAccepted={formData.termsAccepted}
            onToggleTerms={() => setFormData((prev) => ({ ...prev, termsAccepted: !prev.termsAccepted }))}
            onAnswers={(patch) => setFormData((prev) => ({ ...prev, ...patch }))}
            onSubmit={() => { if (!isSubmitting) handleSubmitLocation(); }}
            onClose={() => !isSubmitting && setShowAddModal(false)}
            onOpenFullForm={() => setWizardMode(false)}
            isSubmitting={isSubmitting}
            status={submissionStatus}
          />
        ) : (
        <SafeAreaView style={styles.modalContainer}>
          {/* Modal Header */}
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{t('map.addAccessibleLocation')}</Text>
            <TouchableOpacity
              onPress={() => !isSubmitting && setShowAddModal(false)}
              disabled={isSubmitting}
              accessibilityLabel={t('common.close')}
            >
              <Ionicons name="close" size={24} color={Colors.light.text} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.modalBody}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Submission Status */}
            {renderSubmissionStatus()}

            {/* Success — pending reward */}
            {submissionStatus === 'success' && pendingReward && (
              <View style={styles.rewardBanner}>
                <Ionicons name="heart" size={24} color={Colors.light.success} />
                <Text style={styles.rewardBannerText}>
                  {pendingReward}
                </Text>
              </View>
            )}

            {/* Location Name */}
            <Text style={styles.fieldLabel}>{t('map.locationName')}</Text>
            <TextInput
              style={styles.textInput}
              value={formData.name}
              onChangeText={(text) => setFormData((prev) => ({ ...prev, name: text }))}
              placeholder={t('map.locationNamePlaceholder')}
              placeholderTextColor={Colors.light.textMuted}
              maxLength={100}
              accessibilityLabel={t('map.locationName')}
              editable={!isSubmitting}
            />

            {/* Estado de acessibilidade */}
            <Text style={styles.fieldLabel}>{t('map.accessQuestion')}</Text>
            {renderAccessSelector()}

            {formData.access !== 'ok' && renderBarrierSelector()}

            {/* Category Selector (recursos que existem) */}
            {formData.access !== 'none' && (
              <>
                <Text style={styles.fieldLabel}>{t('map.category')}</Text>
                {renderCategorySelector()}
              </>
            )}

            {/* GPS Coordinates */}
            <Text style={styles.fieldLabel}>{t('map.coordinates')}</Text>
            <View style={styles.coordsRow}>
              <View style={styles.coordBox}>
                <Text style={styles.coordLabel}>Lat</Text>
                <Text style={styles.coordValue}>{formData.lat.toFixed(6)}</Text>
              </View>
              <View style={styles.coordBox}>
                <Text style={styles.coordLabel}>Lng</Text>
                <Text style={styles.coordValue}>{formData.lng.toFixed(6)}</Text>
              </View>
              <TouchableOpacity
                style={styles.gpsButton}
                onPress={async () => {
                  const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
                  setFormData((prev) => ({
                    ...prev,
                    lat: loc.coords.latitude,
                    lng: loc.coords.longitude,
                  }));
                }}
                accessibilityLabel={t('map.updateGPS')}
              >
                <Ionicons name="locate" size={20} color={Colors.light.primary} />
              </TouchableOpacity>
            </View>

            {/* Photo */}
            <Text style={styles.fieldLabel}>{t('map.photo')}</Text>
            <TouchableOpacity
              style={styles.photoButton}
              onPress={handleTakePhoto}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityLabel={t('map.takePhoto')}
            >
              {formData.photoUri ? (
                <Image source={{ uri: formData.photoUri }} style={styles.photoPreview} />
              ) : (
                <View style={styles.photoPlaceholder}>
                  <Ionicons name="camera" size={36} color={Colors.light.textMuted} />
                  <Text style={styles.photoPlaceholderText}>{t('map.takePhoto')}</Text>
                </View>
              )}
            </TouchableOpacity>

            {renderTerms()}

            {/* Submit Button */}
            <TouchableOpacity
              style={[
                styles.submitButton,
                {
                  backgroundColor: isSubmitting ? Colors.light.textMuted : Colors.light.primary,
                },
              ]}
              onPress={handleSubmitLocation}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityLabel={t('map.submitLocation')}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color={Colors.light.onPrimary} />
              ) : (
                <>
                  <Ionicons name="checkmark-circle" size={20} color={Colors.light.onPrimary} />
                  <Text style={styles.submitButtonText}>{t('map.submitLocation')}</Text>
                </>
              )}
            </TouchableOpacity>

            {/* Gas Station note */}
            <Text style={styles.gasNote}>
              {t('map.gasStationNote')}
            </Text>
          </ScrollView>
        </SafeAreaView>
        )}
      </Modal>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  map: {
    flex: 1,
  },
  topBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 3,
  },
  topBarText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.light.text,
  },
  topBarActions: {
    flexDirection: 'row',
    gap: 8,
  },
  searchPanel: {
    position: 'absolute',
    left: 16,
    right: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 6,
    maxHeight: 340,
  },
  searchInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 15,
    color: Colors.light.text,
  },
  searchResults: {
    marginTop: 6,
  },
  searchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: Colors.light.border,
  },
  searchResultName: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.light.text,
  },
  searchResultCategory: {
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  searchEmpty: {
    textAlign: 'center',
    padding: 16,
    fontSize: 14,
    color: Colors.light.textMuted,
  },
  refreshButton: {
    backgroundColor: 'rgba(255,255,255,0.95)',
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 3,
  },
  fab: {
    position: 'absolute',
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.light.primary,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: 30,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
  },
  fabLabel: {
    color: Colors.light.onPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  calloutContainer: {
    width: 160,
    padding: 4,
  },
  calloutTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.light.text,
    marginBottom: 2,
  },
  calloutCategory: {
    fontSize: 12,
    color: Colors.light.textSecondary,
    marginBottom: 4,
  },
  calloutStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  calloutStatus: {
    fontSize: 11,
    fontWeight: '600',
  },
  modalContainer: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.light.border,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.light.text,
  },
  modalBody: {
    flex: 1,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
  },
  statusText: {
    fontSize: 14,
    fontWeight: '600',
    flex: 1,
  },
  rewardBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: `${Colors.light.success}15`,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 12,
    marginBottom: 16,
  },
  rewardBannerText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.light.success,
    flex: 1,
  },
  fieldLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.light.text,
    marginBottom: 8,
    marginTop: 12,
  },
  textInput: {
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    color: Colors.light.text,
    backgroundColor: Colors.light.surface,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  categoryButton: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 2,
  },
  categoryLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  categoryHint: {
    fontSize: 12,
    color: Colors.light.textMuted,
    marginBottom: 8,
  },
  accessOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 2,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  accessLabel: { fontSize: 16, fontWeight: '700', color: Colors.light.text },
  accessHint: { fontSize: 13, color: Colors.light.textSecondary, marginTop: 2 },
  termsRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 20, marginBottom: 4 },
  termsText: { flex: 1, fontSize: 14, lineHeight: 20, color: Colors.light.text },
  termsLink: { fontSize: 14, fontWeight: '700', color: Colors.light.primary, paddingVertical: 2 },
  coordsRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  coordBox: {
    flex: 1,
    backgroundColor: Colors.light.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: Colors.light.border,
  },
  coordLabel: {
    fontSize: 11,
    color: Colors.light.textMuted,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  coordValue: {
    fontSize: 14,
    color: Colors.light.text,
    fontWeight: '600',
  },
  gpsButton: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.light.surface,
    borderWidth: 1,
    borderColor: Colors.light.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoButton: {
    width: '100%',
    height: 180,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.light.border,
  },
  photoPreview: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  photoPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.light.surface,
    gap: 8,
  },
  photoPlaceholderText: {
    fontSize: 14,
    color: Colors.light.textMuted,
    fontWeight: '600',
  },
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
    borderRadius: 14,
    marginTop: 24,
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.light.onPrimary,
  },
  gasNote: {
    fontSize: 12,
    color: Colors.light.textMuted,
    textAlign: 'center',
    marginTop: 12,
    marginBottom: 20,
  },
});
