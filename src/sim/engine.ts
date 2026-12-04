import type {
  Agent,
  AgentKind,
  DaySummary,
  Env,
  KerbSlot,
  KerbUse,
  Keyframe,
  LayoutId,
  LiveStrip,
  Metrics,
  Positioning,
  Sim,
  SimEventType,
  SimOptions,
  SimState,
  StreetMode,
  Use,
} from '../types';
import { LIQUID_SIGMA_LIMIT, STREET, STRIP_IDS } from '../types';
import { DEFAULT_KEYFRAMES, ENV_SEGMENTS, KERB_BASE_PRICE, LAYOUTS, SPEED_LIMIT, kerbUseFor, parkOccupied } from './layouts';

// ───────────────────────── tunables ─────────────────────────

const LEN = STREET.length;
const WID = STREET.width;
const MORPH_MIN = 6; // scheduled morph duration, simulated minutes
const FREEZE_MIN = 1.5; // morph duration when switching liquid <-> painted
const FALLBACK_DELAY_S = 20; // sustained degradation before the street freezes (so the breakage is visible)
const RECOVER_DELAY_S = 5;
const NOMINAL_TUNNEL_S = 20;
const SIGMA_CAP = 15;
const OU_TAU = 6; // s, correlation time of the position error
/**
 * On a settled painted street humans can see the paint, so only a fraction of the position error
 * reaches the steering (set to 1 to make painted traffic steer purely by estimate too).
 */
export const PAINT_STEER_DAMPING = 0.15;
const PAINT_STEER_CLAMP = 0.4;
const SLOT_LEN = 6;
const SLOTS_PER_SIDE = LEN / SLOT_LEN;
const MAX_AGENTS = 140;
const MAX_PEDS = 55;
const MAX_BIKES = 24;
const MAX_BOTS = 6;
const MAX_VANS_LIQUID = 22;
const BACKLOG_CAP = 36;
const VAN_PENDING_CAP = 60;
const PASS_HEADWAY_S = 9; // one vehicle squeezes past a double-parked van every N seconds
const AMB_SPEED = 14;
const CORRIDOR_AHEAD = 60;
const CORRIDOR_HALF = 1.75;
const HEADWAY_T = 1.4;
const MIN_GAP = 2;
const PAINTED_PARK_EUR_PER_SLOT_HOUR = 0.04;

interface KindSpec {
  length: number;
  width: number;
  v: number;
  people: number;
  lat: number;
}
const KIND: Record<AgentKind, KindSpec> = {
  car: { length: 4.4, width: 1.8, v: 8.33, people: 1.3, lat: 1.3 },
  van: { length: 5.6, width: 2.0, v: 8.0, people: 1, lat: 1.3 },
  bus: { length: 12, width: 2.55, v: 7.6, people: 30, lat: 1.0 },
  bike: { length: 1.8, width: 0.6, v: 5.2, people: 1, lat: 1.5 },
  ped: { length: 0.5, width: 0.5, v: 1.3, people: 1, lat: 1.2 },
  bot: { length: 0.9, width: 0.6, v: 1.8, people: 0, lat: 0.8 },
  ambulance: { length: 6, width: 2.1, v: AMB_SPEED, people: 0, lat: 2 },
};
const MOTOR: Record<AgentKind, boolean> = { car: true, van: true, bus: true, bike: false, ped: false, bot: false, ambulance: true };
const LANE_KEEPER: Record<AgentKind, boolean> = { car: true, van: true, bus: true, bike: true, ped: false, bot: true, ambulance: false };
const PEOPLE_USES: Use[] = ['walk', 'bike', 'play', 'market', 'terrace', 'green'];
const ALL_USES: Use[] = ['walk', 'bike', 'drive', 'transit', 'kerb', 'play', 'market', 'terrace', 'green'];

/** Internal agent: the public Agent plus engine bookkeeping. */
interface A extends Agent {
  dir: 1 | -1;
  /** progress along direction of travel, m (x = dir>0 ? s : LEN - s) */
  s: number;
  strip: number; // index into strips, -1 = none
  frac: number; // lateral position within the strip, 0..1
  lane: boolean; // takes part in car-following
  vmax: number;
  zx: number;
  zy: number;
  tunnelSec: number;
  tReq: number;
  freeTime: number;
  /** 0 cruise, 1 pulling into kerb, 2 dwelling, 3 waiting to merge, 4 done, 5 double-parked */
  phase: number;
  stopS: number; // -1 = none
  dwell: number;
  slot: number; // kerb slot index or -1
  side: 0 | 1; // kerb side for vans/bots (0 N, 1 S)
  timer: number;
  tPark: number;
  wait: number;
  passRef: A | null;
  lastPass: number;
  yieldOff: number;
  legacy: boolean;
  grace: number;
  incCool: number;
  dead: boolean;
}

// ───────────────────────── helpers ─────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const gauss = (h: number, mu: number, sd: number) => Math.exp(-0.5 * ((h - mu) / sd) * ((h - mu) / sd));
const smooth = (t: number) => t * t * (3 - 2 * t);
const pad2 = (n: number) => (n < 10 ? '0' + n : '' + n);

function envAt(x: number): Env {
  if (x < 90) return 'open';
  if (x < 165) return 'canyon';
  if (x < 215) return 'tunnel';
  return 'open';
}

export function effectiveSigma(p: Positioning, env: Env, secondsInTunnel: number): number {
  if (p.seamless || env === 'open') return p.sigma;
  if (env === 'canyon') return Math.min(SIGMA_CAP, p.sigma * 6);
  return Math.min(SIGMA_CAP, p.sigma + 0.4 * Math.max(0, secondsInTunnel));
}

function worstSigma(p: Positioning): number {
  return Math.max(effectiveSigma(p, 'open', 0), effectiveSigma(p, 'canyon', 0), effectiveSigma(p, 'tunnel', NOMINAL_TUNNEL_S));
}

function fmtSigma(s: number): string {
  return s < 0.995 ? `${Math.round(s * 100)} cm` : `${s.toFixed(1)} m`;
}

const isRestore = (k: Keyframe) => /^back to\b/i.test(k.label ?? '');

/**
 * Effective schedule = defaults + conductor keyframes (passed through unchanged).
 * A conductor keyframe that is not a restore ("Back to …") opens a window that lasts until the next
 * conductor keyframe, wrapping past midnight; a lone start is an all-day policy. Default keyframes
 * inside a window (or on the same minute as a conductor keyframe) are suppressed.
 */
export function mergeKeyframes(conductor: Keyframe[]): Keyframe[] {
  const c = conductor.map((k) => ({ ...k })).sort((a, b) => a.minute - b.minute);
  const inWindow = (m: number): boolean => {
    for (let i = 0; i < c.length; i++) {
      if (Math.abs(c[i].minute - m) < 0.5) return true;
      if (isRestore(c[i])) continue;
      const from = c[i].minute;
      const to = c[(i + 1) % c.length].minute;
      if (c.length === 1) return true; // all day
      if (from < to ? m > from && m < to : m > from || m < to) return true;
    }
    return false;
  };
  const d = DEFAULT_KEYFRAMES.filter((k) => !inWindow(k.minute)).map((k) => ({ ...k }));
  return [...d, ...c].sort((a, b) => a.minute - b.minute);
}

