/**
 * LIQUID STREETS — shared contract.
 *
 * This file is the single source of truth between the three modules:
 *   src/sim/**        simulation engine (pure TS, no DOM, deterministic, headless-capable)
 *   src/ui/**         canvas renderer + panels (reads SimState, calls Sim commands)
 *   src/conductor/**  natural-language policy compiler
 *   src/business/**   business-case model (pure functions)
 *
 * Coordinates: metres. x runs along the street (0 → STREET.length, west → east),
 * y runs across it (0 = north facade → STREET.width = south facade).
 * Time: `minuteOfDay` is a float in [0, 1440).
 */

export const STREET = { length: 240, width: 22 } as const;

// ───────────────────────── Layout: the liquid cross-section ─────────────────────────

/** What a strip of street is for, right now. */
export type Use =
  | 'walk' // pavement
  | 'bike' // cycle + micromobility lane
  | 'drive' // general traffic lane
  | 'transit' // bus / tram lane
  | 'kerb' // kerb strip, subdivided into bookable KerbSlots
  | 'play' // school street / play street
  | 'market' // market stalls
  | 'terrace' // cafe terraces
  | 'green'; // planters, parklets

/** +1 = eastbound (x increasing), -1 = westbound, 0 = no direction. */
export type Dir = 1 | -1 | 0;

/**
 * The cross-section is ALWAYS these eight strips in this order from north to south.
 * A layout only changes each strip's use, direction and width (width may be 0).
 * Stable ids are what lets the street morph smoothly between layouts.
 */
export const STRIP_IDS = ['walkN', 'kerbN', 'flexN', 'laneN', 'laneS', 'flexS', 'kerbS', 'walkS'] as const;
export type StripId = (typeof STRIP_IDS)[number];

export interface Strip {
  id: StripId;
  use: Use;
  dir: Dir;
  /** metres; all eight widths sum to STREET.width */
  width: number;
}

export type LayoutId =
  | 'painted' // the 1950s street: 2 drive lanes, parking both sides, narrow pavements. Never changes.
  | 'night' // 00:00 quiet: one shared slow lane, wide green/park kerb, overnight logistics
  | 'rush-in' // morning peak: tidal, extra eastbound capacity + bus + protected bike
  | 'school' // school street: no through traffic, play zone
  | 'logistics' // late morning: kerb becomes loading bays + bot docks
  | 'market' // lunchtime market / pedestrian priority
  | 'rush-out' // evening peak: tidal the other way
  | 'terrace'; // evening: terraces + walking, one slow lane

export interface Layout {
  id: LayoutId;
  name: string; // "Morning tide"
  tagline: string; // one short sentence for the UI
  strips: Strip[]; // exactly STRIP_IDS order
}

export interface Keyframe {
  /** minute of day at which the street STARTS morphing into this layout */
  minute: number;
  layoutId: LayoutId;
  /** who asked for it; shown in the timeline */
  source: 'default' | 'conductor';
  label?: string;
}

/** A strip as it exists right now (mid-morph widths are interpolated). */
export interface LiveStrip extends Strip {
  y0: number;
  y1: number;
  /** 0..1 — while morphing, how far the use has cross-faded from prevUse to use */
  blend: number;
  prevUse: Use;
}

// ───────────────────────── Kerb exchange ─────────────────────────

export type KerbUse = 'load' | 'pickup' | 'park' | 'botdock' | 'bikepark' | 'terrace' | 'green' | 'closed';

export interface KerbSlot {
  id: string; // e.g. "N-07"
  side: 'N' | 'S';
  x0: number;
  x1: number;
  use: KerbUse;
  /** agent id occupying or holding a reservation, if any */
  bookedBy: number | null;
  /** current clearing price, € per metre per minute (dynamic) */
  price: number;
  /** minute of day the booking ends */
  until: number | null;
}

// ───────────────────────── Positioning: the invisible layer ─────────────────────────

export type Env = 'open' | 'canyon' | 'tunnel';

export interface EnvSegment {
  x0: number;
  x1: number;
  env: Env;
  label: string; // "Open sky", "Urban canyon", "Underpass (GNSS-denied)"
}

