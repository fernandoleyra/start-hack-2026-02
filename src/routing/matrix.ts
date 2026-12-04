import type { DistanceMatrix, LatLng } from '../types';

const EARTH_RADIUS_KM = 6371.0088;
const ORS_BASE = 'https://api.openrouteservice.org/v2';
/** used only when ORS cannot route a pair (returns null) */
const ORS_FALLBACK_CIRCUITY = 1.3;
const ORS_FALLBACK_KMH = 30;

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/** Great-circle distance in km. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Offline fallback: straight-line distance x circuity factor. Index 0 = depot. */
export function buildHaversineMatrix(nodes: LatLng[], circuity: number): DistanceMatrix {
  const n = nodes.length;
  const km: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = haversineKm(nodes[i], nodes[j]) * circuity;
      km[i][j] = d;
      km[j][i] = d;
    }
  }
  return { km, source: 'haversine' };
}

async function orsPost(path: string, apiKey: string, body: unknown): Promise<unknown> {
  const res = await fetch(`${ORS_BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json, application/geo+json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      // ignore unreadable body
    }
    throw new Error(`OpenRouteService ${path} failed: HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
  }
  return res.json();
}

const toOrs = (p: LatLng): [number, number] => [p.lng, p.lat];

/** OpenRouteService v2 matrix (driving-car). Returns road km and free-flow car minutes. */
export async function fetchOrsMatrix(nodes: LatLng[], apiKey: string): Promise<DistanceMatrix> {
  const data = (await orsPost('/matrix/driving-car', apiKey, {
    locations: nodes.map(toOrs),
    metrics: ['distance', 'duration'],
    units: 'km',
  })) as { distances?: (number | null)[][]; durations?: (number | null)[][] };

  const n = nodes.length;
  if (!Array.isArray(data.distances) || data.distances.length !== n) {
    throw new Error('OpenRouteService matrix response has no usable "distances" table');
  }
  const km: number[][] = [];
  const carMin: number[][] = [];
  for (let i = 0; i < n; i++) {
    km.push([]);
    carMin.push([]);
    for (let j = 0; j < n; j++) {
      const d = data.distances[i]?.[j];
      const t = data.durations?.[i]?.[j];
      const dist = i === j ? 0 : typeof d === 'number' ? d : haversineKm(nodes[i], nodes[j]) * ORS_FALLBACK_CIRCUITY;
      km[i].push(dist);
      carMin[i].push(i === j ? 0 : typeof t === 'number' ? t / 60 : (dist / ORS_FALLBACK_KMH) * 60);
    }
  }
  return { km, carMin, source: 'ors' };
}

/** OpenRouteService directions (driving-car, GeoJSON): road-following polyline through `points`. */
export async function fetchOrsRouteGeometry(points: LatLng[], apiKey: string): Promise<LatLng[]> {
  if (points.length < 2) return points.slice();
  const data = (await orsPost('/directions/driving-car/geojson', apiKey, {
    coordinates: points.map(toOrs),
  })) as { features?: { geometry?: { coordinates?: number[][] } }[] };
  const coords = data.features?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length === 0) {
    throw new Error('OpenRouteService directions response has no route geometry');
  }
  return coords.map(([lng, lat]) => ({ lat, lng }));
}
