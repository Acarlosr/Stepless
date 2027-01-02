/**
 * api/_osm.js — Locais com acessibilidade já marcada no OpenStreetMap.
 *
 * POR QUE: o Stepless começa com poucas dezenas de locais verificados, e um
 * mapa vazio desanima. O OpenStreetMap (a base que o Wheelmap usa) já tem
 * milhares de estabelecimentos com a etiqueta `wheelchair=yes|limited|no`.
 * Mostramos esses locais na busca como "informação do OpenStreetMap, ainda não
 * verificada pelo Stepless" — e convidamos quem está lá a confirmar com foto.
 *
 * LICENÇA (ODbL): os dados do OSM ficam SEPARADOS. Não gravamos nada disso na
 * blockchain nem misturamos com os registros do Stepless, e toda tela que os
 * mostra exibe "© colaboradores do OpenStreetMap".
 *
 * Exposto por api/location-meta.js (action:'osm') — sem função nova na Vercel.
 */

import { fetchOverpass } from './_placecheck.js';

export const OSM_RADIUS_M = 2000;
export const OSM_LIMIT = 150;
export const OSM_CACHE_SECONDS = 24 * 3600;
const WHEELCHAIR_VALUES = new Set(['yes', 'limited', 'no', 'designated']);

/** Célula de ~1 km (2 casas decimais) para o cache: vizinhos reaproveitam. */
export function osmCellKey(lat, lng) {
  return `stepless:osm:${Number(lat).toFixed(2)}:${Number(lng).toFixed(2)}`;
}

export function buildWheelchairQuery(lat, lng, radius = OSM_RADIUS_M) {
  const around = `around:${radius},${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
  return `[out:json][timeout:12];
nwr(${around})["wheelchair"]["name"];
out center ${OSM_LIMIT};`;
}

/** Rótulo curto do tipo de lugar, a partir das etiquetas do OSM. */
export function kindLabel(tags = {}) {
  const v = tags.amenity || tags.shop || tags.tourism || tags.leisure || tags.healthcare || tags.office || tags.public_transport || tags.railway;
  const map = {
    pharmacy: 'farmácia', chemist: 'farmácia', bakery: 'padaria', supermarket: 'mercado', convenience: 'mercado',
    restaurant: 'restaurante', fast_food: 'lanchonete', cafe: 'café', bar: 'bar', pub: 'bar',
    bank: 'banco', atm: 'caixa eletrônico', hospital: 'hospital', clinic: 'clínica', doctors: 'consultório',
    dentist: 'dentista', school: 'escola', university: 'universidade', college: 'faculdade',
    library: 'biblioteca', place_of_worship: 'templo', post_office: 'correios', townhall: 'prefeitura',
    police: 'delegacia', fuel: 'posto', cinema: 'cinema', theatre: 'teatro', museum: 'museu',
    hotel: 'hotel', guest_house: 'pousada', hostel: 'albergue', mall: 'shopping', department_store: 'loja',
    park: 'parque', sports_centre: 'esporte', fitness_centre: 'academia', toilets: 'banheiro',
    station: 'estação', bus_station: 'terminal', parking: 'estacionamento',
  };
  return map[v] || null;
}

function distM(aLat, aLng, bLat, bLng) {
  const R = 6371000, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ruído para quem procura "onde dá para entrar" (teste no app, 02/01/2027):
 *  - pontos e plataformas de ônibus (ex.: "407L-10 Metrô Guilhermina");
 *  - itens cujo "nome" é só um endereço/rua, sem tipo de estabelecimento
 *    (ex.: "Rua Castelo do Piauí, 183", cruzamentos e calçadas).
 * Estações (metrô, trem, terminal) continuam.
 */
export function isNoise(tags = {}, name = '') {
  if (tags.highway === 'bus_stop') return true;
  const pt = tags.public_transport;
  if ((pt === 'platform' || pt === 'stop_position') && !tags.amenity && !tags.shop && tags.railway !== 'station') return true;
  const kind = tags.amenity || tags.shop || tags.tourism || tags.leisure || tags.healthcare || tags.office || tags.railway;
  if (!kind && /^(rua|r\.|avenida|av\.|travessa|alameda|estrada|rodovia|pra[çc]a|largo)\b/i.test(name)) return true;
  return false;
}

/**
 * Converte a resposta do Overpass em uma lista enxuta e pública.
 * Só entra o que tem nome, coordenada e wheelchair válido.
 */
export function parseOsmPlaces(elements) {
  const out = [];
  const seen = new Set();
  for (const el of Array.isArray(elements) ? elements : []) {
    const tags = el?.tags || {};
    const name = typeof tags.name === 'string' ? tags.name.trim().slice(0, 80) : '';
    let wheelchair = String(tags.wheelchair || '').toLowerCase();
    if (wheelchair === 'designated') wheelchair = 'yes';
    if (!name || !WHEELCHAIR_VALUES.has(wheelchair)) continue;
    if (isNoise(tags, name)) continue;
    const lat = Number(el.lat ?? el.center?.lat);
    const lng = Number(el.lon ?? el.center?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const id = `${el.type || 'n'}/${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const toiletsRaw = String(tags['toilets:wheelchair'] || '').toLowerCase();
    out.push({
      osmId: id,
      name,
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      wheelchair,                         // 'yes' | 'limited' | 'no'
      toilets: toiletsRaw === 'yes' ? 'yes' : toiletsRaw === 'no' ? 'no' : null,
      kind: kindLabel(tags),
    });
  }
  return out;
}

/**
 * Remove do resultado do OSM o que já está no Stepless (mesmo lugar a <= 35 m),
 * para não mostrar duas vezes. `steplessPoints` = [{lat,lng}].
 */
export function dropDuplicates(osmPlaces, steplessPoints = []) {
  return osmPlaces.filter((p) => !steplessPoints.some((s) =>
    Number.isFinite(s?.lat) && Number.isFinite(s?.lng) && distM(p.lat, p.lng, s.lat, s.lng) <= 35));
}

/** Busca no Overpass (sem cache — o cache fica em location-meta.js). */
export async function fetchOsmAccessible(lat, lng) {
  const elements = await fetchOverpass(buildWheelchairQuery(lat, lng), 12_000);
  return parseOsmPlaces(elements);
}