export interface Positioning {
  /** 1-sigma horizontal error in open sky, metres. 0.01 (u-blox future) … 10 (bad phone GNSS). */
  sigma: number;
  /**
   * true  = the challenge premise: the same sigma everywhere, including canyon and tunnel.
   * false = today: canyon multiplies the error, tunnel means dead-reckoning drift that grows with time inside.
   */
  seamless: boolean;
}

/** Sigma above which the street can no longer be trusted to move; engine falls back to 'painted'. */
export const LIQUID_SIGMA_LIMIT = 0.35;

// ───────────────────────── Agents ─────────────────────────

export type AgentKind = 'car' | 'van' | 'bus' | 'bike' | 'ped' | 'bot' | 'ambulance';

export type AgentState =
  | 'moving'
  | 'queued' // stopped behind something
  | 'seeking' // van looking for kerb
  | 'dwelling' // parked at a booked kerb slot / stall / terrace
  | 'doubleparked' // van blocking a live lane (painted-street failure mode)
  | 'yielding'; // pulled aside for the emergency corridor

export interface Agent {
  id: number;
  kind: AgentKind;
  /** ground truth */
  x: number;
  y: number;
  /** what the agent believes (truth + positioning error); the agent steers by THIS */
  ex: number;
  ey: number;
  /** current 1-sigma of this agent's position estimate, metres */
  sigma: number;
  heading: number; // radians, 0 = east
  speed: number; // m/s
  length: number;
  width: number;
  state: AgentState;
  /** people carried (bus 40, car 1.3, …) — used for the throughput metric */
  people: number;
  /** true while the body is outside the strip it is entitled to */
  incursion: boolean;
}

// ───────────────────────── Events & metrics ─────────────────────────

export type SimEventType =
  | 'layout' // street started morphing
  | 'booking' // kerb slot booked / auction cleared
  | 'incursion' // an agent left its lane
  | 'doublepark'
  | 'corridor' // ambulance corridor opened / cleared
  | 'fallback' // positioning too poor → frozen to painted
  | 'policy'; // conductor change applied

export interface SimEvent {
  minute: number;
  type: SimEventType;
  message: string;
  x?: number;
  y?: number;
}

export interface Metrics {
  /** cumulative people who have traversed or reached their destination, by mode */
  peopleMoved: Record<'car' | 'bus' | 'bike' | 'walk', number>;
  /** rolling people/hour over the last 15 sim minutes */
  throughputPerHour: number;
  /** cumulative € earned by the kerb exchange */
  kerbRevenue: number;
  /** 0..1 share of bookable kerb metres in use right now */
  kerbUtilisation: number;
  /** cumulative lane incursions (safety conflicts) */
  incursions: number;
  /** cumulative minutes of vans double-parked in a live lane */
  doubleParkMinutes: number;
  /** mean vehicle delay vs free-flow, seconds per vehicle, rolling */
  avgDelaySec: number;
  /** m² of street by use, right now */
  areaByUse: Record<Use, number>;
  /** share of street area given to people (walk+bike+play+market+terrace+green), 0..1 */
  peopleSpaceShare: number;
  /** deliveries completed */
  deliveries: number;
  /** last ambulance run through the segment, seconds (null until one has finished) */
  ambulanceTransitSec: number | null;
}

// ───────────────────────── State & engine API ─────────────────────────

export type StreetMode = 'liquid' | 'painted';

