import { memo } from 'react';
import type { Evaluation } from '../types';
import { chf2, hhmm, isNum, num, pct, plural } from './format';

export const Verdict = memo(function Verdict({ evaluation: ev }: { evaluation: Evaluation }) {
  const hub = ev.bestHub.cost;
  const truck = ev.truck;
  const routing = ev.bestHub.routing;
  const saving = ev.savingPerPallet;
  const hubCheaper = isNum(saving) && saving >= 0;

  const servedStops = new Set(routing.tours.flatMap((t) => t.stops.map((s) => s.stopId)));
  const late = routing.lateStopIds.length;
  const active = ev.scenario.stops.filter((s) => ev.activeShipperIds.some((id) => (s.demand[id] ?? 0) > 0));
  const deadline = active.length ? Math.max(...active.map((s) => s.deadlineMin)) : NaN;
  const onTime = routing.feasible && hub.feasible && late === 0;
  const nStops = servedStops.size || active.length;

  const truckIssue = !truck.feasible;
  const notes = [
    ...hub.notes.map((n) => ({ side: 'hub' as const, text: n })),
    ...truck.notes.map((n) => ({ side: 'truck' as const, text: n })),
  ];

  return (
    <section className="verdict card">
      <div className="verdict-grid">
        <div className="v-cell v-hub">
          <div className="v-label">
            <span className="swatch" style={{ background: 'var(--hub)' }} />
            Hub chain
          </div>
          <div className="v-big num">
            {chf2(hub.chfPerPallet)}
            <span className="v-unit">CHF / pallet</span>
          </div>
          <div className="v-sub num muted">{num(hub.co2KgPerPallet, 2)} kg CO₂e / pallet</div>
        </div>

        <div className="v-cell v-truck">
          <div className="v-label">
            <span className="swatch" style={{ background: 'var(--truck)' }} />
            Truck today
            {truckIssue && <span className="tag tag-bad">not feasible</span>}
            {!truckIssue && truck.vehiclesUsed > 1 && <span className="tag tag-warn">{truck.vehiclesUsed} trucks</span>}
          </div>
          <div className="v-big num">
            {chf2(truck.chfPerPallet)}
            <span className="v-unit">CHF / pallet</span>
          </div>
          <div className="v-sub num muted">
            {num(truck.co2KgPerPallet, 2)} kg CO₂e / pallet · {plural(truck.vehiclesUsed, 'truck')}, {plural(truck.tours, 'tour')}
          </div>
        </div>

        <div className={'v-cell v-saving ' + (hubCheaper ? 'is-good' : 'is-bad')}>
          <div className="v-label">{hubCheaper ? 'Saving with the hub chain' : 'Hub chain costs more'}</div>
          <div className="v-big num">
            {chf2(Math.abs(saving))}
            <span className="v-unit">CHF / pallet</span>
          </div>
          <div className="v-sub num">
            {isNum(ev.savingPct) ? `${pct(Math.abs(ev.savingPct))} ${hubCheaper ? 'cheaper' : 'more expensive'}` : '–'}
            {' · '}
            {isNum(ev.co2SavingPct)
              ? `${pct(Math.abs(ev.co2SavingPct))} ${ev.co2SavingPct >= 0 ? 'less' : 'more'} CO₂e`
              : 'CO₂e –'}
          </div>
        </div>

        <div className="v-cell v-plan">
          <div className="v-label">Best last mile · {plural(ev.pallets, 'pallet')}</div>
          <div className="v-mid">{ev.bestHub.vehicle.name}</div>
          <div className="v-sub num">
            {plural(routing.vehiclesUsed, 'vehicle')} · {plural(routing.tours.length, 'tour')} · {num(routing.totalKm, 1)} km
          </div>
          <div className={'badge ' + (onTime ? 'badge-ok' : 'badge-bad')}>
            {onTime
              ? `On time: all ${nStops} shops before ${hhmm(deadline)}`
              : late > 0
                ? `${late} of ${nStops} shops late (deadline ${hhmm(deadline)})`
                : 'Plan not feasible'}
          </div>
        </div>
      </div>

      {notes.length > 0 && (
        <ul className="verdict-notes">
          {notes.map((n, i) => (
            <li key={i}>
              <span className="swatch" style={{ background: n.side === 'hub' ? 'var(--hub)' : 'var(--truck)' }} />
              <span className="muted">{n.side === 'hub' ? 'Hub chain' : 'Truck'}:</span> {n.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});
