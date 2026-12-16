/**
 * Stepless — Cadastro em passos (modo simples)
 *
 * Uma pergunta por tela, com respostas concretas (feedback de Pedro Conopca no
 * fórum Arc, 15/12/2026): nada de "mais ou menos". A pessoa responde o que VÊ
 * ("Tem degrau na entrada? Nenhum / Baixo / Médio / Alto") e o app calcula
 * sozinho se o local é acessível, parcial ou sem acessibilidade.
 *
 *   1. Foto da entrada        (câmera; a posição do celular vai junto)
 *   2. Nome do lugar
 *   3. Degrau na entrada      → categoria 8 (entrada) ou barreira 20 + altura
 *   4. Banheiro adaptado      → categoria 2 ou barreira 22 (ou "não sei")
 *   5. Vaga para PcD          → categoria 3 ou barreira 23 (ou "não sei")
 *   6. Confirmação            (resumo + aceite dos termos + Enviar)
 *
 * Não muda nada no servidor nem nos contratos: gera os MESMOS campos do
 * formulário completo (categories, barriers, access, stepHeight).
 *
 * Acessibilidade: botões com ≥ 72 px de altura, texto ≥ 18 px, sem tempo-limite,
 * a fonte acompanha o tamanho escolhido no sistema, rótulos para o TalkBack.
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView, TextInput, Image,
  ActivityIndicator, Linking, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Colors } from '../config/colors';

export type StepAnswer = 'none' | 'small' | 'medium' | 'high';
export type YesNo = 'yes' | 'no' | 'unknown';

export interface WizardAnswers {
  step: StepAnswer | null;
  restroom: YesNo | null;
  parking: YesNo | null;
}

/** Campos do formulário que saem das respostas. */
export interface WizardFormPatch {
  categories: number[];
  barriers: number[];
  access: 'ok' | 'partial' | 'none';
  stepHeight: 'small' | 'medium' | 'high' | null;
}

/**
 * Converte respostas concretas nos campos do formulário.
 * Degrau alto (> 15 cm) = sem acessibilidade para cadeira de rodas;
 * qualquer outra barreira = parcial; nenhuma barreira = acessível.
 */
export function answersToForm(a: WizardAnswers): WizardFormPatch {
  const categories: number[] = [];
  const barriers: number[] = [];
  let stepHeight: WizardFormPatch['stepHeight'] = null;

  if (a.step === 'none') categories.push(8);
  else if (a.step) { barriers.push(20); stepHeight = a.step; }

  if (a.restroom === 'yes') categories.push(2);
  else if (a.restroom === 'no') barriers.push(22);

  if (a.parking === 'yes') categories.push(3);
  else if (a.parking === 'no') barriers.push(23);

  const access: WizardFormPatch['access'] =
    a.step === 'high' ? 'none' : barriers.length > 0 ? 'partial' : 'ok';

  // Sem nenhuma barreira, a entrada sem degrau já basta como recurso; com
  // acesso 'none', o servidor só considera as barreiras.
  return { categories, barriers, access, stepHeight };
}

interface Props {
  name: string;
  onNameChange: (v: string) => void;
  photoUri: string | null;
  onTakePhoto: () => void;
  termsAccepted: boolean;
  onToggleTerms: () => void;
  onAnswers: (patch: WizardFormPatch) => void;
  onSubmit: () => void;
  onClose: () => void;
  onOpenFullForm: () => void;
  isSubmitting: boolean;
  status: 'idle' | 'uploading' | 'registering' | 'success' | 'error';
}

const STEPS = ['photo', 'name', 'step', 'restroom', 'parking', 'confirm'] as const;
type StepKey = typeof STEPS[number];

interface Option<T> { value: T; label: string; hint?: string; bg: string; fg: string; bars?: number }

