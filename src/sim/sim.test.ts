import { describe, expect, it } from 'vitest';
import type { Keyframe, LayoutId, Sim } from '../types';
import { LIQUID_SIGMA_LIMIT, STREET, STRIP_IDS } from '../types';
import { DEFAULT_KEYFRAMES, LAYOUTS, createSim, effectiveSigma, runDay } from './index';

const run = (sim: Sim, seconds: number, dt = 0.5) => {
  for (let i = 0; i < seconds / dt; i++) sim.step(dt);
};
const liquidDay = runDay({ mode: 'liquid' });
const paintedDay = runDay({ mode: 'painted' });

describe('layouts', () => {
  it('has eight strips in STRIP_IDS order summing to 22 m', () => {
    const ids: LayoutId[] = ['painted', 'night', 'rush-in', 'school', 'logistics', 'market', 'rush-out', 'terrace'];
    for (const id of ids) {
      const l = LAYOUTS[id];
      expect(l.id).toBe(id);
      expect(l.strips.map((s) => s.id)).toEqual([...STRIP_IDS]);
      expect(l.strips.reduce((a, s) => a + s.width, 0)).toBeCloseTo(STREET.width, 6);
      for (const s of l.strips) expect(s.width).toBeGreaterThanOrEqual(0);
    }
  });
  it('default keyframes are sorted and cover the day from 00:00', () => {
    expect(DEFAULT_KEYFRAMES[0].minute).toBe(0);
    for (let i = 1; i < DEFAULT_KEYFRAMES.length; i++) expect(DEFAULT_KEYFRAMES[i].minute).toBeGreaterThan(DEFAULT_KEYFRAMES[i - 1].minute);
  });
  it('live strips always tile the street, also mid-morph', () => {
    const sim = createSim({ startMinute: 7 * 60 + 58 });
    for (let i = 0; i < 600; i++) {
      sim.step(1);
      const s = sim.state.strips;
      expect(s[0].y0).toBeCloseTo(0, 6);
      expect(s[7].y1).toBeCloseTo(22, 6);
      for (let k = 1; k < 8; k++) expect(s[k].y0).toBeCloseTo(s[k - 1].y1, 6);
    }
    expect(sim.state.toLayout).toBe('school');
    expect(sim.state.morph).toBe(1);
  });
});

describe('positioning', () => {
  it('effectiveSigma', () => {
    expect(effectiveSigma({ sigma: 0.02, seamless: true }, 'tunnel', 30)).toBe(0.02);
    expect(effectiveSigma({ sigma: 0.02, seamless: false }, 'canyon', 0)).toBeCloseTo(0.12);
    expect(effectiveSigma({ sigma: 0.02, seamless: false }, 'tunnel', 10)).toBeCloseTo(4.02);
    expect(effectiveSigma({ sigma: 0.02, seamless: false }, 'tunnel', 1000)).toBeLessThanOrEqual(15);
  });
  it('sigma 2 cm: essentially no incursions over an hour', () => {
    const sim = createSim({ startMinute: 10 * 60 });
    run(sim, 3600);
    expect(sim.state.effectiveMode).toBe('liquid');
    expect(sim.state.metrics.incursions).toBeLessThanOrEqual(1);
  });
  it('sigma 2 m: lanes break visibly, then the street freezes to paint', () => {
    const sim = createSim({ startMinute: 10 * 60 });
    run(sim, 300);
    sim.setPositioning({ sigma: 2, seamless: true });
    run(sim, 15);
    expect(sim.state.effectiveMode).toBe('liquid'); // breakage window before the freeze
    run(sim, 285);
    expect(sim.state.metrics.incursions).toBeGreaterThan(8);
    expect(sim.state.agents.some((a) => a.sigma > 1)).toBe(true);
    expect(sim.state.effectiveMode).toBe('painted');
    expect(sim.state.toLayout).toBe('painted');
    expect(sim.state.events.some((e) => e.type === 'fallback')).toBe(true);
    // and it recovers
    sim.setPositioning({ sigma: 0.02, seamless: true });
    run(sim, 30);
    expect(sim.state.effectiveMode).toBe('liquid');
    expect(sim.state.toLayout).toBe('logistics');
  });
  it('non-seamless 2 cm still falls back (the lane vanishes in the underpass)', () => {
    const sim = createSim({ positioning: { sigma: 0.02, seamless: false } });
    expect(sim.state.mode).toBe('liquid');
    expect(sim.state.effectiveMode).toBe('painted');
    run(sim, 60);
    expect(sim.state.effectiveMode).toBe('painted');
    expect(sim.state.toLayout).toBe('painted');
    expect(0.02 + 0.4 * 20).toBeGreaterThan(LIQUID_SIGMA_LIMIT);
  });
});

