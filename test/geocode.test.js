/**
 * test/geocode.test.js — escolha entre resultado do Brasil e do mundo (frontend/geocode.js).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBest, isPlaceLevel } from '../frontend/geocode.js';

const lisboaBA = { lat: -12.6, lng: -38.9, label: 'Lisboa, Bahia, Brasil', importance: 0.3, kind: 'place:village' };
const lisboaPT = { lat: 38.72, lng: -9.14, label: 'Lisboa, Portugal', importance: 0.82, kind: 'boundary:administrative' };
const ruaGermany = { lat: -29.7, lng: -53.8, label: 'Rua Pedro Moraes Germany, Santa Maria, RS', importance: 0.1, kind: 'highway:residential' };
const alemanha = { lat: 51.1, lng: 10.4, label: 'Alemanha', importance: 0.92, kind: 'boundary:administrative' };
const toledoPR = { lat: -24.7, lng: -53.7, label: 'Toledo, Paraná', importance: 0.47, kind: 'boundary:administrative' };
const toledoES = { lat: 39.86, lng: -4.02, label: 'Toledo, Espanha', importance: 0.62, kind: 'boundary:administrative' };
const ruaSP = { lat: -23.55, lng: -46.63, label: 'Rua Augusta, São Paulo', importance: 0.2, kind: 'highway:secondary' };
const ruaExterior = { lat: 40.1, lng: -3.7, label: 'Calle Augusta, Madrid', importance: 0.2, kind: 'highway:residential' };

test('Lisboa e Germany vão para o exterior, com o Brasil como alternativa', () => {
  assert.equal(pickBest(lisboaBA, lisboaPT).best, lisboaPT);
  assert.equal(pickBest(lisboaBA, lisboaPT).alt, lisboaBA);
  assert.equal(pickBest(ruaGermany, alemanha).best, alemanha);
});

test('cidade brasileira parecida fica no Brasil e oferece a estrangeira', () => {
  const r = pickBest(toledoPR, toledoES);
  assert.equal(r.best, toledoPR);
  assert.equal(r.alt, toledoES);
});

test('endereço de rua fica no Brasil e não oferece rua estrangeira', () => {
  const r = pickBest(ruaSP, ruaExterior);
  assert.equal(r.best, ruaSP);
  assert.equal(r.alt, null);
});

test('só um lado encontrou', () => {
  assert.equal(pickBest(null, alemanha).best, alemanha);
  assert.equal(pickBest(ruaSP, null).best, ruaSP);
  assert.equal(isPlaceLevel('place:city'), true);
  assert.equal(isPlaceLevel('highway:residential'), false);
});
