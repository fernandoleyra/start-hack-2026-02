import { memo } from 'react';
import type { Evaluation, GlobalParams, Scenario } from '../types';
import { chf0, chf2, hhmm, isNum, num, pct, tourColor } from './format';

export const VehicleTable = memo(function VehicleTable({ evaluation: ev }: { evaluation: Evaluation }) {
  return (
    <section className="card">
      <div className="card-head">
        <h3>Last-mile vehicle comparison</h3>
        <span className="muted">same hub chain, different vehicle from the city hub</span>
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th>Vehicle</th>
            <th className="r">Vehicles</th>
            <th className="r">Tours</th>
            <th className="r">km</th>
            <th className="r">CHF / pallet</th>
            <th className="r">kg CO₂e / pallet</th>
            <th>On time</th>
          </tr>
        </thead>
        <tbody>
          {ev.hubOptions.map((o) => {
            const best = o === ev.bestHub || o.vehicle.id === ev.bestHub.vehicle.id;
            const ok = o.routing.feasible && o.cost.feasible;
            return (
              <tr key={o.vehicle.id} className={(best ? 'row-best ' : '') + (ok ? '' : 'row-dim')} title={o.cost.notes.join('\n')}>
                <td>
                  {o.vehicle.name}
                  {best && <span className="tag tag-hub">best</span>}
                  <div className="muted cell-sub num">
                    {o.vehicle.capacityPallets} pallets · {o.vehicle.powertrain}
                  </div>
                </td>
                <td className="r num">{num(o.routing.vehiclesUsed)}</td>
                <td className="r num">{num(o.routing.tours.length)}</td>
                <td className="r num">{num(o.routing.totalKm, 1)}</td>
                <td className="r num strong">{chf2(o.cost.chfPerPallet)}</td>
                <td className="r num">{num(o.cost.co2KgPerPallet, 2)}</td>
                <td>
                  {ok ? (
                    <span className="status ok">yes</span>
                  ) : (
                    <span className="status bad">
                      {o.routing.lateStopIds.length ? `${o.routing.lateStopIds.length} late` : 'not feasible'}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
          {ev.hubOptions.length === 0 && (
            <tr>
              <td colSpan={7} className="muted">
                Select at least one last-mile vehicle.
              </td>
            </tr>
          )}
          <tr className="row-truck" title={ev.truck.notes.join('\n')}>
            <td>
              Truck today (direct from origin)
              <div className="muted cell-sub">benchmark, no hub chain</div>
            </td>
            <td className="r num">{num(ev.truck.vehiclesUsed)}</td>
            <td className="r num">{num(ev.truck.tours)}</td>
            <td className="r num">{num(ev.truck.vehicleKm, 1)}</td>
            <td className="r num strong">{chf2(ev.truck.chfPerPallet)}</td>
            <td className="r num">{num(ev.truck.co2KgPerPallet, 2)}</td>
            <td>{ev.truck.feasible ? <span className="status ok">yes</span> : <span className="status bad">not feasible</span>}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
});

function stopName(scenario: Scenario, id: string): string {
  return scenario.stops.find((s) => s.id === id)?.name ?? id;
}

export const TourSchedule = memo(function TourSchedule({ evaluation: ev, params }: { evaluation: Evaluation; params: GlobalParams }) {
  const r = ev.bestHub.routing;
  const cap = ev.bestHub.vehicle.capacityPallets;
  const tours = [...r.tours].sort((a, b) => a.vehicleIndex - b.vehicleIndex || a.tripIndex - b.tripIndex);
  const shipperColor = (id: string) => ev.scenario.shippers.find((s) => s.id === id)?.color ?? 'var(--text-muted)';

  return (
    <section className="card">
      <div className="card-head">
        <h3>Tour schedule</h3>
        <span className="muted">
          {ev.bestHub.vehicle.name} from {ev.scenario.cityHub.name}
        </span>
      </div>
      {tours.length === 0 && <div className="muted">No tours — nothing to deliver.</div>}
      <div className="tours">
        {tours.map((t) => {
          const loadPct = cap > 0 ? Math.min(100, (t.loadPallets / cap) * 100) : 0;
          return (
            <div className="tour" key={`${t.vehicleIndex}-${t.tripIndex}`}>
              <div className="tour-head">
                <span className="tour-chip" style={{ background: tourColor(t.vehicleIndex) }}>
                  V{t.vehicleIndex + 1}
                </span>
                <strong>
                  Vehicle {t.vehicleIndex + 1} · tour {t.tripIndex + 1}
                </strong>
                <span className="muted num">
                  {num(t.km, 1)} km · {num(t.driveMin)} min driving · {num(t.serviceMin)} min at stops
                </span>
                <span className="tour-load num" title="load vs. capacity">
                  <span className="meter">
                    <span style={{ width: `${loadPct}%`, background: tourColor(t.vehicleIndex) }} />
                  </span>
                  {num(t.loadPallets)} / {num(cap)} pallets
                </span>
              </div>
              <ol className="tour-steps">
                <li>
                  <span className="t num">{hhmm(t.departMin)}</span>
                  <span>
                    Depart hub <span className="muted">(loading from {hhmm(t.departMin - params.loadMinPerTour)})</span>
                  </span>
                </li>
                {t.stops.map((s, i) => (
                  <li key={s.stopId + i} className={s.late ? 'late' : ''}>
                    <span className="t num">{hhmm(s.arrivalMin)}</span>
                    <span>
                      {stopName(ev.scenario, s.stopId)}
                      {s.late && <span className="tag tag-bad">late</span>}
                    </span>
                    <span className="num muted step-pal">
                      {s.shipperIds.map((id) => (
                        <span key={id} className="swatch sm round" style={{ background: shipperColor(id) }} />
                      ))}
                      {num(s.pallets)} pal
                    </span>
                  </li>
                ))}
                <li>
                  <span className="t num">{hhmm(t.returnMin)}</span>
                  <span>Back at hub</span>
                </li>
              </ol>
            </div>
          );
        })}
      </div>
    </section>
  );
});

export const ConsolidationCard = memo(function ConsolidationCard({ evaluation: ev }: { evaluation: Evaluation }) {
  const c = ev.consolidation;
  if (!c) return null;
  const shipperName = (id: string) => ev.scenario.shippers.find((s) => s.id === id)?.name ?? id;
  const good = isNum(c.savingChf) && c.savingChf >= 0;
  const delta = (a: number, b: number) => (isNum(a) && isNum(b) ? a - b : NaN);
  return (
    <section className="card">
      <div className="card-head">
        <h3>Consolidation: two shippers, one set of tours</h3>
        <span className="muted">last mile from the city hub</span>
      </div>
      <div className={'conso-hero ' + (good ? 'is-good' : 'is-bad')}>
        <div className="num conso-big">
          {chf0(Math.abs(c.savingChf))} CHF {good ? 'saved' : 'extra'} per day
        </div>
        <div className="num">
          {pct(Math.abs(c.savingPct))} {good ? 'lower' : 'higher'} cost when both shippers share vehicles
        </div>
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th />
            <th className="r">Tours</th>
            <th className="r">km</th>
            <th className="r">CHF</th>
          </tr>
        </thead>
        <tbody>
          {c.separate.map((s) => (
            <tr key={s.shipperId} className="row-sub">
              <td>
                {shipperName(s.shipperId)} alone
                <div className="muted cell-sub">{s.option.vehicle.name}</div>
              </td>
              <td className="r num">{num(s.option.routing.tours.length)}</td>
              <td className="r num">{num(s.option.routing.totalKm, 1)}</td>
              <td className="r num">{chf0(s.option.cost.totalChf)}</td>
            </tr>
          ))}
          <tr>
            <td>Separate, total</td>
            <td className="r num">{num(c.separateTours)}</td>
            <td className="r num">{num(c.separateKm, 1)}</td>
            <td className="r num">{chf0(c.separateTotalChf)}</td>
          </tr>
          <tr className="row-best">
            <td>
              Combined
              <div className="muted cell-sub">{ev.bestHub.vehicle.name}</div>
            </td>
            <td className="r num">{num(c.combinedTours)}</td>
            <td className="r num">{num(c.combinedKm, 1)}</td>
            <td className="r num strong">{chf0(c.combinedTotalChf)}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td>Difference</td>
            <td className="r num">{num(delta(c.combinedTours, c.separateTours))}</td>
            <td className="r num">{num(delta(c.combinedKm, c.separateKm), 1)}</td>
            <td className="r num">{chf0(delta(c.combinedTotalChf, c.separateTotalChf))}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
});
