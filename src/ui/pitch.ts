/**
 * Pitch overlay — the business case as one scrollable, projector-ready page.
 *
 * The host owns the overlay container and its close button; mountPitch() fills `el`.
 * Every comparison number is computed from the two DaySummary objects passed in, and every
 * business number from businessCase(); nothing on this page is a hard-coded result.
 */
import './pitch.css';
import type { BusinessAssumptions, DaySummary } from '../types';
import { LIQUID_SIGMA_LIMIT, STREET } from '../types';
import {
  businessCase,
  CAPEX_AVOIDED_PER_SEGMENT_YEAR,
  DEFAULT_ASSUMPTIONS,
  KERB_REALISATION,
  OPERATING_DAYS_PER_YEAR,
} from '../business';

// ───────────────────────── formatting ─────────────────────────

const nf0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const safe = (v: number): number => (Number.isFinite(v) ? v : 0);
const int = (v: number): string => nf0.format(Math.round(safe(v)));

/** 1,234 → "1,234"; 12,300,000 → "12.3 M"; 1,250,000,000 → "1.25 bn". */
function compact(v: number): string {
  const a = Math.abs(safe(v));
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)} bn`;
  if (a >= 1e7) return `${(v / 1e6).toFixed(0)} M`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)} M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)} k`;
  return int(v);
}
const eur = (v: number): string => `€${compact(v)}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

// ───────────────────────── b. comparison ─────────────────────────

interface MetricDef {
  label: string;
  note: string;
  get: (d: DaySummary) => number;
  fmt: (v: number) => string;
  /** which direction is good */
  better: 'higher' | 'lower';
  /** 'pct' = relative change; 'points' = percentage-point difference */
  delta: 'pct' | 'points';
}

const METRICS: MetricDef[] = [
  { label: 'People moved', note: 'through the segment, all modes, 24 h', get: (d) => d.peopleMoved, fmt: int, better: 'higher', delta: 'pct' },
  { label: 'Kerb revenue', note: 'earned by the kerb, per day', get: (d) => d.kerbRevenue, fmt: (v) => `€${int(v)}`, better: 'higher', delta: 'pct' },
  { label: 'Double-parking', note: 'van-minutes blocking a live lane', get: (d) => d.doubleParkMinutes, fmt: (v) => `${int(v)} min`, better: 'lower', delta: 'pct' },
  { label: 'Average delay', note: 'seconds per vehicle vs free flow', get: (d) => d.avgDelaySec, fmt: (v) => `${nf1.format(safe(v))} s`, better: 'lower', delta: 'pct' },
  { label: 'Deliveries completed', note: 'vans and bots served at the kerb', get: (d) => d.deliveries, fmt: int, better: 'higher', delta: 'pct' },
  { label: 'Space for people', note: 'walk, cycle, play, market, terrace, green — day average', get: (d) => d.peopleSpaceShare * 100, fmt: (v) => `${int(v)} %`, better: 'higher', delta: 'points' },
  { label: 'Lane incursions', note: 'bodies outside their strip (safety conflicts)', get: (d) => d.incursions, fmt: int, better: 'lower', delta: 'pct' },
];

function deltaOf(m: MetricDef, l: number, p: number): { text: string; tone: 'good' | 'bad' | 'flat' } {
  const diff = l - p;
  const tiny = Math.abs(diff) < 1e-9 || (m.delta === 'pct' && p !== 0 && Math.abs(diff / p) < 0.005);
  if (tiny) return { text: 'no change', tone: 'flat' };
  const tone = (diff > 0) === (m.better === 'higher') ? 'good' : 'bad';
  const sign = diff > 0 ? '+' : '−';
  if (m.delta === 'points') return { text: `${sign}${int(Math.abs(diff))} pts`, tone };
  if (p === 0) return { text: `${sign}${m.fmt(Math.abs(diff))} from zero`, tone };
  const ratio = l / p;
  if (ratio >= 3) return { text: `×${ratio >= 10 ? int(ratio) : nf1.format(ratio)}`, tone };
  return { text: `${sign}${int(Math.abs((diff / p) * 100))} %`, tone };
}

function comparisonHtml(liquid: DaySummary, painted: DaySummary): string {
  const rows = METRICS.map((m) => {
    const l = safe(m.get(liquid));
    const p = safe(m.get(painted));
    const max = Math.max(l, p, 1e-9);
    const d = deltaOf(m, l, p);
    const bar = (v: number, cls: string) =>
      `<div class="lsp-bar"><span class="lsp-bar-fill ${cls}" style="width:${Math.max(v > 0 ? 1.5 : 0, (v / max) * 100).toFixed(1)}%"></span></div>`;
    return `
      <div class="lsp-cmp-row">
        <div class="lsp-cmp-label"><strong>${esc(m.label)}</strong><span>${esc(m.note)}</span></div>
        <div class="lsp-cmp-bars">
          <div class="lsp-cmp-line"><span class="lsp-cmp-val is-liquid">${esc(m.fmt(l))}</span>${bar(l, 'is-liquid')}</div>
          <div class="lsp-cmp-line"><span class="lsp-cmp-val is-painted">${esc(m.fmt(p))}</span>${bar(p, 'is-painted')}</div>
        </div>
        <div class="lsp-delta is-${d.tone}">${esc(d.text)}</div>
      </div>`;
  }).join('');

  const wins = METRICS.filter((m) => deltaOf(m, safe(m.get(liquid)), safe(m.get(painted))).tone === 'good').length;
  const losses = METRICS.filter((m) => deltaOf(m, safe(m.get(liquid)), safe(m.get(painted))).tone === 'bad').length;
  const verdict =
    losses === 0
      ? `Liquid is ahead or level on all ${METRICS.length} measures.`
      : `Liquid is ahead on ${wins} of ${METRICS.length} measures and behind on ${losses}. We show the ones it loses.`;

  return `
    <div class="lsp-legend">
      <span><i class="lsp-dot is-liquid"></i>Liquid street — allocation in software</span>
      <span><i class="lsp-dot is-painted"></i>Painted street — fixed since the day it was painted</span>
    </div>
    <div class="lsp-cmp">${rows}</div>
    <p class="lsp-foot">${esc(verdict)} Both runs use the same random seed, the same arrivals and the same 24 hours; only the street differs. Deltas are computed on this page from the two simulated days.</p>`;
}

// ───────────────────────── c. the 3·sigma argument ─────────────────────────

const LANE_M = 3;
const SIGMAS: { sigma: number; label: string; who: string }[] = [
  { sigma: 3, label: '3 m', who: 'Phone GNSS in a street canyon' },
  { sigma: 0.3, label: '30 cm', who: 'Good automotive GNSS, open sky' },
  { sigma: 0.02, label: '2 cm', who: 'The challenge premise, everywhere' },
];

function fmtMetres(m: number): string {
  return m >= 1 ? `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)} m` : `${Math.round(m * 100)} cm`;
}

function sigmaHtml(): string {
  const W = 880; // viewBox units for the 22 m street
  const H = 54;
  const px = W / STREET.width;
  const rows = SIGMAS.map(({ sigma, label, who }) => {
    const buffer = 3 * sigma;
    const footprint = LANE_M + 2 * buffer;
    const lanes = Math.max(0, Math.floor((STREET.width + 1e-9) / footprint));
    let svg = `<rect x="0" y="0" width="${W}" height="${H}" rx="4" class="lsp-sig-street"/>`;
    const shown = Math.max(lanes, 1);
    for (let i = 0; i < shown; i++) {
      const x0 = i * footprint * px;
      const w = Math.min(footprint * px, W - x0);
      const bw = buffer * px;
      svg += `<rect x="${x0.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="${H}" class="lsp-sig-buffer"/>`;
      svg += `<rect x="${(x0 + bw).toFixed(1)}" y="6" width="${(LANE_M * px).toFixed(1)}" height="${H - 12}" rx="3" class="lsp-sig-lane"/>`;
      if (i > 0) svg += `<line x1="${x0.toFixed(1)}" y1="0" x2="${x0.toFixed(1)}" y2="${H}" class="lsp-sig-div"/>`;
    }
    const verdict =
      lanes <= 1
        ? `One lane and its buffer take ${fmtMetres(Math.min(footprint, STREET.width))} of a ${STREET.width} m street. Nothing left to allocate.`
        : `${lanes} virtual lanes fit across ${STREET.width} m.`;
    return `
      <div class="lsp-sig-row">
        <div class="lsp-sig-head">
          <div class="lsp-sig-sigma">σ = ${esc(label)}</div>
          <div class="lsp-sig-who">${esc(who)}</div>
        </div>
        <div class="lsp-sig-viz">
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Lane and buffer at sigma ${esc(label)}">${svg}</svg>
          <div class="lsp-sig-cap"><span>Buffer ${esc(fmtMetres(buffer))} each side of a ${LANE_M} m lane</span><strong>${esc(verdict)}</strong></div>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="lsp-sig">
      <div class="lsp-sig-scale"><span>north facade</span><span>${STREET.width} m, facade to facade — drawn to scale</span><span>south facade</span></div>
      ${rows}
      <div class="lsp-legend lsp-legend-sm">
        <span><i class="lsp-dot is-liquid"></i>${LANE_M} m lane</span>
        <span><i class="lsp-dot is-buffer"></i>3σ safety buffer</span>
      </div>
    </div>
    <div class="lsp-two">
      <div class="lsp-card">
        <h4>A virtual lane is only as narrow as your position error</h4>
        <p>Paint needs no buffer because everybody sees the same line. A software lane needs 3σ of margin on each side, or neighbours overlap. Above σ ≈ ${Math.round(LIQUID_SIGMA_LIMIT * 100)} cm the demo engine stops moving the street and freezes it back to paint.</p>
      </div>
      <div class="lsp-card">
        <h4>Seamless or nothing</h4>
        <p>A lane that exists in open sky and vanishes in the underpass is not a lane. Centimetres in 95 % of the street is a pilot; centimetres under the bridge, between the towers and in the car park ramp is infrastructure. That is the premise of this challenge, and the reason this use case does not exist yet.</p>
      </div>
    </div>`;
}

