/**
 * test/user-signature.test.js — assinatura da carteira no envio (auditoria M1)
 * e nome do local limpo (auditoria A2).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { privateKeyToAccount } from 'viem/accounts';

process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:1';
process.env.UPSTASH_REDIS_REST_TOKEN = 'test';
const { buildUploadMessage, verifyUserSignature, USER_SIGNATURE_MAX_AGE_MS } = await import('../api/_stepless.js');
const { scoreSubmission } = await import('../api/_risk.js');
const { cleanPlaceName } = await import('../api/relay.js');

const alice = privateKeyToAccount('0x' + '11'.repeat(32));
const bob = privateKeyToAccount('0x' + '22'.repeat(32));

async function signFor(account, timestamp) {
  const signature = await account.signMessage({ message: buildUploadMessage({ address: account.address, timestamp }) });
  return { signature, timestamp };
}

test('assinatura válida da própria carteira passa', async () => {
  const now = Date.now();
  const auth = await signFor(alice, now);
  assert.deepEqual(await verifyUserSignature({ address: alice.address, auth, now }), { ok: true });
});

test('assinatura de outra carteira é recusada', async () => {
  const now = Date.now();
  const auth = await signFor(bob, now);
  const r = await verifyUserSignature({ address: alice.address, auth, now });
  assert.equal(r.ok, false);
});

test('assinatura velha (mais de 10 min) é recusada', async () => {
  const now = Date.now();
  const auth = await signFor(alice, now - USER_SIGNATURE_MAX_AGE_MS - 1000);
  const r = await verifyUserSignature({ address: alice.address, auth, now });
  assert.equal(r.ok, false);
  assert.match(r.reason, /expirada/);
});

test('sem assinatura: não passa, mas também não quebra', async () => {
  const r = await verifyUserSignature({ address: alice.address, auth: null });
  assert.equal(r.ok, false);
});

test('risco: envio sem assinatura soma pontos; com assinatura não; sem informação, neutro', () => {
  const base = { exif: { hasGps: true }, gpsSource: 'exif' };
  const unsigned = scoreSubmission({ ...base, userSigned: false });
  const signed = scoreSubmission({ ...base, userSigned: true });
  const unknown = scoreSubmission({ ...base });
  assert.ok(unsigned.score > signed.score);
  assert.equal(signed.score, unknown.score);
});

test('nome do local: tira < > e controles, limita a 120', () => {
  assert.equal(cleanPlaceName('<img src=x onerror=alert(1)>'), 'img src=x onerror=alert(1)');
  assert.equal(cleanPlaceName('Café\n\tdo  Zé'), 'Café do Zé');
  assert.equal(cleanPlaceName('x'.repeat(300)).length, 120);
  assert.equal(cleanPlaceName(undefined), '');
});
