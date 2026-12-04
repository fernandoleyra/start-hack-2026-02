/**
 * Conductor — plain-language street policy → keyframes.
 *
 * Offline and deterministic: a rule-based parser, no network, no model. A city official types
 * "school street 8 to 9" and gets a window [from, to): one keyframe at `from` with the requested
 * layout and one at `to` restoring whatever the default schedule has at that minute.
 *
 * Keyframe labels carry the window ("Market street 10:00–14:00" / "Back to Logistics dock") so an
 * existing conductor schedule can be read back into windows and merged with a new request.
 */
import type { Keyframe, LayoutId, PolicyResult } from '../types';
import { DEFAULT_KEYFRAMES, LAYOUTS } from '../sim';

const DAY = 1440;

export const POLICY_EXAMPLES: string[] = [
  'School street from 8 to 9',
  'Market with stalls from 10 until 14',
  'Open the terraces this evening',
  'More buses into town from 7am to 9am',
  'Back to default',
  'Loading bays for deliveries 09:30–11:30',
  'Evening rush out of town 4pm-7pm',
  'Freeze to paint for 2 hours from 15:30',
];

// ───────────────────────── vocabulary ─────────────────────────

/** Used when the engine's LAYOUTS has no name for a layout (or is mocked without one). */
const FALLBACK_NAMES: Record<LayoutId, string> = {
  painted: 'Painted street',
  night: 'Night street',
  'rush-in': 'Morning tide',
  school: 'School street',
  logistics: 'Logistics dock',
  market: 'Market street',
  'rush-out': 'Evening tide',
  terrace: 'Terrace street',
};

/** Window used when the sentence names a use but no time: [from, to) in minutes. */
const DEFAULT_WINDOW: Record<LayoutId, [number, number]> = {
  painted: [0, DAY],
  night: [22 * 60, 6 * 60],
  'rush-in': [7 * 60, 9 * 60],
  school: [8 * 60, 9 * 60],
  logistics: [10 * 60, 12 * 60],
  market: [10 * 60, 14 * 60],
  'rush-out': [16 * 60 + 30, 18 * 60 + 30],
  terrace: [18 * 60, 23 * 60],
};

type Intent = LayoutId | 'rush';

/** Weighted keyword rules; the highest total wins. Order breaks ties. */
const RULES: { intent: Intent; weight: number; re: RegExp }[] = [
  { intent: 'school', weight: 3, re: /\b(school|kids?|child(ren)?|pupils?|play ?(street|zone|time|ground)?|playing|kindergarten|nursery)\b/ },
  { intent: 'market', weight: 3, re: /\b(markets?|stalls?|fairs?|bazaars?|vendors?|flea|festival|street food|pedestriani[sz]e[ds]?|pedestrian (priority|zone|street)|car[- ]free)\b/ },
  { intent: 'terrace', weight: 3, re: /\b(terraces?|caf[eé]s?|outdoor (dining|seating|tables)|al ?fresco|dining|restaurants?|bars?|night ?life|aperitivo|ap[eé]ro|tables outside|drinks)\b/ },
  { intent: 'logistics', weight: 3, re: /\b(logistics|deliver(y|ies)|loading|unloading|load(ing)? bays?|freight|couriers?|parcels?|vans?|drop[- ]?offs?|(delivery )?(ro)?bots?|bot docks?|goods)\b/ },
  { intent: 'rush-in', weight: 4, re: /\b(rush[- ]in|inbound|eastbound|in(to)? (the )?(town|city|centre|center)|morning (rush|peak|tide|commute)|commute in)\b/ },
  { intent: 'rush-out', weight: 4, re: /\b(rush[- ]out|outbound|westbound|out of (the )?(town|city|centre|center)|evening (rush|peak|tide|commute)|commute (out|home)|home ?bound|way home)\b/ },
  { intent: 'rush', weight: 2, re: /\b(rush( hour)?|peak( hour)?s?|commuters?|commut(e|ing)|tidal|tide|bus(es)?|bus lanes?|transit|trams?|throughput|capacity|traffic flow)\b/ },
  { intent: 'night', weight: 2, re: /\b(night( mode| street)?|overnight|quiet|calm|silent|sleep(ing)?|residents? rest)\b/ },
  { intent: 'painted', weight: 3, re: /\b(paint(ed)?|freeze|frozen|static|fixed|old street|legacy|1950s?|lock( down)?|as it was|normal street)\b/ },
];

const RESET_STRONG =
  /\b(reset|back to (the )?(default|normal|schedule|standard)|restore (the )?(default|schedule)|default schedule|undo( (all|everything))?|start over|(clear|remove|cancel|drop|delete|forget) (all|everything|the schedule|my (changes|polic(y|ies)|overrides?)|(all )?(the )?(polic(y|ies)|overrides?|changes|rules)))\b/;