// ───────────────────────── d. business model ─────────────────────────

interface SliderDef {
  key: keyof BusinessAssumptions;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  fmt: (v: number) => string;
}

function sliderDefs(seed: BusinessAssumptions): SliderDef[] {
  const kerbMax = Math.max(1000, Math.ceil((seed.kerbRevenuePerSegmentDay * 3) / 100) * 100);
  return [
    { key: 'kerbRevenuePerSegmentDay', label: 'Kerb revenue per segment per day', hint: 'seeded from the simulated liquid day', min: 0, max: kerbMax, step: 5, fmt: (v) => `€${int(v)}` },
    { key: 'segmentsPerCity', label: 'Managed segments per city', hint: '240 m each', min: 10, max: 1000, step: 10, fmt: int },
    { key: 'cities', label: 'Cities', hint: 'under contract', min: 1, max: 500, step: 1, fmt: int },
    { key: 'takeRate', label: 'Take rate on kerb revenue', hint: 'platform share', min: 0, max: 0.3, step: 0.01, fmt: (v) => `${int(v * 100)} %` },
    { key: 'saasPerSegmentYear', label: 'SaaS per segment per year', hint: 'paid by the city', min: 0, max: 20000, step: 250, fmt: (v) => `€${int(v)}` },
    { key: 'modulesPerCity', label: 'Equipped road users per city', hint: 'vehicles, bikes, scooters, bots', min: 10000, max: 1000000, step: 10000, fmt: int },
    { key: 'modulePrice', label: 'Positioning silicon per road user', hint: 'volume price', min: 2, max: 60, step: 1, fmt: (v) => `€${int(v)}` },
  ];
}

