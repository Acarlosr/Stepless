/**
 * api/location-meta.js — Vercel Serverless Function
 * Busca nome + categorias de locais salvos fora da chain (Upstash Redis),
 * indexados por locationHash. O contrato SteplessOracle só guarda o hash —
 * nome e categorias são salvos aqui via api/relay.js no momento do
 * registerLocation.
 *
 * POST /api/location-meta
 * Body: { hashes: ['0x...', '0x...', ...] }
 * Resp: { meta: { '0xabc...': { name: 'Farol da Barra', categories: [0,3], lat: -12.9, lng: -38.5 }, ... } }
 *       ← hashes sem metadado salvo ficam de fora do objeto
 *
 * POST /api/location-meta  (checagem da comunidade — ver api/_check.js)
 * Body: { action:'check', hash, kind:'same'|'changed', reason?, deviceLat, deviceLng, deviceAccuracyM }
 * Resp: { success:true, check:{ status, lastConfirmAt, ... } }
 *
 * A leitura também devolve `check` por local (resumo das checagens).
 *
 * Variáveis de ambiente no Vercel:
 *   UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN (free tier em upstash.com)
 */

import { clientIp, store } from './_stepless.js';
import {
  validateCheck, appendCheck, summarizeChecks, hashIp, checkKey, voteKey,
  CHECK_REPEAT_DAYS, CHECK_DAILY_PER_IP, FLAGGED_KEY,
} from './_check.js';
import { fetchOsmAccessible, osmCellKey, OSM_CACHE_SECONDS } from './_osm.js';

async function upstash(url, token, cmd) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`Upstash ${r.status}`);
  return (await r.json()).result;
}

/** "Continua igual" / "Mudou" — só de quem está no local. */
async function handleCheck(req, res, url, token) {
  const body = req.body || {};
  const ip = clientIp(req);
  if (!(await store.rateLimit(`check:${ip}`, CHECK_DAILY_PER_IP, 86_400))) {
    return res.status(429).json({ success: false, error: 'Muitas checagens hoje. Tente amanhã.' });
  }

  const hash = typeof body.hash === 'string' ? body.hash.toLowerCase() : '';
  let place = null;
  if (/^0x[0-9a-f]{64}$/.test(hash)) {
    const raw = await upstash(url, token, ['GET', `stepless:loc:${hash}`]);
    try { place = raw ? JSON.parse(raw) : null; } catch { place = null; }
  }

  const v = validateCheck(body, place);
  if (!v.ok) return res.status(v.status).json({ success: false, error: v.error });

  // 1 checagem por pessoa por local a cada N dias (SET NX com prazo).
  const who = hashIp(ip);
  const fresh = await upstash(url, token,
    ['SET', voteKey(hash, who, v.entry.kind), '1', 'NX', 'EX', String(CHECK_REPEAT_DAYS * 86_400)]);
  if (fresh !== 'OK') {
    return res.status(409).json({ success: false, error: v.entry.kind === 'same'
      ? `Você já confirmou este local. Pode confirmar de novo em ${CHECK_REPEAT_DAYS} dias.`
      : `Você já avisou uma mudança aqui. Pode avisar de novo em ${CHECK_REPEAT_DAYS} dias.` });
  }

  const rawHist = await upstash(url, token, ['GET', checkKey(hash)]);
  let history = [];
  try { history = rawHist ? JSON.parse(rawHist) : []; } catch { history = []; }
  history = appendCheck(history, v.entry);
  await upstash(url, token, ['SET', checkKey(hash), JSON.stringify(history)]);
  // "Mudou" entra na fila do revisor (dashboard). "Igual" não tira de lá:
  // a fila filtra pelo resumo na hora de listar.
  if (v.entry.kind === 'changed') {
    await upstash(url, token, ['ZADD', FLAGGED_KEY, String(v.entry.t), hash]).catch(() => {});
  }

  console.log(`[check] ${hash.slice(0, 10)}… ${v.entry.kind}${v.entry.reason ? ' (' + v.entry.reason + ')' : ''} a ${v.entry.distM} m`);
  return res.status(200).json({ success: true, check: summarizeChecks(history) });
}

/**
 * Locais com acessibilidade marcada no OpenStreetMap perto de um ponto
 * (api/_osm.js). Cache de 24 h por célula de ~1 km para poupar o Overpass.
 * Body: { action:'osm', lat, lng } → { success, places:[…], attribution }
 */
