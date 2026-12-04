import { describe, expect, it, vi } from 'vitest';
import type { Keyframe } from '../types';

// The engine is written in parallel; the conductor only needs the default schedule and layout names.
vi.mock('../sim', () => {
  const names: Record<string, string> = {
    painted: 'Painted street',
    night: 'Night street',
    'rush-in': 'Morning tide',
    school: 'School street',
    logistics: 'Logistics dock',
    market: 'Market street',
    'rush-out': 'Evening tide',
    terrace: 'Terrace street',
  };
  const LAYOUTS = Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { id, name, tagline: '', strips: [] }]));
  const kf = (h: number, m: number, layoutId: string) => ({ minute: h * 60 + m, layoutId, source: 'default' });
  const DEFAULT_KEYFRAMES = [
    kf(0, 0, 'night'),
    kf(6, 30, 'rush-in'),
    kf(8, 15, 'school'),
    kf(9, 0, 'logistics'),
    kf(12, 0, 'market'),
    kf(16, 30, 'rush-out'),
    kf(19, 0, 'terrace'),
    kf(23, 0, 'night'),
  ];
  return { LAYOUTS, DEFAULT_KEYFRAMES };
});

import { compilePolicy, defaultLayoutAt, formatMinute, POLICY_EXAMPLES } from './index';

const H = (h: number, m = 0) => h * 60 + m;
const win = (text: string, current: Keyframe[] = []) => {
  const r = compilePolicy(text, current);
  return { intent: r.parsed.intent, from: r.parsed.from, to: r.parsed.to, ok: r.ok };
};

describe('helpers', () => {
  it('formats minutes', () => {
    expect(formatMinute(0)).toBe('00:00');
    expect(formatMinute(H(9, 5))).toBe('09:05');
    expect(formatMinute(1440)).toBe('24:00');
  });
  it('reads the default schedule, wrapping before the first keyframe', () => {
    expect(defaultLayoutAt(H(10))).toBe('logistics');
    expect(defaultLayoutAt(H(14))).toBe('market');
    expect(defaultLayoutAt(H(23, 30))).toBe('night');
    expect(defaultLayoutAt(1440)).toBe('night');
  });
});

describe('intent synonyms', () => {
  const cases: [string, string][] = [
    ['school street 8 to 9', 'school'],
    ['let the kids play outside from 15:00 to 16:00', 'school'],
    ['make it a play street 8-9', 'school'],
    ['market 10 to 14', 'market'],
    ['set up the stalls from 10 until 14', 'market'],
    ['street fair this afternoon', 'market'],
    ['open the terraces this evening', 'terrace'],
    ['cafes get the kerb 6pm-10pm', 'terrace'],
    ['outdoor dining tonight', 'terrace'],
    ['nightlife from 20:00 to 23:00', 'terrace'],
    ['logistics 10 to 12', 'logistics'],
    ['more room for deliveries 9:30-11:30', 'logistics'],
    ['loading bays this morning', 'logistics'],
    ['morning rush 7 to 9', 'rush-in'],
    ['more buses into town from 7am to 9am', 'rush-in'],
    ['commute inbound 6:30 to 9', 'rush-in'],
    ['evening rush 4pm-7pm', 'rush-out'],
    ['outbound commute 16:30 to 18:30', 'rush-out'],
    ['night mode from 22:00 to 06:00', 'night'],
    ['keep it quiet overnight', 'night'],
    ['freeze the street from 14:00 to 15:00', 'painted'],
    ['back to paint all day', 'painted'],
  ];
  for (const [text, intent] of cases) {
    it(`"${text}" → ${intent}`, () => {
      const r = compilePolicy(text, []);
      expect(r.ok).toBe(true);
      expect(r.parsed.intent).toBe(intent);
    });
  }

  it('undirected rush follows the clock', () => {
    expect(win('rush hour 7 to 9').intent).toBe('rush-in');
    expect(win('rush hour 17:00 to 19:00').intent).toBe('rush-out');
    expect(win('more buses this afternoon').intent).toBe('rush-out');
    expect(win('more buses').intent).toBe('rush-in');
  });

  it('"tonight" is a time, not the night layout', () => {
    expect(win('market tonight').intent).toBe('market');
  });
});