function businessHtml(defs: SliderDef[], a: BusinessAssumptions): string {
  const sliders = defs
    .map(
      (d) => `
      <label class="lsp-slider">
        <span class="lsp-slider-top"><span>${esc(d.label)}</span><output data-out="${d.key}">${esc(d.fmt(a[d.key]))}</output></span>
        <input type="range" data-key="${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${a[d.key]}" aria-label="${esc(d.label)}"/>
        <span class="lsp-slider-hint">${esc(d.hint)}</span>
      </label>`,
    )
    .join('');

  return `
    <div class="lsp-biz">
      <div class="lsp-biz-in">
        <div class="lsp-biz-in-head"><h4>Assumptions</h4><button type="button" class="lsp-reset" data-reset>Reset</button></div>
        ${sliders}
        <p class="lsp-fine">Fixed in the model: ${OPERATING_DAYS_PER_YEAR} earning days a year; the average segment earns ${Math.round(KERB_REALISATION * 100)} % of the simulated high street; €${int(CAPEX_AVOIDED_PER_SEGMENT_YEAR)} per segment per year avoided on paint, signs and works. All figures are stated assumptions, not market data.</p>
      </div>
      <div class="lsp-biz-out">
        <div class="lsp-kpis">
          <div class="lsp-kpi"><span class="lsp-kpi-l">City kerb revenue</span><strong data-kpi="city"></strong><span class="lsp-kpi-s">per city per year, after our take</span></div>
          <div class="lsp-kpi is-accent"><span class="lsp-kpi-l">Platform revenue</span><strong data-kpi="platform"></strong><span class="lsp-kpi-s" data-kpi="platform-sub"></span></div>
          <div class="lsp-kpi"><span class="lsp-kpi-l">Positioning module TAM</span><strong data-kpi="tam"></strong><span class="lsp-kpi-s" data-kpi="tam-sub"></span></div>
          <div class="lsp-kpi"><span class="lsp-kpi-l">Capex avoided</span><strong data-kpi="capex"></strong><span class="lsp-kpi-s">per city per year: paint, signs, works</span></div>
        </div>
        <table class="lsp-lines"><tbody data-lines></tbody></table>
      </div>
    </div>
    <div class="lsp-three">
      <div class="lsp-card"><span class="lsp-tag">Stream 1</span><h4>City SaaS</h4><p>A yearly fee per managed segment for the street operating system: schedule, policy conductor, geometry feed, audit log. Predictable, budgetable, replaces works orders.</p></div>
      <div class="lsp-card"><span class="lsp-tag">Stream 2</span><h4>Kerb take rate</h4><p>The kerb is priced by the metre-minute and cleared by demand. The city keeps the large majority; the platform takes a share only when the city earns.</p></div>
      <div class="lsp-card"><span class="lsp-tag">Stream 3</span><h4>Fleet API</h4><p>Logistics and ride-hail fleets pay for guaranteed kerb: six metres at 10:42, confirmed before the van leaves the depot. Not counted in the numbers above.</p></div>
    </div>
    <div class="lsp-card lsp-wide">
      <h4>What it means for a positioning-silicon vendor</h4>
      <p>Today centimetre positioning is a feature a few vehicles buy. On a liquid street it is the entry ticket: a road user without it cannot see the lanes, book the kerb or be granted the corridor. Every car, van, e-bike, scooter, delivery bot and traffic cone becomes a socket, and the city — not the vehicle maker — creates the demand. The platform revenue is ours; the module volume is the vendor's, and it scales with every segment a city switches on.</p>
    </div>`;
}

