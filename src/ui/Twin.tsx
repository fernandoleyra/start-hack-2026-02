import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Evaluation, GlobalParams } from '../types';
import { MapView } from './MapView';
import { hhmm, isNum, num, plural } from './format';

const HEADWAY_MIN = 2 / 60; // one container every 2 s

export interface FunicularPlan {
  containers: number;
  transitMin: number;
  handlingMin: number;
  /** first container leaves the countryside hub */
  leaveOriginMin: number;
  /** last container reaches the city hub */
  arriveHubMin: number;
  /** first last-mile vehicle starts loading */
  loadStartMin: number;
  firstDepartMin: number;
  lastReturnMin: number;
  lastDeliveryMin: number;
}

export function funicularPlan(ev: Evaluation, params: GlobalParams): FunicularPlan | null {
  const tours = ev.bestHub.routing.tours;
  if (!tours.length) return null;
  const firstDepartMin = Math.min(...tours.map((t) => t.departMin));
  const lastReturnMin = Math.max(...tours.map((t) => t.returnMin));
  const arrivals = tours.flatMap((t) => t.stops.map((s) => s.arrivalMin));
  const lastDeliveryMin = arrivals.length ? Math.max(...arrivals) : lastReturnMin;
  const perContainer = params.palletsPerContainer > 0 ? params.palletsPerContainer : 1;
  const containers = Math.max(1, Math.ceil(ev.pallets / perContainer));
  const speed = params.funicularSpeedKmh > 0 ? params.funicularSpeedKmh : 36;
  const transitMin = (ev.scenario.mainHaulKm / speed) * 60;
  const handlingMin = Math.max(0, ev.pallets * params.cityHubHandlingMinPerPallet);
  const loadStartMin = firstDepartMin - params.loadMinPerTour;
  const arriveHubMin = loadStartMin - handlingMin;
  const leaveOriginMin = arriveHubMin - (containers - 1) * HEADWAY_MIN - transitMin;
  const all = [transitMin, handlingMin, loadStartMin, arriveHubMin, leaveOriginMin, lastReturnMin];
  if (!all.every(isNum)) return null;
  return { containers, transitMin, handlingMin, leaveOriginMin, arriveHubMin, loadStartMin, firstDepartMin, lastReturnMin, lastDeliveryMin };
}

function FunicularStrip({ plan, clock, ev }: { plan: FunicularPlan; clock: number | null; ev: Evaluation }) {
  const W = 760;
  const H = 74;
  const x0 = 96;
  const x1 = W - 96;
  const y = 30;
  const t = clock ?? plan.lastReturnMin;
  const shown = Math.min(plan.containers, 12);
  const dots: { x: number; state: 'waiting' | 'riding' | 'arrived' }[] = [];
  let riding = 0;
  let arrived = 0;
  for (let i = 0; i < plan.containers; i++) {
    const dep = plan.leaveOriginMin + i * HEADWAY_MIN;
    const f = plan.transitMin > 0 ? (t - dep) / plan.transitMin : 1;
    const state = f <= 0 ? 'waiting' : f >= 1 ? 'arrived' : 'riding';
    if (state === 'riding') riding++;
    if (state === 'arrived') arrived++;
    if (i < shown) {
      // true spacing is 2 s (20 m) — invisible at this scale, so the convoy is drawn with a fixed 9 px gap
      const lead = Math.min(1, Math.max(0, (t - plan.leaveOriginMin) / (plan.transitMin || 1)));
      const x = Math.min(x1, Math.max(x0, x0 + lead * (x1 - x0) - i * 9));
      dots.push({ x, state });
    }
  }
  const phase =
    t < plan.leaveOriginMin
      ? `Containers waiting at ${ev.scenario.origin.name}`
      : arrived < plan.containers
        ? `${riding || plan.containers - arrived} of ${plan.containers} containers on the line`
        : t < plan.loadStartMin
          ? 'All containers at the city hub — transfer to vehicles'
          : t < plan.lastDeliveryMin
            ? 'Last mile running'
            : 'All deliveries done';

  return (
    <div className="funi">
      <div className="funi-head">
        <strong>Freight funicular</strong>
        <span className="muted num">
          {num(ev.scenario.mainHaulKm, 1)} km · {num(plan.transitMin)} min ride · {plural(plan.containers, 'container')} for {plural(ev.pallets, 'pallet')}
        </span>
        <span className="funi-phase">{phase}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Schematic of containers travelling the funicular from the countryside hub to the city hub">
        <line x1={x0} x2={x1} y1={y} y2={y} className="funi-cable" />
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={x0 + f * (x1 - x0)} x2={x0 + f * (x1 - x0)} y1={y - 5} y2={y + 5} className="funi-pylon" />
        ))}
        <rect x={x0 - 12} y={y - 12} width={12} height={24} rx={3} className="funi-node" />
        <rect x={x1} y={y - 12} width={12} height={24} rx={3} className="funi-node hub" />
        <text x={x0 - 18} y={y - 2} textAnchor="end" className="funi-label">
          Origin
        </text>
        <text x={x0 - 18} y={y + 12} textAnchor="end" className="funi-time">
          dep. {hhmm(plan.leaveOriginMin)}
        </text>
        <text x={x1 + 18} y={y - 2} className="funi-label">
          City hub
        </text>
        <text x={x1 + 18} y={y + 12} className="funi-time">
          arr. {hhmm(plan.arriveHubMin)}
        </text>
        {dots
          .slice()
          .reverse()
          .map((d, i) => (
            <rect key={i} x={d.x - 4} y={y - 4.5} width={8} height={9} rx={2} className={'funi-box ' + d.state} />
          ))}
        <text x={(x0 + x1) / 2} y={H - 8} textAnchor="middle" className="funi-time">
          arrive {hhmm(plan.arriveHubMin)} → transfer {num(plan.handlingMin)} min → loading {hhmm(plan.loadStartMin)} → first tour departs{' '}
          {hhmm(plan.firstDepartMin)} · convoy spacing not to scale (2 s apart)
        </text>
      </svg>
    </div>
  );
}

