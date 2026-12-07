/**
 * api/pending.js — Contribuições pendentes de verificação.
 *
 * GET  /api/pending              → lista PÚBLICA mínima (sem risco, IA, foto,
 *                                  coordenadas). Usada pelo app para mostrar
 *                                  "seus envios pendentes".
 * GET  /api/pending?user=0x…     → mesma lista, só daquela carteira.
 * POST /api/pending { auth }     → lista COMPLETA, só para verificador on-chain
 *                                  com assinatura de leitura válida (30 min).
 *                                  Traz também `flagged`: locais que a comunidade
 *                                  avisou que mudaram (api/_check.js).
 * POST /api/pending { auth, action:'resolve-flag', hash, outcome:'dismiss'|'confirm' }
 *                                → o revisor dá destino ao aviso.
 *
 * Por quê (relatório de segurança, M4): a lista completa trazia o score de
 * risco e os motivos — quem quer fraudar via exatamente o que derruba a nota e
 * ajustava a próxima tentativa. Também trazia as coordenadas lidas da foto.
 */

import {
  store, contribKey, PENDING_LIST_KEY, cors, clientIp, verifyQueueRequest,
} from './_stepless.js';
import { getReputation } from './_risk.js';
import {
  upstashCmd, checkKey, summarizeChecks, needsReview, appendCheck, FLAGGED_KEY, REVIEW_OUTCOMES,
} from './_check.js';

/** Locais com aviso "mudou" sem revisão (mais recentes primeiro, até 50). */
async function loadFlagged() {
  let hashes = [];
  try { hashes = (await upstashCmd(['ZRANGE', FLAGGED_KEY, '0', '49', 'REV'])) || []; } catch { return []; }
  const out = [];
  for (const hash of hashes) {
    const [rawMeta, rawHist] = await Promise.all([
      upstashCmd(['GET', `stepless:loc:${hash}`]).catch(() => null),
      upstashCmd(['GET', checkKey(hash)]).catch(() => null),
    ]);
    let meta = null; let hist = [];
    try { meta = rawMeta ? JSON.parse(rawMeta) : null; } catch { meta = null; }
    try { hist = rawHist ? JSON.parse(rawHist) : []; } catch { hist = []; }
    const check = summarizeChecks(hist);
    if (!needsReview(check)) {
      // Já respondido (alguém confirmou depois, ou revisado): sai da fila.
      await upstashCmd(['ZREM', FLAGGED_KEY, hash]).catch(() => {});
      continue;
    }
    out.push({
      locationHash: hash,
      name: meta?.name ?? null,
      lat: typeof meta?.lat === 'number' ? meta.lat : null,
      lng: typeof meta?.lng === 'number' ? meta.lng : null,
      access: meta?.access ?? 'ok',
      categories: Array.isArray(meta?.categories) ? meta.categories : [],
      check,
      recent: hist.filter((e) => e.kind === 'same' || e.kind === 'changed').slice(0, 5)
        .map(({ kind, reason, t, distM }) => ({ kind, reason: reason ?? null, t, distM: distM ?? null })),
    });
  }
  return out;
}

async function resolveFlag(body, verifier) {
  const hash = typeof body.hash === 'string' ? body.hash.toLowerCase() : '';
  if (!/^0x[0-9a-f]{64}$/.test(hash)) return { status: 400, json: { error: 'Local inválido.' } };
  if (!REVIEW_OUTCOMES.includes(body.outcome)) return { status: 400, json: { error: 'Escolha dispensar ou confirmar.' } };
  const raw = await upstashCmd(['GET', checkKey(hash)]);
  let hist = [];
  try { hist = raw ? JSON.parse(raw) : []; } catch { hist = []; }
  if (!hist.length) return { status: 404, json: { error: 'Este local não tem avisos.' } };
  // Quem revisou fica registrado (é um verificador público on-chain).
  hist = appendCheck(hist, { kind: 'review', outcome: body.outcome, t: Date.now(), by: verifier.toLowerCase() });
  await upstashCmd(['SET', checkKey(hash), JSON.stringify(hist)]);
  await upstashCmd(['ZREM', FLAGGED_KEY, hash]).catch(() => {});
  console.log(`[check] revisão ${body.outcome} em ${hash.slice(0, 10)}… por ${verifier}`);
  return { status: 200, json: { success: true, check: summarizeChecks(hist) } };
}

/** Campos que qualquer pessoa pode ver (o app v1.2.0 usa user, status, name, ts). */
function publicView(id, meta) {
  return {
    contributionId: id,
    user: meta.user ?? null,
    locationHash: meta.locationHash ?? null,
    name: meta.name ?? null,
    categories: Array.isArray(meta.categories) ? meta.categories : [],
    rewardType: meta.rewardType ?? null,
    status: meta.status,
    ts: meta.ts ?? null,
  };
}

async function loadPending() {
  const ids = await store.listAll(PENDING_LIST_KEY, 100);
  const out = [];
  for (const id of ids) {
    const meta = await store.getJSON(contribKey(id));
    if (meta && meta.status === 'pending') out.push({ id, meta });
  }
  return out;
}

export default async function handler(req, res) {
  cors(res, 'GET, POST, OPTIONS', req);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  if (!(await store.rateLimit(`pending:${clientIp(req)}`, 30, 60))) {
    return res.status(429).json({ error: 'Muitas requisições. Aguarde um minuto.' });
  }

  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? safeParse(req.body) : (req.body || {});
      const domain = req.headers?.host || 'www.stepless.lat';
      const check = await verifyQueueRequest({ auth: body.auth, domain });
      if (!check.ok) return res.status(check.status).json({ error: check.error });
      if (body.action === 'resolve-flag') {
        const r = await resolveFlag(body, check.address);
        return res.status(r.status).json(r.json);
      }
      const [items, flagged] = await Promise.all([loadPending(), loadFlagged()]);
      return res.status(200).json({
        full: true,
        pending: items.map(({ id, meta }) => ({ contributionId: id, ...meta })),
        flagged,
      });
    }

    const user = typeof req.query?.user === 'string' ? req.query.user.toLowerCase() : null;
    const items = await loadPending();
    const pending = items
      .filter(({ meta }) => !user || String(meta.user || '').toLowerCase() === user)
      .map(({ id, meta }) => publicView(id, meta));
    // Com ?user=, devolve também os totais da carteira (enviadas, aprovadas,
    // rejeitadas) — é o que o perfil do app mostra. Sem nova rota: o plano da
    // Vercel limita o número de funções.
    const stats = user && /^0x[0-9a-f]{40}$/.test(user)
      ? (({ submitted, approved, rejected }) => ({ submitted, approved, rejected }))(await getReputation(user))
      : undefined;
    return res.status(200).json({ full: false, pending, ...(stats ? { stats } : {}) });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return {}; }
}
