import type { CostBreakdown, CostGroup, LatLng } from '../types';

const DASH = '–';

export function isNum(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

function grouped(n: number, decimals: number): string {
  const fixed = Math.abs(n).toFixed(decimals);
  const [int, frac] = fixed.split('.');
  const withSep = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const sign = n < 0 && Number(fixed) !== 0 ? '−' : '';
  return sign + withSep + (frac ? '.' + frac : '');
}

/** CHF per pallet: always 2 decimals. */
export function chf2(n: unknown): string {
  return isNum(n) ? grouped(n, 2) : DASH;
}

/** CHF totals: 0 decimals. */
export function chf0(n: unknown): string {
  return isNum(n) ? grouped(n, 0) : DASH;
}

export function num(n: unknown, decimals = 0): string {
  return isNum(n) ? grouped(n, decimals) : DASH;
}

export function pct(n: unknown, decimals = 0): string {
  return isNum(n) ? grouped(n, decimals) + ' %' : DASH;
}

/** minutes after midnight -> HH:MM */
export function hhmm(min: unknown): string {
  if (!isNum(min)) return DASH;
  const m = Math.round(min);
  const wrapped = ((m % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

export function parseHhmm(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function plural(n: number, one: string, many = one + 's'): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

/** Tour colours: one per vehicle. Deliberately avoids the semantic green (hub) and orange (truck). */
export const TOUR_COLORS = ['#257de0', '#d6408a', '#6a4ce2', '#b8860b', '#0891b2'];

export function tourColor(vehicleIndex: number): string {
  return TOUR_COLORS[((vehicleIndex % TOUR_COLORS.length) + TOUR_COLORS.length) % TOUR_COLORS.length];
}

export const COST_GROUPS: CostGroup[] = ['Rural hub', 'Main haul', 'City hub', 'Last mile', 'Truck', 'Fees', 'Overhead'];

export const GROUP_COLORS: Record<CostGroup, string> = {
  'Rural hub': '#6a4ce2',
  'Main haul': '#c98a00',
  'City hub': '#257de0',
  'Last mile': '#d6408a',
  Truck: '#c2410c',
  Fees: '#0891b2',
  Overhead: '#8a9085',
};

export function groupColor(g: string): string {
  return (GROUP_COLORS as Record<string, string>)[g] ?? '#8a9085';
}

/** CHF per pallet by cost group, in canonical group order, zero groups dropped. */
export function perPalletByGroup(cost: CostBreakdown): { group: string; chf: number }[] {
  const pallets = cost.pallets > 0 ? cost.pallets : 0;
  const sums = new Map<string, number>();
  for (const l of cost.lines) {
    if (!isNum(l.chf)) continue;
    sums.set(l.group, (sums.get(l.group) ?? 0) + l.chf);
  }
  const order = [...COST_GROUPS, ...[...sums.keys()].filter((g) => !COST_GROUPS.includes(g as CostGroup))];
  return order
    .filter((g) => sums.has(g))
    .map((g) => ({ group: g as string, chf: pallets ? (sums.get(g) ?? 0) / pallets : 0 }))
    .filter((s) => Math.abs(s.chf) > 1e-9);
}

export function distKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** "nice" upper bound for an axis */
export function niceMax(v: number): number {
  if (!isNum(v) || v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nf * exp;
}
