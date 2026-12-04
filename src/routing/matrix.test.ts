import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCENARIOS } from '../data/scenarios';
import { buildHaversineMatrix, fetchOrsMatrix, fetchOrsRouteGeometry, haversineKm } from './matrix';

const ZURICH_HB = { lat: 47.3779, lng: 8.5403 };
const BERN = { lat: 46.949, lng: 7.4391 };

afterEach(() => vi.unstubAllGlobals());

describe('haversine', () => {
  it('Zurich HB <-> Bern is about 95 km', () => {
    const d = haversineKm(ZURICH_HB, BERN);
    expect(d).toBeGreaterThan(92);
    expect(d).toBeLessThan(98);
    expect(haversineKm(BERN, ZURICH_HB)).toBeCloseTo(d, 9);
    expect(haversineKm(BERN, BERN)).toBe(0);
  });

  it('builds a symmetric matrix scaled by circuity', () => {
    const nodes = [ZURICH_HB, BERN, { lat: 47.05, lng: 8.31 }];
    const m = buildHaversineMatrix(nodes, 1.3);
    expect(m.source).toBe('haversine');
    expect(m.km).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      expect(m.km[i][i]).toBe(0);
      for (let j = 0; j < 3; j++) expect(m.km[i][j]).toBeCloseTo(m.km[j][i], 9);
    }
    expect(m.km[0][1]).toBeCloseTo(haversineKm(ZURICH_HB, BERN) * 1.3, 9);
  });
});

describe('OpenRouteService client', () => {
  it('requests [lng,lat] and converts seconds to minutes', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({ distances: [[0, 120], [118, 0]], durations: [[0, 5400], [5300, 0]] }),
      text: async () => '',
    }));
    vi.stubGlobal('fetch', fetchMock);
    const m = await fetchOrsMatrix([ZURICH_HB, BERN], 'KEY');
    expect(m.source).toBe('ors');
    expect(m.km[0][1]).toBe(120);
    expect(m.carMin?.[0][1]).toBe(90);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/v2/matrix/driving-car');
    const body = JSON.parse(init.body as string);
    expect(body.locations[0]).toEqual([ZURICH_HB.lng, ZURICH_HB.lat]);
    expect(body.metrics).toEqual(['distance', 'duration']);
    expect((init.headers as Record<string, string>).Authorization).toBe('KEY');
  });

  it('throws a clear error on non-200', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}), text: async () => 'forbidden' })),
    );
    await expect(fetchOrsMatrix([ZURICH_HB, BERN], 'bad')).rejects.toThrow(/403/);
    await expect(fetchOrsRouteGeometry([ZURICH_HB, BERN], 'bad')).rejects.toThrow(/OpenRouteService/);
  });

  it('returns route geometry as LatLng', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ features: [{ geometry: { coordinates: [[8.54, 47.37], [7.44, 46.95]] } }] }),
        text: async () => '',
      })),
    );
    const line = await fetchOrsRouteGeometry([ZURICH_HB, BERN], 'KEY');
    expect(line).toEqual([
      { lat: 47.37, lng: 8.54 },
      { lat: 46.95, lng: 7.44 },
    ]);
  });
});

describe('scenario data', () => {
  const zurich = SCENARIOS[0];
  const BBOX = { minLat: 47.32, maxLat: 47.435, minLng: 8.448, maxLng: 8.625 };

  it('first scenario is zurich with two shippers', () => {
    expect(zurich.id).toBe('zurich');
    expect(zurich.shippers.map((s) => s.id)).toEqual(['bakery', 'produce']);
    expect(new Set(zurich.shippers.map((s) => s.color)).size).toBe(2);
    expect(new Set(zurich.stops.map((s) => s.id)).size).toBe(zurich.stops.length);
  });

  it('10 bakery stops totalling 20 pallets, deadline 07:00', () => {
    const bakery = zurich.stops.filter((s) => (s.demand.bakery ?? 0) > 0);
    expect(bakery).toHaveLength(10);
    expect(bakery.reduce((sum, s) => sum + s.demand.bakery, 0)).toBe(20);
    for (const s of zurich.stops) expect(s.deadlineMin).toBe(420);
  });

  it('produce: 6 shared shops + 4 extra stops, 14-16 pallets', () => {
    const produce = zurich.stops.filter((s) => (s.demand.produce ?? 0) > 0);
    expect(produce.filter((s) => s.demand.bakery).length).toBe(6);
    expect(produce.filter((s) => !s.demand.bakery).length).toBe(4);
    const total = produce.reduce((sum, s) => sum + s.demand.produce, 0);
    expect(total).toBeGreaterThanOrEqual(14);
    expect(total).toBeLessThanOrEqual(16);
  });

  it('all stops and the city hub are inside a Zurich bounding box', () => {
    for (const p of [zurich.cityHub.pos, ...zurich.stops.map((s) => s.pos)]) {
      expect(p.lat).toBeGreaterThan(BBOX.minLat);
      expect(p.lat).toBeLessThan(BBOX.maxLat);
      expect(p.lng).toBeGreaterThan(BBOX.minLng);
      expect(p.lng).toBeLessThan(BBOX.maxLng);
    }
  });

  it('mainHaulKm is consistent with the coordinates', () => {
    const ref = haversineKm(zurich.origin.pos, zurich.cityHub.pos) * 1.2;
    expect(zurich.mainHaulKm).toBeGreaterThan(ref * 0.75);
    expect(zurich.mainHaulKm).toBeLessThan(ref * 1.25);
  });
});
