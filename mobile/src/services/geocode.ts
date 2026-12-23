/**
 * Cidade/endereço → coordenadas no app (mesma regra do site, frontend/geocode.js).
 *
 * Busca no Brasil E no mundo ao mesmo tempo e escolhe:
 *   - "Paris", "Lisboa", "Berlin" → a cidade do exterior (bem mais conhecida);
 *   - "Rua Augusta", "Toledo" → continua no Brasil (público principal);
 *   - o outro candidato volta em `alt`, para a tela oferecer "Procurava outro lugar?".
 * Usa o Nominatim (OpenStreetMap), com identificação, como pede a política dele.
 */

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';

export interface GeoHit {
  lat: number;
  lng: number;
  label: string;
  importance: number;
  kind: string;
}

async function nominatimAll(params: Record<string, string>, lang: string): Promise<GeoHit[]> {
  const qs = new URLSearchParams({ format: 'json', limit: '1', 'accept-language': lang, ...params });
  try {
    const r = await fetch(`${NOMINATIM}?${qs}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'Stepless-App/1.6 (https://www.stepless.lat)' },
    });
    if (!r.ok) return [];
    const list = await r.json();
    return (Array.isArray(list) ? list : []).map((h: any) => ({
      lat: Number(h.lat),
      lng: Number(h.lon),
      label: String(h.display_name || ''),
      importance: Number(h.importance) || 0,
      kind: `${h.class || ''}:${h.type || ''}`,
    }));
  } catch {
    return [];
  }
}

export function isPlaceLevel(kind: string): boolean {
  return /^(place:(city|town|village|country|state|region|province|county|municipality|island|suburb)|boundary:administrative)$/.test(kind || '');
}

export function pickBest(br: GeoHit | null, world: GeoHit | null): { best: GeoHit | null; alt: GeoHit | null } {
  if (!br) return { best: world, alt: null };
  if (!world) return { best: br, alt: null };
  const same = Math.abs(br.lat - world.lat) < 0.01 && Math.abs(br.lng - world.lng) < 0.01;
  if (same) return { best: br, alt: null };
  if (isPlaceLevel(world.kind) && world.importance >= br.importance + 0.25) return { best: world, alt: br };
  return { best: br, alt: isPlaceLevel(world.kind) && world.importance >= 0.5 ? world : null };
}

/** Rótulo curto: "Paris, França" em vez do endereço inteiro. */
export function shortLabel(label: string): string {
  const parts = label.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 2) return parts.join(', ');
  return `${parts[0]}, ${parts[parts.length - 1]}`;
}

export async function geocodeCity(query: string, lang: string): Promise<{ best: GeoHit | null; alt: GeoHit | null }> {
  const q = query.trim();
  if (!q) return { best: null, alt: null };
  const acceptLang = lang.startsWith('en') ? 'en' : lang.startsWith('es') ? 'es' : 'pt-BR';
  const [br, world] = await Promise.all([
    nominatimAll({ q, countrycodes: 'br' }, acceptLang),
    nominatimAll({ q }, acceptLang),
  ]);
  return pickBest(br[0] || null, world[0] || null);
}