export default function RegisterWizard(p: Props) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<WizardAnswers>({ step: null, restroom: null, parking: null });
  const key: StepKey = STEPS[index];
  const total = STEPS.length;

  const go = (delta: number) => setIndex((i) => Math.max(0, Math.min(total - 1, i + delta)));

  const answer = (patch: Partial<WizardAnswers>) => {
    const next = { ...answers, ...patch };
    setAnswers(next);
    p.onAnswers(answersToForm(next));
    go(1); // responder já avança: um toque por pergunta
  };

  // ── Tela final (enviando / enviado) ───────────────────────────────
  if (p.status === 'uploading' || p.status === 'registering' || p.status === 'success') {
    const done = p.status === 'success';
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          {done
            ? <Ionicons name="checkmark-circle" size={96} color={Colors.light.success} />
            : <ActivityIndicator size="large" color={Colors.light.primary} />}
          <Text style={styles.bigTitle} accessibilityLiveRegion="polite">
            {done ? t('wizard.doneTitle') : t('wizard.sending')}
          </Text>
          {done && <Text style={styles.body}>{t('wizard.doneBody')}</Text>}
        </View>
      </SafeAreaView>
    );
  }

  const stepOptions: Option<StepAnswer>[] = [
    { value: 'none', label: t('wizard.stepNone'), hint: t('wizard.stepNoneHint'), bg: '#DCFCE7', fg: '#14532D', bars: 0 },
    { value: 'small', label: t('wizard.stepSmall'), hint: t('wizard.stepSmallHint'), bg: '#FEF3C7', fg: '#78350F', bars: 1 },
    { value: 'medium', label: t('wizard.stepMedium'), hint: t('wizard.stepMediumHint'), bg: '#FFEDD5', fg: '#7C2D12', bars: 2 },
    { value: 'high', label: t('wizard.stepHigh'), hint: t('wizard.stepHighHint'), bg: '#FEE2E2', fg: '#7F1D1D', bars: 3 },
  ];
  const ynOptions: Option<YesNo>[] = [
    { value: 'yes', label: t('wizard.yes'), bg: '#DCFCE7', fg: '#14532D' },
    { value: 'no', label: t('wizard.no'), bg: '#FEE2E2', fg: '#7F1D1D' },
    { value: 'unknown', label: t('wizard.unknown'), bg: '#F1F5F9', fg: '#334155' },
  ];

  const renderOptions = <T,>(opts: Option<T>[], selected: T | null, onPick: (v: T) => void) => (
    <View style={{ gap: 12 }}>
      {opts.map((o) => {
        const sel = selected === o.value;
        return (
          <TouchableOpacity
            key={String(o.value)}
            style={[styles.option, { backgroundColor: o.bg }, sel && styles.optionSelected]}
            onPress={() => onPick(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: sel }}
            accessibilityLabel={o.hint ? `${o.label}. ${o.hint}` : o.label}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            {o.bars !== undefined && <StepIcon bars={o.bars} color={o.fg} />}
            <View style={{ flex: 1 }}>
              <Text style={[styles.optionLabel, { color: o.fg }]}>{o.label}</Text>
              {o.hint ? <Text style={[styles.optionHint, { color: o.fg }]}>{o.hint}</Text> : null}
            </View>
            {sel && <Ionicons name="checkmark-circle" size={30} color={o.fg} />}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const answerText = (v: YesNo | null) =>
    v === 'yes' ? t('wizard.yes') : v === 'no' ? t('wizard.no') : t('wizard.unknown');
  const stepText = stepOptions.find((o) => o.value === answers.step)?.label ?? '—';
  const patch = answersToForm(answers);
  const verdict = patch.access === 'ok' ? t('wizard.verdictOk')
    : patch.access === 'none' ? t('wizard.verdictNone') : t('wizard.verdictPartial');

  return (
    <SafeAreaView style={styles.container}>
      {/* Cabeçalho: voltar, progresso, fechar */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => (index === 0 ? p.onClose() : go(-1))}
          style={styles.headerBtn}
          accessibilityRole="button"
          accessibilityLabel={index === 0 ? t('common.close') : t('wizard.back')}
        >
          <Ionicons name={index === 0 ? 'close' : 'arrow-back'} size={30} color={Colors.light.text} />
          <Text style={styles.headerBtnText}>{index === 0 ? t('common.close') : t('wizard.back')}</Text>
        </TouchableOpacity>
        <Text style={styles.progressText}>{t('wizard.stepOf', { n: index + 1, total })}</Text>
      </View>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${((index + 1) / total) * 100}%` }]} />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.body0} keyboardShouldPersistTaps="handled">
          {key === 'photo' && (
            <>
              <Text style={styles.question} accessibilityRole="header">{t('wizard.photoQ')}</Text>
              <Text style={styles.body}>{t('wizard.photoHint')}</Text>
              {p.photoUri ? (
                <>
                  <Image source={{ uri: p.photoUri }} style={styles.photo} accessibilityIgnoresInvertColors />
                  <BigButton label={t('wizard.next')} icon="arrow-forward" onPress={() => go(1)} primary />
                  <BigButton label={t('wizard.retake')} icon="camera-reverse" onPress={p.onTakePhoto} />
                </>
              ) : (
                <BigButton label={t('wizard.takePhoto')} icon="camera" onPress={p.onTakePhoto} primary tall />
              )}
            </>
          )}

          {key === 'name' && (
            <>
              <Text style={styles.question} accessibilityRole="header">{t('wizard.nameQ')}</Text>
              <TextInput
                style={styles.input}
                value={p.name}
                onChangeText={p.onNameChange}
                placeholder={t('wizard.namePlaceholder')}
                placeholderTextColor={Colors.light.textMuted}
                accessibilityLabel={t('wizard.nameQ')}
                autoCapitalize="words"
                returnKeyType="next"
                onSubmitEditing={() => p.name.trim() && go(1)}
              />
              {p.name.trim().length === 0 && <Text style={styles.helper}>{t('wizard.nameHelper')}</Text>}
              <BigButton
                label={t('wizard.next')}
                icon="arrow-forward"
                onPress={() => p.name.trim() && go(1)}
                primary
                muted={!p.name.trim()}
              />
            </>
          )}

          {key === 'step' && (
            <>
              <Text style={styles.question} accessibilityRole="header">{t('wizard.stepQ')}</Text>
              {renderOptions(stepOptions, answers.step, (v) => answer({ step: v }))}
            </>
          )}

          {key === 'restroom' && (
            <>
              <Text style={styles.question} accessibilityRole="header">{t('wizard.restroomQ')}</Text>
              {renderOptions(ynOptions, answers.restroom, (v) => answer({ restroom: v }))}
            </>
          )}

          {key === 'parking' && (
            <>
              <Text style={styles.question} accessibilityRole="header">{t('wizard.parkingQ')}</Text>
              {renderOptions(ynOptions, answers.parking, (v) => answer({ parking: v }))}
            </>
          )}

          {key === 'confirm' && (
            <>
              <Text style={styles.question} accessibilityRole="header">{t('wizard.confirmQ')}</Text>
              <View style={styles.summary}>
                {p.photoUri && <Image source={{ uri: p.photoUri }} style={styles.thumb} />}
                <SummaryRow label={t('wizard.sumName')} value={p.name.trim() || '—'} onEdit={() => setIndex(1)} editLabel={t('wizard.edit')} />
                <SummaryRow label={t('wizard.sumStep')} value={stepText} onEdit={() => setIndex(2)} editLabel={t('wizard.edit')} />
                <SummaryRow label={t('wizard.sumRestroom')} value={answerText(answers.restroom)} onEdit={() => setIndex(3)} editLabel={t('wizard.edit')} />
                <SummaryRow label={t('wizard.sumParking')} value={answerText(answers.parking)} onEdit={() => setIndex(4)} editLabel={t('wizard.edit')} />
                <Text style={styles.verdict}>{verdict}</Text>
              </View>

              <TouchableOpacity
                style={styles.terms}
                onPress={p.onToggleTerms}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: p.termsAccepted }}
                accessibilityLabel={t('wizard.termsShort')}
              >
                <Ionicons
                  name={p.termsAccepted ? 'checkbox' : 'square-outline'}
                  size={36}
                  color={Colors.light.primary}
                />
                <Text style={styles.termsText}>{t('wizard.termsShort')}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => Linking.openURL('https://www.stepless.lat/termos.html')} accessibilityRole="link">
                <Text style={styles.link}>{t('wizard.readTerms')}</Text>
              </TouchableOpacity>

              {p.status === 'error' && <Text style={styles.error}>{t('wizard.errorRetry')}</Text>}

              <BigButton
                label={t('wizard.send')}
                icon="send"
                onPress={p.onSubmit}
                primary
                tall
                muted={!p.termsAccepted || p.isSubmitting}
              />
            </>
          )}

          <TouchableOpacity onPress={p.onOpenFullForm} style={styles.fullLink} accessibilityRole="button">
            <Text style={styles.link}>{t('wizard.fullForm')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ─── Peças ────────────────────────────────────────────────────────────

function BigButton({ label, icon, onPress, primary, tall, muted }: {
  label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void;
  primary?: boolean; tall?: boolean; muted?: boolean;
}) {
  const bg = primary ? Colors.light.primary : Colors.light.background;
  const fg = primary ? Colors.light.onPrimary : Colors.light.primary;
  return (
    <TouchableOpacity
      style={[styles.bigBtn, { backgroundColor: bg, minHeight: tall ? 96 : 72, opacity: muted ? 0.5 : 1 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!muted }}
    >
      <Ionicons name={icon} size={30} color={fg} />
      <Text style={[styles.bigBtnText, { color: fg }]}>{label}</Text>
    </TouchableOpacity>
  );
}

/** Desenho simples de degrau: 0 = chão reto, 1-3 = degrau cada vez mais alto. */
function StepIcon({ bars, color }: { bars: number; color: string }) {
  return (
    <View style={styles.stepIcon} accessibilityElementsHidden importantForAccessibility="no">
      <View style={{ flex: 1, borderBottomWidth: 4, borderColor: color, height: 4 }} />
      <View style={{ width: 22, height: 4 + bars * 10, backgroundColor: color, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
    </View>
  );
}

function SummaryRow({ label, value, onEdit, editLabel }: {
  label: string; value: string; onEdit: () => void; editLabel: string;
}) {
  return (
    <View style={styles.sumRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.sumLabel}>{label}</Text>
        <Text style={styles.sumValue}>{value}</Text>
      </View>
      <TouchableOpacity onPress={onEdit} accessibilityRole="button" accessibilityLabel={`${editLabel}: ${label}`} style={styles.editBtn}>
        <Text style={styles.link}>{editLabel}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.light.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8 },
  headerBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 56, paddingRight: 12 },
  headerBtnText: { fontSize: 18, fontWeight: '600', color: Colors.light.text },
  progressText: { fontSize: 18, fontWeight: '600', color: Colors.light.textSecondary },
  progressTrack: { height: 10, backgroundColor: '#E2E8F0', borderRadius: 5, marginHorizontal: 16, marginTop: 6 },
  progressFill: { height: 10, backgroundColor: Colors.light.primary, borderRadius: 5 },
  body0: { padding: 20, gap: 16, paddingBottom: 48 },
  question: { fontSize: 28, fontWeight: '800', color: Colors.light.text, lineHeight: 34 },
  bigTitle: { fontSize: 28, fontWeight: '800', color: Colors.light.text, textAlign: 'center' },
  body: { fontSize: 19, color: Colors.light.textSecondary, lineHeight: 26, textAlign: 'left' },
  helper: { fontSize: 17, color: Colors.light.textMuted },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: 16, backgroundColor: '#E2E8F0' },
  input: {
    minHeight: 64, borderWidth: 2, borderColor: Colors.light.border, borderRadius: 14,
    paddingHorizontal: 16, fontSize: 22, color: Colors.light.text, backgroundColor: Colors.light.surface,
  },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 80,
    paddingHorizontal: 18, paddingVertical: 14, borderRadius: 18, borderWidth: 3, borderColor: 'transparent',
  },
  optionSelected: { borderColor: Colors.light.text },
  optionLabel: { fontSize: 22, fontWeight: '800' },
  optionHint: { fontSize: 17, marginTop: 2 },
  stepIcon: { width: 56, height: 40, flexDirection: 'row', alignItems: 'flex-end' },
  bigBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12,
    borderRadius: 18, borderWidth: 2, borderColor: Colors.light.primary, paddingHorizontal: 20,
  },
  bigBtnText: { fontSize: 22, fontWeight: '800' },
  summary: { borderWidth: 2, borderColor: Colors.light.border, borderRadius: 18, padding: 16, gap: 12 },
  thumb: { width: '100%', aspectRatio: 16 / 9, borderRadius: 12 },
  sumRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sumLabel: { fontSize: 16, color: Colors.light.textSecondary },
  sumValue: { fontSize: 20, fontWeight: '700', color: Colors.light.text },
  editBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  verdict: { fontSize: 19, fontWeight: '700', color: Colors.light.text, marginTop: 4 },
  terms: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  termsText: { flex: 1, fontSize: 18, color: Colors.light.text, lineHeight: 24 },
  link: { fontSize: 18, fontWeight: '600', color: Colors.light.primary, textDecorationLine: 'underline' },
  error: { fontSize: 18, color: Colors.light.error, fontWeight: '600' },
  fullLink: { alignItems: 'center', minHeight: 56, justifyContent: 'center', marginTop: 8 },
});
