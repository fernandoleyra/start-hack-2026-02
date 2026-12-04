import type { LayoutId, Positioning, Sim } from '../types';

/** What the autopilot is allowed to touch — the same levers a human has. */
export interface DemoCtl {
  sim: Sim;
  setSpeed(simSecondsPerSecond: number): void;
  setPlaying(playing: boolean): void;
  setPositioning(p: Partial<Positioning>): void;
  /** Minute of day at which the schedule starts morphing into `layout`. */
  minuteOf(layout: LayoutId, fallback: number): number;
  caption(kicker: string | null, text: string | null): void;
  progress(fraction: number): void;
  ended(): void;
}

interface Step {
  dur: number; // real seconds
  kicker: string;
  text: string;
  enter?: (c: DemoCtl) => void;
  /** log-space sigma tween over the first `over` seconds of the step */
  sigma?: { from: number; to: number; over: number };
  /** keep the step on screen (up to `holdMax` extra seconds) until this is true — the engine reacts with a delay */
  until?: (c: DemoCtl) => boolean;
  holdMax?: number;
}

const DEFAULT_MIN: Record<string, number> = {
  'rush-in': 7 * 60,
  school: 8 * 60,
  logistics: 10 * 60,
  market: 12 * 60,
  'rush-out': 16 * 60 + 30,
  terrace: 19 * 60,
};

/** Jump to just before a layout begins so the morph happens on screen. */
function approach(c: DemoCtl, id: LayoutId, leadMin = 1, speed = 60): void {
  const m = c.minuteOf(id, DEFAULT_MIN[id] ?? 12 * 60);
  c.sim.setMinute((m - leadMin + 1440) % 1440);
  c.setSpeed(speed);
  c.setPlaying(true);
}

const STEPS: Step[] = [
  {
    dur: 8,
    kicker: 'Today',
    text: 'Every street is painted once — and is wrong for 23 hours a day.',
    enter: (c) => {
      c.setPositioning({ sigma: 0.02, seamless: true });
      c.sim.setMode('painted');
      c.sim.setMinute(10 * 60 + 30);
      c.setSpeed(60);
      c.setPlaying(true);
    },
  },
  {
    dur: 11,
    kicker: 'Late morning · painted',
    text: 'Delivery vans arrive. The kerb is full of parked cars, so they double-park in the live lane.',
  },
  {
    dur: 10,
    kicker: 'Delete the paint',
    text: 'Now every vehicle, bike and bot knows where it is to 2 cm. The street can live in software.',
    enter: (c) => c.sim.setMode('liquid'),
  },
  {
    dur: 11,
    kicker: 'Kerb exchange',
    text: 'The kerb is sold by the centimetre-second. Vans book their bay before they arrive. Nobody double-parks.',
  },
  {
    dur: 11,
    kicker: 'Morning tide',
    text: 'Rush hour: the street leans into town — more lanes inbound, a bus lane, a protected cycle track.',
    enter: (c) => approach(c, 'rush-in'),
  },
  {
    dur: 11,
    kicker: 'School street',
    text: 'The school bell rings. Through traffic dissolves, and the same asphalt is a playground.',
    enter: (c) => approach(c, 'school'),
  },
  {
    dur: 10,
    kicker: 'Market',
    text: 'Lunchtime. No trucks, no barriers, no workers in hi-vis — the street simply becomes a market.',
    enter: (c) => approach(c, 'market'),
  },
  {
    dur: 10,
    kicker: 'Evening terrace',
    text: 'At dusk terraces grow out of the kerb. Two slow lanes are all the cars still need.',
    enter: (c) => approach(c, 'terrace'),
  },
  {
    dur: 5,
    kicker: 'Emergency',
    text: 'Evening rush hour. An ambulance is 200 m out.',
    enter: (c) => {
      c.sim.setMinute(17 * 60);
      c.setSpeed(30);
    },
  },
  {
    dur: 15,
    kicker: 'Emergency corridor',
    text: 'The street opens a corridor in front of it — and closes it behind. Everyone knows exactly where to yield.',
    enter: (c) => {
      c.setSpeed(1.5);
      c.sim.dispatchAmbulance();
    },
    until: (c) => !c.sim.state.corridor.active,
    holdMax: 10,
  },
  {
    dur: 14,
    kicker: 'Take the precision away',
    text: 'Phone-grade GNSS, ±3 m: a 3 m lane now needs a 9 m buffer. Nobody knows which lane they are in.',
    enter: (c) => c.setSpeed(4),
    sigma: { from: 0.02, to: 3, over: 5 },
    until: (c) => c.sim.state.effectiveMode === 'painted',
    holdMax: 8,
  },
  {
    dur: 8,
    kicker: 'Fallback',
    text: 'The street can no longer trust itself. It freezes back to paint.',
    enter: (c) => c.setSpeed(20),
  },
  {
    dur: 8,
    kicker: 'Back to 2 cm',
    text: 'Centimetres return — and the street melts again.',
    sigma: { from: 3, to: 0.02, over: 3 },
    until: (c) => c.sim.state.effectiveMode === 'liquid' && c.sim.state.morph >= 1,
    holdMax: 6,
  },
  {
    dur: 13,
    kicker: 'Seamless off',
    text: 'Centimetres under open sky only? Not enough. A lane that vanishes in a tunnel is not a lane.',
    enter: (c) => {
      c.setSpeed(6);
      c.setPositioning({ sigma: 0.02, seamless: false });
    },
    until: (c) => c.sim.state.effectiveMode === 'painted',
    holdMax: 8,
  },
  {
    dur: 9,
    kicker: 'The invisible layer',
    text: 'Seamless, centimetre-level positioning — canyon, underpass, everywhere. That is what makes paint obsolete.',
    enter: (c) => {
      c.setSpeed(20);
      c.setPositioning({ sigma: 0.02, seamless: true });
    },
  },
  {
    dur: 12,
    kicker: 'Liquid Streets',
    text: 'The last street ever painted.',
    enter: (c) => approach(c, 'terrace', 4, 120),
  },
];