const RESET_WEAK = /\b(clear|default|revert|cancel)\b/;

const HELP =
  'I can set the street to: school street, market, terrace, logistics dock, rush in, rush out, night, ' +
  'or freeze to paint — with a time such as "8 to 9", "10:00–14:00", "this evening" or "for 2 hours from 15:30". ' +
  'Say "reset" to go back to the default schedule.';

// ───────────────────────── helpers ─────────────────────────

function nameOf(id: LayoutId): string {
  const fromEngine = (LAYOUTS as Partial<Record<LayoutId, { name?: string }>> | undefined)?.[id]?.name;
  return fromEngine && fromEngine.trim() ? fromEngine : FALLBACK_NAMES[id];
}

/** "08:00"; 1440 prints as "24:00". */
export function formatMinute(m: number): string {
  const r = Math.round(m);
  const mm = r >= DAY && r % DAY === 0 ? DAY : ((r % DAY) + DAY) % DAY;
  return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
}

function rangeText(from: number, to: number): string {
  return isAllDay(from, to) ? 'all day' : `${formatMinute(from)}–${formatMinute(to)}`;
}

function isAllDay(from: number, to: number): boolean {
  return to - from >= DAY || (from % DAY === to % DAY);
}

/** Layout the default schedule shows at `minute` (last default keyframe at or before it, wrapping). */
export function defaultLayoutAt(minute: number): LayoutId {
  const m = ((minute % DAY) + DAY) % DAY;
  const defs = ((DEFAULT_KEYFRAMES ?? []) as Keyframe[])
    .filter((k: Keyframe) => k.source !== 'conductor')
    .slice()
    .sort((a: Keyframe, b: Keyframe) => a.minute - b.minute);
  if (defs.length === 0) return 'painted';
  let pick = defs[defs.length - 1];
  for (const k of defs) if (k.minute <= m) pick = k;
  return pick.layoutId;
}

// ───────────────────────── intent ─────────────────────────

function detectIntent(s: string): Intent | null {
  const score = new Map<Intent, number>();
  for (const r of RULES) {
    const hits = s.match(new RegExp(r.re.source, 'g'));
    if (hits) score.set(r.intent, (score.get(r.intent) ?? 0) + r.weight * hits.length);
  }
  // "freeze"/"paint" is a command, not a description: it wins over anything it is mentioned with.
  if (/\b(freeze|frozen|paint(ed)?)\b/.test(s)) score.set('painted', (score.get('painted') ?? 0) + 10);
  // A direction ("into town") decides the rush family even when other words are present.
  if (score.has('rush') && (score.has('rush-in') || score.has('rush-out'))) score.delete('rush');
  let best: Intent | null = null;
  let bestScore = 0;
  for (const r of RULES) {
    const v = score.get(r.intent) ?? 0;
    if (v > bestScore) {
      best = r.intent;
      bestScore = v;
    }
  }
  return best;
}

// ───────────────────────── time ─────────────────────────

interface T {
  /** minutes, taken literally (bare "8" = 08:00) */
  min: number;
  /** true if am/pm, 24 h notation or a word fixed it */
  explicit: boolean;
  meridiem: 'am' | 'pm' | null;
}

const T_SRC = "(noon|midday|midnight|\\d{1,2}(?:(?:[:.]|h)\\d{2}|h)?(?:\\s*(?:am|pm)(?![a-z]))?(?:\\s*o'?clock)?)";
const SEP_SRC = '\\s*(?:-|to|until|till|til|through|thru)\\s*';

function parseT(raw: string): T | null {
  const s = raw.trim();
  if (s === 'noon' || s === 'midday') return { min: 720, explicit: true, meridiem: null };
  if (s === 'midnight') return { min: 0, explicit: true, meridiem: null };
  const m = /^(\d{1,2})(?:(?:[:.]|h)(\d{2})|h)?\s*(am|pm)?/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const mins = m[2] ? Number(m[2]) : 0;
  const mer = (m[3] as 'am' | 'pm' | undefined) ?? null;
  if (h > 24 || mins > 59) return null;
  if (mer) {
    if (h < 1 || h > 12) return null;
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    return { min: h * 60 + mins, explicit: true, meridiem: mer };
  }
  const leadingZero = m[1].length === 2 && m[1][0] === '0';
  const explicit = h === 0 || h >= 13 || leadingZero;
  return { min: Math.min(h * 60 + mins, DAY), explicit, meridiem: null };
}

