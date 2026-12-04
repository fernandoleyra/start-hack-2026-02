import type { Dir, EnvSegment, KerbUse, Keyframe, Layout, LayoutId, Strip, Use } from '../types';
import { STRIP_IDS } from '../types';

type S = [use: Use, dir: Dir, width: number];

function mk(id: LayoutId, name: string, tagline: string, s: S[]): Layout {
  const strips: Strip[] = STRIP_IDS.map((sid, i) => ({ id: sid, use: s[i][0], dir: s[i][1], width: s[i][2] }));
  return { id, name, tagline, strips };
}

/**
 * Right-hand traffic: westbound (-1) runs on the north half, eastbound (+1) on the south half.
 * Order: walkN, kerbN, flexN, laneN, laneS, flexS, kerbS, walkS. Widths sum to 22 m.
 */
export const LAYOUTS: Record<LayoutId, Layout> = {
  painted: mk('painted', 'Painted street', 'The 1950s answer: two lanes, parked cars, door-zone bike stripes. Never changes.', [
    ['walk', 0, 3.0],
    ['kerb', 0, 2.5],
    ['bike', -1, 1.5],
    ['drive', -1, 4.0],
    ['drive', 1, 4.0],
    ['bike', 1, 1.5],
    ['kerb', 0, 2.5],
    ['walk', 0, 3.0],
  ]),
  night: mk('night', 'Night street', 'Two narrow slow lanes, green kerbs, overnight logistics and resident parking.', [
    ['walk', 0, 4.0],
    ['kerb', 0, 2.5],
    ['green', 0, 1.6],
    ['drive', -1, 2.9],
    ['drive', 1, 2.9],
    ['green', 0, 1.6],
    ['kerb', 0, 2.5],
    ['walk', 0, 4.0],
  ]),
  'rush-in': mk('rush-in', 'Morning tide', 'Tidal: two eastbound lanes plus a bus lane and a protected cycle track.', [
    ['walk', 0, 2.7],
    ['kerb', 0, 2.0],
    ['bike', 0, 2.4],
    ['drive', -1, 3.0],
    ['drive', 1, 3.0],
    ['drive', 1, 3.0],
    ['transit', 1, 3.2],
    ['walk', 0, 2.7],
  ]),
  school: mk('school', 'School street', 'No through traffic: the carriageway is a play zone until the bell rings.', [
    ['walk', 0, 3.5],
    ['kerb', 0, 2.0],
    ['bike', 0, 2.5],
    ['play', 0, 3.0],
    ['play', 0, 3.0],
    ['play', 0, 2.5],
    ['kerb', 0, 2.0],
    ['walk', 0, 3.5],
  ]),
  logistics: mk('logistics', 'Logistics dock', 'Kerbs become bookable loading bays and bot docks. Nobody double-parks.', [
    ['walk', 0, 3.2],
    ['kerb', 0, 2.8],
    ['bike', 0, 2.0],
    ['drive', -1, 3.0],
    ['drive', 1, 3.0],
    ['bike', 0, 2.0],
    ['kerb', 0, 2.8],
    ['walk', 0, 3.2],
  ]),
  market: mk('market', 'Lunch market', 'Stalls down the middle, pedestrians first, bots and bikes at the edge.', [
    ['walk', 0, 3.5],
    ['kerb', 0, 2.0],
    ['bike', 0, 2.5],
    ['market', 0, 3.5],
    ['market', 0, 3.5],
    ['green', 0, 1.5],
    ['kerb', 0, 2.0],
    ['walk', 0, 3.5],
  ]),
  'rush-out': mk('rush-out', 'Evening tide', 'Tidal the other way: two westbound lanes, bus lane, protected cycle track.', [
    ['walk', 0, 2.7],
    ['transit', -1, 3.2],
    ['drive', -1, 3.0],
    ['drive', -1, 3.0],
    ['drive', 1, 3.0],
    ['bike', 0, 2.4],
    ['kerb', 0, 2.0],
    ['walk', 0, 2.7],
  ]),
  terrace: mk('terrace', 'Terrace evening', 'Cafe terraces spill out; two slow lanes and a cycle track remain.', [
    ['walk', 0, 3.5],
    ['kerb', 0, 2.0],
    ['terrace', 0, 3.2],
    ['drive', -1, 2.9],
    ['drive', 1, 2.9],
    ['bike', 0, 2.5],
    ['kerb', 0, 2.0],
    ['walk', 0, 3.0],
  ]),
};

/** Motor-vehicle speed limit per layout, m/s. */
export const SPEED_LIMIT: Record<LayoutId, number> = {
  painted: 8.33,
  night: 5.6,
  'rush-in': 8.33,
  school: 5.6,
  logistics: 8.33,
  market: 5.6,
  'rush-out': 8.33,
  terrace: 5.6,
};

const kf = (h: number, m: number, layoutId: LayoutId, label: string): Keyframe => ({
  minute: h * 60 + m,
  layoutId,
  source: 'default',
  label,
});

export const DEFAULT_KEYFRAMES: Keyframe[] = [
  kf(0, 0, 'night', 'Night street'),
  kf(6, 30, 'rush-in', 'Morning tide'),
  kf(8, 0, 'school', 'School street'),
  kf(8, 45, 'rush-in', 'Morning tide'),
  kf(9, 45, 'logistics', 'Logistics dock'),
  kf(12, 0, 'market', 'Lunch market'),
  kf(14, 0, 'logistics', 'Logistics dock'),
  kf(16, 30, 'rush-out', 'Evening tide'),
  kf(19, 30, 'terrace', 'Terrace evening'),
  kf(23, 0, 'night', 'Night street'),
];

export const ENV_SEGMENTS: EnvSegment[] = [
  { x0: 0, x1: 90, env: 'open', label: 'Open sky' },
  { x0: 90, x1: 165, env: 'canyon', label: 'Urban canyon' },
  { x0: 165, x1: 215, env: 'tunnel', label: 'Underpass (GNSS-denied)' },
  { x0: 215, x1: 240, env: 'open', label: 'Open sky' },
];

const KERB_PATTERNS: Record<LayoutId, KerbUse[]> = {
  painted: ['park'],
  night: ['park', 'load', 'park', 'green', 'botdock', 'park'],
  'rush-in': ['pickup', 'load', 'bikepark', 'load'],
  'rush-out': ['pickup', 'load', 'bikepark', 'load'],
  school: ['bikepark', 'green', 'closed'],
  logistics: ['load', 'load', 'botdock', 'load', 'pickup', 'botdock'],
  market: ['bikepark', 'botdock', 'terrace', 'green'],
  terrace: ['terrace', 'terrace', 'green', 'pickup', 'terrace', 'botdock'],
};

/** What kerb slot `i` on a side is for under a layout (when that side's kerb strip really is kerb). */
export function kerbUseFor(layout: LayoutId, sideIdx: 0 | 1, i: number): KerbUse {
  const p = KERB_PATTERNS[layout];
  return p[(i + sideIdx * 2) % p.length];
}

/** Share of 'park' slots that are occupied by resident cars (shown as bookedBy = -1). */
export function parkOccupied(layout: LayoutId, sideIdx: 0 | 1, i: number): boolean {
  const h = (i * 7 + sideIdx * 3) % 10;
  return layout === 'painted' ? h !== 3 : h < 6;
}

/** Base price, € per metre per minute, before the utilisation surge. */
export const KERB_BASE_PRICE: Record<KerbUse, number> = {
  load: 0.05,
  pickup: 0.07,
  botdock: 0.02,
  terrace: 0.005,
  park: 0.0008,
  bikepark: 0,
  green: 0,
  closed: 0,
};
