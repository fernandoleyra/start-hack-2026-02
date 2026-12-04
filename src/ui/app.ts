import { LIQUID_SIGMA_LIMIT } from '../types';
import type { DaySummary, Env, Keyframe, LayoutId, Metrics, Positioning, Sim, SimEvent, StreetMode, Use } from '../types';
import { LAYOUTS, createSim, effectiveSigma, runDay } from '../sim';
import { POLICY_EXAMPLES, compilePolicy } from '../conductor';
import { mountPitch } from './pitch';
import { createRenderer } from './renderer';
import { createDemo } from './demo';
import { EVENT_RGB, LAYOUT_RGB, USE_LABEL, USE_ORDER, USE_RGB, clamp, css, fmtClock, fmtDistance, rgba } from './palette';

const SPEEDS = [1, 30, 120, 600];
const SIGMA_MIN = 0.01;
const SIGMA_MAX = 10;
const LANE = 3; // m, cross-section diagram
const CAR = 1.8;

const sigmaToSlider = (s: number): number => (Math.log10(clamp(s, SIGMA_MIN, SIGMA_MAX) / SIGMA_MIN) / 3) * 1000;
const sliderToSigma = (v: number): number => SIGMA_MIN * Math.pow(1000, v / 1000);
const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] as string);

const MARKS: { sigma: number; label: string; sub: string }[] = [
  { sigma: 0.02, label: 'u-blox cm-level', sub: '2 cm' },
  { sigma: 0.1, label: 'RTK today', sub: '10 cm · open sky' },
  { sigma: 3, label: 'phone GNSS', sub: '3 m' },
];

interface MetricDef {
  id: string;
  label: string;
  unit?: string;
  get(m: Metrics): number | null;
  fmt(v: number): string;
  /** 'bad' cards turn red when above zero */
  tone?: 'bad' | 'good';
  rgb?: string;
}

const int = (v: number): string => Math.round(v).toLocaleString('en-US');

const METRICS: MetricDef[] = [
  { id: 'thr', label: 'People moved', unit: '/ hour', get: (m) => m.throughputPerHour, fmt: int, rgb: css(USE_RGB.bike) },
  {
    id: 'rev',
    label: 'Kerb revenue',
    unit: 'today',
    get: (m) => m.kerbRevenue,
    fmt: (v) => '€' + (v < 10000 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : int(v)),
    rgb: css(USE_RGB.kerb),
  },
  { id: 'util', label: 'Kerb utilisation', get: (m) => m.kerbUtilisation * 100, fmt: (v) => Math.round(v) + '%', rgb: css(USE_RGB.kerb) },
  { id: 'space', label: 'Space for people', get: (m) => m.peopleSpaceShare * 100, fmt: (v) => Math.round(v) + '%', rgb: css(USE_RGB.green) },
  { id: 'inc', label: 'Lane incursions', get: (m) => m.incursions, fmt: int, tone: 'bad' },
  { id: 'dp', label: 'Double-parked', unit: 'min', get: (m) => m.doubleParkMinutes, fmt: (v) => (v < 100 ? v.toFixed(1) : int(v)), tone: 'bad' },
  { id: 'del', label: 'Deliveries', unit: 'done', get: (m) => m.deliveries, fmt: int, rgb: css(USE_RGB.market) },
  { id: 'amb', label: 'Ambulance transit', get: (m) => m.ambulanceTransitSec, fmt: (v) => Math.round(v) + ' s', rgb: 'rgb(80,255,170)' },
];