export interface AmbulanceCorridor {
  active: boolean;
  /** corridor rectangle currently reserved, moving ahead of the ambulance */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface SimState {
  minuteOfDay: number;
  /** what the user asked for */
  mode: StreetMode;
  /** what is actually running: 'painted' when mode is painted OR positioning forced a fallback */
  effectiveMode: StreetMode;
  positioning: Positioning;
  env: EnvSegment[];
  /** layout being morphed from / to, and progress 0..1 (1 = settled) */
  fromLayout: LayoutId;
  toLayout: LayoutId;
  morph: number;
  strips: LiveStrip[];
  kerb: KerbSlot[];
  agents: Agent[];
  corridor: AmbulanceCorridor;
  keyframes: Keyframe[]; // sorted by minute
  metrics: Metrics;
  /** newest last; engine keeps at most ~200 */
  events: SimEvent[];
}

export interface SimOptions {
  seed?: number; // default 7 — same seed ⇒ same day
  mode?: StreetMode; // default 'liquid'
  positioning?: Positioning; // default { sigma: 0.02, seamless: true }
  startMinute?: number; // default 7 * 60 + 30
}

export interface Sim {
  /** Live, mutable-by-engine state object. UI reads it every frame; never writes to it. */
  readonly state: SimState;
  /** Advance by dt SIMULATED seconds. UI calls this several times per frame at high speed. */
  step(dtSeconds: number): void;
  setMode(mode: StreetMode): void;
  setPositioning(p: Positioning): void;
  /** Jump the clock (layout snaps to whatever the schedule says at that minute). */
  setMinute(minute: number): void;
  /** Spawn an ambulance at the west end; the street opens a moving corridor for it (liquid only). */
  dispatchAmbulance(): void;
  /** Add / replace conductor keyframes (keyframes with source 'conductor' are replaced wholesale). */
  setConductorKeyframes(kfs: Keyframe[]): void;
}

/** Result of running a whole day headless, for the liquid-vs-painted comparison. */
export interface DaySummary {
  mode: StreetMode;
  peopleMoved: number;
  kerbRevenue: number;
  incursions: number;
  doubleParkMinutes: number;
  avgDelaySec: number;
  deliveries: number;
  /** time-averaged share of space for people, 0..1 */
  peopleSpaceShare: number;
}

/*
 * Module exports that other modules rely on (implement exactly these names):
 *
 * src/sim/index.ts
 *   export function createSim(opts?: SimOptions): Sim
 *   export function runDay(opts?: SimOptions): DaySummary            // headless 24 h, must finish < 1.5 s
 *   export const LAYOUTS: Record<LayoutId, Layout>
 *   export const DEFAULT_KEYFRAMES: Keyframe[]
 *   export function effectiveSigma(p: Positioning, env: Env, secondsInTunnel: number): number
 *
 * src/conductor/index.ts
 *   export function compilePolicy(text: string, current: Keyframe[]): PolicyResult     // offline, deterministic
 *   export const POLICY_EXAMPLES: string[]
 *
 * src/business/index.ts
 *   export function businessCase(a: BusinessAssumptions): BusinessCase
 *   export const DEFAULT_ASSUMPTIONS: BusinessAssumptions
 *
 * src/ui/pitch.ts
 *   export function mountPitch(el: HTMLElement, liquid: DaySummary, painted: DaySummary): void
 */

// ───────────────────────── Conductor ─────────────────────────

export interface PolicyResult {
  ok: boolean;
  /** human sentence: "School street 08:00–09:00, then back to Morning tide." */
  summary: string;
  /** the full new set of conductor keyframes (existing conductor ones merged with the new request) */
  keyframes: Keyframe[];
  /** what the parser understood, for display as chips */
  parsed: { intent: LayoutId | 'reset' | null; from: number | null; to: number | null };
}

// ───────────────────────── Business case ─────────────────────────

export interface BusinessAssumptions {
  /** kerb revenue per street segment per day from the simulated day, € */
  kerbRevenuePerSegmentDay: number;
  /** managed street segments per city */
  segmentsPerCity: number;
  cities: number;
  /** platform take rate on kerb revenue, 0..1 */
  takeRate: number;
  /** SaaS fee per segment per year, € */
  saasPerSegmentYear: number;
  /** connected road users needing a cm-grade positioning module per city */
  modulesPerCity: number;
  /** € per module (u-blox silicon content) */
  modulePrice: number;
}

export interface BusinessCase {
  cityKerbRevenueYear: number; // what the city earns
  platformRevenueYear: number; // take + SaaS
  moduleTamUnits: number;
  moduleTam: number; // € silicon opportunity
  /** € saved per city per year on paint, signage and reconfiguration works */
  cityCapexAvoidedYear: number;
  lines: { label: string; value: number; unit: '€' | 'units' | '%' }[];
}