function wireBusiness(root: HTMLElement, defs: SliderDef[], seed: BusinessAssumptions): void {
  const a: BusinessAssumptions = { ...seed };
  const q = <T extends Element>(sel: string) => root.querySelector<T>(sel) as T;

  const render = () => {
    const c = businessCase(a);
    q<HTMLElement>('[data-kpi="city"]').textContent = eur(c.cityKerbRevenueYear);
    q<HTMLElement>('[data-kpi="platform"]').textContent = eur(c.platformRevenueYear);
    q<HTMLElement>('[data-kpi="platform-sub"]').textContent = `per year across ${int(a.cities)} ${a.cities === 1 ? 'city' : 'cities'}: SaaS + take`;
    q<HTMLElement>('[data-kpi="tam"]').textContent = eur(c.moduleTam);
    q<HTMLElement>('[data-kpi="tam-sub"]').textContent = `${compact(c.moduleTamUnits)} units, one-off installed base`;
    q<HTMLElement>('[data-kpi="capex"]').textContent = eur(c.cityCapexAvoidedYear);
    q<HTMLElement>('[data-lines]').innerHTML = c.lines
      .map((l) => {
        const v = l.unit === '€' ? `€${int(l.value)}` : l.unit === '%' ? `${int(l.value)} %` : `${int(l.value)} units`;
        return `<tr><td>${esc(l.label)}</td><td>${esc(v)}</td></tr>`;
      })
      .join('');
    for (const d of defs) {
      q<HTMLOutputElement>(`[data-out="${d.key}"]`).textContent = d.fmt(a[d.key]);
      const input = q<HTMLInputElement>(`input[data-key="${d.key}"]`);
      const pct = ((a[d.key] - d.min) / (d.max - d.min)) * 100;
      input.style.setProperty('--fill', `${Math.min(100, Math.max(0, pct)).toFixed(1)}%`);
    }
  };

  root.querySelectorAll<HTMLInputElement>('input[data-key]').forEach((input) => {
    input.addEventListener('input', () => {
      a[input.dataset.key as keyof BusinessAssumptions] = Number(input.value);
      render();
    });
  });
  q<HTMLButtonElement>('[data-reset]').addEventListener('click', () => {
    Object.assign(a, seed);
    root.querySelectorAll<HTMLInputElement>('input[data-key]').forEach((input) => {
      input.value = String(a[input.dataset.key as keyof BusinessAssumptions]);
    });
    render();
  });
  render();
}