type Hint = 'am' | 'pm' | 'night' | null;

/** Resolve a bare clock hour ("8", "6:30") to a minute of day using what the sentence is about. */
function resolve(t: T, role: 'from' | 'to', hint: Hint): number {
  if (t.explicit) return t.min;
  const h = Math.floor(t.min / 60);
  const rest = t.min % 60;
  let hh = h;
  if (hint === 'pm') {
    if (h >= 1 && h <= 11) hh = h + 12;
  } else if (hint === 'night') {
    if (h === 12) hh = 0;
    else if (role === 'from' && h >= 6) hh = h + 12;
  } else if (hint === null) {
    // Nobody types "3 to 5" meaning 03:00. 1–6 without context is the afternoon.
    if (h >= 1 && h <= 6) hh = h + 12;
  }
  return hh * 60 + rest;
}

interface TimeParse {
  from: number | null;
  to: number | null;
  /** period word found ("morning"), for rush direction */
  period: 'morning' | 'afternoon' | 'evening' | 'night' | 'lunch' | 'allday' | null;
}

const PERIODS: { re: RegExp; period: NonNullable<TimeParse['period']>; win: [number, number]; hint: Hint }[] = [
  { re: /\b(all day|whole day|entire day|all[- ]day|around the clock|24 ?(h|hours?|\/ ?7))\b/, period: 'allday', win: [0, DAY], hint: null },
  { re: /\b(lunch ?time|over lunch|at lunch|lunch)\b/, period: 'lunch', win: [12 * 60, 14 * 60], hint: null },
  { re: /\b(morning)\b/, period: 'morning', win: [6 * 60, 12 * 60], hint: 'am' },
  { re: /\b(afternoon)\b/, period: 'afternoon', win: [12 * 60, 18 * 60], hint: 'pm' },
  { re: /\b(evening)\b/, period: 'evening', win: [18 * 60, 23 * 60], hint: 'pm' },
  { re: /\b(tonight)\b/, period: 'evening', win: [19 * 60, DAY], hint: 'pm' },
  { re: /\b(overnight|all night|over night)\b/, period: 'night', win: [22 * 60, 6 * 60], hint: 'night' },
];

