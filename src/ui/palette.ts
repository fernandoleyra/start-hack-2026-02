import type { AgentKind, KerbUse, LayoutId, SimEventType, Use } from '../types';

export type RGB = readonly [number, number, number];

/** Each Use is a colour of light. */
export const USE_RGB: Record<Use, RGB> = {
  walk: [201, 211, 235],
  bike: [53, 224, 255],
  drive: [98, 126, 255],
  transit: [255, 77, 109],
  kerb: [255, 184, 77],
  play: [255, 225, 77],
  market: [255, 138, 61],
  terrace: [255, 111, 181],
  green: [61, 220, 132],
};

/** How strongly a strip is filled with its light (drive stays dim so traffic reads on top). */
export const USE_FILL: Record<Use, number> = {
  walk: 0.13,
  bike: 0.2,
  drive: 0.1,
  transit: 0.2,
  kerb: 0.1,
  play: 0.24,
  market: 0.24,
  terrace: 0.24,
  green: 0.22,
};

export const USE_LABEL: Record<Use, string> = {
  walk: 'Walk',
  bike: 'Cycle',
  drive: 'Drive',
  transit: 'Bus',
  kerb: 'Kerb exchange',
  play: 'Play street',
  market: 'Market',
  terrace: 'Terrace',
  green: 'Green',
};

export const USE_ORDER: Use[] = ['drive', 'transit', 'kerb', 'bike', 'walk', 'play', 'market', 'terrace', 'green'];

export const KERB_RGB: Record<KerbUse, RGB> = {
  load: [255, 184, 77],
  pickup: [255, 236, 150],
  park: [122, 140, 180],
  botdock: [179, 136, 255],
  bikepark: [53, 224, 255],
  terrace: [255, 111, 181],
  green: [61, 220, 132],
  closed: [70, 76, 92],
};

export const KERB_LABEL: Record<KerbUse, string> = {
  load: 'Loading',
  pickup: 'Pick-up',
  park: 'Parking',
  botdock: 'Bot dock',
  bikepark: 'Bike park',
  terrace: 'Terrace',
  green: 'Parklet',
  closed: 'Closed',
};

export const LAYOUT_RGB: Record<LayoutId, RGB> = {
  painted: [150, 154, 166],
  night: [72, 88, 160],
  'rush-in': [98, 126, 255],
  school: [255, 225, 77],
  logistics: [255, 184, 77],
  market: [255, 138, 61],
  'rush-out': [150, 110, 255],
  terrace: [255, 111, 181],
};

export const AGENT_RGB: Record<AgentKind, RGB> = {
  car: [222, 230, 255],
  van: [255, 200, 120],
  bus: [255, 96, 124],
  bike: [90, 232, 255],
  ped: [246, 240, 226],
  bot: [190, 150, 255],
  ambulance: [255, 255, 255],
};

export const EVENT_RGB: Record<SimEventType, RGB> = {
  layout: [98, 126, 255],
  booking: [255, 184, 77],
  incursion: [255, 70, 80],
  doublepark: [255, 120, 60],
  corridor: [80, 255, 170],
  fallback: [255, 70, 80],
  policy: [255, 111, 181],
};

export const rgba = (c: RGB, a: number): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a.toFixed(3)})`;
export const css = (c: RGB): string => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;

export const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Pull a colour towards its own grey — used when the street is frozen to paint. */
export const desat = (c: RGB, t: number): RGB => {
  const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
  const g = l * 0.62;
  return mix(c, [g, g, g * 1.05], t);
};

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

export function fmtClock(minute: number): string {
  const m = ((Math.floor(minute) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h < 10 ? '0' : ''}${h}:${mm < 10 ? '0' : ''}${mm}`;
}

export function fmtDistance(metres: number): string {
  if (metres < 0.995) return `${Math.round(metres * 100)} cm`;
  return `${metres < 10 ? metres.toFixed(1) : Math.round(metres)} m`;
}
