/**
 * Pure calculations for the Business case and Pilot tabs.
 * Everything here is deterministic and guarded against zero / non-finite input,
 * so the UI never has to render NaN or Infinity.
 */
import type { CostBreakdown, CostGroup, LatLng, Stop } from '../types';

/** Nameplate capacity of the funicular line quoted by the company: one container every 2 s. */
export const LINE_CONTAINERS_PER_HOUR = 1800;

export function fin(n: unknown, fallback = 0): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

export function safeDiv(a: number, b: number, fallback = 0): number {
  const r = fin(a) / fin(b);
  return Number.isFinite(r) ? r : fallback;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, fin(n, lo)));
}

// ---------------------------------------------------------------- formatting

const DASH = '–';

export function fmtNum(n: number | null | undefined, digits = 0): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return DASH;
  const v = Math.abs(n) < 0.5 * Math.pow(10, -digits) ? 0 : n;
  return v
    .toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .replace(/,/g, "'");
}

export function fmtChf(n: number | null | undefined, digits = 2): string {
  const s = fmtNum(n, digits);
  return s === DASH ? s : `CHF ${s}`;
}

/** Large CHF amounts: 12'400 -> "CHF 12k", 3'400'000 -> "CHF 3.4m". */
export function fmtChfShort(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return DASH;
  const a = Math.abs(n);
  if (a >= 1e6) return `CHF ${fmtNum(n / 1e6, a >= 1e7 ? 0 : 1)}m`;
  if (a >= 1e4) return `CHF ${fmtNum(n / 1e3, 0)}k`;
  return `CHF ${fmtNum(n, 0)}`;
}

export function fmtPct(n: number | null | undefined, digits = 0): string {
  const s = fmtNum(n, digits);
  return s === DASH ? s : `${s}%`;
}

export function fmtSigned(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return DASH;
  const s = fmtNum(Math.abs(n), digits);
  return `${n < 0 && s !== fmtNum(0, digits) ? '−' : '+'}${s}`;
}