describe('day comparison', () => {
  it('is deterministic', () => {
    expect(runDay({ mode: 'liquid', seed: 7 })).toEqual(liquidDay);
    expect(runDay({ mode: 'liquid', seed: 8 })).not.toEqual(liquidDay);
  });
  it('liquid clearly beats painted', () => {
    expect(liquidDay.peopleMoved).toBeGreaterThan(paintedDay.peopleMoved * 1.08);
    expect(liquidDay.kerbRevenue).toBeGreaterThan(300);
    expect(paintedDay.kerbRevenue).toBeLessThan(liquidDay.kerbRevenue / 5);
    expect(liquidDay.doubleParkMinutes).toBeLessThan(5);
    expect(paintedDay.doubleParkMinutes).toBeGreaterThan(300);
    expect(liquidDay.peopleSpaceShare).toBeGreaterThan(paintedDay.peopleSpaceShare + 0.05);
    expect(liquidDay.avgDelaySec).toBeLessThan(paintedDay.avgDelaySec / 3);
    expect(liquidDay.incursions).toBeLessThan(5);
  });
  it('runDay finishes in under 1.5 s', () => {
    const t0 = performance.now();
    runDay({ mode: 'painted' });
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe('street behaviour', () => {
  it('ambulance: liquid corridor is far faster than the painted queue', () => {
    const transit = (mode: 'liquid' | 'painted') => {
      const sim = createSim({ mode, startMinute: 10 * 60 + 20 });
      run(sim, 600);
      sim.dispatchAmbulance();
      if (mode === 'liquid') {
        sim.step(0.5);
        expect(sim.state.corridor.active).toBe(true);
        expect(sim.state.corridor.y1 - sim.state.corridor.y0).toBeCloseTo(3.5);
      } else {
        sim.step(0.5);
        expect(sim.state.corridor.active).toBe(false);
      }
      let guard = 0;
      while (sim.state.metrics.ambulanceTransitSec === null && guard++ < 6000) sim.step(0.25);
      expect(sim.state.corridor.active).toBe(false);
      return sim.state.metrics.ambulanceTransitSec as number;
    };
    const l = transit('liquid');
    const p = transit('painted');
    expect(l).toBeLessThan(25);
    expect(p).toBeGreaterThan(l * 2);
  });
  it('painted vans double-park, liquid vans book kerb', () => {
    const p = createSim({ mode: 'painted', startMinute: 10 * 60 });
    run(p, 1800, 1);
    expect(p.state.metrics.doubleParkMinutes).toBeGreaterThan(5);
    expect(p.state.events.some((e) => e.type === 'doublepark')).toBe(true);
    const l = createSim({ mode: 'liquid', startMinute: 10 * 60 });
    run(l, 1800, 1);
    expect(l.state.metrics.doubleParkMinutes).toBe(0);
    expect(l.state.metrics.kerbRevenue).toBeGreaterThan(0);
    expect(l.state.events.some((e) => e.type === 'booking' && /won [NS]-\d\d for \d+ min at €/.test(e.message))).toBe(true);
    expect(l.state.kerb).toHaveLength(80);
    expect(l.state.kerb[7].id).toBe('N-07');
  });
  it('is robust to dt from 0.05 to 2 s and keeps the agent count sane', () => {
    for (const dt of [0.05, 0.3, 2]) {
      for (const mode of ['liquid', 'painted'] as const) {
        const sim = createSim({ mode, startMinute: 8 * 60 + 40 });
        let max = 0;
        for (let i = 0; i < 900 / dt; i++) {
          sim.step(dt);
          max = Math.max(max, sim.state.agents.length);
        }
        expect(max).toBeLessThanOrEqual(141);
        for (const a of sim.state.agents) {
          expect(Number.isFinite(a.x + a.y + a.ex + a.ey + a.speed + a.heading)).toBe(true);
          expect(a.y).toBeGreaterThan(0);
          expect(a.y).toBeLessThan(22);
          expect(a.speed).toBeGreaterThanOrEqual(0);
          expect(a.speed).toBeLessThan(16);
        }
        const moved = sim.state.metrics.peopleMoved;
        expect(moved.car + moved.bus + moved.bike + moved.walk).toBeGreaterThan(50);
      }
    }
  });
  it('setMinute snaps the layout and reseeds a populated street', () => {
    const sim = createSim();
    expect(sim.state.toLayout).toBe('rush-in');
    expect(sim.state.agents.length).toBeGreaterThan(10);
    sim.setMinute(12 * 60 + 30);
    expect(sim.state.toLayout).toBe('market');
    expect(sim.state.morph).toBe(1);
    expect(sim.state.minuteOfDay).toBe(750);
    expect(sim.state.agents.length).toBeGreaterThan(10);
    expect(sim.state.agents.some((a) => a.kind === 'car')).toBe(false);
    sim.setMode('painted');
    expect(sim.state.effectiveMode).toBe('painted');
    expect(sim.state.toLayout).toBe('painted');
  });
});

describe('conductor keyframes', () => {
  const c = (minute: number, layoutId: LayoutId, label: string): Keyframe => ({ minute, layoutId, source: 'conductor', label });
  it('a window suppresses the defaults inside it and passes label/source through', () => {
    const sim = createSim({ startMinute: 9 * 60 });
    const kfs = [c(600, 'market', 'Market street 10:00–14:00'), c(840, 'logistics', 'Back to Logistics dock')];
    sim.setConductorKeyframes(kfs);
    const k = sim.state.keyframes;
    expect(k.filter((q) => q.source === 'conductor')).toEqual(kfs);
    expect(k.some((q) => q.source === 'default' && q.minute >= 600 && q.minute <= 840)).toBe(false); // 12:00 and 14:00 defaults gone
    expect(k.some((q) => q.source === 'default' && q.minute === 585)).toBe(true);
    expect(k.some((q) => q.source === 'default' && q.minute === 990)).toBe(true);
    for (let i = 1; i < k.length; i++) expect(k[i].minute).toBeGreaterThanOrEqual(k[i - 1].minute);
    sim.setMinute(13 * 60);
    expect(sim.state.toLayout).toBe('market');
    sim.setMinute(15 * 60);
    expect(sim.state.toLayout).toBe('logistics');
    sim.setConductorKeyframes([]);
    expect(sim.state.keyframes).toEqual(DEFAULT_KEYFRAMES);
  });
  it('overnight windows wrap past midnight', () => {
    const sim = createSim({ startMinute: 12 * 60 });
    sim.setConductorKeyframes([c(360, 'night', 'Back to Night street'), c(1320, 'terrace', 'Terrace evening 22:00–06:00')]);
    const d = sim.state.keyframes.filter((q) => q.source === 'default').map((q) => q.minute);
    expect(d).not.toContain(1380); // 23:00
    expect(d).not.toContain(0); // 00:00
    expect(d).toContain(390); // 06:30 survives
    sim.setMinute(23 * 60 + 30);
    expect(sim.state.toLayout).toBe('terrace');
    sim.setMinute(3 * 60);
    expect(sim.state.toLayout).toBe('terrace');
    sim.setMinute(6 * 60 + 15);
    expect(sim.state.toLayout).toBe('night');
    sim.setMinute(7 * 60);
    expect(sim.state.toLayout).toBe('rush-in');
  });
  it('a single keyframe is an all-day policy', () => {
    const sim = createSim({ startMinute: 12 * 60 });
    sim.setConductorKeyframes([c(0, 'school', 'School street all day')]);
    expect(sim.state.keyframes).toEqual([c(0, 'school', 'School street all day')]);
    run(sim, 30);
    expect(sim.state.toLayout).toBe('school');
    sim.setMinute(18 * 60);
    expect(sim.state.toLayout).toBe('school');
  });
  it('morphs live when a policy lands', () => {
    const sim = createSim({ startMinute: 10 * 60 + 30 });
    sim.setConductorKeyframes([c(600, 'market', 'Market street 10:00–14:00'), c(840, 'logistics', 'Back to Logistics dock')]);
    sim.step(1);
    expect(sim.state.fromLayout).toBe('logistics');
    expect(sim.state.toLayout).toBe('market');
    expect(sim.state.morph).toBeLessThan(1);
    expect(sim.state.strips[3].prevUse).toBe('drive');
    expect(sim.state.strips[3].use).toBe('market');
    run(sim, 7 * 60, 1);
    expect(sim.state.morph).toBe(1);
  });
});
