/**
 * api/_check.js — "Continua igual" / "Mudou": a comunidade reconfirma locais.
 *
 * Um local registrado hoje pode ganhar uma obra, perder a rampa ou fechar
 * amanhã. Este módulo guarda checagens rápidas feitas por quem está NO LOCAL:
 *
 *   - same    → "continua igual" (reforça a informação)
 *   - changed → "mudou", com um motivo de uma lista fixa (sem texto livre,
 *               para não precisar de moderação)
 *
 * Regras (sinal comunitário, fora da chain, não paga nada):
 *   - exige a localização do celular a até CHECK_MAX_DIST_M do local, com
 *     precisão ≤ CHECK_MAX_ACCURACY_M — reconfirmar só vale de quem está lá;
 *   - por pessoa (IP com hash) e local: 1 "igual" e 1 "mudou" a cada 7 dias;
 *   - até 20 checagens por IP por dia;
 *   - o IP nunca é guardado em claro (sha256 com sal).
 *
 * Sem função nova na Vercel: quem atende é api/location-meta.js
 * (action:'check'), porque o plano Hobby já está no limite de 12 funções.
 */

import { createHash } from 'node:crypto';
import { distanceKm } from './_campaign.js';

export const CHECK_MAX_DIST_M = 300;
export const CHECK_MAX_ACCURACY_M = 100;
export const CHECK_REPEAT_DAYS = 7;
export const CHECK_DAILY_PER_IP = 20;
export const CHECK_HISTORY_MAX = 30;

export const CHANGE_REASONS = ['closed', 'barrier', 'improved', 'wrong', 'other'];

/** Locais com aviso "mudou" esperando um revisor (ZSET, score = momento). */
export const FLAGGED_KEY = 'stepless:check:flagged';
export const REVIEW_OUTCOMES = ['dismiss', 'confirm'];

/** Um comando no Upstash (REST). Lança erro se não estiver configurado. */
export async function upstashCmd(cmd) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('Upstash não configurado');
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`Upstash ${r.status}`);
  return (await r.json()).result;
}

export const checkKey = (hash) => `stepless:check:${String(hash).toLowerCase()}`;
/** Trava de repetição por pessoa, local e TIPO: dá para confirmar e avisar mudança. */
export const voteKey = (hash, who, kind = 'same') => `stepless:checkvote:${String(hash).toLowerCase()}:${who}:${kind}`;

/** Hash do IP — dá para deduplicar sem guardar o IP. */
export function hashIp(ip) {
  const salt = process.env.CHECK_IP_SALT || process.env.UPSTASH_REDIS_REST_TOKEN || 'stepless';
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 24);
}

/**
 * Valida o pedido. Devolve { ok:true, entry } ou { ok:false, status, error }.
 * @param {object} body  { hash, kind, reason?, deviceLat, deviceLng, deviceAccuracyM }
 * @param {object|null} place  metadado salvo do local (precisa de lat/lng)
 */
export function validateCheck(body, place, now = Date.now()) {
  const { hash, kind, reason } = body || {};
  if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
    return { ok: false, status: 400, error: 'Local inválido.' };
  }
  if (kind !== 'same' && kind !== 'changed') {
    return { ok: false, status: 400, error: 'Escolha "continua igual" ou "mudou".' };
  }
  if (kind === 'changed' && !CHANGE_REASONS.includes(reason)) {
    return { ok: false, status: 400, error: 'Escolha o que mudou.' };
  }
  if (!place || typeof place.lat !== 'number' || typeof place.lng !== 'number') {
    return { ok: false, status: 404, error: 'Este local não tem coordenadas salvas.' };
  }

  const lat = Number(body.deviceLat);
  const lng = Number(body.deviceLng);
  const acc = Number(body.deviceAccuracyM);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { ok: false, status: 400, error: 'Ative a localização do celular para confirmar no local.' };
  }
  if (!Number.isFinite(acc) || acc <= 0 || acc > CHECK_MAX_ACCURACY_M) {
    return { ok: false, status: 422, error: `Sinal de localização fraco (precisa de até ${CHECK_MAX_ACCURACY_M} m). Tente ao ar livre.` };
  }
  const distM = Math.round(distanceKm(lat, lng, place.lat, place.lng) * 1000);
  if (distM > CHECK_MAX_DIST_M) {
    return { ok: false, status: 422, error: `Você precisa estar no local para confirmar (está a ${distM} m).` };
  }

  const entry = { kind, t: now, distM, acc: Math.round(acc) };
  if (kind === 'changed') entry.reason = reason;
  return { ok: true, entry };
}

/** Acrescenta a checagem ao histórico (mais nova primeiro, tamanho limitado). */
export function appendCheck(history, entry) {
  const list = Array.isArray(history) ? history : [];
  return [entry, ...list].slice(0, CHECK_HISTORY_MAX);
}

/**
 * Resumo público para a busca. Só datas, contagens e motivos — nada que
 * identifique quem checou.
 *   status: 'confirmed' (última foi "igual") | 'changed' (última foi "mudou") | null
 *   reviewed: 'confirm' quando um revisor confirmou a mudança
 *
 * Revisão (entrada kind:'review'):
 *   - dismiss → os avisos "mudou" anteriores deixam de contar (aviso falso)
 *   - confirm → o aviso continua e ganha o selo "confirmado pela revisão"
 */
export function summarizeChecks(history) {
  const all = Array.isArray(history) ? history.filter(Boolean) : [];
  const dismissAt = all.find((e) => e.kind === 'review' && e.outcome === 'dismiss')?.t ?? -Infinity;
  const list = all.filter((e) => e.kind === 'same' || (e.kind === 'changed' && e.t > dismissAt));
  if (!list.length) return null;
  const last = list[0];
  const lastSame = list.find((e) => e.kind === 'same') || null;
  const lastChange = list.find((e) => e.kind === 'changed') || null;
  // "Mudou" conta só os avisos depois da última confirmação: se alguém
  // confirmou depois, o aviso antigo já foi respondido.
  const changesSinceConfirm = list.filter((e) => e.kind === 'changed' && (!lastSame || e.t > lastSame.t)).length;
  const status = last.kind === 'same' ? 'confirmed' : 'changed';
  const review = all.find((e) => e.kind === 'review' && e.outcome === 'confirm' && lastChange && e.t > lastChange.t);
  return {
    status,
    lastConfirmAt: lastSame ? lastSame.t : null,
    confirmCount: list.filter((e) => e.kind === 'same').length,
    lastChangeAt: lastChange ? lastChange.t : null,
    lastReason: lastChange ? lastChange.reason || 'other' : null,
    changeCount: changesSinceConfirm,
    reviewed: status === 'changed' && review ? 'confirm' : null,
  };
}

/** Avisos "mudou" ainda sem revisão — é o que entra na fila do revisor. */
export function needsReview(summary) {
  return Boolean(summary && summary.status === 'changed' && !summary.reviewed);
}