// ───────────────────────── static sections ─────────────────────────

const JOBS: { who: string; job: string }[] = [
  { who: 'City mobility director', job: 'Get more people, goods and life through the street space I already have, without digging anything up.' },
  { who: 'Fleet operator', job: 'Guarantee me 6 m of kerb at 10:42 so my driver never double-parks.' },
  { who: 'Resident', job: 'Give me my street back when the cars don’t need it.' },
];

const PERCEPTION: { title: string; body: string }[] = [
  { title: 'Vehicle HUD and ADAS', body: 'The street publishes its live geometry. Lane-keeping follows it like a map layer; the head-up display draws the lane the driver is entitled to.' },
  { title: 'Haptics', body: 'Handlebars and phones buzz at a lane edge. A cyclist feels the boundary without looking down.' },
  { title: 'AR glasses and phones', body: 'Pedestrians and stallholders see where the market ends and the cycle lane begins, when they want to look.' },
  { title: 'LED studs — the bridge', body: 'Sparse in-road studs show the current layout to everyone, equipped or not. They are a transition aid, removed as coverage grows.' },
];

const ROLLOUT: { step: string; title: string; body: string }[] = [
  { step: 'Now', title: 'Kerb only, one high street', body: 'Bookable loading bays priced by the metre-minute. Lanes stay painted. Needs equipped delivery vans and nothing else. Revenue from day one.' },
  { step: 'Next', title: 'Dynamic bus and cycle lanes', body: 'One flex strip per side changes use by time of day, shown by LED studs and in-vehicle feeds. Enforcement by position log, not cameras.' },
  { step: 'Then', title: 'Full liquid street', body: 'The whole cross-section lives in software: tidal lanes, school street, market, terrace, emergency corridor. The last repaint is cancelled.' },
];