/** minutes after midnight -> "06:45" */
export function fmtClock(min: number | null | undefined): string {
  if (typeof min !== 'number' || !Number.isFinite(min)) return DASH;
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- cost structure

/** CHF per pallet by cost group, from a live breakdown. */
export function groupPerPallet(cost: CostBreakdown | undefined): Partial<Record<CostGroup, number>> {
  const out: Partial<Record<CostGroup, number>> = {};
  if (!cost) return out;
  for (const l of cost.lines ?? []) {
    out[l.group] = (out[l.group] ?? 0) + safeDiv(l.chf, cost.pallets);
  }
  return out;
}

// ---------------------------------------------------------------- price corridor

export interface Corridor {
  /** hub chain cost per pallet: below this the operator loses money */
  floor: number;
  /** truck benchmark per pallet: above this a price-only customer stays with the truck */
  ceiling: number;
  /** ceiling - floor; negative when the hub chain is more expensive */
  room: number;
  roomPct: number;
  positive: boolean;
  /** premium over the truck price needed to cover cost, in % (0 when positive) */
  breakEvenPremiumPct: number;
}

export function corridor(hubPerPallet: number, truckPerPallet: number): Corridor {
  const floor = Math.max(0, fin(hubPerPallet));
  const ceiling = Math.max(0, fin(truckPerPallet));
  const room = ceiling - floor;
  return {
    floor,
    ceiling,
    room,
    roomPct: safeDiv(room, ceiling) * 100,
    positive: room > 0.005,
    breakEvenPremiumPct: room >= 0 ? 0 : safeDiv(-room, ceiling) * 100,
  };
}

/** Price that leaves `operatorShare` (0..1) of the saving with the operator. Only meaningful if room > 0. */
export function priceFromSplit(c: Corridor, operatorShare: number): number {
  return c.floor + Math.max(0, c.room) * clamp(operatorShare, 0, 1);
}

/** Price at a premium (in %) over the truck benchmark, plus an optional absolute add-on. */
export function priceAtPremium(truckPerPallet: number, premiumPct: number, extraChf = 0): number {
  return Math.max(0, fin(truckPerPallet) * (1 + fin(premiumPct) / 100) + fin(extraChf));
}

/** Monetary value of the CO2 avoided per pallet at a given carbon price (CHF per tonne). */
export function co2ValuePerPallet(truckKg: number, hubKg: number, chfPerTonne: number): number {
  return (Math.max(0, fin(truckKg) - fin(hubKg)) * Math.max(0, fin(chfPerTonne))) / 1000;
}

// ---------------------------------------------------------------- earnings

export interface Earnings {
  palletsPerDay: number;
  revenuePerDay: number;
  contributionPerDay: number;
  revenuePerYear: number;
  contributionPerYear: number;
}

export function earnings(palletsPerDay: number, daysPerYear: number, price: number, costPerPallet: number): Earnings {
  const p = Math.max(0, fin(palletsPerDay));
  const d = Math.max(0, fin(daysPerYear));
  const revenuePerDay = p * fin(price);
  const contributionPerDay = p * (fin(price) - fin(costPerPallet));
  return {
    palletsPerDay: p,
    revenuePerDay,
    contributionPerDay,
    revenuePerYear: revenuePerDay * d,
    contributionPerYear: contributionPerDay * d,
  };
}

/** Years to pay back capex from annual contribution; null if it never pays back. */
export function paybackYears(capexChf: number, contributionPerYear: number): number | null {
  const c = fin(capexChf);
  const a = fin(contributionPerYear);
  if (c <= 0) return 0;
  if (a <= 0) return null;
  return c / a;
}

export interface LadderStep extends Earnings {
  utilisationPct: number;
  containersPerHour: number;
  paybackYears: number | null;
}

export function utilisationLadder(input: {
  utilisationPcts: number[];
  hoursPerDay: number;
  palletsPerContainer: number;
  daysPerYear: number;
  price: number;
  costPerPallet: number;
  capexChf: number;
}): LadderStep[] {
  return input.utilisationPcts.map((u) => {
    const containersPerHour = (LINE_CONTAINERS_PER_HOUR * Math.max(0, fin(u))) / 100;
    const palletsPerDay =
      containersPerHour * clamp(input.hoursPerDay, 0, 24) * Math.max(0, fin(input.palletsPerContainer));
    const e = earnings(palletsPerDay, input.daysPerYear, input.price, input.costPerPallet);
    return {
      ...e,
      utilisationPct: u,
      containersPerHour,
      paybackYears: paybackYears(input.capexChf, e.contributionPerYear),
    };
  });
}

/** Annual city-hub rent per pallet at a given throughput. */
export function rentPerPallet(rentPerM2Year: number, areaM2: number, palletsPerDay: number, daysPerYear: number): number {
  return safeDiv(fin(rentPerM2Year) * fin(areaM2), fin(palletsPerDay) * fin(daysPerYear));
}

// ---------------------------------------------------------------- geography

export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return fin(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

export interface ServiceArea {
  stopCount: number;
  centroid: LatLng | null;
  /** largest straight-line distance from the centroid to a stop */
  radiusKm: number;
  /** straight-line distance city hub -> centroid */
  hubToCentreKm: number;
  /** compass direction of the service area seen from the hub */
  bearing: string;
  /** e.g. [{kind:'bakery', count:4}] sorted by count */
  kinds: { kind: string; count: number }[];
  /** 4-digit Swiss postcodes found in stop addresses */
  postcodes: string[];
}

export function serviceArea(stops: Stop[], hub: LatLng | undefined): ServiceArea {
  const list = (stops ?? []).filter((s) => s && s.pos && Number.isFinite(s.pos.lat) && Number.isFinite(s.pos.lng));
  const kindsMap = new Map<string, number>();
  const postcodes = new Set<string>();
  for (const s of list) {
    const k = (s.kind || 'shop').toLowerCase();
    kindsMap.set(k, (kindsMap.get(k) ?? 0) + 1);
    const m = s.address?.match(/\b([1-9]\d{3})\b(?=\s+[A-Za-zÄÖÜäöü])/);
    if (m) postcodes.add(m[1]);
  }
  const kinds = [...kindsMap.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count);
  if (list.length === 0) {
    return { stopCount: 0, centroid: null, radiusKm: 0, hubToCentreKm: 0, bearing: '', kinds, postcodes: [] };
  }
  const centroid = {
    lat: list.reduce((s, x) => s + x.pos.lat, 0) / list.length,
    lng: list.reduce((s, x) => s + x.pos.lng, 0) / list.length,
  };
  const radiusKm = Math.max(...list.map((s) => haversineKm(centroid, s.pos)));
  let hubToCentreKm = 0;
  let bearing = '';
  if (hub && Number.isFinite(hub.lat) && Number.isFinite(hub.lng)) {
    hubToCentreKm = haversineKm(hub, centroid);
    const dy = centroid.lat - hub.lat;
    const dx = (centroid.lng - hub.lng) * Math.cos((hub.lat * Math.PI) / 180);
    const names = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];
    const idx = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
    bearing = names[idx];
  }
  return { stopCount: list.length, centroid, radiusKm, hubToCentreKm, bearing, kinds, postcodes: [...postcodes].sort() };
}