describe('time formats', () => {
  it('8 to 9', () => expect(win('school street 8 to 9')).toMatchObject({ from: H(8), to: H(9) }));
  it('08:00–09:15', () => expect(win('school street 08:00–09:15')).toMatchObject({ from: H(8), to: H(9, 15) }));
  it('from 10 until 14', () => expect(win('market from 10 until 14')).toMatchObject({ from: H(10), to: H(14) }));
  it('3pm-6pm', () => expect(win('market 3pm-6pm')).toMatchObject({ from: H(15), to: H(18) }));
  it('3-6pm borrows the meridiem', () => expect(win('market 3-6pm')).toMatchObject({ from: H(15), to: H(18) }));
  it('10-2pm does not', () => expect(win('market 10-2pm')).toMatchObject({ from: H(10), to: H(14) }));
  it('10 to 2 rolls into the afternoon', () => expect(win('market 10 to 2')).toMatchObject({ from: H(10), to: H(14) }));
  it('between 8 and 9', () => expect(win('school street between 8 and 9')).toMatchObject({ from: H(8), to: H(9) }));
  it('noon', () => expect(win('market from noon to 3pm')).toMatchObject({ from: H(12), to: H(15) }));
  it('midnight as an end', () => expect(win('terrace from 8pm until midnight')).toMatchObject({ from: H(20), to: 1440 }));
  it('bare evening hours for a terrace', () => expect(win('terrace 6 to 10')).toMatchObject({ from: H(18), to: H(22) }));
  it('weekday words are ignored', () => expect(win('Friday market from 10 to 14')).toMatchObject({ intent: 'market', from: H(10), to: H(14) }));
  it('today alone keeps the usual window', () => expect(win('market today')).toMatchObject({ from: H(10), to: H(14) }));
  it('all day', () => expect(win('market all day')).toMatchObject({ from: 0, to: 1440 }));
  it('this morning', () => expect(win('logistics this morning')).toMatchObject({ from: H(6), to: H(12) }));
  it('this afternoon', () => expect(win('market this afternoon')).toMatchObject({ from: H(12), to: H(18) }));
  it('this evening', () => expect(win('terrace this evening')).toMatchObject({ from: H(18), to: H(23) }));
  it('tonight', () => expect(win('terrace tonight')).toMatchObject({ from: H(19), to: 1440 }));
  it('for 2 hours from 15:30', () => expect(win('school street for 2 hours from 15:30')).toMatchObject({ from: H(15, 30), to: H(17, 30) }));
  it('from 3pm for 90 minutes', () => expect(win('play street from 3pm for 90 minutes')).toMatchObject({ from: H(15), to: H(16, 30) }));
  it('start only uses the usual length', () => expect(win('market from 11')).toMatchObject({ from: H(11), to: H(15) }));
  it('end only uses the usual start', () => expect(win('market until 13:00')).toMatchObject({ from: H(10), to: H(13) }));
  it('a lone explicit time', () => expect(win('school street at 8am')).toMatchObject({ from: H(8), to: H(9) }));
  it('overnight wraps', () => expect(win('night mode 22:00 to 06:00')).toMatchObject({ from: H(22), to: H(6) }));
  it('night with bare hours', () => expect(win('quiet street 10 to 5')).toMatchObject({ from: H(22), to: H(5) }));
});

describe('default windows', () => {
  it('uses a sensible window per intent and says so', () => {
    const r = compilePolicy('school street', []);
    expect(r.parsed).toEqual({ intent: 'school', from: H(8), to: H(9) });
    expect(r.summary).toContain('No time given');
    expect(win('market')).toMatchObject({ from: H(10), to: H(14) });
    expect(win('terraces please')).toMatchObject({ from: H(18), to: H(23) });
    expect(win('school pick-up street')).toMatchObject({ from: H(15), to: H(16) });
    expect(win('freeze')).toMatchObject({ from: 0, to: 1440 });
  });
});

