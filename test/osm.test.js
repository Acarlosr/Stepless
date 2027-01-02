/**
 * test/osm.test.js — locais do OpenStreetMap com wheelchair=* (api/_osm.js).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOsmPlaces, dropDuplicates, osmCellKey, buildWheelchairQuery, kindLabel, isNoise } from '../api/_osm.js';

const els = [
  { type: 'node', id: 1, lat: -23.54, lon: -46.47, tags: { name: 'Farmácia Sol', amenity: 'pharmacy', wheelchair: 'yes', 'toilets:wheelchair': 'no' } },
  { type: 'way', id: 2, center: { lat: -23.541, lon: -46.471 }, tags: { name: 'Mercado Bom', shop: 'supermarket', wheelchair: 'limited' } },
  { type: 'node', id: 3, lat: -23.542, lon: -46.472, tags: { name: 'Bar Sem Rampa', amenity: 'bar', wheelchair: 'no' } },
  { type: 'node', id: 4, lat: -23.543, lon: -46.473, tags: { amenity: 'bench', wheelchair: 'yes' } },          // sem nome
  { type: 'node', id: 5, lat: -23.544, lon: -46.474, tags: { name: 'Loja X', wheelchair: 'talvez' } },          // valor inválido
  { type: 'node', id: 6, tags: { name: 'Sem coordenada', wheelchair: 'yes' } },
  { type: 'node', id: 1, lat: -23.54, lon: -46.47, tags: { name: 'Farmácia Sol', wheelchair: 'yes' } },        // repetido
  { type: 'node', id: 7, lat: -23.545, lon: -46.475, tags: { name: 'Clínica', amenity: 'clinic', wheelchair: 'designated' } },
];

test('parser guarda só locais com nome, coordenada e wheelchair válido', () => {
  const p = parseOsmPlaces(els);
  assert.deepEqual(p.map((x) => x.name), ['Farmácia Sol', 'Mercado Bom', 'Bar Sem Rampa', 'Clínica']);
  assert.equal(p[0].wheelchair, 'yes');
  assert.equal(p[0].toilets, 'no');
  assert.equal(p[0].kind, 'farmácia');
  assert.equal(p[1].lat, -23.541);           // way usa o centro
  assert.equal(p[3].wheelchair, 'yes');      // designated vira yes
  assert.equal(p[0].osmId, 'node/1');
});

test('não repete o que já está no Stepless (até 35 m)', () => {
  const p = parseOsmPlaces(els);
  const left = dropDuplicates(p, [{ lat: -23.54001, lng: -46.47001 }]);
  assert.ok(!left.some((x) => x.name === 'Farmácia Sol'));
  assert.equal(left.length, p.length - 1);
});

test('cache por célula de ~1 km e consulta só com nome e wheelchair', () => {
  assert.equal(osmCellKey(-23.5423, -46.4712), 'stepless:osm:-23.54:-46.47');
  const q = buildWheelchairQuery(-23.54, -46.47);
  assert.match(q, /\["wheelchair"\]\["name"\]/);
  assert.match(q, /around:2000,/);
  assert.equal(kindLabel({}), null);
});

test('ruído: pontos de ônibus e endereços sem tipo saem; estação e loja ficam', () => {
  const els = [
    { type: 'node', id: 1, lat: -23.5, lon: -46.4, tags: { name: '407L-10 Metrô Guilhermina', highway: 'bus_stop', wheelchair: 'yes' } },
    { type: 'node', id: 2, lat: -23.5, lon: -46.4, tags: { name: '3027-10 CPTM Guaianazes', public_transport: 'platform', wheelchair: 'yes' } },
    { type: 'node', id: 3, lat: -23.5, lon: -46.4, tags: { name: 'Rua Castelo do Piauí, 183', wheelchair: 'yes' } },
    { type: 'node', id: 4, lat: -23.5, lon: -46.4, tags: { name: 'Estação Guaianazes', railway: 'station', public_transport: 'station', wheelchair: 'yes' } },
    { type: 'node', id: 5, lat: -23.5, lon: -46.4, tags: { name: 'Rua das Flores Café', amenity: 'cafe', wheelchair: 'yes' } },
  ];
  const names = parseOsmPlaces(els).map((p) => p.name);
  assert.deepEqual(names, ['Estação Guaianazes', 'Rua das Flores Café']);
  assert.equal(isNoise({}, 'Avenida Jacu-pêssego/nova Trabalhadores'), true);
});
