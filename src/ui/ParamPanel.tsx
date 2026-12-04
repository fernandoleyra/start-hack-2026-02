import { memo } from 'react';
import type { GlobalParams, ParamMeta, VehicleType } from '../types';
import { hhmm, num, parseHhmm } from './format';

export type OrsStatus = 'off' | 'loading' | 'ok' | 'failed';

interface Props {
  params: GlobalParams;
  defaults: GlobalParams;
  meta: ParamMeta[];
  onChange: (key: keyof GlobalParams, value: number) => void;
  onReset: () => void;
  vehicles: VehicleType[];
  lastMileIds: string[];
  onToggleVehicle: (id: string) => void;
  truckId: string;
  onTruck: (id: string) => void;
  orsKey: string;
  onOrsKey: (key: string) => void;
  orsStatus: OrsStatus;
  matrixSource: string;
}

function decimalsOf(step: number): number {
  const s = String(step);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

function clamp(v: number, m: ParamMeta): number {
  return Math.min(m.max, Math.max(m.min, v));
}

function isAssumption(source: string | undefined): boolean {
  return !!source && source.trim().toUpperCase().startsWith('ASSUMPTION');
}

function ParamRow({
  m,
  value,
  def,
  onChange,
}: {
  m: ParamMeta;
  value: number;
  def: number;
  onChange: (key: keyof GlobalParams, value: number) => void;
}) {
  const assumed = isAssumption(m.source);
  const modified = value !== def;
  const id = 'p-' + m.key;
  const tip = [m.help, m.source ? 'Source: ' + m.source : ''].filter(Boolean).join('\n');

  const label = (
    <label htmlFor={id} className="param-label" title={tip}>
      {modified && <span className="param-dot" title={`Changed from default (${m.kind === 'time' ? hhmm(def) : def})`} />}
      {m.label}
      {assumed && (
        <span className="tag tag-assumption" title={m.source}>
          assumption
        </span>
      )}
    </label>
  );

  const caption = m.source ? (
    <div className="param-src muted" title={m.source}>
      {m.source}
    </div>
  ) : null;

  if (m.kind === 'toggle') {
    return (
      <div className="param">
        <div className="param-head">
          {label}
          <span className="switch">
            <input id={id} type="checkbox" checked={value >= 0.5} onChange={(e) => onChange(m.key, e.target.checked ? 1 : 0)} />
            <span className="switch-text num">{value >= 0.5 ? 'on' : 'off'}</span>
          </span>
        </div>
        {caption}
      </div>
    );
  }

  return (
    <div className="param">
      <div className="param-head">
        {label}
        <span className="param-val num">
          {m.kind === 'time' ? (
            <input
              type="time"
              aria-label={m.label}
              value={hhmm(value)}
              onChange={(e) => {
                const v = parseHhmm(e.target.value);
                if (v !== null) onChange(m.key, clamp(v, m));
              }}
            />
          ) : (
            <input
              type="number"
              aria-label={m.label}
              value={Number(value.toFixed(Math.max(decimalsOf(m.step), 0) + 2))}
              min={m.min}
              max={m.max}
              step={m.step}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (e.target.value !== '' && Number.isFinite(v)) onChange(m.key, clamp(v, m));
              }}
            />
          )}
          {m.unit && m.kind !== 'time' && <span className="param-unit muted">{m.unit}</span>}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={m.min}
        max={m.max}
        step={m.step}
        value={value}
        onChange={(e) => onChange(m.key, Number(e.target.value))}
      />
      <div className="param-range muted num">
        <span>{m.kind === 'time' ? hhmm(m.min) : num(m.min, decimalsOf(m.step))}</span>
        <span>{m.kind === 'time' ? hhmm(m.max) : num(m.max, decimalsOf(m.step))}</span>
      </div>
      {caption}
    </div>
  );
}

export const ParamPanel = memo(function ParamPanel(p: Props) {
  const groups: string[] = [];
  for (const m of p.meta) if (!groups.includes(m.group)) groups.push(m.group);
  const changed = p.meta.filter((m) => p.params[m.key] !== p.defaults[m.key]).length;

  return (
    <aside className="panel card">
      <div className="panel-head">
        <h2>Assumptions</h2>
        <button className="btn" onClick={p.onReset} title="Reset every parameter and vehicle choice">
          Reset to defaults{changed ? ` (${changed})` : ''}
        </button>
      </div>

      <details className="pgroup" open>
        <summary>Vehicles</summary>
        <div className="pgroup-body">
          <div className="field-label">Last-mile candidates</div>
          {p.vehicles.map((v) => {
            const checked = p.lastMileIds.includes(v.id);
            const last = checked && p.lastMileIds.length === 1;
            return (
              <label key={v.id} className="check" title={v.source ?? ''}>
                <input type="checkbox" checked={checked} disabled={last} onChange={() => p.onToggleVehicle(v.id)} />
                <span>{v.name}</span>
                <span className="muted num check-meta">
                  {num(v.capacityPallets)} pal · {v.powertrain}
                </span>
              </label>
            );
          })}
          <div className="field-label" style={{ marginTop: 10 }}>
            Benchmark truck (today)
          </div>
          <select value={p.truckId} onChange={(e) => p.onTruck(e.target.value)}>
            {p.vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.capacityPallets} pal)
              </option>
            ))}
          </select>
        </div>
      </details>

      {groups.map((g, gi) => {
        const items = p.meta.filter((m) => m.group === g);
        const nChanged = items.filter((m) => p.params[m.key] !== p.defaults[m.key]).length;
        return (
          <details className="pgroup" key={g} open={gi < 2 || g === 'City conditions'}>
            <summary>
              {g}
              <span className="muted pgroup-count">
                {items.length}
                {nChanged ? ` · ${nChanged} changed` : ''}
              </span>
            </summary>
            <div className="pgroup-body">
              {items.map((m) => (
                <ParamRow key={m.key} m={m} value={p.params[m.key]} def={p.defaults[m.key]} onChange={p.onChange} />
              ))}
            </div>
          </details>
        );
      })}

      <details className="pgroup">
        <summary>
          Road distances
          <span className="muted pgroup-count">{p.matrixSource === 'ors' ? 'OpenRouteService' : 'straight line × circuity'}</span>
        </summary>
        <div className="pgroup-body">
          <label className="field-label" htmlFor="ors-key">
            OpenRouteService API key (optional)
          </label>
          <input
            id="ors-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="paste key for real road distances"
            value={p.orsKey}
            onChange={(e) => p.onOrsKey(e.target.value.trim())}
          />
          <div className="param-src muted" style={{ whiteSpace: 'normal' }}>
            {p.orsStatus === 'off' && 'No key: distances are straight-line × road circuity factor. Works offline.'}
            {p.orsStatus === 'loading' && 'Fetching road matrix…'}
            {p.orsStatus === 'ok' && 'Using road distances and geometry from OpenRouteService.'}
            {p.orsStatus === 'failed' && (
              <span className="notice-warn">Road matrix request failed — using the straight-line estimate instead.</span>
            )}
          </div>
          <div className="param-src muted" style={{ whiteSpace: 'normal' }}>
            Stored only in this browser (localStorage).
          </div>
        </div>
      </details>
    </aside>
  );
});
