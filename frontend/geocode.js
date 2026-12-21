/**
 * geocode.js — Endereço/CEP → coordenadas, compartilhado por buscar.html e campanhas.js.
 *
 * POR QUE EXISTE: o Nominatim (OpenStreetMap) não entende CEP brasileiro. Uma
 * busca por "08290-550" (São Paulo) caía perto de Moscou, porque ele casava o
 * número com um código postal russo parecido. Agora:
 *   1. CEP (00000-000 ou 00000000) → ViaCEP (Correios) devolve rua, bairro e
 *      cidade → aí sim o Nominatim localiza, restrito ao Brasil.
 *   2. Texto livre → busca no Brasil E no mundo ao mesmo tempo. Fica com o
 *      Brasil, a não ser que o resultado do mundo seja uma cidade/país muito
 *      mais conhecido (importância do Nominatim bem maior). Antes, "Lisboa"
 *      virava Lisboa (BA) e "Germany" virava uma rua em Santa Maria (RS).
 *      O outro candidato volta em `alt`, para a página oferecer "Você quis
 *      dizer…?".
 *   3. Sempre devolve `label` legível para a página MOSTRAR o que achou — se
 *      cair no lugar errado, a pessoa percebe na hora.
 */

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const CEP_RE = /^\s*(\d{5})-?(\d{3})\s*$/;

export class GeocodeNotFound extends Error {
  constructor(query) {
    super(`not found: ${query}`);
    this.name = 'GeocodeNotFound';
  }
}

async function nominatimAll(params, lang, limit = 1) {
  const qs = new URLSearchParams({ format: 'json', limit: String(limit), 'accept-language': lang, ...params });
  const r = await fetch(`${NOMINATIM}?${qs}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) return [];
  const list = await r.json();
  return (Array.isArray(list) ? list : []).map((hit) => ({
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    label: hit.display_name,
    importance: Number(hit.importance) || 0,
    kind: `${hit.class || ''}:${hit.type || ''}`,
  }));
}

async function nominatim(params, lang) {
  const [hit] = await nominatimAll(params, lang, 1);
  return hit || null;
}

/** Cidade, estado, país ou região — o tipo de coisa que alguém busca ao viajar. */
export function isPlaceLevel(kind) {
  return /^(place:(city|town|village|country|state|region|province|county|municipality|island|suburb)|boundary:administrative)$/.test(kind || '');
}

/**
 * Escolhe entre o melhor resultado do Brasil e o do mundo.
 * Mundo ganha só quando é um lugar "de viagem" (cidade/país) e bem mais
 * conhecido que o achado no Brasil — o público principal continua brasileiro.
 */
export function pickBest(br, world) {
  if (!br) return { best: world || null, alt: null };
  if (!world) return { best: br, alt: null };
  const same = Math.abs(br.lat - world.lat) < 0.01 && Math.abs(br.lng - world.lng) < 0.01;
  if (same) return { best: br, alt: null };
  if (isPlaceLevel(world.kind) && world.importance >= br.importance + 0.25) {
    return { best: world, alt: br };
  }
  return { best: br, alt: isPlaceLevel(world.kind) && world.importance >= 0.5 ? world : null };
}

async function fromCep(digits, lang) {
  const r = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
  const d = r.ok ? await r.json() : null;
  if (!d || d.erro) throw new GeocodeNotFound(digits);

  const city = d.localidade, uf = d.uf;
  const label = [d.logradouro, d.bairro, `${city} - ${uf}`].filter(Boolean).join(', ');
  const tries = [
    d.logradouro && { street: d.logradouro, city, state: uf, country: 'Brasil', countrycodes: 'br' },
    d.bairro && { q: `${d.bairro}, ${city} - ${uf}, Brasil`, countrycodes: 'br' },
    { q: `${city} - ${uf}, Brasil`, countrycodes: 'br' },
  ].filter(Boolean);
  for (const params of tries) {
    const hit = await nominatim(params, lang);
    // Mantém o endereço dos Correios como rótulo: é o que a pessoa reconhece.
    if (hit) return { ...hit, label: `${label} (CEP ${d.cep})` };
  }
  throw new GeocodeNotFound(digits);
}

/**
 * @param {string} query  endereço, bairro, cidade ou CEP
 * @param {string} lang   'pt' | 'en' | 'es'
 * @returns {Promise<{lat:number, lng:number, label:string}>}
 */
export async function geocode(query, lang = 'pt') {
  const q = String(query || '').trim();
  if (!q) throw new GeocodeNotFound(q);
  const acceptLang = lang === 'pt' ? 'pt-BR' : lang;

  const cep = q.match(CEP_RE);
  if (cep) return fromCep(cep[1] + cep[2], acceptLang);

  // Brasil e mundo em paralelo; ver pickBest() para a regra de escolha.
  const [brList, worldList] = await Promise.all([
    lang === 'pt' ? nominatimAll({ q, countrycodes: 'br' }, acceptLang, 1) : Promise.resolve([]),
    nominatimAll({ q }, acceptLang, 1),
  ]);
  const { best, alt } = pickBest(brList[0] || null, worldList[0] || null);
  if (best) return { lat: best.lat, lng: best.lng, label: best.label, alt: alt ? { lat: alt.lat, lng: alt.lng, label: alt.label } : null };
  throw new GeocodeNotFound(q);
}