function parseDuration(s: string): { minutes: number; rest: string } | null {
  const m =
    /\bfor\s+(?:the\s+next\s+)?(\d+(?:[.,]\d+)?|an?|half an?|one|two|three|four|five|six)\s*(hours?|hrs?|h|minutes?|mins?|min|m)\b(?:\s+and\s+a\s+half)?/.exec(s) ??
    /\b(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/.exec(s);
  if (!m) return null;
  const words: Record<string, number> = { a: 1, an: 1, 'half a': 0.5, 'half an': 0.5, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  let n = words[m[1]] ?? Number(m[1].replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const isHours = /^h/.test(m[2]);
  if (/and\s+a\s+half/.test(m[0])) n += 0.5;
  const minutes = Math.round(n * (isHours ? 60 : 1));
  return { minutes, rest: s.replace(m[0], ' ') };
}

function parseTime(input: string, intentHint: Hint): TimeParse {
  let s = input;
  let period: TimeParse['period'] = null;
  let periodWin: [number, number] | null = null;
  let hint: Hint = intentHint;
  for (const p of PERIODS) {
    if (p.re.test(s)) {
      period = p.period;
      periodWin = p.win;
      if (p.hint) hint = p.hint;
      break;
    }
  }

  const dur = parseDuration(s);
  if (dur) s = dur.rest;

  let from: number | null = null;
  let to: number | null = null;

  const range =
    new RegExp(`\\bbetween\\s+${T_SRC}\\s*(?:and|-|to)\\s*${T_SRC}`).exec(s) ??
    new RegExp(`(?:\\bfrom\\s+)?(?<![\\d:.])${T_SRC}${SEP_SRC}${T_SRC}`).exec(s);
  if (range) {
    const a = parseT(range[1]);
    const b = parseT(range[2]);
    if (a && b) {
      // "3-6pm": the first number borrows the second's meridiem; "3pm to 6" the other way round.
      if (!a.explicit && b.meridiem === 'pm') {
        const cand = a.min < 720 ? a.min + 720 : a.min;
        from = cand < b.min ? cand : a.min;
        to = b.min;
      } else if (!a.explicit && b.meridiem === 'am') {
        from = a.min >= 720 ? a.min - 720 : a.min;
        to = b.min;
      } else {
        from = resolve(a, 'from', hint);
        to = resolve(b, 'to', hint);
      }
      if (to <= from && !b.explicit && to + 720 > from && to + 720 <= DAY) to += 720; // "10 to 2"
      if (to === 0 && from > 0) to = DAY; // "until midnight"
    }
  } else {
    const start =
      new RegExp(`\\b(?:from|at|starting(?:\\s+at)?|starts?(?:\\s+at)?|after|as of|beginning(?:\\s+at)?)\\s+${T_SRC}`).exec(s);
    const end = new RegExp(`\\b(?:until|till|til|before|by|ends?(?:\\s+at)?|up to)\\s+${T_SRC}`).exec(s);
    if (start) {
      const a = parseT(start[1]);
      if (a) from = resolve(a, 'from', hint);
    }
    if (end) {
      const b = parseT(end[1]);
      if (b) {
        to = resolve(b, 'to', hint);
        if (to === 0) to = DAY;
      }
    }
    if (from === null && to === null) {
      // A lone unambiguous time: "school street 8am", "market 10:30", "terrace noon".
      const lone = new RegExp(`(?<![\\d:.a-z])${T_SRC}(?![\\d:.])`, 'g');
      let m: RegExpExecArray | null;
      while ((m = lone.exec(s))) {
        const t = parseT(m[1]);
        const hasColon = /[:.h]\d{2}/.test(m[1]);
        if (t && (t.explicit || hasColon)) {
          from = resolve(t, 'from', hint);
          break;
        }
      }
    }
  }

  if (dur) {
    if (from !== null) to = from + dur.minutes;
    else if (to !== null) from = to - dur.minutes;
    else if (periodWin) {
      from = periodWin[0];
      to = from + dur.minutes;
    }
    if (dur.minutes >= DAY && from === null) {
      from = 0;
      to = DAY;
    }
  }

  if (from === null && to === null && periodWin) {
    from = periodWin[0];
    to = periodWin[1];
  }
  return { from, to, period };
}

// ───────────────────────── windows ⇄ keyframes ─────────────────────────

interface Window {
  from: number; // [0, 1440)
  to: number; // (from, from + 1440]
  layoutId: LayoutId;
}

const LABEL_RANGE = /(\d{2}):(\d{2})\s*[–-]\s*(\d{2}):(\d{2})\s*$/;
const isRestore = (k: Keyframe) => /^back to\b/i.test(k.label ?? '');

/** Read an existing conductor schedule back into windows. */
function windowsFrom(current: Keyframe[]): Window[] {
  const kfs = (current ?? [])
    .filter((k) => k && k.source === 'conductor' && Number.isFinite(k.minute))
    .slice()
    .sort((a, b) => a.minute - b.minute);
  const starts = kfs.filter((k) => !isRestore(k));
  const out: Window[] = [];
  for (const k of starts) {
    const from = ((Math.round(k.minute) % DAY) + DAY) % DAY;
    let to: number | null = null;
    const m = LABEL_RANGE.exec(k.label ?? '');
    if (m) {
      to = Number(m[3]) * 60 + Number(m[4]);
    } else if (!/all day\s*$/i.test(k.label ?? '')) {
      // No window in the label: it runs until the next conductor keyframe, wrapping past midnight.
      const later = kfs.find((o) => o !== k && o.minute > k.minute) ?? kfs.find((o) => o !== k);
      to = later ? Math.round(later.minute) : null;
    }
    if (to === null) to = from + DAY;
    while (to <= from) to += DAY;
    out.push({ from, to, layoutId: k.layoutId });
  }
  return out;
}

function overlaps(a: Window, b: Window): boolean {
  const hit = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;
  return (
    hit(a.from, a.to, b.from, b.to) ||
    hit(a.from + DAY, a.to + DAY, b.from, b.to) ||
    hit(a.from, a.to, b.from + DAY, b.to + DAY)
  );
}

function toKeyframes(windows: Window[]): Keyframe[] {
  const sorted = windows.slice().sort((a, b) => a.from - b.from);
  const startMinutes = new Set(sorted.map((w) => w.from));
  const out: Keyframe[] = [];
  for (const w of sorted) {
    const name = nameOf(w.layoutId);
    out.push({ minute: w.from, layoutId: w.layoutId, source: 'conductor', label: `${name} ${rangeText(w.from, w.to)}` });
    const end = w.to % DAY;
    if (isAllDay(w.from, w.to) || startMinutes.has(end)) continue; // nothing to restore, or the next window takes over
    const back = defaultLayoutAt(end);
    out.push({ minute: end, layoutId: back, source: 'conductor', label: `Back to ${nameOf(back)}` });
  }
  return out.sort((a, b) => a.minute - b.minute);
}

// ───────────────────────── public API ─────────────────────────

export function compilePolicy(text: string, current: Keyframe[]): PolicyResult {
  const existing = windowsFrom(current);
  const keep = (): Keyframe[] => toKeyframes(existing);

  const s = (text ?? '')
    .toLowerCase()
    .replace(/[–—−]/g, '-')
    .replace(/\ba\.m\.?/g, 'am')
    .replace(/\bp\.m\.?/g, 'pm')
    .replace(/[!?,;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) {
    return { ok: false, summary: `Tell me what the street should do. ${HELP}`, keyframes: keep(), parsed: { intent: null, from: null, to: null } };
  }

  const rawIntent = detectIntent(s);

  if (RESET_STRONG.test(s) || (rawIntent === null && RESET_WEAK.test(s))) {
    const n = existing.length;
    const summary =
      n === 0
        ? 'Nothing to reset — the street is already on the default schedule.'
        : `Cleared ${n} conductor ${n === 1 ? 'change' : 'changes'}. Back to the default schedule.`;
    return { ok: true, summary, keyframes: [], parsed: { intent: 'reset', from: null, to: null } };
  }

  const intentHint: Hint =
    rawIntent === 'terrace' || rawIntent === 'rush-out' ? 'pm' : rawIntent === 'night' ? 'night' : rawIntent === 'rush-in' ? 'am' : null;
  const time = parseTime(s, intentHint);

  if (rawIntent === null) {
    const heard = time.from !== null ? ` I heard a time (${formatMinute(time.from)}) but not what the street should become.` : '';
    return {
      ok: false,
      summary: `I didn't catch a street use in that.${heard} ${HELP}`,
      keyframes: keep(),
      parsed: { intent: null, from: time.from, to: time.to },
    };
  }

  // Undirected "rush": the clock decides which way the tide runs.
  let intent: LayoutId;
  if (rawIntent === 'rush') {
    const anchor = time.from ?? (time.to !== null ? time.to - 60 : null);
    if (anchor !== null) intent = anchor % DAY < 12 * 60 ? 'rush-in' : 'rush-out';
    else intent = time.period === 'afternoon' || time.period === 'evening' ? 'rush-out' : 'rush-in';
  } else {
    intent = rawIntent;
  }

  // Fill in whatever the sentence left out from the usual window for this use.
  let [dFrom, dTo] = DEFAULT_WINDOW[intent];
  if (intent === 'school' && /\b(pick[- ]?up|afternoon|home ?time|end of school|after school)\b/.test(s)) [dFrom, dTo] = [15 * 60, 16 * 60];
  const dLen = (dTo - dFrom + DAY) % DAY || DAY;
  let { from, to } = time;
  const timeGiven = from !== null || to !== null;
  if (from === null && to === null) {
    from = dFrom;
    to = dTo;
  } else if (from !== null && to === null) {
    to = from + Math.min(dLen, 12 * 60);
  } else if (from === null && to !== null) {
    from = dFrom < to ? dFrom : to - Math.min(dLen, 12 * 60);
  }
  let f = (((from as number) % DAY) + DAY) % DAY;
  let t = to as number;
  if (t - (from as number) >= DAY) {
    f = 0;
    t = DAY;
  } else {
    t = ((t % DAY) + DAY) % DAY;
    if (t <= f) t += DAY; // runs past midnight (or "until midnight" → 24:00)
  }
  f = Math.round(f);
  t = Math.round(t);

  const next: Window = { from: f, to: t, layoutId: intent };
  const replaced = existing.filter((w) => overlaps(w, next));
  const kept = existing.filter((w) => !overlaps(w, next));
  const keyframes = toKeyframes([...kept, next]);

  const name = nameOf(intent);
  const shownTo = t > DAY ? t - DAY : t;
  let summary: string;
  if (isAllDay(f, t)) {
    summary = `${name} all day.`;
  } else {
    const end = t % DAY;
    const follower = kept.find((w) => w.from === end);
    const backId = follower ? follower.layoutId : defaultLayoutAt(end);
    const range = `${formatMinute(f)}–${formatMinute(shownTo)}`;
    summary =
      backId === intent && !follower
        ? `${name} ${range}; the default schedule keeps ${nameOf(backId)} after that.`
        : `${name} ${range}, then ${follower ? 'on to' : 'back to'} ${nameOf(backId)}.`;
  }
  if (replaced.length > 0) {
    summary += ` Replaces ${replaced.map((w) => `${nameOf(w.layoutId)} ${rangeText(w.from, w.to > DAY ? w.to - DAY : w.to)}`).join(' and ')}.`;
  }
  if (!timeGiven) summary += ' No time given, so I used the usual window.';

  return { ok: true, summary, keyframes, parsed: { intent, from: f, to: shownTo } };
}