export interface Demo {
  readonly running: boolean;
  start(): void;
  cancel(): void;
  update(dtRealSec: number): void;
}

export function createDemo(c: DemoCtl): Demo {
  const total = STEPS.reduce((s, x) => s + x.dur, 0);
  let running = false;
  let idx = -1;
  let tInStep = 0;
  let elapsed = 0;

  function enter(i: number): void {
    idx = i;
    tInStep = 0;
    const s = STEPS[i];
    s.enter?.(c);
    c.caption(s.kicker, s.text);
  }

  return {
    get running() {
      return running;
    },
    start() {
      running = true;
      elapsed = 0;
      enter(0);
    },
    cancel() {
      if (!running) return;
      running = false;
      c.caption(null, null);
      c.progress(0);
      c.ended();
    },
    update(dt) {
      if (!running) return;
      tInStep += dt;
      elapsed += dt;
      const s = STEPS[idx];
      if (s.sigma) {
        const f = Math.min(1, tInStep / s.sigma.over);
        const e = f * f * (3 - 2 * f);
        const sig = Math.exp(Math.log(s.sigma.from) + (Math.log(s.sigma.to) - Math.log(s.sigma.from)) * e);
        if (tInStep - dt < s.sigma.over) c.setPositioning({ sigma: sig });
      }
      c.progress(Math.min(1, elapsed / total));
      if (tInStep >= s.dur && (!s.until || s.until(c) || tInStep >= s.dur + (s.holdMax ?? 0))) {
        if (idx + 1 < STEPS.length) enter(idx + 1);
        else {
          // leave the closing line on screen; the app clears it on the next interaction
          running = false;
          c.progress(0);
          c.setSpeed(120);
          c.ended();
        }
      }
    },
  };
}
