/**
 * test/geoint.test.js — placa da fachada, região pelo fundo e foto baixada
 * (api/_ai.js crossCheckPhoto). Só sinais para o revisor; nada bloqueia sozinho.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { interpret, crossCheckPhoto, expectedCountry } from '../api/_ai.js';
import { scoreSubmission } from '../api/_risk.js';

const SP = { lat: -23.5423, lng: -46.4712 };
const ai = (extra) => interpret({ declared_visible: true, is_place_photo: true, confidence: 0.85, ...extra });

test('interpret lê placa, país e "foto baixada"', () => {
  const r = ai({ sign_name: 'DROGARIA SÃO PAULO', country_guess: 'br', country_confidence: 0.9, looks_downloaded: false });
  assert.equal(r.signName, 'DROGARIA SÃO PAULO');
  assert.equal(r.countryGuess, 'BR');
  assert.equal(r.countryConfidence, 0.9);
  assert.equal(r.looksDownloaded, false);
  assert.equal(ai({ sign_name: 'null', country_guess: 'Brasil' }).signName, null);
  assert.equal(ai({ country_guess: 'Brasil' }).countryGuess, null);
});

test('placa igual ao nome declarado: confirma sem risco', () => {
  const c = crossCheckPhoto(ai({ sign_name: 'DROGARIA SÃO PAULO' }), { name: 'Drogaria São Paulo', ...SP });
  assert.equal(c.length, 1);
  assert.equal(c[0].kind, 'sign_match');
  assert.equal(c[0].points, 0);
});

test('placa bate com o OpenStreetMap mesmo com nome digitado diferente', () => {
  const c = crossCheckPhoto(ai({ sign_name: 'Padaria Pão Quente' }), {
    name: 'Padaria da esquina', ...SP, pois: [{ name: 'Pão Quente' }],
  });
  assert.equal(c[0].kind, 'sign_match');
  assert.match(c[0].text, /OpenStreetMap/);
});

test('placa diferente de tudo: risco leve para o revisor', () => {
  const c = crossCheckPhoto(ai({ sign_name: 'Padaria Pão Quente' }), { name: 'Drogaria São Paulo', ...SP, pois: [] });
  assert.equal(c[0].kind, 'sign_mismatch');
  assert.ok(c[0].points > 0);
});

test('IA pouco confiante não acusa placa diferente', () => {
  const low = interpret({ declared_visible: null, is_place_photo: true, confidence: 0.3, sign_name: 'Outra Loja' });
  assert.deepEqual(crossCheckPhoto(low, { name: 'Drogaria São Paulo', ...SP }), []);
});

test('fundo de outro país com confiança alta: alerta', () => {
  const c = crossCheckPhoto(ai({ country_guess: 'PT', country_confidence: 0.85 }), { name: 'X', ...SP });
  assert.equal(c[0].kind, 'region_mismatch');
  // confiança baixa ou país certo: nada
  assert.deepEqual(crossCheckPhoto(ai({ country_guess: 'PT', country_confidence: 0.5 }), { name: 'X', ...SP }), []);
  assert.deepEqual(crossCheckPhoto(ai({ country_guess: 'BR', country_confidence: 0.95 }), { name: 'X', ...SP }), []);
});

test('fora do Brasil o país esperado é desconhecido e não opina', () => {
  assert.equal(expectedCountry(-23.5, -46.6), 'BR');
  assert.equal(expectedCountry(38.7, -9.1), null);
  const c = crossCheckPhoto(ai({ country_guess: 'ES', country_confidence: 0.95 }), { name: 'X', lat: 38.7, lng: -9.1 });
  assert.deepEqual(c, []);
});

test('foto baixada: alerta, mas não duplica o "não é foto de local"', () => {
  const c = crossCheckPhoto(ai({ looks_downloaded: true }), { name: 'X', ...SP });
  assert.equal(c[0].kind, 'downloaded');
  const notPlace = interpret({ declared_visible: null, is_place_photo: false, confidence: 0.9, looks_downloaded: true });
  assert.deepEqual(crossCheckPhoto(notPlace, { name: 'X', ...SP }), []);
});

test('IA desligada (unknown) não gera nenhum sinal', () => {
  assert.deepEqual(crossCheckPhoto({ verdict: 'unknown' }, { name: 'X', ...SP }), []);
});

test('os sinais entram no score e nos motivos do revisor', () => {
  const evidence = ai({ sign_name: 'Padaria Pão Quente', country_guess: 'PT', country_confidence: 0.9 });
  evidence.cross = crossCheckPhoto(evidence, { name: 'Drogaria São Paulo', ...SP });
  const s = scoreSubmission({ exif: { ok: true }, place: null, ai: evidence, reputation: {}, gpsSource: 'exif', gpsAccuracyM: 10 });
  const texts = s.reasons.map((r) => r.text).join(' | ');
  assert.match(texts, /placa "Padaria Pão Quente"/);
  assert.match(texts, /outro país \(PT\)/);
});