function emptyMetrics(): Metrics {
  const areaByUse = {} as Record<Use, number>;
  for (const u of ALL_USES) areaByUse[u] = 0;
  return {
    peopleMoved: { car: 0, bus: 0, bike: 0, walk: 0 },
    throughputPerHour: 0,
    kerbRevenue: 0,
    kerbUtilisation: 0,
    incursions: 0,
    doubleParkMinutes: 0,
    avgDelaySec: 0,
    areaByUse,
    peopleSpaceShare: 0,
    deliveries: 0,
    ambulanceTransitSec: null,
  };
}

interface Stream {
  acc: number;
  next: number;
}

export interface Engine {
  sim: Sim;
  /** day totals used by runDay */
  totals(): { delaySum: number; delayN: number; shareInt: number; timeInt: number };
}

// ───────────────────────── engine ─────────────────────────

export function createEngine(opts: SimOptions = {}, headless = false): Engine {
  const rnd = mulberry32(opts.seed ?? 7);
  const nrm = () => (rnd() + rnd() + rnd() - 1.5) * 2;

  let t = 0; // absolute simulated seconds, monotonic
  let warm = false;
  let nextId = 1;
  let conductorKfs: Keyframe[] = [];

  const strips: LiveStrip[] = STRIP_IDS.map((id) => ({ id, use: 'walk', dir: 0, width: 0, y0: 0, y1: 0, blend: 1, prevUse: 'walk' }));
  const fromW = new Array<number>(8).fill(0);
  const changed = new Array<boolean>(8).fill(false);
  let morphT = 0;
  let morphDur = MORPH_MIN;

  const kerb: KerbSlot[] = [];
  const pendingUse: (KerbUse | null)[] = [];
  for (let side = 0; side < 2; side++) {
    for (let i = 0; i < SLOTS_PER_SIDE; i++) {
      kerb.push({
        id: `${side === 0 ? 'N' : 'S'}-${pad2(i)}`,
        side: side === 0 ? 'N' : 'S',
        x0: i * SLOT_LEN,
        x1: (i + 1) * SLOT_LEN,
        use: 'closed',
        bookedBy: null,
        price: 0,
        until: null,
      });
      pendingUse.push(null);
    }
  }

  const agents: A[] = [];
  const state: SimState = {
    minuteOfDay: (((opts.startMinute ?? 7 * 60 + 30) % 1440) + 1440) % 1440,
    mode: opts.mode ?? 'liquid',
    effectiveMode: 'liquid',
    positioning: { ...(opts.positioning ?? { sigma: 0.02, seamless: true }) },
    env: ENV_SEGMENTS.map((e) => ({ ...e })),
    fromLayout: 'painted',
    toLayout: 'painted',
    morph: 1,
    strips,
    kerb,
    agents,
    corridor: { active: false, x0: 0, x1: 0, y0: 0, y1: 0 },
    keyframes: mergeKeyframes([]),
    metrics: emptyMetrics(),
    events: [],
  };
  const metrics = state.metrics;

  // fallback state machine
  let fallback = false;
  let degradeTimer = 0;
  let recoverTimer = 0;

  // demand
  const mkStream = (): Stream => ({ acc: rnd(), next: 1 });
  const streams = {
    carE: mkStream(),
    carW: mkStream(),
    busE: mkStream(),
    busW: mkStream(),
    bikeE: mkStream(),
    bikeW: mkStream(),
    ped: mkStream(),
    van: mkStream(),
    bot: mkStream(),
  };
  /** vehicles waiting just outside the segment, per direction [W, E] */
  const backlog: { kind: AgentKind; tReq: number }[][] = [[], []];
  let vanPending = 0;
  let vanRetry = 0;

  // counts
  let nPeds = 0;
  let nBikes = 0;
  let nBots = 0;
  let nVans = 0;

  // rolling metrics
  const thrT: number[] = [];
  const thrP: number[] = [];
  let thrHead = 0;
  const dlT: number[] = [];
  const dlV: number[] = [];
  let dlHead = 0;
  let delaySum = 0;
  let delayN = 0;
  let shareInt = 0;
  let timeInt = 0;
  let lastIncEvent = -1e9;
  let lastDpEvent = -1e9;
  let lastBookEvent = -1e9;
  let slowTick = 0;
  let ambulance: A | null = null;
  let ambStart = 0;

  const buckets: A[][] = [];
  for (let i = 0; i < 16; i++) buckets.push([]);
  const tail = new Array<number>(16).fill(Infinity);

  // ── events ──
  function emit(type: SimEventType, message: string, x?: number, y?: number) {
    if (warm) return;
    const ev = { minute: state.minuteOfDay, type, message, x, y };
    state.events.push(ev);
    if (state.events.length > 200) state.events.splice(0, state.events.length - 200);
  }

  // ── layout / schedule ──
  function scheduledIndex(minute: number): number {
    const k = state.keyframes;
    let idx = k.length - 1;
    for (let i = 0; i < k.length; i++) if (k[i].minute <= minute + 1e-9) idx = i;
    return idx;
  }

  function applyStrips() {
    const T = LAYOUTS[state.toLayout].strips;
    const m = state.morph >= 1 ? 1 : smooth(state.morph);
    let y = 0;
    for (let i = 0; i < 8; i++) {
      const st = strips[i];
      st.use = T[i].use;
      st.dir = T[i].dir;
      st.width = fromW[i] + (T[i].width - fromW[i]) * m;
      st.blend = state.morph;
      st.y0 = y;
      y += st.width;
      st.y1 = y;
    }
    strips[7].y1 = WID;
  }

  function snapLayout(id: LayoutId) {
    const T = LAYOUTS[id].strips;
    state.fromLayout = id;
    state.toLayout = id;
    state.morph = 1;
    morphT = morphDur = MORPH_MIN;
    for (let i = 0; i < 8; i++) {
      fromW[i] = T[i].width;
      strips[i].prevUse = T[i].use;
      changed[i] = false;
    }
    applyStrips();
  }

  function startTransition(to: LayoutId, durMin: number, elapsed: number) {
    const T = LAYOUTS[to].strips;
    for (let i = 0; i < 8; i++) {
      const st = strips[i];
      const dirFlip = st.dir !== T[i].dir && st.dir !== 0 && T[i].dir !== 0;
      changed[i] = st.use !== T[i].use || dirFlip || st.width < 0.3;
      fromW[i] = st.width;
      st.prevUse = st.use;
    }
    state.fromLayout = state.toLayout;
    state.toLayout = to;
    morphDur = durMin;
    morphT = clamp(elapsed, 0, durMin);
    state.morph = morphT / morphDur;
    applyStrips();
    relane();
    updateKerbUses();
    const lay = LAYOUTS[to];
    emit('layout', `${lay.name} — ${lay.tagline}`);
  }

  function desiredLayout(): LayoutId {
    if (state.effectiveMode === 'painted') return 'painted';
    return state.keyframes[scheduledIndex(state.minuteOfDay)].layoutId;
  }

  /** Snap the street to what the schedule says right now (used at creation and by setMinute). */
  function snapToSchedule() {
    if (state.effectiveMode === 'painted') {
      snapLayout('painted');
    } else {
      const k = state.keyframes;
      const idx = scheduledIndex(state.minuteOfDay);
      const cur = k[idx];
      const prev = k[(idx - 1 + k.length) % k.length];
      const el = (state.minuteOfDay - cur.minute + 1440) % 1440;
      if (el < MORPH_MIN && prev.layoutId !== cur.layoutId) {
        snapLayout(prev.layoutId);
        startTransition(cur.layoutId, MORPH_MIN, el);
      } else {
        snapLayout(cur.layoutId);
      }
    }
    updateKerbUses();
  }

  function evalFallback(dt: number, immediate: boolean) {
    const w = worstSigma(state.positioning);
    const degraded = w > LIQUID_SIGMA_LIMIT;
    if (state.mode !== 'liquid') {
      fallback = false;
      degradeTimer = recoverTimer = 0;
    } else if (degraded && !fallback) {
      degradeTimer += dt;
      recoverTimer = 0;
      if (immediate || degradeTimer >= FALLBACK_DELAY_S) {
        fallback = true;
        degradeTimer = 0;
        emit('fallback', `Positioning degraded to ±${fmtSigma(w)} — street frozen to paint`);
      }
    } else if (!degraded && fallback) {
      recoverTimer += dt;
      degradeTimer = 0;
      if (immediate || recoverTimer >= RECOVER_DELAY_S) {
        fallback = false;
        recoverTimer = 0;
        emit('fallback', `Positioning restored to ±${fmtSigma(w)} — street is liquid again`);
      }
    } else {
      degradeTimer = recoverTimer = 0;
    }
    state.effectiveMode = state.mode === 'painted' || fallback ? 'painted' : 'liquid';
  }

  function updateSchedule(dt: number) {
    const before = state.effectiveMode;
    evalFallback(dt, false);
    const want = desiredLayout();
    if (want !== state.toLayout) {
      startTransition(want, before !== state.effectiveMode || want === 'painted' ? FREEZE_MIN : MORPH_MIN, 0);
    } else if (before !== state.effectiveMode) {
      updateKerbUses();
    }
    if (state.morph < 1) {
      morphT += dt / 60;
      state.morph = Math.min(1, morphT / morphDur);
      applyStrips();
      if (state.morph >= 1) {
        for (let i = 0; i < 8; i++) {
          changed[i] = false;
          strips[i].prevUse = strips[i].use;
        }
        state.fromLayout = state.toLayout;
      }
    }
  }

  // ── lane suitability ──
  function pref(kind: AgentKind, dir: number, i: number): number {
    const st = strips[i];
    const u = st.use;
    switch (kind) {
      case 'car':
      case 'van':
      case 'ambulance':
        return u === 'drive' && st.dir === dir ? 1 : 0;
      case 'bus':
        return st.dir === dir ? (u === 'transit' ? 2 : u === 'drive' ? 1 : 0) : 0;
      case 'bike':
        if (u === 'bike') return st.dir === 0 || st.dir === dir ? 3 : 0;
        if (u === 'play') return 2;
        return u === 'drive' && st.dir === dir ? 1 : 0;
      case 'ped':
        return u === 'walk' || u === 'play' || u === 'market' || u === 'terrace' ? 1 : 0;
      case 'bot':
        if (u === 'bike' && st.width >= 1.9 && (st.dir === 0 || st.dir === dir)) return 2;
        return u === 'walk' ? 1 : 0;
    }
  }
  const isOpen = (i: number, need: number) => (!changed[i] || state.morph >= 0.5) && strips[i].width >= need;
  const key = (strip: number, dir: number) => strip * 2 + (dir > 0 ? 1 : 0);

  function hasLane(kind: AgentKind, dir: number): boolean {
    const need = KIND[kind].width + 0.15;
    for (let i = 0; i < 8; i++) if (pref(kind, dir, i) > 0 && LAYOUTS[state.toLayout].strips[i].width >= need) return true;
    return false;
  }

  /** Best open strip for a lane-following agent entering at s=0, or -1. */
  function findEntry(kind: AgentKind, dir: number, sidePref = -1): number {
    const need = KIND[kind].width + 0.15;
    let best = -1;
    let bp = 0;
    let bg = -Infinity;
    for (let i = 0; i < 8; i++) {
      const p = pref(kind, dir, i);
      if (p <= 0 || !isOpen(i, need)) continue;
      const g = tail[key(i, dir)];
      if (g < 3) continue;
      // vans want the lane next to their kerb
      const score = sidePref < 0 ? g : sidePref === 0 ? -i : i;
      if (p > bp || (p === bp && score > bg)) {
        best = i;
        bp = p;
        bg = score;
      }
    }
    if (best >= 0 && bp < maxPref(kind, dir, need)) {
      // a better class of lane exists but is momentarily full: buses wait for the bus lane
      if (kind === 'bus') return -1;
    }
    return best;
  }
  function maxPref(kind: AgentKind, dir: number, need: number): number {
    let m = 0;
    for (let i = 0; i < 8; i++) if (isOpen(i, need)) m = Math.max(m, pref(kind, dir, i));
    return m;
  }
  function fracFor(kind: AgentKind, dir: number, i: number): number {
    if (kind === 'ped') return 0.15 + rnd() * 0.7;
    const st = strips[i];
    if (kind === 'bot') return st.use === 'walk' ? 0.5 + dir * 0.22 : 0.5 + dir * 0.25;
    if (st.dir === 0) return 0.5 + dir * 0.25;
    return 0.5;
  }

  /** Called when a morph starts: move agents whose strip no longer suits them. */
  function relane() {
    for (const a of agents) {
      if (a.kind === 'ambulance' || a.strip < 0) continue;
      a.grace = Math.max(a.grace, t + 8);
      if (pref(a.kind, a.dir, a.strip) > 0 && LAYOUTS[state.toLayout].strips[a.strip].width >= a.width + 0.2) {
        if (a.kind !== 'ped') a.frac = fracFor(a.kind, a.dir, a.strip);
        a.legacy = false;
        continue;
      }
      let best = -1;
      let bd = Infinity;
      for (let i = 0; i < 8; i++) {
        if (pref(a.kind, a.dir, i) <= 0 || LAYOUTS[state.toLayout].strips[i].width < a.width + 0.2) continue;
        // peds only retreat to real pavements
        if (a.kind === 'ped' && strips[i].use !== 'walk') continue;
        const d = Math.abs((strips[i].y0 + strips[i].y1) / 2 - a.y);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      if (best >= 0) {
        a.strip = best;
        a.frac = fracFor(a.kind, a.dir, best);
        a.legacy = false;
        a.grace = t + 25;
        if (a.kind === 'ped' && a.phase === 2) a.dwell = 0;
      } else {
        a.legacy = true; // finishes its trip on the old alignment
      }
    }
  }

  // ── kerb ──
  function updateKerbUses() {
    const lay = state.toLayout;
    for (let k = 0; k < kerb.length; k++) {
      const side = (k < SLOTS_PER_SIDE ? 0 : 1) as 0 | 1;
      const i = k % SLOTS_PER_SIDE;
      const stripDef = LAYOUTS[lay].strips[side === 0 ? 1 : 6];
      const use: KerbUse = stripDef.use === 'kerb' && stripDef.width > 0.5 ? kerbUseFor(lay, side, i) : 'closed';
      const sl = kerb[k];
      if (sl.bookedBy !== null && sl.bookedBy >= 0) {
        pendingUse[k] = use;
        continue;
      }
      setSlotUse(k, use);
    }
    refreshKerb();
  }
  function setSlotUse(k: number, use: KerbUse) {
    const sl = kerb[k];
    const side = (k < SLOTS_PER_SIDE ? 0 : 1) as 0 | 1;
    sl.use = use;
    sl.until = null;
    sl.bookedBy = use === 'park' && parkOccupied(state.toLayout, side, k % SLOTS_PER_SIDE) ? -1 : null;
    pendingUse[k] = null;
  }
  function freeSlot(k: number) {
    if (k < 0) return;
    const sl = kerb[k];
    sl.bookedBy = null;
    sl.until = null;
    if (pendingUse[k] !== null) setSlotUse(k, pendingUse[k] as KerbUse);
  }
  const bookable = (u: KerbUse) => u === 'load' || u === 'pickup' || u === 'botdock' || u === 'park';
  function refreshKerb() {
    let tot = 0;
    let used = 0;
    for (const sl of kerb) {
      if (!bookable(sl.use)) continue;
      tot++;
      if (sl.bookedBy !== null) used++;
    }
    const util = tot > 0 ? used / tot : 0;
    metrics.kerbUtilisation = util;
    const surge = 1 + 6 * util * util;
    const painted = state.effectiveMode === 'painted';
    for (const sl of kerb) {
      sl.price = painted ? 0 : Math.round(KERB_BASE_PRICE[sl.use] * surge * 1000) / 1000;
    }
  }
  function slotPrice(k: number): number {
    return Math.max(0.01, Math.round(kerb[k].price * 100) / 100);
  }
  function pickFreeSlot(side: 0 | 1, a: KerbUse, b: KerbUse): number {
    let n = 0;
    let pick = -1;
    const base = side * SLOTS_PER_SIDE;
    for (let i = 4; i < SLOTS_PER_SIDE - 4; i++) {
      const sl = kerb[base + i];
      if (sl.bookedBy === null && pendingUse[base + i] === null && (sl.use === a || sl.use === b)) {
        n++;
        if (rnd() * n < 1) pick = base + i; // reservoir sample
      }
    }
    return pick;
  }

  // ── spawning ──
  function spawn(kind: AgentKind, dir: 1 | -1, strip: number, tReq: number): A {
    const K = KIND[kind];
    const limit = MOTOR[kind] && kind !== 'ambulance' ? SPEED_LIMIT[state.toLayout] : 99;
    const vmax = Math.min(K.v, limit) * (kind === 'ambulance' ? 1 : 0.92 + rnd() * 0.16);
    const st = strip >= 0 ? strips[strip] : null;
    const frac = strip >= 0 ? fracFor(kind, dir, strip) : 0.5;
    const y = st ? st.y0 + frac * (st.y1 - st.y0) : WID / 2;
    const s = -K.length / 2;
    const k = strip >= 0 ? key(strip, dir) : 0;
    const lane = kind !== 'ped' && kind !== 'bot';
    const tl = lane && strip >= 0 ? tail[k] : Infinity;
    const a: A = {
      id: nextId++,
      kind,
      x: dir > 0 ? s : LEN - s,
      y,
      ex: 0,
      ey: 0,
      sigma: state.positioning.sigma,
      heading: dir > 0 ? 0 : Math.PI,
      speed: lane ? Math.min(vmax, Math.max(0, (tl - MIN_GAP) / HEADWAY_T)) : vmax,
      length: K.length,
      width: K.width,
      state: 'moving',
      people: K.people,
      incursion: false,
      dir,
      s,
      strip,
      frac,
      lane,
      vmax,
      zx: nrm(),
      zy: nrm(),
      tunnelSec: 0,
      tReq,
      freeTime: LEN / vmax,
      phase: 0,
      stopS: -1,
      dwell: 0,
      slot: -1,
      side: dir > 0 ? 1 : 0,
      timer: 0,
      tPark: 0,
      wait: 0,
      passRef: null,
      lastPass: -1e9,
      yieldOff: 0,
      legacy: false,
      grace: t + 3,
      incCool: 0,
      dead: false,
    };
    a.ex = a.x + a.zx * a.sigma;
    a.ey = a.y + a.zy * a.sigma;
    if (lane && strip >= 0) tail[k] = Math.min(tail[k], s - K.length / 2);
    agents.push(a);
    if (kind === 'ped') nPeds++;
    else if (kind === 'bike') nBikes++;
    else if (kind === 'bot') nBots++;
    else if (kind === 'van') nVans++;
    return a;
  }

  function tick(st: Stream, rate: number, dt: number): number {
    let n = 0;
    st.acc += rate * dt;
    while (st.acc >= st.next) {
      st.acc -= st.next;
      st.next = clamp(-Math.log(1 - rnd()), 0.15, 3.5);
      n++;
    }
    return n;
  }

  function requestVehicle(kind: AgentKind, dir: 1 | -1) {
    if (!hasLane(kind, dir)) return; // rerouted around the segment: neither moved nor delayed
    const q = backlog[dir > 0 ? 1 : 0];
    if (q.length >= BACKLOG_CAP) return; // gives up and reroutes
    q.push({ kind, tReq: t });
  }

  function busPeople(h: number, dir: number): number {
    const peak = dir > 0 ? gauss(h, 8, 1.3) + 0.5 * gauss(h, 17.5, 1.5) : gauss(h, 17.5, 1.4) + 0.5 * gauss(h, 8, 1.3);
    const day = clamp((h - 5) / 2, 0, 1) * clamp((24 - h) / 3, 0, 1);
    return Math.round(6 + 12 * day + 22 * Math.min(1, peak));
  }

  function tryAdmitLiquidVan(): boolean {
    if (nVans >= MAX_VANS_LIQUID || agents.length >= MAX_AGENTS) return false;
    // which kerb sides can be reached right now?
    const first = rnd() < 0.5 ? 0 : 1;
    for (let q = 0; q < 2; q++) {
      const side = ((first + q) % 2) as 0 | 1;
      const dir: 1 | -1 = side === 1 ? 1 : -1;
      if (strips[side === 0 ? 1 : 6].use !== 'kerb') continue;
      const lane = findEntry('van', dir, side);
      if (lane < 0) continue;
      const k = pickFreeSlot(side, 'load', 'pickup');
      if (k < 0) continue;
      const a = spawn('van', dir, lane, t);
      const sl = kerb[k];
      const dur = 5 + Math.floor(rnd() * 10);
      const price = slotPrice(k);
      sl.bookedBy = a.id;
      sl.until = (state.minuteOfDay + dur + 1) % 1440;
      a.slot = k;
      a.side = side;
      const cx = (sl.x0 + sl.x1) / 2;
      a.stopS = dir > 0 ? cx : LEN - cx;
      a.dwell = dur * 60;
      if (!warm) metrics.kerbRevenue += price * SLOT_LEN * dur;
      if (t - lastBookEvent > 12) {
        lastBookEvent = t;
        emit('booking', `Van ${a.id} won ${sl.id} for ${dur} min at €${price.toFixed(2)}/m·min`, cx, side === 0 ? strips[1].y0 + 1 : strips[6].y0 + 1);
      }
      return true;
    }
    return false;
  }

  function spawnAll(dt: number) {
    const h = state.minuteOfDay / 60;
    const liquid = state.effectiveMode === 'liquid';
    const day = clamp((h - 5) / 2, 0, 1) * clamp((23.5 - h) / 3, 0, 1);

    // cars
    const carE = 0.02 + 0.1 * day + 0.34 * gauss(h, 7.9, 1.0) + 0.1 * gauss(h, 17.5, 1.4);
    const carW = 0.02 + 0.1 * day + 0.1 * gauss(h, 8, 1.2) + 0.34 * gauss(h, 17.4, 1.1);
    for (let n = tick(streams.carE, carE, dt); n > 0; n--) requestVehicle('car', 1);
    for (let n = tick(streams.carW, carW, dt); n > 0; n--) requestVehicle('car', -1);

    // buses: a dedicated lane lets the operator run a tighter headway
    let hasTransitE = false;
    let hasTransitW = false;
    let bikeW = 0;
    let pedW = 0;
    let docks = false;
    for (let i = 0; i < 8; i++) {
      const st = strips[i];
      if (st.use === 'transit') {
        if (st.dir > 0) hasTransitE = true;
        else hasTransitW = true;
      }
      if (st.use === 'bike') bikeW = Math.max(bikeW, st.width);
      if (st.use === 'walk' || st.use === 'play' || st.use === 'market') pedW += st.width;
      else if (st.use === 'terrace') pedW += st.width * 0.6;
    }
    const busBase = (1 / 1500) * (0.25 + 2.5 * day);
    if (tick(streams.busE, busBase * (hasTransitE ? 2.4 : 1), dt) > 0) requestVehicle('bus', 1);
    if (tick(streams.busW, busBase * (hasTransitW ? 2.4 : 1), dt) > 0) requestVehicle('bus', -1);
    streams.busE.next = streams.busW.next = 1; // regular headway

    // admit from backlog
    for (let d = 0; d < 2; d++) {
      const q = backlog[d];
      const dir: 1 | -1 = d === 1 ? 1 : -1;
      let guard = 3;
      while (q.length > 0 && guard-- > 0) {
        const r = q[0];
        if (!hasLane(r.kind, dir)) {
          q.shift();
          continue;
        }
        if (agents.length >= MAX_AGENTS) break;
        const lane = findEntry(r.kind, dir);
        if (lane < 0) break;
        const a = spawn(r.kind, dir, lane, r.tReq);
        if (r.kind === 'bus') a.people = busPeople(h, dir);
        if (r.kind === 'van') {
          a.stopS = 36 + rnd() * 168;
          a.dwell = (5 + rnd() * 5) * 60;
        }
        q.shift();
      }
    }

    // bikes: protected track attracts riders
    const bikeBase = 0.004 + 0.03 * day + 0.05 * gauss(h, 8, 1) + 0.05 * gauss(h, 17.5, 1.2);
    const bikeRate = bikeBase * (bikeW >= 2 ? 1.7 : 1);
    for (let d = 0; d < 2; d++) {
      const dir: 1 | -1 = d === 1 ? 1 : -1;
      for (let n = tick(d ? streams.bikeE : streams.bikeW, bikeRate, dt); n > 0; n--) {
        if (nBikes >= MAX_BIKES || agents.length >= MAX_AGENTS) continue;
        const lane = findEntry('bike', dir);
        if (lane < 0) continue;
        const a = spawn('bike', dir, lane, t);
        a.vmax = 4.2 + rnd() * 1.6;
        a.speed = Math.min(a.speed, a.vmax);
      }
    }

    // pedestrians: more room and more reasons to be here draw more people
    const pedBase = 0.006 + 0.05 * day + 0.07 * gauss(h, 12.7, 1.2) + 0.07 * gauss(h, 19.5, 1.6) + 0.03 * gauss(h, 8.2, 0.6);
    const pedRate = pedBase * Math.pow(Math.max(0.5, pedW / 6), 0.7);
    for (let n = tick(streams.ped, pedRate, dt); n > 0; n--) {
      if (nPeds >= MAX_PEDS || agents.length >= MAX_AGENTS) continue;
      // weighted choice among pedestrian strips
      let tot = 0;
      let pick = -1;
      for (let i = 0; i < 8; i++) {
        const st = strips[i];
        if (pref('ped', 0, i) <= 0 || !isOpen(i, 1)) continue;
        const w = st.width * (st.use === 'market' ? 1.5 : st.use === 'terrace' ? 0.6 : st.use === 'play' ? 0.8 : 1);
        tot += w;
        if (rnd() * tot < w) pick = i;
      }
      if (pick < 0) continue;
      const a = spawn('ped', rnd() < 0.5 ? 1 : -1, pick, t);
      a.vmax = 1.05 + rnd() * 0.5;
      a.speed = a.vmax;
      const u = strips[pick].use;
      if (u !== 'walk' && rnd() < 0.55) {
        a.stopS = 25 + rnd() * 190;
        a.dwell = 20 + rnd() * 110;
      }
    }

    // vans
    const vanRate = 0.001 + 0.009 * gauss(h, 10.5, 1.6) + 0.003 * gauss(h, 15, 2.2);
    for (let n = tick(streams.van, vanRate, dt); n > 0; n--) {
      if (liquid) {
        if (vanPending < VAN_PENDING_CAP) vanPending++;
      } else {
        requestVehicle('van', rnd() < 0.5 ? 1 : -1);
      }
    }
    if (!liquid) vanPending = 0;
    vanRetry -= dt;
    if (liquid && vanPending > 0 && vanRetry <= 0) {
      if (tryAdmitLiquidVan()) {
        vanPending--;
        vanRetry = 4;
      } else {
        vanRetry = 3;
      }
    }

    // delivery bots
    for (const sl of kerb) {
      if (sl.use === 'botdock') {
        docks = true;
        break;
      }
    }
    const botRate = (0.0025 + 0.011 * day) * (docks ? 1.5 : 1);
    for (let n = tick(streams.bot, botRate, dt); n > 0; n--) {
      if (nBots >= MAX_BOTS || agents.length >= MAX_AGENTS) continue;
      const dir: 1 | -1 = rnd() < 0.5 ? 1 : -1;
      let pick = -1;
      let bp = 0;
      for (let i = 0; i < 8; i++) {
        const p = pref('bot', dir, i);
        if (p > bp && isOpen(i, 1)) {
          // bots on the pavement keep to the side of their travel direction
          if (p === 1 && (dir > 0 ? i !== 7 : i !== 0)) continue;
          bp = p;
          pick = i;
        }
      }
      if (pick < 0) continue;
      const a = spawn('bot', dir, pick, t);
      a.stopS = 30 + rnd() * 180;
      a.dwell = 50 + rnd() * 70;
      if (liquid && docks) {
        const sd = (pick < 4 ? 0 : 1) as 0 | 1;
        const k = pickFreeSlot(sd, 'botdock', 'botdock');
        if (k >= 0) {
          const sl = kerb[k];
          const dur = 2 + Math.floor(rnd() * 3);
          sl.bookedBy = a.id;
          sl.until = (state.minuteOfDay + dur + 2) % 1440;
          a.slot = k;
          a.side = sd;
          const cx = (sl.x0 + sl.x1) / 2;
          a.stopS = dir > 0 ? cx : LEN - cx;
          a.dwell = dur * 60;
          if (!warm) metrics.kerbRevenue += slotPrice(k) * SLOT_LEN * dur;
        }
      }
    }
  }

  // ── movement ──
  function arriveVan(a: A) {
    a.speed = 0;
    if (a.slot >= 0) {
      a.phase = 1;
      a.lane = false;
      a.timer = 0;
      return;
    }
    // painted street: is there, by luck, a free parking bay right here?
    const base = a.side * SLOTS_PER_SIDE;
    const i0 = clamp(Math.floor(a.x / SLOT_LEN), 0, SLOTS_PER_SIDE - 1);
    for (let d = 0; d <= 1; d++) {
      const i = i0 + d * a.dir;
      if (i < 0 || i >= SLOTS_PER_SIDE) continue;
      const sl = kerb[base + i];
      if (sl.use === 'park' && sl.bookedBy === null) {
        sl.bookedBy = a.id;
        a.slot = base + i;
        const cx = (sl.x0 + sl.x1) / 2;
        a.stopS = dir2s(a.dir, cx);
        a.s = a.stopS;
        a.phase = 1;
        a.lane = false;
        a.timer = 0;
        return;
      }
    }
    a.phase = 5;
    a.lastPass = t;
    if (t - lastDpEvent > 20) {
      lastDpEvent = t;
      emit('doublepark', `Van ${a.id} double-parked at ${Math.round(a.x)} m — no free kerb, lane blocked`, a.x, a.y);
    }
  }
  const dir2s = (dir: number, x: number) => (dir > 0 ? x : LEN - x);

  function moveLanes(dt: number) {
    for (let b = 0; b < 16; b++) buckets[b].length = 0;
    for (const a of agents) if (a.lane && a.strip >= 0) buckets[key(a.strip, a.dir)].push(a);
    for (let b = 0; b < 16; b++) {
      const arr = buckets[b];
      const n = arr.length;
      if (n === 0) continue;
      // insertion sort, s descending (nearly sorted from the last step)
      for (let i = 1; i < n; i++) {
        const a = arr[i];
        let j = i - 1;
        while (j >= 0 && arr[j].s < a.s) {
          arr[j + 1] = arr[j];
          j--;
        }
        arr[j + 1] = a;
      }
      for (let i = 0; i < n; i++) {
        const a = arr[i];
        if (a.phase === 5) {
          // double-parked
          a.speed = 0;
          a.state = 'doubleparked';
          // back on a liquid street the exchange finds this van a slot: it clears the lane within seconds
          if (state.effectiveMode === 'liquid') a.dwell = Math.min(a.dwell, 8);
          a.dwell -= dt;
          if (!warm) metrics.doubleParkMinutes += dt / 60;
          if (a.dwell <= 0) {
            a.phase = 4;
            a.stopS = -1;
            a.tReq += t - a.timer;
            a.grace = t + 6;
            if (!warm) metrics.deliveries++;
          }
          continue;
        }
        // passing a double-parked van?
        const near = i > 0 ? arr[i - 1] : null;
        if (a.passRef && (a.passRef.phase !== 5 || a.passRef.dead || a.s > a.passRef.s + a.passRef.length / 2 + a.length / 2 + 1.5)) {
          a.passRef = null;
          a.grace = t + 5;
        }
        if (near && near.phase === 5 && a.passRef !== near && !a.passRef) {
          const g = near.s - near.length / 2 - a.s - a.length / 2;
          if (g < 5 && a.speed < 0.5 && a.wait > 1.5 && t - near.lastPass > PASS_HEADWAY_S) {
            a.passRef = near;
            near.lastPass = t;
          }
        }
        let lead: A | null = null;
        for (let j = i - 1; j >= 0; j--) {
          if (arr[j] !== a.passRef) {
            lead = arr[j];
            break;
          }
        }
        let vcap = a.vmax;
        if (a.passRef) vcap = Math.min(vcap, 3.2);
        if (a.yieldOff !== 0) vcap = Math.min(vcap, 3);
        const gap = lead ? lead.s - lead.length / 2 - a.s - a.length / 2 : Infinity;
        let vdes = Math.min(vcap, Math.max(0, (gap - MIN_GAP) / HEADWAY_T));
        let limit = lead ? Math.max(a.s, lead.s - lead.length / 2 - a.length / 2 - 1) : Infinity;
        const stopping = a.phase === 0 && a.stopS >= 0;
        if (stopping) {
          const d = a.stopS - a.s;
          vdes = Math.min(vdes, Math.max(0.6, Math.sqrt(3 * Math.max(0, d))));
          limit = Math.min(limit, Math.max(a.s, a.stopS));
        }
        let v = a.speed;
        v = vdes < v ? Math.max(vdes, v - 6 * dt) : Math.min(vdes, v + 2.2 * dt);
        const ns = Math.min(a.s + v * dt, limit);
        a.speed = (ns - a.s) / dt;
        a.s = ns;
        a.wait = a.speed < 0.3 ? a.wait + dt : 0;
        if (a.yieldOff !== 0) a.state = 'yielding';
        else if (stopping && a.stopS - a.s < 45) a.state = 'seeking';
        else a.state = a.speed < 0.3 && lead && gap < 5 ? 'queued' : 'moving';
        if (stopping && a.stopS - a.s < 0.4) {
          a.timer = t;
          a.tPark = t;
          arriveVan(a);
          if (a.phase === 5) a.state = 'doubleparked';
        }
      }
    }
  }

  function laneClear(a: A): boolean {
    const k = key(a.strip, a.dir);
    for (const o of agents) {
      if (o === a || !o.lane || o.strip < 0 || key(o.strip, o.dir) !== k) continue;
      if (o.s > a.s - 13 && o.s < a.s + 8) return false;
    }
    return true;
  }

  function moveFree(dt: number) {
    for (const a of agents) {
      if (a.lane && a.kind !== 'ambulance') continue;
      if (a.kind === 'ambulance') {
        if (a.lane) continue;
        a.speed = Math.min(AMB_SPEED, a.speed + 4 * dt);
        a.s += a.speed * dt;
        a.state = 'moving';
        continue;
      }
      switch (a.phase) {
        case 0:
        case 4: {
          const v = a.yieldOff !== 0 ? a.vmax * 0.5 : a.vmax;
          a.speed = v;
          a.s += v * dt;
          a.state = a.yieldOff !== 0 ? 'yielding' : 'moving';
          if (a.phase === 0 && a.stopS >= 0 && a.s >= a.stopS) {
            a.s = a.stopS;
            a.speed = 0;
            a.timer = 0;
            a.phase = a.slot >= 0 ? 1 : 2;
          }
          break;
        }
        case 1: // pulling into the kerb
          a.speed = 0;
          a.state = 'seeking';
          a.timer += dt;
          if (a.timer > 1.2 && (Math.abs(a.y - kerbY(a.side)) < 0.25 || a.timer > 7)) {
            a.phase = 2;
            a.timer = 0;
          }
          break;
        case 2: // dwelling
          a.speed = 0;
          a.state = a.yieldOff !== 0 ? 'yielding' : 'dwelling';
          a.dwell -= dt;
          a.timer += dt;
          if (a.dwell <= 0) {
            if (a.kind === 'ped') {
              a.phase = 4;
            } else {
              if (!warm) metrics.deliveries++;
              a.phase = a.kind === 'van' ? 3 : 4;
              if (a.kind === 'bot') {
                freeSlot(a.slot);
                a.slot = -1;
                a.grace = t + 14;
              }
            }
          }
          break;
        case 3: // van waiting for a gap to merge back
          a.speed = 0;
          a.state = 'dwelling';
          if (laneClear(a)) {
            a.phase = 4;
            a.lane = true;
            a.stopS = -1;
            a.grace = t + 7;
            a.tReq += t - a.tPark;
            freeSlot(a.slot);
            a.slot = -1;
            if (pref('van', a.dir, a.strip) <= 0) {
              let found = -1;
              for (let i = 0; i < 8; i++) if (pref('van', a.dir, i) > 0) found = i;
              if (found >= 0) a.strip = found;
              else a.legacy = true;
            }
          }
          break;
      }
    }
  }
  const kerbY = (side: number) => (side === 0 ? (strips[1].y0 + strips[1].y1) / 2 : (strips[6].y0 + strips[6].y1) / 2);

  function updateCorridor() {
    const c = state.corridor;
    const amb = ambulance;
    if (!amb || state.effectiveMode !== 'liquid') {
      if (c.active) {
        c.active = false;
        for (const a of agents) if (a.yieldOff !== 0) {
          a.yieldOff = 0;
          a.grace = t + 6;
        }
      }
      return;
    }
    const cy = strips[4].y0;
    c.active = true;
    c.x0 = Math.max(0, amb.x - 8);
    c.x1 = Math.min(LEN, amb.x + CORRIDOR_AHEAD);
    c.y0 = cy - CORRIDOR_HALF;
    c.y1 = cy + CORRIDOR_HALF;
    for (const a of agents) {
      if (a === amb) continue;
      let off = 0;
      if (a.x > c.x0 - 2 && a.x < c.x1 && a.strip >= 0 && !(a.phase >= 1 && a.phase <= 3 && a.kind !== 'ped')) {
        const st = strips[a.strip];
        const base = st.y0 + a.frac * (st.y1 - st.y0);
        const d = base - cy;
        const need = CORRIDOR_HALF + a.width / 2 + 0.35;
        if (Math.abs(d) < need) off = (d > 0 || (d === 0 && a.dir > 0) ? 1 : -1) * (need - Math.abs(d));
      }
      if (off === 0 && a.yieldOff !== 0) a.grace = t + 6;
      if (off !== 0) a.grace = t + 6;
      a.yieldOff = off;
    }
  }

  function lateralAndNoise(dt: number) {
    const p = state.positioning;
    const decay = Math.exp(-dt / OU_TAU);
    const kick = Math.sqrt(1 - decay * decay);
    const paintedSettled = state.effectiveMode === 'painted' && state.morph >= 1;
    const sigLag = Math.min(1, dt / 1.2);
    for (const a of agents) {
      a.x = a.dir > 0 ? a.s : LEN - a.s;
      // positioning error
      const env = envAt(a.x);
      if (env === 'tunnel') a.tunnelSec += dt;
      else a.tunnelSec = 0;
      const target = effectiveSigma(p, env, a.tunnelSec);
      a.sigma += (target - a.sigma) * sigLag;
      a.zx = a.zx * decay + kick * (rnd() + rnd() - 1) * 2.449;
      a.zy = a.zy * decay + kick * nrm();
      const errY = a.zy * a.sigma;

      // where should the body be?
      let base: number;
      let latV = KIND[a.kind].lat;
      if (a.kind === 'ambulance' && !a.lane) {
        base = strips[4].y0;
      } else if (a.phase >= 1 && a.phase <= 3 && a.slot >= 0) {
        base = kerbY(a.side);
        latV = 1.1;
      } else {
        const st = strips[a.strip < 0 ? 4 : a.strip];
        base = st.y0 + a.frac * (st.y1 - st.y0);
        const kerbSign = a.dir > 0 ? 1 : -1;
        if (a.phase === 5) base += kerbSign * 0.7;
        if (a.passRef) {
          const ds = a.passRef.s - a.s;
          if (ds < 14) base -= kerbSign * 1.9;
        }
        if (a.yieldOff !== 0) {
          base += a.yieldOff;
          latV = 2.2;
        }
      }
      let steer = 0;
      if (LANE_KEEPER[a.kind]) {
        steer = paintedSettled ? clamp(errY * PAINT_STEER_DAMPING, -PAINT_STEER_CLAMP, PAINT_STEER_CLAMP) : errY;
      } else if (a.kind === 'ambulance') {
        steer = clamp(errY, -1.5, 1.5);
      }
      const want = clamp(base - steer, a.width / 2 + 0.1, WID - a.width / 2 - 0.1);
      const dy = clamp(want - a.y, -latV * dt, latV * dt);
      a.y += dy;
      const vy = dy / dt;
      a.heading = Math.atan2(clamp(vy, -2, 2), a.dir * Math.max(a.speed, 3));
      a.ex = a.x + a.zx * a.sigma;
      a.ey = a.y + errY;

      // incursion: has the true body left the strip it is entitled to?
      if (!LANE_KEEPER[a.kind]) continue;
      let out = false;
      if (a.strip >= 0 && !a.legacy && (a.phase === 0 || a.phase === 4) && !a.passRef && a.yieldOff === 0 && t > a.grace) {
        const st = strips[a.strip];
        out = a.y - a.width / 2 < st.y0 - 0.05 || a.y + a.width / 2 > st.y1 + 0.05;
      } else if (a.incursion && t <= a.grace) {
        out = false;
      }
      if (out && !a.incursion) {
        a.incursion = true;
        // only positioning-caused excursions count (not a strip narrowing under a wide body mid-morph)
        if (t > a.incCool && !warm && Math.abs(errY) > 0.12) {
          metrics.incursions++;
          if (t - lastIncEvent > 4) {
            lastIncEvent = t;
            const st = strips[a.strip];
            const into = a.y < (st.y0 + st.y1) / 2 ? strips[Math.max(0, a.strip - 1)] : strips[Math.min(7, a.strip + 1)];
            emit('incursion', `${label(a)} drifted ${Math.abs(errY).toFixed(1)} m into the ${useName(into.use)} (±${fmtSigma(a.sigma)})`, a.x, a.y);
          }
        }
      } else if (!out && a.incursion) {
        a.incursion = false;
        a.incCool = t + 3;
      }
    }
  }
  const label = (a: A) => `${a.kind.charAt(0).toUpperCase()}${a.kind.slice(1)} ${a.id}`;
  const useName = (u: Use) =>
    u === 'walk' ? 'pavement' : u === 'bike' ? 'bike lane' : u === 'drive' ? 'next lane' : u === 'transit' ? 'bus lane' : u === 'kerb' ? 'kerb zone' : `${u} zone`;

  function retire() {
    let w = 0;
    for (let r = 0; r < agents.length; r++) {
      const a = agents[r];
      if (a.s <= LEN + a.length / 2 + 0.5) {
        agents[w++] = a;
        continue;
      }
      a.dead = true;
      if (a.slot >= 0) freeSlot(a.slot);
      if (a.kind === 'ped') nPeds--;
      else if (a.kind === 'bike') nBikes--;
      else if (a.kind === 'bot') nBots--;
      else if (a.kind === 'van') nVans--;
      if (a.kind === 'ambulance') {
        ambulance = null;
        if (!warm) {
          const sec = Math.round((t - ambStart) * 10) / 10;
          metrics.ambulanceTransitSec = sec;
          emit(
            'corridor',
            state.effectiveMode === 'liquid'
              ? `Ambulance crossed 240 m in ${sec.toFixed(0)} s — corridor closed behind it`
              : `Ambulance needed ${sec.toFixed(0)} s to cross 240 m — a painted street cannot open a corridor`,
          );
        }
        continue;
      }
      if (warm) continue;
      if (a.people > 0) {
        const cat = a.kind === 'bus' ? 'bus' : a.kind === 'bike' ? 'bike' : a.kind === 'ped' ? 'walk' : 'car';
        metrics.peopleMoved[cat] += a.people;
        thrT.push(t);
        thrP.push(a.people);
      }
      if (MOTOR[a.kind]) {
        const d = Math.max(0, t - a.tReq - a.freeTime);
        delaySum += d;
        delayN++;
        dlT.push(t);
        dlV.push(d);
      }
    }
    agents.length = w;
    if (!ambulance && state.corridor.active) updateCorridor();
  }

  function updateMetrics(dt: number) {
    // area
    const area = metrics.areaByUse;
    for (const u of ALL_USES) area[u] = 0;
    for (const st of strips) {
      const a = st.width * LEN;
      if (st.blend < 1 && st.prevUse !== st.use) {
        area[st.prevUse] += a * (1 - st.blend);
        area[st.use] += a * st.blend;
      } else {
        area[st.use] += a;
      }
    }
    let ppl = 0;
    for (const u of PEOPLE_USES) ppl += area[u];
    metrics.peopleSpaceShare = ppl / (LEN * WID);
    if (!warm) {
      shareInt += metrics.peopleSpaceShare * dt;
      timeInt += dt;
    }

    slowTick -= dt;
    if (slowTick > 0) return;
    slowTick = 2;
    refreshKerb();
    // rolling throughput (15 min)
    while (thrHead < thrT.length && thrT[thrHead] < t - 900) thrHead++;
    let sum = 0;
    for (let i = thrHead; i < thrT.length; i++) sum += thrP[i];
    metrics.throughputPerHour = Math.round(sum * 4);
    if (thrHead > 4096) {
      thrT.splice(0, thrHead);
      thrP.splice(0, thrHead);
      thrHead = 0;
    }
    while (dlHead < dlT.length && dlT[dlHead] < t - 900) dlHead++;
    let ds = 0;
    for (let i = dlHead; i < dlT.length; i++) ds += dlV[i];
    const n = dlT.length - dlHead;
    metrics.avgDelaySec = n > 0 ? Math.round((ds / n) * 10) / 10 : 0;
    if (dlHead > 4096) {
      dlT.splice(0, dlHead);
      dlV.splice(0, dlHead);
      dlHead = 0;
    }
  }

  function kerbRevenueTick(dt: number) {
    if (warm) return;
    if (state.effectiveMode === 'painted') {
      let occ = 0;
      for (const sl of kerb) if (sl.use === 'park' && sl.bookedBy !== null) occ++;
      metrics.kerbRevenue += (occ * PAINTED_PARK_EUR_PER_SLOT_HOUR * dt) / 3600;
    } else {
      let perMin = 0;
      for (const sl of kerb) {
        if (sl.use === 'terrace') perMin += sl.price * SLOT_LEN;
        else if (sl.use === 'park' && sl.bookedBy === -1) perMin += sl.price * SLOT_LEN;
      }
      metrics.kerbRevenue += (perMin * dt) / 60;
    }
  }

  function tails() {
    tail.fill(Infinity);
    for (const a of agents) {
      if (!a.lane || a.strip < 0) continue;
      const k = key(a.strip, a.dir);
      const v = a.s - a.length / 2;
      if (v < tail[k]) tail[k] = v;
    }
  }

  function stepOnce(dt: number) {
    t += dt;
    if (!warm) state.minuteOfDay = (state.minuteOfDay + dt / 60) % 1440;
    updateSchedule(warm ? 0 : dt);
    // the ambulance follows the lane on a painted street, flies the corridor on a liquid one
    if (ambulance) {
      if (state.effectiveMode === 'liquid') {
        ambulance.lane = false;
        ambulance.strip = -1;
      } else if (!ambulance.lane) {
        let lane = -1;
        for (let i = 0; i < 8; i++) if (pref('ambulance', 1, i) > 0) lane = i;
        if (lane >= 0) {
          ambulance.lane = true;
          ambulance.strip = lane;
          ambulance.frac = 0.5;
        }
      }
    }
    tails();
    spawnAll(dt);
    updateCorridor();
    moveLanes(dt);
    moveFree(dt);
    lateralAndNoise(dt);
    retire();
    kerbRevenueTick(dt);
    updateMetrics(dt);
  }

  function step(dtSeconds: number) {
    if (!(dtSeconds > 0)) return;
    let left = Math.min(dtSeconds, 600);
    while (left > 1e-9) {
      const dt = left > 2 ? 1 : left;
      stepOnce(dt);
      left -= dt;
    }
  }

  function reseed() {
    agents.length = 0;
    nPeds = nBikes = nBots = nVans = 0;
    backlog[0].length = backlog[1].length = 0;
    vanPending = 0;
    ambulance = null;
    state.corridor.active = false;
    for (let k = 0; k < kerb.length; k++) {
      kerb[k].bookedBy = null;
      pendingUse[k] = null;
    }
    snapToSchedule();
    if (headless) return;
    // warm-up: fill the street with a plausible population without touching clock, metrics or events
    warm = true;
    const morphSave = morphT;
    for (let i = 0; i < 200; i++) stepOnce(1);
    morphT = morphSave;
    warm = false;
    updateMetrics(0);
  }

  // ── init ──
  evalFallback(0, true);
  reseed();
  updateMetrics(0);

  const sim: Sim = {
    state,
    step,
    setMode(mode: StreetMode) {
      if (mode === state.mode) return;
      state.mode = mode;
      degradeTimer = recoverTimer = 0;
      if (mode === 'liquid') evalFallback(0, true);
      updateSchedule(0);
    },
    setPositioning(p: Positioning) {
      state.positioning = { sigma: Math.max(0, p.sigma), seamless: !!p.seamless };
      updateSchedule(0);
    },
    setMinute(minute: number) {
      state.minuteOfDay = ((minute % 1440) + 1440) % 1440;
      evalFallback(0, true);
      reseed();
    },
    dispatchAmbulance() {
      if (ambulance) return;
      const a = spawn('ambulance', 1, -1, t);
      a.lane = false;
      a.speed = state.effectiveMode === 'liquid' ? 10 : 6;
      a.y = strips[4].y0;
      a.grace = 1e12;
      ambulance = a;
      ambStart = t;
      if (state.effectiveMode === 'liquid') {
        emit('corridor', `Corridor opened: ${CORRIDOR_AHEAD} m × ${(CORRIDOR_HALF * 2).toFixed(1)} m reserved ahead of Ambulance ${a.id}`, 0, a.y);
      } else {
        emit('corridor', `Ambulance ${a.id} entering — no corridor possible on a painted street`, 0, a.y);
      }
      updateCorridor();
    },
    setConductorKeyframes(kfs: Keyframe[]) {
      conductorKfs = kfs.filter(
        (k) => k && k.source === 'conductor' && LAYOUTS[k.layoutId] !== undefined && Number.isFinite(k.minute) && k.minute >= 0 && k.minute < 1440,
      );
      state.keyframes = mergeKeyframes(conductorKfs);
      emit('policy', conductorKfs.length ? `Conductor policy applied: ${conductorKfs.length} keyframe${conductorKfs.length > 1 ? 's' : ''}` : 'Conductor policy cleared — default day restored');
      updateSchedule(0);
    },
  };

  return { sim, totals: () => ({ delaySum, delayN, shareInt, timeInt }) };
}

export function runDay(opts: SimOptions = {}): DaySummary {
  const eng = createEngine({ ...opts, startMinute: opts.startMinute ?? 0 }, true);
  const sim = eng.sim;
  for (let i = 0; i < 86400; i++) sim.step(1);
  const m = sim.state.metrics;
  const tt = eng.totals();
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    mode: sim.state.mode,
    peopleMoved: Math.round(m.peopleMoved.car + m.peopleMoved.bus + m.peopleMoved.bike + m.peopleMoved.walk),
    kerbRevenue: r2(m.kerbRevenue),
    incursions: m.incursions,
    doubleParkMinutes: Math.round(m.doubleParkMinutes),
    avgDelaySec: tt.delayN > 0 ? Math.round((tt.delaySum / tt.delayN) * 10) / 10 : 0,
    deliveries: m.deliveries,
    peopleSpaceShare: tt.timeInt > 0 ? Math.round((tt.shareInt / tt.timeInt) * 1000) / 1000 : 0,
  };
}
