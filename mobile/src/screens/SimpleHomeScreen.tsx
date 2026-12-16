/**
 * Stepless — Tela inicial do "modo simples"
 *
 * Inspirada nos celulares para idosos (estilo Obabox): poucos botões enormes,
 * um por tarefa, com ícone + palavra, letra grande e alto contraste.
 * O mapa completo continua existindo (aba "Mapa"), mas deixa de ser a
 * primeira coisa que a pessoa vê.
 *
 *   🔍 Procurar um lugar   → abre o mapa já com a busca aberta
 *   📷 Registrar um lugar  → abre o mapa já com o cadastro aberto
 *   🤟 Ajuda (voz e Libras) → guia em stepless.lat/ajuda.html (VLibras)
 *   🔊 Ouvir               → lê a tela em voz alta (expo-speech)
 *
 * Regras de acessibilidade seguidas aqui:
 *   - alvo de toque ≥ 88 px de altura (o mínimo do Android é 48)
 *   - texto dos botões 22 px, título 28 px; nada abaixo de 17 px
 *   - nenhuma palavra de cripto (carteira, blockchain, on-chain)
 *   - cada botão tem accessibilityLabel + accessibilityHint (TalkBack)
 */

import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import * as Speech from 'expo-speech';
import { useTranslation } from 'react-i18next';
import { Colors } from '../config/colors';
import type { TabParamList } from '../navigation/types';

const HELP_URL = 'https://www.stepless.lat/ajuda.html';

/** Idioma da voz a partir do idioma do app. */
function speechLanguage(lang: string): string {
  if (lang.startsWith('en')) return 'en-US';
  if (lang.startsWith('es')) return 'es-ES';
  return 'pt-BR';
}

interface BigButtonProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  hint: string;
  bg: string;
  fg: string;
  onPress: () => void;
}

function BigButton({ icon, label, hint, bg, fg, onPress }: BigButtonProps) {
  return (
    <TouchableOpacity
      style={[styles.bigButton, { backgroundColor: bg }]}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
    >
      <View style={[styles.iconCircle, { backgroundColor: fg }]}>
        <Ionicons name={icon} size={34} color={bg} />
      </View>
      <Text style={[styles.bigLabel, { color: fg }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={28} color={fg} />
    </TouchableOpacity>
  );
}

export default function SimpleHomeScreen() {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<BottomTabNavigationProp<TabParamList>>();
  const [speaking, setSpeaking] = useState(false);

  // Para a fala ao sair da tela.
  useEffect(() => {
    const unsub = navigation.addListener('blur', () => {
      Speech.stop();
      setSpeaking(false);
    });
    return () => {
      unsub();
      Speech.stop();
    };
  }, [navigation]);

  const openMap = (action?: 'search' | 'add') => {
    Speech.stop();
    setSpeaking(false);
    // nonce: permite repetir a mesma ação (ex.: tocar "Registrar" duas vezes).
    navigation.navigate('Map', action ? { action, nonce: Date.now() } : undefined);
  };

  // "Procurar" abre a busca em LISTA (mais fácil que o mapa para quem tem
  // baixa visão ou pouca prática). O mapa continua em "Ver o mapa completo".
  const openSearch = () => {
    Speech.stop();
    setSpeaking(false);
    navigation.navigate('Search');
  };

  const openHelp = () => {
    Speech.stop();
    setSpeaking(false);
    Linking.openURL(HELP_URL).catch(() => {});
  };

  const toggleSpeech = () => {
    if (speaking) {
      Speech.stop();
      setSpeaking(false);
      return;
    }
    const text = [
      t('simple.title'),
      t('simple.question'),
      `${t('simple.search')}.`,
      `${t('simple.register')}.`,
      `${t('simple.help')}.`,
    ].join(' ');
    setSpeaking(true);
    Speech.speak(text, {
      language: speechLanguage(i18n.language || 'pt'),
      rate: 0.9,
      onDone: () => setSpeaking(false),
      onStopped: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">{t('simple.title')}</Text>
          <TouchableOpacity
            style={[styles.speakButton, speaking && styles.speakButtonActive]}
            onPress={toggleSpeech}
            accessibilityRole="button"
            accessibilityLabel={speaking ? t('simple.stopListening') : t('simple.listen')}
          >
            <Ionicons
              name={speaking ? 'stop' : 'volume-high'}
              size={26}
              color={speaking ? Colors.light.onPrimary : Colors.light.primary}
            />
            <Text style={[styles.speakLabel, speaking && { color: Colors.light.onPrimary }]}>
              {speaking ? t('simple.stop') : t('simple.listenShort')}
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.question}>{t('simple.question')}</Text>

        <BigButton
          icon="search"
          label={t('simple.search')}
          hint={t('simple.searchHint')}
          bg="#DBEAFE"
          fg="#1E3A8A"
          onPress={openSearch}
        />
        <BigButton
          icon="camera"
          label={t('simple.register')}
          hint={t('simple.registerHint')}
          bg="#DCFCE7"
          fg="#14532D"
          onPress={() => openMap('add')}
        />
        <BigButton
          icon="hand-left"
          label={t('simple.help')}
          hint={t('simple.helpHint')}
          bg="#EDE9FE"
          fg="#3B0764"
          onPress={openHelp}
        />

        <TouchableOpacity
          style={styles.mapLink}
          onPress={() => openMap()}
          accessibilityRole="button"
          accessibilityLabel={t('simple.fullMap')}
        >
          <Ionicons name="map-outline" size={22} color={Colors.light.primary} />
          <Text style={styles.mapLinkText}>{t('simple.fullMap')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.light.background },
  content: { padding: 20, paddingBottom: 40, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  title: { fontSize: 28, fontWeight: '800', color: Colors.light.text },
  speakButton: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    minHeight: 52, paddingHorizontal: 14, borderRadius: 26,
    borderWidth: 2, borderColor: Colors.light.primary, backgroundColor: Colors.light.background,
  },
  speakButtonActive: { backgroundColor: Colors.light.primary },
  speakLabel: { fontSize: 18, fontWeight: '700', color: Colors.light.primary },
  question: { fontSize: 22, fontWeight: '600', color: Colors.light.textSecondary, marginBottom: 4 },
  bigButton: {
    flexDirection: 'row', alignItems: 'center', gap: 16,
    minHeight: 96, paddingHorizontal: 18, paddingVertical: 16, borderRadius: 20,
  },
  iconCircle: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  bigLabel: { flex: 1, fontSize: 22, fontWeight: '800', lineHeight: 28 },
  mapLink: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 56, marginTop: 8,
  },
  mapLinkText: { fontSize: 18, fontWeight: '600', color: Colors.light.primary, textDecorationLine: 'underline' },
});