interface Props {
  evaluation: Evaluation;
  params: GlobalParams;
  orsKey: string;
}

const SPEEDS = [
  { label: '1×', minPerSec: 4 },
  { label: '3×', minPerSec: 12 },
  { label: '10×', minPerSec: 40 },
];

/** Map + digital twin. Owns the animation clock so a running animation only re-renders this subtree. */
export const TwinMap = memo(function TwinMap({ evaluation: ev, params, orsKey }: Props) {
  const plan = useMemo(() => funicularPlan(ev, params), [ev, params]);
  const start = Math.min(120, plan ? Math.floor((plan.leaveOriginMin - 10) / 10) * 10 : 120);
  const end = Math.max(450, plan ? Math.ceil((plan.lastReturnMin + 5) / 10) * 10 : 450);

  const [clock, setClock] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showTruck, setShowTruck] = useState(false);
  const clockRef = useRef<number>(start);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - prev) / 1000);
      prev = now;
      let next = clockRef.current + dt * SPEEDS[speed].minPerSec;
      if (next >= end) {
        next = end;
        setPlaying(false);
      }
      clockRef.current = next;
      setClock(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, end]);

  const play = () => {
    if (!playing && (clock === null || clock >= end - 0.01)) {
      const from = plan ? Math.max(start, plan.leaveOriginMin - 5) : start;
      clockRef.current = from;
      setClock(from);
    }
    setPlaying((p) => !p);
  };

  const shown = clock === null ? null : Math.min(end, Math.max(start, clock));
  const r = ev.bestHub.routing;
  const totalStops = new Set(r.tours.flatMap((t) => t.stops.map((s) => s.stopId))).size;
  const deliveredAt = new Map<string, number>();
  for (const t of r.tours) for (const s of t.stops) deliveredAt.set(s.stopId, Math.max(deliveredAt.get(s.stopId) ?? -Infinity, s.arrivalMin));
  const delivered = shown === null ? totalStops : [...deliveredAt.values()].filter((a) => shown >= a).length;

  const marks = plan
    ? [
        { t: plan.leaveOriginMin, label: 'funicular' },
        { t: plan.firstDepartMin, label: 'first tour' },
        { t: plan.lastDeliveryMin, label: 'last drop' },
      ].filter((m) => m.t >= start && m.t <= end)
    : [];

  return (
    <section className="card map-card">
      <div className="card-head">
        <h3>Tours from the city hub</h3>
        <span className="muted">
          {ev.bestHub.vehicle.name} · {plural(r.vehiclesUsed, 'vehicle')} · {plural(r.tours.length, 'tour')} ·{' '}
          {ev.matrixSource === 'ors' ? 'road distances (OpenRouteService)' : 'straight-line × circuity distances'}
        </span>
        <label className="check inline">
          <input type="checkbox" checked={showTruck} onChange={(e) => setShowTruck(e.target.checked)} />
          <span>
            <span className="swatch line dashed" /> Show truck benchmark
          </span>
        </label>
      </div>

      <MapView evaluation={ev} showTruck={showTruck} clockMin={shown} loadMinPerTour={params.loadMinPerTour} orsKey={orsKey} />

      <div className="twin">
        <div className="twin-controls">
          <button className="btn btn-primary" onClick={play} disabled={!plan}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <div className="twin-clock num">{shown === null ? '--:--' : hhmm(Math.floor(shown))}</div>
          <div className="twin-slider">
            <input
              type="range"
              aria-label="Digital twin clock"
              min={start}
              max={end}
              step={1}
              value={shown ?? end}
              onChange={(e) => {
                const v = Number(e.target.value);
                clockRef.current = v;
                setClock(v);
              }}
            />
            <div className="twin-scale num muted">
              <span>{hhmm(start)}</span>
              {marks.map((m) => (
                <span key={m.label} className="twin-mark" style={{ left: `${((m.t - start) / (end - start)) * 100}%` }}>
                  {m.label} {hhmm(m.t)}
                </span>
              ))}
              <span>{hhmm(end)}</span>
            </div>
          </div>
          <div className="seg" role="group" aria-label="Playback speed">
            {SPEEDS.map((s, i) => (
              <button key={s.label} className={i === speed ? 'on' : ''} onClick={() => setSpeed(i)}>
                {s.label}
              </button>
            ))}
          </div>
          <button
            className="btn"
            disabled={clock === null}
            onClick={() => {
              setPlaying(false);
              setClock(null);
            }}
            title="Leave the digital twin and show the static plan"
          >
            Plan view
          </button>
          <div className="twin-count num">
            <strong>
              {delivered} / {totalStops}
            </strong>{' '}
            <span className="muted">shops delivered</span>
          </div>
        </div>
        {plan ? <FunicularStrip plan={plan} clock={shown} ev={ev} /> : <div className="muted">No tours to animate.</div>}
      </div>
    </section>
  );
});
