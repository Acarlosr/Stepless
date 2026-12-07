/**
 * test/check.test.js — "Continua igual" / "Mudou" (api/_check.js).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:1';
process.env.UPSTASH_REDIS_REST_TOKEN = 'test';
const { validateCheck, appendCheck, summarizeChecks, hashIp, CHECK_HISTORY_MAX } = await import('../api/_check.js');

const HASH = '0x' + 'ab'.repeat(32);
const PLACE = { lat: -23.5423, lng: -46.4712 };
const NO_LOCAL = { deviceLat: -23.5424, deviceLng: -46.4713, deviceAccuracyM: 20 };

test('"continua igual" no local é aceito', () => {
  const r = validateCheck({ hash: HASH, kind: 'same', ...NO_LOCAL }, PLACE, 1000);
  assert.equal(r.ok, true);
  assert.equal(r.entry.kind, 'same');
  assert.equal(r.entry.t, 1000);
  assert.ok(r.entry.distM < 50);
});

test('"mudou" exige motivo da lista', () => {
  assert.equal(validateCheck({ hash: HASH, kind: 'changed', ...NO_LOCAL }, PLACE).ok, false);
  assert.equal(validateCheck({ hash: HASH, kind: 'changed', reason: 'texto livre', ...NO_LOCAL }, PLACE).ok, false);
  const r = validateCheck({ hash: HASH, kind: 'changed', reason: 'barrier', ...NO_LOCAL }, PLACE);
  assert.equal(r.ok, true);
  assert.equal(r.entry.reason, 'barrier');
});

test('longe do local é recusado', () => {
  const r = validateCheck({ hash: HASH, kind: 'same', deviceLat: -23.56, deviceLng: -46.49, deviceAccuracyM: 10 }, PLACE);
  assert.equal(r.ok, false);
  assert.equal(r.status, 422);
  assert.match(r.error, /precisa estar no local/);
});

test('sem localização ou com sinal fraco é recusado', () => {
  assert.equal(validateCheck({ hash: HASH, kind: 'same' }, PLACE).ok, false);
  const fraco = validateCheck({ hash: HASH, kind: 'same', ...NO_LOCAL, deviceAccuracyM: 500 }, PLACE);
  assert.equal(fraco.ok, false);
  assert.match(fraco.error, /fraco/);
});

test('hash inválido ou local sem coordenada é recusado', () => {
  assert.equal(validateCheck({ hash: '0x12', kind: 'same', ...NO_LOCAL }, PLACE).status, 400);
  assert.equal(validateCheck({ hash: HASH, kind: 'same', ...NO_LOCAL }, { name: 'x' }).status, 404);
});

test('resumo: última "igual" → confirmed', () => {
  let h = [];
  h = appendCheck(h, { kind: 'changed', reason: 'barrier', t: 1 });
  h = appendCheck(h, { kind: 'same', t: 2 });
  const s = summarizeChecks(h);
  assert.equal(s.status, 'confirmed');
  assert.equal(s.lastConfirmAt, 2);
  assert.equal(s.confirmCount, 1);
  assert.equal(s.changeCount, 0); // aviso antigo já foi respondido
  assert.equal(s.lastReason, 'barrier');
});

test('resumo: avisos depois da confirmação → changed', () => {
  let h = [];
  h = appendCheck(h, { kind: 'same', t: 1 });
  h = appendCheck(h, { kind: 'changed', reason: 'closed', t: 2 });
  h = appendCheck(h, { kind: 'changed', reason: 'barrier', t: 3 });
  const s = summarizeChecks(h);
  assert.equal(s.status, 'changed');
  assert.equal(s.changeCount, 2);
  assert.equal(s.lastReason, 'barrier');
  assert.equal(s.lastChangeAt, 3);
});

test('resumo vazio é null e histórico tem limite', () => {
  assert.equal(summarizeChecks([]), null);
  assert.equal(summarizeChecks(null), null);
  let h = [];
  for (let i = 0; i < CHECK_HISTORY_MAX + 10; i++) h = appendCheck(h, { kind: 'same', t: i });
  assert.equal(h.length, CHECK_HISTORY_MAX);
  assert.equal(h[0].t, CHECK_HISTORY_MAX + 9);
});

test('IP vira hash, nunca fica em claro', () => {
  const a = hashIp('200.1.2.3');
  assert.equal(a.length, 24);
  assert.match(a, /^[0-9a-f]{24}$/);
  assert.equal(a, hashIp('200.1.2.3'));
  assert.notEqual(a, hashIp('200.1.2.4'));
});

test('revisão: dispensar zera os avisos antigos', async () => {
  const { needsReview } = await import('../api/_check.js');
  let h = [];
  h = appendCheck(h, { kind: 'same', t: 1 });
  h = appendCheck(h, { kind: 'changed', reason: 'closed', t: 2 });
  assert.equal(needsReview(summarizeChecks(h)), true);
  h = appendCheck(h, { kind: 'review', outcome: 'dismiss', t: 3 });
  const s = summarizeChecks(h);
  assert.equal(s.status, 'confirmed');
  assert.equal(s.changeCount, 0);
  assert.equal(needsReview(s), false);
});

test('revisão: confirmar mantém o alerta com selo', async () => {
  const { needsReview } = await import('../api/_check.js');
  let h = [];
  h = appendCheck(h, { kind: 'changed', reason: 'barrier', t: 1 });
  h = appendCheck(h, { kind: 'review', outcome: 'confirm', t: 2 });
  const s = summarizeChecks(h);
  assert.equal(s.status, 'changed');
  assert.equal(s.reviewed, 'confirm');
  assert.equal(needsReview(s), false);
  // novo aviso depois da revisão volta para a fila
  h = appendCheck(h, { kind: 'changed', reason: 'closed', t: 3 });
  assert.equal(needsReview(summarizeChecks(h)), true);
});

test('só revisão, sem checagens, não gera resumo', () => {
  assert.equal(summarizeChecks([{ kind: 'review', outcome: 'dismiss', t: 1 }]), null);
});
