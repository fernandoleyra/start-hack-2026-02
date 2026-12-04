import { memo, useDeferredValue, useMemo, useState } from 'react';
import type { Evaluation, GlobalParams, ParamMeta } from '../types';
import { chf2, isNum, niceMax, num } from './format';

const SWEEPABLE: (keyof GlobalParams)[] = ['congestionFactor', 'funicularCostPerContainerKm', 'cityHubPalletsPerDay'];
const POINTS = 25;

interface Props {
  params: GlobalParams;
  meta: ParamMeta[];
  run: (params: GlobalParams) => Evaluation | null;
}

interface Pt {
  x: number;
  hub: number;
  truck: number;
  hubOk: boolean;
  truckOk: boolean;
}

const W = 600;
const H = 280;
const M = { l: 48, r: 86, t: 14, b: 40 };

export const BreakEven = memo(function BreakEven({ params, meta, run }: Props) {
  const options = SWEEPABLE.map((k) => meta.find((m) => m.key === k)).filter((m): m is ParamMeta => !!m);
  const [key, setKey] = useState<keyof GlobalParams>('congestionFactor');
  const m = options.find((o) => o.key === key) ?? options[0];
  const deferred = useDeferredValue(params);
  const [hover, setHover] = useState<number | null>(null);

  const pts = useMemo<Pt[]>(() => {
    if (!m || !(m.max > m.min)) return [];
    const out: Pt[] = [];
    for (let i = 0; i < POINTS; i++) {
      const x = m.min + ((m.max - m.min) * i) / (POINTS - 1);
      const ev = run({ ...deferred, [m.key]: x });
      if (!ev) continue;
      const hub = ev.bestHub?.cost.chfPerPallet;
      const truck = ev.truck.chfPerPallet;
      if (!isNum(hub) || !isNum(truck)) continue;
      out.push({ x, hub, truck, hubOk: ev.bestHub.cost.feasible && ev.bestHub.routing.feasible, truckOk: ev.truck.feasible });
    }
    return out;
  }, [deferred, m, run]);

  if (!m) return null;

  const decimals = m.step < 0.1 ? 2 : m.step < 1 ? 1 : 0;
  const fx = (v: number) => num(v, decimals);
  const current = params[m.key];

  const crossings: { x: number; y: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const d0 = pts[i - 1].hub - pts[i - 1].truck;
    const d1 = pts[i].hub - pts[i].truck;
    if (d0 === 0) crossings.push({ x: pts[i - 1].x, y: pts[i - 1].hub });
    else if (d0 * d1 < 0) {
      const f = d0 / (d0 - d1);
      crossings.push({ x: pts[i - 1].x + f * (pts[i].x - pts[i - 1].x), y: pts[i - 1].hub + f * (pts[i].hub - pts[i - 1].hub) });
    }
  }

  const yMax = niceMax(Math.max(1, ...pts.map((p) => Math.max(p.hub, p.truck))) * 1.05);
  const pw = W - M.l - M.r;
  const ph = H - M.t - M.b;
  const sx = (x: number) => M.l + ((x - m.min) / (m.max - m.min)) * pw;
  const sy = (y: number) => M.t + ph - (Math.max(0, y) / yMax) * ph;
  const path = (k: 'hub' | 'truck') => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p[k]).toFixed(1)}`).join(' ');
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => m.min + f * (m.max - m.min));
  const last = pts[pts.length - 1];
  const hp = hover !== null ? pts[hover] : null;

  // keep the two end labels from colliding
  let hubLabelY = last ? sy(last.hub) : 0;
  let truckLabelY = last ? sy(last.truck) : 0;
  if (last && Math.abs(hubLabelY - truckLabelY) < 14) {
    const mid = (hubLabelY + truckLabelY) / 2;
    const hubAbove = last.hub >= last.truck;
    hubLabelY = mid + (hubAbove ? -7 : 7);
    truckLabelY = mid + (hubAbove ? 7 : -7);
  }

  const first = pts[0];
  let verdict: string;
  if (pts.length < 2) verdict = 'Not enough valid points to draw the sweep.';
  else if (crossings.length) {
    const c = crossings[0];
    const hubCheaperBefore = first.hub < first.truck;
    verdict = `Break-even at ${m.label.toLowerCase()} ≈ ${fx(c.x)}${m.unit ? ' ' + m.unit : ''}: the hub chain is cheaper ${hubCheaperBefore ? 'below' : 'above'} it, the truck ${hubCheaperBefore ? 'above' : 'below'}.`;
  } else {
    verdict =
      first.hub <= first.truck
        ? `No crossover in this range: the hub chain stays cheaper from ${fx(m.min)} to ${fx(m.max)}.`
        : `No crossover in this range: the truck stays cheaper from ${fx(m.min)} to ${fx(m.max)}.`;
  }
  const anyInfeasible = pts.some((p) => !p.hubOk || !p.truckOk);

  return (
    <section className="card span-2">
      <div className="card-head">
        <h3>Break-even</h3>
        <label className="inline-select">
          <span className="muted">Sweep</span>
          <select
            value={m.key}
            onChange={(e) => {
              setKey(e.target.value as keyof GlobalParams);
              setHover(null);
            }}
          >
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="be-verdict">{verdict}</p>

      <div className="legend">
        <span className="legend-item">
          <span className="swatch line" style={{ background: 'var(--hub)' }} />
          Hub chain
        </span>
        <span className="legend-item">
          <span className="swatch line" style={{ background: 'var(--truck)' }} />
          Truck today
        </span>
        <span className="legend-item muted">CHF per pallet · all other assumptions as set on the left</span>
      </div>

      <div className="chart-wrap">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Cost per pallet of hub chain and truck across ${m.label}`}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            if (!pts.length) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * W;
            let best = 0;
            for (let i = 1; i < pts.length; i++) if (Math.abs(sx(pts[i].x) - px) < Math.abs(sx(pts[best].x) - px)) best = i;
            setHover(best);
          }}
        >
          {yTicks.map((t, i) => (
            <g key={i}>
              <line x1={M.l} x2={W - M.r} y1={sy(t)} y2={sy(t)} className={i === 0 ? 'axis-line' : 'grid-line'} />
              <text x={M.l - 8} y={sy(t) + 4} textAnchor="end" className="tick">
                {num(t, Number.isInteger(t) ? 0 : t < 10 ? 2 : 1)}
              </text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={i} x={sx(t)} y={H - M.b + 16} textAnchor="middle" className="tick">
              {fx(t)}
            </text>
          ))}
          <text x={M.l + pw / 2} y={H - 4} textAnchor="middle" className="axis-title">
            {m.label}
            {m.unit ? ` (${m.unit})` : ''}
          </text>

          {isNum(current) && current >= m.min && current <= m.max && (
            <g>
              <line x1={sx(current)} x2={sx(current)} y1={M.t} y2={M.t + ph} className="now-line" />
              <text x={sx(current)} y={M.t + 10} dx={sx(current) > W - M.r - 70 ? -5 : 5} textAnchor={sx(current) > W - M.r - 70 ? 'end' : 'start'} className="tick">
                current {fx(current)}
              </text>
            </g>
          )}

          {pts.length > 1 && (
            <>
              <path d={path('truck')} fill="none" stroke="var(--truck)" strokeWidth={2} strokeLinejoin="round" />
              <path d={path('hub')} fill="none" stroke="var(--hub)" strokeWidth={2} strokeLinejoin="round" />
            </>
          )}
          {pts.map((p, i) => (
            <g key={i}>
              {!p.hubOk && <circle cx={sx(p.x)} cy={sy(p.hub)} r={3.5} fill="var(--surface)" stroke="var(--hub)" strokeWidth={1.5} />}
              {!p.truckOk && <circle cx={sx(p.x)} cy={sy(p.truck)} r={3.5} fill="var(--surface)" stroke="var(--truck)" strokeWidth={1.5} />}
            </g>
          ))}

          {last && (
            <>
              <text x={W - M.r + 8} y={hubLabelY + 4} className="end-label">
                Hub {chf2(last.hub)}
              </text>
              <text x={W - M.r + 8} y={truckLabelY + 4} className="end-label">
                Truck {chf2(last.truck)}
              </text>
            </>
          )}

          {crossings.map((c, i) => (
            <g key={i}>
              <circle cx={sx(c.x)} cy={sy(c.y)} r={6} fill="var(--surface)" stroke="var(--text)" strokeWidth={2} />
              <text x={sx(c.x)} y={sy(c.y) - 12} textAnchor="middle" className="cross-label">
                break-even {fx(c.x)}
              </text>
            </g>
          ))}

          {hp && (
            <g pointerEvents="none">
              <line x1={sx(hp.x)} x2={sx(hp.x)} y1={M.t} y2={M.t + ph} className="cross-hair" />
              <circle cx={sx(hp.x)} cy={sy(hp.truck)} r={4.5} fill="var(--truck)" stroke="var(--surface)" strokeWidth={2} />
              <circle cx={sx(hp.x)} cy={sy(hp.hub)} r={4.5} fill="var(--hub)" stroke="var(--surface)" strokeWidth={2} />
            </g>
          )}
        </svg>
        {hp && (
          <div className="tip chart-tip" style={{ left: `${(sx(hp.x) / W) * 100}%`, transform: sx(hp.x) > W * 0.6 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}>
            <strong className="num">
              {m.label}: {fx(hp.x)} {m.unit}
            </strong>
            <span className="num">
              <span className="swatch sm" style={{ background: 'var(--hub)' }} />
              Hub chain {chf2(hp.hub)}
              {!hp.hubOk && ' (late)'}
            </span>
            <span className="num">
              <span className="swatch sm" style={{ background: 'var(--truck)' }} />
              Truck {chf2(hp.truck)}
              {!hp.truckOk && ' (not feasible)'}
            </span>
            <span className="num muted">
              {hp.hub <= hp.truck ? 'Hub cheaper by ' : 'Truck cheaper by '}
              {chf2(Math.abs(hp.truck - hp.hub))}
            </span>
          </div>
        )}
      </div>
      {anyInfeasible && <div className="muted small">Hollow points: the plan misses a delivery deadline at that value.</div>}
    </section>
  );
});