async function handleOsm(req, res, url, token) {
  const lat = Number(req.body?.lat), lng = Number(req.body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ success: false, error: 'Coordenada inválida.' });
  }
  const attribution = '© colaboradores do OpenStreetMap (ODbL)';
  const key = osmCellKey(lat, lng);
  try {
    const cached = await upstash(url, token, ['GET', key]);
    if (cached) return res.status(200).json({ success: true, places: JSON.parse(cached), attribution, cached: true });
  } catch (_) { /* sem cache: segue */ }

  if (!(await store.rateLimit(`osm:${clientIp(req)}`, 20, 60))) {
    return res.status(429).json({ success: false, error: 'Muitas buscas. Aguarde um minuto.' });
  }
  try {
    // Consulta pelo CENTRO da célula: quem está na mesma célula reaproveita.
    const places = await fetchOsmAccessible(Number(lat.toFixed(2)), Number(lng.toFixed(2)));
    try { await upstash(url, token, ['SET', key, JSON.stringify(places), 'EX', String(OSM_CACHE_SECONDS)]); } catch (_) {}
    return res.status(200).json({ success: true, places, attribution });
  } catch (err) {
    console.warn('[osm] Overpass indisponível:', err?.message || err);
    // Acessório: falha vira lista vazia, nunca quebra a busca.
    return res.status(200).json({ success: true, places: [], attribution, unavailable: true });
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    // Não configurado ainda — devolve vazio em vez de erro, frontend cai no fallback.
    return res.status(200).json({ meta: {}, configured: false });
  }

  if (req.body?.action === 'osm') return handleOsm(req, res, url, token);

  if (req.body?.action === 'check') {
    try {
      return await handleCheck(req, res, url, token);
    } catch (err) {
      console.error('[location-meta] check error:', err);
      return res.status(500).json({ success: false, error: 'Não foi possível salvar a checagem agora.' });
    }
  }

  const { hashes } = req.body || {};
  if (!Array.isArray(hashes) || hashes.length === 0) {
    return res.status(400).json({ success: false, error: 'Missing: hashes (array)' });
  }

  const cleanHashes = hashes.filter((h) => typeof h === 'string' && /^0x[0-9a-fA-F]{64}$/.test(h));
  if (cleanHashes.length === 0) {
    return res.status(200).json({ meta: {} });
  }

  try {
    // Upstash pipeline: uma requisição, 2N comandos GET (metadado + checagens)
    const commands = [
      ...cleanHashes.map((h) => ['GET', `stepless:loc:${h.toLowerCase()}`]),
      ...cleanHashes.map((h) => ['GET', checkKey(h)]),
    ];
    const pipeRes = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
    });

    if (!pipeRes.ok) {
      const errText = await pipeRes.text().catch(() => '');
      throw new Error(`Upstash pipeline error ${pipeRes.status}: ${errText}`);
    }

    const results = await pipeRes.json(); // [{ result: '{"name":...,"categories":[...]}' | null }, ...]
    const meta = {};
    cleanHashes.forEach((h, i) => {
      const raw = results[i]?.result;
      if (!raw) return;
      let check = null;
      try {
        const ch = results[cleanHashes.length + i]?.result;
        check = ch ? summarizeChecks(JSON.parse(ch)) : null;
      } catch { check = null; }
      try {
        const parsed = JSON.parse(raw);
        meta[h.toLowerCase()] = {
          name: parsed.name || null,
          categories: Array.isArray(parsed.categories) ? parsed.categories : [],
          lat: typeof parsed.lat === 'number' ? parsed.lat : null,
          lng: typeof parsed.lng === 'number' ? parsed.lng : null,
          // Descrição da foto gerada pela IA (api/_ai.js) — texto alternativo.
          alt: typeof parsed.alt === 'string' ? parsed.alt : null,
          // 'ok' | 'partial' | 'none' — locais antigos não têm: são de acessibilidade.
          access: ['ok', 'partial', 'none'].includes(parsed.access) ? parsed.access : 'ok',
          stepHeight: ['small', 'medium', 'high'].includes(parsed.stepHeight) ? parsed.stepHeight : null,
          // Checagens da comunidade ("continua igual" / "mudou") — api/_check.js
          check,
        };
      } catch {
        // Valor legado (string simples, só nome) — trata como nome sem categorias/coords.
        meta[h.toLowerCase()] = { name: raw, categories: [], lat: null, lng: null };
      }
    });

    return res.status(200).json({ meta, configured: true });
  } catch (err) {
    console.error('[location-meta] Error:', err);
    // Falha ao buscar metadados não deve quebrar a página de busca — devolve vazio.
    return res.status(200).json({ meta: {}, error: err?.message });
  }
}