export function mountApp(root: HTMLElement): void {
  const sim: Sim = createSim({ mode: 'liquid', positioning: { sigma: 0.02, seamless: true }, startMinute: 7 * 60 + 30 });
  const state = sim.state;

  root.innerHTML = `
  <div class="app">
    <header class="top">
      <div class="brand">
        <div class="wordmark">Liquid <em>Streets</em></div>
        <div class="tagline">The last street ever painted.</div>
      </div>
      <div class="now">
        <div class="clock" id="clock">00:00</div>
        <div class="layout">
          <div class="layout-name"><i id="layoutDot"></i><span id="layoutName"></span></div>
          <div class="layout-tag" id="layoutTag"></div>
        </div>
      </div>
      <div class="top-actions">
        <div class="seg mode" id="modeSeg" role="group" aria-label="Street mode">
          <button data-mode="liquid">Liquid</button><button data-mode="painted">Painted</button>
        </div>
        <button class="btn ghost" id="demoBtn" title="D">▶ 3-minute demo</button>
        <button class="btn solid" id="bizBtn">Business case</button>
      </div>
    </header>

    <section class="stage" id="stage">
      <canvas id="street"></canvas>
      <div class="banner" id="banner"><b>Positioning lost</b> — street frozen to paint</div>
      <div class="caption" id="caption"><div class="kicker" id="capKicker"></div><div class="cap-text" id="capText"></div></div>
      <div class="demo-progress"><i id="demoProg"></i></div>
    </section>

    <section class="transport">
      <button class="play" id="playBtn" title="Space" aria-label="Play / pause"></button>
      <div class="seg speeds" id="speedSeg">${SPEEDS.map((s) => `<button data-speed="${s}">${s}×</button>`).join('')}</div>
      <div class="timeline" id="timeline">
        <div class="tl-track" id="tlTrack">
          <div class="tl-blocks" id="tlBlocks"></div>
          <div class="tl-head" id="tlHead"><span id="tlHeadLabel"></span></div>
        </div>
        <div class="tl-hours">${[0, 3, 6, 9, 12, 15, 18, 21, 24]
          .map((h) => `<span style="left:${(h / 24) * 100}%">${h < 10 ? '0' : ''}${h}:00</span>`)
          .join('')}</div>
      </div>
      <button class="btn amb" id="ambBtn" title="A"><i></i>Dispatch ambulance</button>
    </section>

    <section class="deck">
      <div class="panel pos">
        <div class="panel-head"><h2>The invisible layer</h2><span>positioning</span></div>
        <div class="pos-read"><span class="pos-sigma" id="sigmaVal">2 cm</span><span class="pos-sub">position error (1σ)</span></div>
        <div class="slider">
          <div class="slider-track"><i class="limit" style="left:${sigmaToSlider(LIQUID_SIGMA_LIMIT) / 10}%"></i></div>
          <input type="range" id="sigma" min="0" max="1000" step="1" aria-label="Positioning precision" />
          <div class="marks">${MARKS.map(
            (m) =>
              `<button class="mark" data-sigma="${m.sigma}" style="--p:${sigmaToSlider(m.sigma) / 1000}"><b>${m.label}</b><span>${m.sub}</span></button>`,
          ).join('')}</div>
        </div>
        <label class="switch" id="seamlessRow">
          <input type="checkbox" id="seamless" checked />
          <i></i>
          <span><b>Seamless</b><em id="seamlessNote"></em></span>
        </label>
        <div class="envs" id="envs">
          ${(['open', 'canyon', 'tunnel'] as Env[])
            .map((e) => `<div data-env="${e}"><span>${e === 'open' ? 'Open sky' : e === 'canyon' ? 'Canyon' : 'Underpass'}</span><b></b></div>`)
            .join('')}
        </div>
        <div class="xsec">
          <svg viewBox="0 0 300 74" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <defs>
              <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="rgba(255,60,72,0.30)"/><rect width="2.4" height="6" fill="rgba(255,60,72,0.9)"/>
              </pattern>
            </defs>
            <rect x="60" y="14" width="180" height="40" rx="2" class="x-lane"/>
            <rect id="xCar" x="96" y="20" width="108" height="28" rx="7" class="x-car"/>
            <rect id="xBufL" x="60" y="14" width="0" height="40" fill="url(#hatch)"/>
            <rect id="xBufR" x="240" y="14" width="0" height="40" fill="url(#hatch)"/>
            <line x1="60" y1="8" x2="60" y2="60" class="x-edge"/><line x1="240" y1="8" x2="240" y2="60" class="x-edge"/>
            <line x1="60" y1="67" x2="240" y2="67" class="x-dim"/>
            <text x="150" y="72" class="x-txt" text-anchor="middle">3 m virtual lane</text>
          </svg>
          <div class="xsec-read"><b id="bufVal"></b><span id="bufNote"></span></div>
        </div>
      </div>

      <div class="panel met">
        <div class="cards">
          ${METRICS.map(
            (m) => `<div class="card" id="card-${m.id}" style="${m.rgb ? `--c:${m.rgb}` : ''}">
              <div class="card-label">${m.label}</div>
              <div class="card-val"><span id="m-${m.id}">—</span>${m.unit ? `<small>${m.unit}</small>` : ''}</div>
            </div>`,
          ).join('')}
        </div>
        <div class="area">
          <div class="area-head"><span>Street space, right now</span><span id="areaTotal"></span></div>
          <div class="area-bar" id="areaBar">${USE_ORDER.map((u) => `<i data-use="${u}" style="background:${css(USE_RGB[u])}"></i>`).join('')}</div>
          <div class="area-legend" id="areaLegend">${USE_ORDER.map(
            (u) => `<span data-use="${u}"><i style="background:${css(USE_RGB[u])}"></i>${USE_LABEL[u]} <b></b></span>`,
          ).join('')}</div>
        </div>
      </div>

      <div class="panel side">
        <div class="panel-head"><h2>Street Conductor</h2><span>policy in plain language</span></div>
        <form class="conductor" id="policyForm" autocomplete="off">
          <input id="policyInput" type="text" placeholder="e.g. Friday market from 10 to 14" spellcheck="false" />
          <button class="btn solid" type="submit">Apply</button>
        </form>
        <div class="chips" id="examples">${POLICY_EXAMPLES.slice(0, 5)
          .map((e) => `<button type="button" class="chip">${esc(e)}</button>`)
          .join('')}</div>
        <div class="policy-result" id="policyResult"></div>
        <div class="panel-head feed-head"><h2>Street log</h2><span>live</span></div>
        <ul class="feed" id="feed"></ul>
      </div>
    </section>
  </div>

  <div class="overlay" id="overlay" aria-hidden="true">
    <button class="overlay-close" id="overlayClose" aria-label="Close">Close <kbd>Esc</kbd></button>
    <div class="overlay-wait" id="overlayWait"><div class="spinner"></div><div>simulating 24 h…</div><small>one liquid day, one painted day, same street, same demand</small></div>
    <div class="pitch-host" id="pitchHost"></div>
  </div>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string): T => root.querySelector('#' + id) as T;

  // ───────────── app state ─────────────
  let playing = true;
  let speed = 120;
  let positioning: Positioning = { ...state.positioning };
  let captionSticky = false;

  const canvas = $<HTMLCanvasElement>('street');
  const renderer = createRenderer(canvas);
  const ro = new ResizeObserver(() => renderer.resize());
  ro.observe(canvas);

  // ───────────── top bar ─────────────
  const clockEl = $('clock');
  const layoutName = $('layoutName');
  const layoutTag = $('layoutTag');
  const layoutDot = $('layoutDot');
  const modeSeg = $('modeSeg');
  const banner = $('banner');
  const appEl = root.querySelector('.app') as HTMLElement;

  modeSeg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b) sim.setMode(b.dataset.mode as StreetMode);
  });

  // ───────────── transport ─────────────
  const playBtn = $('playBtn');
  const speedSeg = $('speedSeg');
  const setPlaying = (p: boolean): void => {
    playing = p;
    playBtn.classList.toggle('paused', !p);
  };
  const setSpeed = (s: number): void => {
    speed = s;
    speedSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === s));
  };
  playBtn.addEventListener('click', () => setPlaying(!playing));
  speedSeg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b) {
      setSpeed(Number(b.dataset.speed));
      setPlaying(true);
    }
  });
  setSpeed(speed);
  $('ambBtn').addEventListener('click', () => sim.dispatchAmbulance());

  // ───────────── timeline ─────────────
  const tlTrack = $('tlTrack');
  const tlBlocks = $('tlBlocks');
  const tlHead = $('tlHead');
  const tlHeadLabel = $('tlHeadLabel');
  let kfSig = '';

  function rebuildTimeline(): void {
    const kfs = [...state.keyframes].sort((a, b) => a.minute - b.minute);
    const sig = kfs.map((k) => `${k.minute}|${k.layoutId}|${k.source}|${k.label ?? ''}`).join(';');
    if (sig === kfSig) return;
    kfSig = sig;
    const segs: { a: number; b: number; kf: Keyframe; wrap?: boolean }[] = [];
    if (kfs.length && kfs[0].minute > 0) segs.push({ a: 0, b: kfs[0].minute, kf: kfs[kfs.length - 1], wrap: true });
    kfs.forEach((kf, i) => segs.push({ a: kf.minute, b: i + 1 < kfs.length ? kfs[i + 1].minute : 1440, kf }));
    tlBlocks.innerHTML = segs
      .filter((s) => s.b > s.a)
      .map((s) => {
        const c = LAYOUT_RGB[s.kf.layoutId] ?? LAYOUT_RGB.painted;
        const name = LAYOUTS[s.kf.layoutId]?.name ?? s.kf.layoutId;
        const cond = s.kf.source === 'conductor';
        const title = `${fmtClock(s.a)}–${fmtClock(s.b % 1440)} · ${name}${cond ? ' · set by Street Conductor' : ''}`;
        return `<div class="tl-block${cond ? ' cond' : ''}" title="${esc(title)}" style="left:${(s.a / 1440) * 100}%;width:${
          ((s.b - s.a) / 1440) * 100
        }%;--c:${css(c)};--ca:${rgba(c, 0.28)}"><span>${cond ? '✦ ' : ''}${esc(cond && s.kf.label ? s.kf.label : name)}</span></div>`;
      })
      .join('');
  }

  let dragging = false;
  const seek = (ev: PointerEvent): void => {
    const r = tlTrack.getBoundingClientRect();
    sim.setMinute(clamp((ev.clientX - r.left) / r.width, 0, 0.9999) * 1440);
  };
  tlTrack.addEventListener('pointerdown', (ev) => {
    dragging = true;
    tlTrack.setPointerCapture(ev.pointerId);
    tlTrack.classList.add('drag');
    seek(ev);
  });
  tlTrack.addEventListener('pointermove', (ev) => dragging && seek(ev));
  const endDrag = (): void => {
    dragging = false;
    tlTrack.classList.remove('drag');
  };
  tlTrack.addEventListener('pointerup', endDrag);
  tlTrack.addEventListener('pointercancel', endDrag);

  // ───────────── positioning panel ─────────────
  const sigmaInput = $<HTMLInputElement>('sigma');
  const seamlessInput = $<HTMLInputElement>('seamless');
  const sigmaVal = $('sigmaVal');
  const posPanel = root.querySelector('.panel.pos') as HTMLElement;

  function renderPositioning(): void {
    const { sigma, seamless } = positioning;
    const v = sigmaToSlider(sigma);
    if (document.activeElement !== sigmaInput || Math.abs(Number(sigmaInput.value) - v) > 1) sigmaInput.value = String(Math.round(v));
    sigmaInput.style.setProperty('--v', String(v / 1000));
    seamlessInput.checked = seamless;
    sigmaVal.textContent = '±' + fmtDistance(sigma);
    const over = sigma > LIQUID_SIGMA_LIMIT;
    posPanel.classList.toggle('over', over);
    posPanel.classList.toggle('patchy', !seamless);
    $('seamlessNote').textContent = seamless
      ? 'same precision in canyons, tunnels, indoors'
      : 'today: lost in canyons and tunnels';
    root.querySelectorAll<HTMLElement>('.mark').forEach((m) => m.classList.toggle('on', Math.abs(Math.log10(Number(m.dataset.sigma) / sigma)) < 0.06));

    root.querySelectorAll<HTMLElement>('#envs > div').forEach((d) => {
      const env = d.dataset.env as Env;
      let s = sigma;
      try {
        s = effectiveSigma(positioning, env, 20);
      } catch {
        /* readout only */
      }
      (d.lastElementChild as HTMLElement).textContent = '±' + fmtDistance(s);
      d.classList.toggle('bad', s > LIQUID_SIGMA_LIMIT);
    });

    // to-scale cross-section: 60 px per metre, buffers eat the lane from both edges
    const buf = 3 * sigma;
    const px = Math.min(buf, LANE / 2) * 60;
    $('xBufL').setAttribute('width', px.toFixed(1));
    const r = $('xBufR');
    r.setAttribute('x', (240 - px).toFixed(1));
    r.setAttribute('width', px.toFixed(1));
    const usable = Math.max(0, LANE - 2 * buf);
    $('xCar').classList.toggle('nofit', usable < CAR);
    $('bufVal').textContent = fmtDistance(buf) + ' buffer each side';
    const note = $('bufNote');
    note.textContent =
      usable <= 0
        ? `the buffer alone is ${(2 * buf / LANE).toFixed(1)}× the lane — no lane left`
        : usable < CAR
          ? `${usable.toFixed(2)} m usable — a 1.8 m car no longer fits`
          : `${usable.toFixed(2)} m of 3 m usable — the lane can be virtual`;
    note.classList.toggle('bad', usable < CAR);
  }

  function setPositioning(p: Partial<Positioning>): void {
    positioning = { ...positioning, ...p };
    sim.setPositioning({ ...positioning });
    renderPositioning();
  }
  sigmaInput.addEventListener('input', () => {
    let s = sliderToSigma(Number(sigmaInput.value));
    s = s < 1 ? Math.round(s * 100) / 100 : Math.round(s * 10) / 10; // whole centimetres, then decimetres
    setPositioning({ sigma: clamp(s, SIGMA_MIN, SIGMA_MAX) });
  });
  seamlessInput.addEventListener('change', () => setPositioning({ seamless: seamlessInput.checked }));
  root.querySelectorAll<HTMLElement>('.mark').forEach((m) => m.addEventListener('click', () => setPositioning({ sigma: Number(m.dataset.sigma) })));
  renderPositioning();

  // ───────────── metrics ─────────────
  const metricEls = METRICS.map((m) => ({ def: m, el: $('m-' + m.id), card: $('card-' + m.id), cur: null as number | null, text: '' }));
  const areaBar = $('areaBar');
  const areaLegend = $('areaLegend');
  let areaSig = '';

  function renderMetrics(dt: number, snap: boolean): void {
    const m = state.metrics;
    for (const e of metricEls) {
      const target = e.def.get(m);
      let text: string;
      if (target === null || !Number.isFinite(target)) {
        e.cur = null;
        text = '—';
      } else {
        if (e.cur === null || snap) e.cur = target;
        else {
          const d = target - e.cur;
          e.cur = Math.abs(d) < 0.004 ? target : e.cur + d * Math.min(1, dt * 7);
        }
        text = e.def.fmt(e.cur);
        if (e.def.tone === 'bad') e.card.classList.toggle('bad', target > 0.05);
      }
      if (text !== e.text) {
        e.text = text;
        e.el.textContent = text;
      }
    }
    const a = m.areaByUse;
    let total = 0;
    for (const u of USE_ORDER) total += a[u] || 0;
    const sig = USE_ORDER.map((u) => Math.round(((a[u] || 0) / (total || 1)) * 200)).join();
    if (sig !== areaSig) {
      areaSig = sig;
      for (const u of USE_ORDER) {
        const share = (a[u] || 0) / (total || 1);
        (areaBar.querySelector(`[data-use="${u}"]`) as HTMLElement).style.flexGrow = String(share);
        const lg = areaLegend.querySelector(`[data-use="${u}"]`) as HTMLElement;
        lg.classList.toggle('off', share < 0.005);
        (lg.lastElementChild as HTMLElement).textContent = Math.round(share * 100) + '%';
      }
      $('areaTotal').textContent = `${int(total)} m²`;
    }
  }

  // ───────────── event feed ─────────────
  const feed = $('feed');
  let lastEvent: SimEvent | null = null;
  let lastEventCount = -1;
  function renderFeed(): void {
    const ev = state.events;
    const last = ev.length ? ev[ev.length - 1] : null;
    if (last === lastEvent && ev.length === lastEventCount) return;
    const fresh = last !== lastEvent;
    lastEvent = last;
    lastEventCount = ev.length;
    feed.innerHTML = ev
      .slice(-8)
      .reverse()
      .map(
        (e, i) =>
          `<li class="${i === 0 && fresh ? 'new' : ''} t-${e.type}"><i style="background:${css(EVENT_RGB[e.type] ?? [200, 200, 200])}"></i><time>${fmtClock(
            e.minute,
          )}</time><span>${esc(e.message)}</span></li>`,
      )
      .join('');
  }

  // ───────────── conductor ─────────────
  const policyInput = $<HTMLInputElement>('policyInput');
  const policyResult = $('policyResult');
  function applyPolicy(text: string): void {
    const t = text.trim();
    if (!t) return;
    let html: string;
    try {
      const res = compilePolicy(t, state.keyframes);
      if (res.ok) sim.setConductorKeyframes(res.keyframes);
      const p = res.parsed;
      const chips: string[] = [];
      if (p.intent) chips.push(`<span class="pchip">${p.intent === 'reset' ? 'Reset' : esc(LAYOUTS[p.intent]?.name ?? p.intent)}</span>`);
      if (p.from !== null) chips.push(`<span class="pchip">${fmtClock(p.from)}${p.to !== null ? ' → ' + fmtClock(p.to) : ''}</span>`);
      chips.push(`<span class="pchip ${res.ok ? 'ok' : 'no'}">${res.ok ? 'compiled to street' : 'not applied'}</span>`);
      html = `<div class="psum ${res.ok ? 'ok' : 'no'}">${esc(res.summary)}</div><div class="pchips">${chips.join('')}</div>`;
      if (res.ok) policyInput.value = '';
    } catch (err) {
      html = `<div class="psum no">Could not compile that policy.</div>`;
      console.warn(err);
    }
    policyResult.innerHTML = html;
    kfSig = '';
  }
  $('policyForm').addEventListener('submit', (e) => {
    e.preventDefault();
    applyPolicy(policyInput.value);
  });
  $('examples').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('.chip');
    if (!b) return;
    policyInput.value = b.textContent ?? '';
    applyPolicy(policyInput.value);
  });

  // ───────────── business-case overlay ─────────────
  const overlay = $('overlay');
  let pitchState: 'none' | 'running' | 'done' = 'none';
  let wasPlaying = true;
  function openPitch(): void {
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    wasPlaying = playing;
    setPlaying(false);
    if (pitchState !== 'none') return;
    pitchState = 'running';
    overlay.classList.add('busy');
    // two timeouts: let the "simulating…" state paint before the headless days block the thread
    setTimeout(() => {
      let liquid: DaySummary;
      let painted: DaySummary;
      try {
        liquid = runDay({ mode: 'liquid' });
        painted = runDay({ mode: 'painted' });
        mountPitch($('pitchHost'), liquid, painted);
        pitchState = 'done';
      } catch (err) {
        console.error(err);
        $('overlayWait').innerHTML = '<div>The business case could not be computed.</div>';
        pitchState = 'none';
        return;
      }
      overlay.classList.remove('busy');
    }, 60);
  }
  function closePitch(): void {
    if (!overlay.classList.contains('open')) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    setPlaying(wasPlaying);
  }
  $('bizBtn').addEventListener('click', openPitch);
  $('overlayClose').addEventListener('click', closePitch);

  // ───────────── guided demo ─────────────
  const caption = $('caption');
  const demoBtn = $('demoBtn');
  const demo = createDemo({
    sim,
    setSpeed,
    setPlaying,
    setPositioning,
    minuteOf(layout: LayoutId, fallback: number) {
      const kf = state.keyframes.find((k) => k.layoutId === layout);
      return kf ? kf.minute : fallback;
    },
    caption(kicker, text) {
      if (text === null) {
        caption.classList.remove('show');
        return;
      }
      caption.classList.remove('show');
      void caption.offsetWidth; // restart the entrance animation
      $('capKicker').textContent = kicker ?? '';
      $('capText').textContent = text;
      caption.classList.add('show');
      captionSticky = true;
    },
    progress(f) {
      $('demoProg').style.transform = `scaleX(${f})`;
    },
    ended() {
      demoBtn.textContent = '▶ 3-minute demo';
      demoBtn.classList.remove('on');
      appEl.classList.remove('demo');
    },
  });
  function startDemo(): void {
    closePitch();
    demoBtn.textContent = '■ Stop demo';
    demoBtn.classList.add('on');
    appEl.classList.add('demo');
    demo.start();
  }
  function stopDemo(): void {
    if (demo.running) demo.cancel();
    if (captionSticky) {
      captionSticky = false;
      caption.classList.remove('show');
    }
  }
  demoBtn.addEventListener('click', () => {
    // the pointerdown that precedes this click already cancelled a running demo
    if (demoBtn.dataset.justStopped === '1') {
      demoBtn.dataset.justStopped = '';
      return;
    }
    startDemo();
  });
  window.addEventListener(
    'pointerdown',
    (e) => {
      const onBtn = !!(e.target as HTMLElement).closest?.('#demoBtn');
      demoBtn.dataset.justStopped = onBtn && demo.running ? '1' : '';
      stopDemo();
    },
    true,
  );
  window.addEventListener('wheel', () => demo.running && stopDemo(), { passive: true, capture: true });

  // ───────────── keyboard ─────────────
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') {
      stopDemo();
      closePitch();
      (document.activeElement as HTMLElement | null)?.blur?.();
      return;
    }
    const wasDemo = demo.running;
    stopDemo();
    const tgt = e.target as HTMLElement;
    if (tgt && (tgt.tagName === 'TEXTAREA' || (tgt.tagName === 'INPUT' && (tgt as HTMLInputElement).type === 'text'))) return;
    if (overlay.classList.contains('open')) return;
    const k = e.key.toLowerCase();
    if (k === ' ') {
      e.preventDefault();
      if (!wasDemo) setPlaying(!playing);
    } else if (k === 'a') sim.dispatchAmbulance();
    else if (k === 'l') sim.setMode(state.mode === 'liquid' ? 'painted' : 'liquid');
    else if (k === 'd' && !wasDemo) startDemo();
  });

  // ───────────── frame loop ─────────────
  let last = performance.now();
  let lastMinute = state.minuteOfDay;
  let frame = 0;
  let shownMode = '';
  let shownLayout = '';
  let shownClock = '';

  function tick(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    frame++;

    demo.update(dt);

    if (playing && !dragging && !overlay.classList.contains('open')) {
      const simSeconds = speed * dt;
      const n = Math.min(24, Math.max(1, Math.ceil(simSeconds)));
      const h = Math.min(1, simSeconds / n);
      for (let i = 0; i < n; i++) sim.step(h);
    }

    renderer.draw(state, now / 1000, dt);

    // top bar
    const clock = fmtClock(state.minuteOfDay);
    if (clock !== shownClock) clockEl.textContent = shownClock = clock;
    const modeKey = state.mode + state.effectiveMode;
    if (modeKey !== shownMode) {
      shownMode = modeKey;
      modeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
      const fallback = state.mode === 'liquid' && state.effectiveMode === 'painted';
      banner.classList.toggle('show', fallback);
      appEl.classList.toggle('is-painted', state.effectiveMode === 'painted');
      appEl.classList.toggle('is-fallback', fallback);
    }
    const lid: LayoutId = state.effectiveMode === 'painted' ? 'painted' : state.toLayout;
    const lkey = lid + (state.morph < 1 ? '~' : '');
    if (lkey !== shownLayout) {
      shownLayout = lkey;
      const L = LAYOUTS[lid];
      layoutName.textContent = L?.name ?? lid;
      layoutTag.textContent = L?.tagline ?? '';
      layoutDot.style.background = css(LAYOUT_RGB[lid] ?? LAYOUT_RGB.painted);
      layoutDot.classList.toggle('morph', state.morph < 1);
    }

    // timeline
    if (frame % 20 === 1) rebuildTimeline();
    const frac = state.minuteOfDay / 1440;
    tlHead.style.left = (frac * 100).toFixed(3) + '%';
    tlHead.classList.toggle('flip', frac > 0.94);
    if (tlHeadLabel.textContent !== clock) tlHeadLabel.textContent = clock;

    // panels
    const jumped = Math.abs(state.minuteOfDay - lastMinute) > 20 && Math.abs(state.minuteOfDay - lastMinute) < 1420;
    lastMinute = state.minuteOfDay;
    renderMetrics(dt, jumped);
    if (frame % 6 === 0) renderFeed();

    requestAnimationFrame(tick);
  }
  rebuildTimeline();
  renderFeed();
  requestAnimationFrame(tick);
}