describe('keyframes', () => {
  it('a window makes a start keyframe and a restore keyframe from the default schedule', () => {
    const r = compilePolicy('Market from 10 until 14', []);
    expect(r.keyframes).toEqual([
      { minute: H(10), layoutId: 'market', source: 'conductor', label: 'Market street 10:00–14:00' },
      { minute: H(14), layoutId: 'market', source: 'conductor', label: 'Back to Market street' },
    ]);
    const r2 = compilePolicy('Market from 9 until 11', []);
    expect(r2.keyframes[1]).toMatchObject({ minute: H(11), layoutId: 'logistics', label: 'Back to Logistics dock' });
    expect(r2.summary).toBe('Market street 09:00–11:00, then back to Logistics dock.');
  });

  it('all day needs no restore', () => {
    const r = compilePolicy('freeze to paint all day', []);
    expect(r.keyframes).toHaveLength(1);
    expect(r.keyframes[0]).toMatchObject({ minute: 0, layoutId: 'painted' });
    expect(r.summary).toBe('Painted street all day.');
  });

  it('overnight windows restore on the next morning', () => {
    const r = compilePolicy('night mode 22:00 to 06:00', []);
    expect(r.keyframes.map((k) => [k.minute, k.layoutId])).toEqual([
      [H(6), 'night'],
      [H(22), 'night'],
    ]);
    expect(r.summary).toContain('22:00–06:00');
  });

  it('ignores default-source keyframes in current and never emits them', () => {
    const current: Keyframe[] = [{ minute: H(6, 30), layoutId: 'rush-in', source: 'default' }];
    const r = compilePolicy('terrace 18:00 to 22:00', current);
    expect(r.keyframes.every((k) => k.source === 'conductor')).toBe(true);
    expect(r.keyframes).toHaveLength(2);
  });

  it('keeps earlier conductor windows that do not overlap', () => {
    const a = compilePolicy('school street 8 to 9', []);
    const b = compilePolicy('terrace 18:00 to 22:00', a.keyframes);
    expect(b.keyframes.map((k) => [k.minute, k.layoutId])).toEqual([
      [H(8), 'school'],
      [H(9), 'logistics'],
      [H(18), 'terrace'],
      [H(22), 'terrace'],
    ]);
    expect(b.summary).not.toContain('Replaces');
  });

  it('replaces earlier conductor windows that overlap', () => {
    const a = compilePolicy('market 10 to 14', []);
    const b = compilePolicy('logistics 13:00 to 15:00', a.keyframes);
    expect(b.keyframes.map((k) => [k.minute, k.layoutId])).toEqual([
      [H(13), 'logistics'],
      [H(15), 'market'],
    ]);
    expect(b.summary).toContain('Replaces Market street 10:00–14:00');
  });

  it('back-to-back windows hand over without a restore in between', () => {
    const a = compilePolicy('school street 8 to 9', []);
    const b = compilePolicy('market 9 to 11', a.keyframes);
    expect(b.keyframes.map((k) => [k.minute, k.layoutId])).toEqual([
      [H(8), 'school'],
      [H(9), 'market'],
      [H(11), 'logistics'],
    ]);
    // and the pair survives another round trip
    const c = compilePolicy('terrace 20:00 to 22:00', b.keyframes);
    expect(c.keyframes.map((k) => [k.minute, k.layoutId])).toEqual([
      [H(8), 'school'],
      [H(9), 'market'],
      [H(11), 'logistics'],
      [H(20), 'terrace'],
      [H(22), 'terrace'],
    ]);
  });

  it('an all-day order replaces everything', () => {
    const a = compilePolicy('school street 8 to 9', []);
    const b = compilePolicy('freeze all day', a.keyframes);
    expect(b.keyframes).toHaveLength(1);
  });

  it('reads back conductor keyframes that carry no labels', () => {
    const current: Keyframe[] = [
      { minute: H(8), layoutId: 'school', source: 'conductor' },
      { minute: H(9), layoutId: 'logistics', source: 'conductor', label: 'Back to Logistics dock' },
    ];
    const r = compilePolicy('terrace 18:00 to 22:00', current);
    expect(r.keyframes.map((k) => [k.minute, k.layoutId])).toEqual([
      [H(8), 'school'],
      [H(9), 'logistics'],
      [H(18), 'terrace'],
      [H(22), 'terrace'],
    ]);
  });

  it('is sorted, in range and deterministic', () => {
    const a = compilePolicy('terrace 18:00 to 22:00', []);
    const b = compilePolicy('school street 8 to 9', a.keyframes);
    const again = compilePolicy('school street 8 to 9', a.keyframes);
    expect(b).toEqual(again);
    const minutes = b.keyframes.map((k) => k.minute);
    expect(minutes).toEqual([...minutes].sort((x, y) => x - y));
    expect(minutes.every((m) => m >= 0 && m < 1440)).toBe(true);
  });
});

describe('reset', () => {
  const existing = () => compilePolicy('school street 8 to 9', []).keyframes;
  for (const text of ['reset', 'Clear', 'back to default', 'Back to the default schedule please', 'clear all overrides', 'undo everything']) {
    it(`"${text}"`, () => {
      const r = compilePolicy(text, existing());
      expect(r.ok).toBe(true);
      expect(r.parsed.intent).toBe('reset');
      expect(r.keyframes).toEqual([]);
    });
  }
  it('"clear the street for the market" is not a reset', () => {
    expect(win('clear the street for the market 10 to 14').intent).toBe('market');
  });
});

describe('not understood', () => {
  it('explains what it can do and keeps the current schedule', () => {
    const current = compilePolicy('school street 8 to 9', []).keyframes;
    const r = compilePolicy('make the street purple', current);
    expect(r.ok).toBe(false);
    expect(r.parsed.intent).toBeNull();
    expect(r.summary).toMatch(/school street/);
    expect(r.summary).toMatch(/reset/);
    expect(r.keyframes).toEqual(current);
  });
  it('handles empty input', () => {
    const r = compilePolicy('   ', []);
    expect(r.ok).toBe(false);
    expect(r.keyframes).toEqual([]);
  });
  it('reports a time it heard without a use', () => {
    const r = compilePolicy('do something from 10:00 to 12:00', []);
    expect(r.ok).toBe(false);
    expect(r.parsed.from).toBe(H(10));
    expect(r.parsed.to).toBe(H(12));
  });
});

describe('examples', () => {
  it('ships 6–9 examples that all compile', () => {
    expect(POLICY_EXAMPLES.length).toBeGreaterThanOrEqual(6);
    let current: Keyframe[] = [];
    for (const ex of POLICY_EXAMPLES) {
      const r = compilePolicy(ex, current);
      expect(r.ok, ex).toBe(true);
      current = r.keyframes;
    }
  });
});