const SCORE: { weight: number; name: string; body: string }[] = [
  { weight: 40, name: 'Value and business', body: 'Three payers with their own reasons — the city earns from kerb it gives away today, fleets pay to stop double-parking, the silicon vendor gets a city-created reason to equip every road user; the comparison above is the measured value on one street.' },
  { weight: 30, name: 'Creativity', body: 'Others use precise positioning to follow the lanes better; we use it to delete the lanes — street paint becomes a software release, and the kerb becomes a market.' },
  { weight: 20, name: 'Feasibility', body: 'The kerb-only first step builds on time-limited loading rules cities already use and needs no hardware beyond equipped vans; the full street has real open risks — unequipped road users, liability when a virtual lane is wrong, and traffic regulation written for paint — mitigated by LED studs, a signed audit log of every layout and position, an automatic freeze to the painted layout when precision drops, and a rollout that starts where rules already allow time-based kerb use.' },
  { weight: 10, name: 'Scalability', body: 'No paint, no gantries, no digging: a city that cannot afford physical infrastructure can still allocate its streets, and each added segment costs configuration, not concrete.' },
];

// ───────────────────────── mount ─────────────────────────

export function mountPitch(el: HTMLElement, liquid: DaySummary, painted: DaySummary): void {
  el.replaceChildren();

  const seed: BusinessAssumptions = {
    ...DEFAULT_ASSUMPTIONS,
    kerbRevenuePerSegmentDay:
      Number.isFinite(liquid.kerbRevenue) && liquid.kerbRevenue > 0 ? Math.round(liquid.kerbRevenue) : DEFAULT_ASSUMPTIONS.kerbRevenuePerSegmentDay,
  };
  const defs = sliderDefs(seed);

  const section = (n: string, kicker: string, title: string, body: string) => `
    <section class="lsp-section">
      <header class="lsp-section-head"><span class="lsp-num">${n}</span><div><p class="lsp-kicker">${esc(kicker)}</p><h2>${esc(title)}</h2></div></header>
      ${body}
    </section>`;

  const root = document.createElement('div');
  root.className = 'lsp';
  root.innerHTML = `
    <div class="lsp-inner">
      <header class="lsp-hero">
        <p class="lsp-kicker">Liquid Streets — the business case</p>
        <h1>The last street ever painted.</h1>
        <p class="lsp-lede">Street paint is a 1950s API: one fixed answer to “who may be where”, 24 hours a day. With seamless centimetre positioning, the allocation of street space moves into software and changes by the minute.</p>
      </header>

      ${section(
        '1',
        'Job to be done',
        'Three people, one street, three jobs',
        `<div class="lsp-three">${JOBS.map((j) => `<div class="lsp-card lsp-job"><span class="lsp-tag">${esc(j.who)}</span><p>“${esc(j.job)}”</p></div>`).join('')}</div>`,
      )}

      ${section('2', 'Measured in the simulation', 'Same street, same day, same demand', comparisonHtml(liquid, painted))}

      ${section('3', 'Why now, why positioning', 'The lane is as narrow as the error', sigmaHtml())}

      ${section('4', 'Business model', 'Who pays, and what moves the number', businessHtml(defs, seed))}

      ${section(
        '5',
        'Adoption',
        'How people see a lane with no paint, and how a city gets there',
        `<div class="lsp-four">${PERCEPTION.map((p) => `<div class="lsp-card"><h4>${esc(p.title)}</h4><p>${esc(p.body)}</p></div>`).join('')}</div>
         <div class="lsp-path">${ROLLOUT.map((r) => `<div class="lsp-step"><span class="lsp-step-n">${esc(r.step)}</span><h4>${esc(r.title)}</h4><p>${esc(r.body)}</p></div>`).join('')}</div>`,
      )}

      ${section(
        '6',
        'Against the judging criteria',
        'Scorecard, including what is not solved',
        `<div class="lsp-score">${SCORE.map(
          (s) => `<div class="lsp-score-row"><div class="lsp-score-w"><strong>${s.weight}</strong><span>%</span></div><div class="lsp-score-b"><h4>${esc(s.name)}</h4><div class="lsp-score-bar"><span style="width:${s.weight * 2.5}%"></span></div><p>${esc(s.body)}</p></div></div>`,
        ).join('')}</div>`,
      )}

      <footer class="lsp-end">
        <p>Simulated: traffic, demand, kerb auction, positioning error. Assumed: every business input above. Real: the geometry argument, and the street outside.</p>
      </footer>
    </div>`;

  el.appendChild(root);
  wireBusiness(root, defs, seed);
  root.scrollTop = 0;
}
