import type { ReactNode } from 'react';
import type { Evaluation, GlobalParams } from '../types';
import { fin, fmtChf, fmtClock, fmtNum, fmtPct, safeDiv, serviceArea } from '../model/business';
import './insights.css';

function Tag({ kind }: { kind: 'live' | 'assumption' }) {
  return (
    <span className={`ins-tag is-${kind}`} title={kind === 'live' ? 'Computed from the live model on the Model tab' : 'Our assumption or target, to be confirmed in the setup phase'}>
      {kind === 'live' ? 'live model' : 'assumption'}
    </span>
  );
}

function Kpi(props: { name: string; value: ReactNode; baseline: ReactNode; target: ReactNode; measured: string }) {
  return (
    <div className="ins-kpi">
      <div className="ins-stat-label">{props.name}</div>
      <div className="ins-stat-value">{props.value}</div>
      <div className="ins-stat-note">{props.baseline}</div>
      <div className="ins-kpi-target">
        <b>Target:</b> {props.target}
        <div className="muted">Measured by: {props.measured}</div>
      </div>
    </div>
  );
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtNum(n)} ${n === 1 ? one : many}`;
}

const PHASES = [
  { key: 'p0', name: 'Setup', from: 0, weeks: 4, cls: 'f-track' },
  { key: 'p1', name: 'Step 1 · one shipper', from: 4, weeks: 8, cls: 'f-hub' },
  { key: 'p2', name: 'Step 2 · second shipper', from: 12, weeks: 8, cls: 'f-accent' },
] as const;

export function Pilot(props: { evaluation: Evaluation; params: GlobalParams }) {
  const { evaluation: ev, params } = props;
  const sc = ev?.scenario;
  const hub = ev?.bestHub?.cost;
  const truck = ev?.truck;
  const pallets = Math.max(0, fin(ev?.pallets));

  if (!sc || !hub || !truck || pallets <= 0) {
    return (
      <div className="ins">
        <div className="card">
          <h2>Pilot design</h2>
          <p className="muted">No pallets in the current scenario. Activate at least one shipper on the Model tab; the pilot is sized from the modelled scenario.</p>
        </div>
      </div>
    );
  }

  // ---- scope, from the scenario
  const active = new Set(ev.activeShipperIds ?? []);
  const palletsOf = (shipperId: string) => sc.stops.reduce((s, st) => s + fin(st.demand?.[shipperId]), 0);
  const stopsOf = (ids: string[]) => sc.stops.filter((st) => ids.some((id) => fin(st.demand?.[id]) > 0));
  const activeShippers = sc.shippers.filter((s) => active.has(s.id));
  const activeStops = stopsOf(activeShippers.map((s) => s.id));
  const area = serviceArea(activeStops.length ? activeStops : sc.stops, sc.cityHub?.pos);
  const first = activeShippers[0] ?? sc.shippers[0];
  const second = sc.shippers.find((s) => s.id !== first?.id);
  const firstPallets = first ? palletsOf(first.id) : pallets;
  const secondPallets = second ? palletsOf(second.id) : 0;
  const secondActive = !!second && active.has(second.id);
  const deadline = Math.max(0, ...activeStops.map((s) => fin(s.deadlineMin)));
  const kindText = area.kinds.map((k) => `${k.count} × ${k.kind}`).join(', ');

  // ---- fleet, from the best hub option
  const veh = ev.bestHub.vehicle;
  const tours = ev.bestHub.routing?.tours ?? [];
  const vehicles = Math.max(0, fin(hub.vehiclesUsed));
  const tourCount = fin(hub.tours) || tours.length;
  const tourStops = tours.flatMap((t) => t.stops ?? []);
  const visited = new Set(tourStops.map((s) => s.stopId));
  const lateIds = new Set(tourStops.filter((s) => s.late).map((s) => s.stopId));
  const onTimePct = safeDiv(visited.size - lateIds.size, visited.size) * 100;
  const firstDepart = tours.length ? Math.min(...tours.map((t) => fin(t.departMin))) : null;
  const lastArrival = tourStops.length ? Math.max(...tourStops.map((s) => fin(s.arrivalMin))) : null;
  const slackMin = lastArrival !== null && deadline > 0 ? deadline - lastArrival : null;
  const toursPerVehicle = safeDiv(tourCount, vehicles);
  const kmPerPalletHub = safeDiv(hub.vehicleKm, pallets);
  const kmPerPalletTruck = safeDiv(truck.vehicleKm, pallets);
  const transitMin = safeDiv(fin(sc.mainHaulKm), fin(params.funicularSpeedKmh)) * 60;
  const containers = Math.ceil(safeDiv(pallets, fin(params.palletsPerContainer)));
  const saving = fin(ev.savingPerPallet);
  const cons = ev.consolidation;
  const hubShare = safeDiv(pallets, fin(params.cityHubPalletsPerDay)) * 100;

  // ---- timeline geometry
  const W = 720;
  const tx0 = 8;
  const tx1 = 712;
  const wk = (w: number) => tx0 + (w / 20) * (tx1 - tx0);

  return (
    <div className="ins">
      <div>
        <h2>Pilot design</h2>
        <p className="muted ins-lead">
          A 20-week pilot built around the scenario on the Model tab: <b>{sc.name}</b>. Scope, fleet and KPI baselines are <Tag kind="live" />;
          durations, targets and thresholds are <Tag kind="assumption" /> to be agreed with the partners. No partnership named here exists yet;
          organisations are listed as roles to fill.
        </p>
      </div>

      {/* ---------------------------------------------------------------- scope + fleet */}
      <div className="ins-grid">
        <section className="card">
          <h3>Scope</h3>
          <dl className="ins-dl">
            <dt>Service area</dt>
            <dd>
              {plural(area.stopCount, 'shop')} within {fmtNum(area.radiusKm, 1)} km of their common centre
              {area.hubToCentreKm > 0 ? `, about ${fmtNum(area.hubToCentreKm, 1)} km ${area.bearing} of the city hub (straight line)` : ''}
              {area.postcodes.length ? `; postcodes ${area.postcodes.join(', ')}` : ''}. <Tag kind="live" />
            </dd>
            <dt>Receivers</dt>
            <dd>{kindText || `${fmtNum(area.stopCount)} shops`}</dd>
            <dt>Shippers</dt>
            <dd>
              {activeShippers.map((s) => `${s.name} (${s.goods}, ${fmtNum(palletsOf(s.id))} pallets)`).join('; ') || 'none active'}
            </dd>
            <dt>Volume</dt>
            <dd>
              {fmtNum(pallets)} pallets per delivery day, all due before {fmtClock(deadline)}; {fmtNum(containers)} funicular containers at{' '}
              {fmtNum(params.palletsPerContainer, params.palletsPerContainer % 1 ? 1 : 0)} pallet(s) each.
            </dd>
            <dt>From</dt>
            <dd>{sc.origin?.name}</dd>
            <dt>Via</dt>
            <dd>
              {sc.cityHub?.name}. The pilot uses {fmtPct(hubShare, hubShare < 10 ? 1 : 0)} of the {fmtNum(params.cityHubPalletsPerDay)} pallets/day the
              cost model spreads the hub rent over, so pilot cost per pallet will sit above the modelled figure unless the space is shared.
            </dd>
          </dl>
        </section>

        <section className="card">
          <h3>Last-mile fleet</h3>
          <dl className="ins-dl">
            <dt>Vehicle</dt>
            <dd>
              {veh?.name} ({veh?.powertrain}, {fmtNum(veh?.gvwTonnes, 1)} t, {fmtNum(veh?.capacityPallets)} pallets) — cheapest feasible option of{' '}
              {fmtNum(ev.hubOptions?.length ?? 1)} compared. <Tag kind="live" />
            </dd>
            <dt>Vehicles, tours</dt>
            <dd>
              {plural(vehicles, 'vehicle')}, {plural(tourCount, 'tour')} ({fmtNum(toursPerVehicle, 1)} per vehicle), {fmtNum(hub.vehicleKm, 1)} vehicle-km
              per day.
            </dd>
            <dt>Timing</dt>
            <dd>
              First departure {fmtClock(firstDepart)}, last delivery {fmtClock(lastArrival)}
              {slackMin !== null ? (slackMin >= 0 ? `, ${fmtNum(slackMin)} min before the deadline` : `, ${fmtNum(-slackMin)} min AFTER the deadline`) : ''}.
            </dd>
            <dt>Night rule</dt>
            <dd>
              {veh?.nightBanApplies
                ? `This vehicle is over 3.5 t and may not drive 22:00–${fmtClock(params.nightBanEndMin)}; departures must respect that.`
                : `At ${fmtNum(veh?.gvwTonnes, 1)} t the vehicle is not subject to the 22:00–${fmtClock(params.nightBanEndMin)} ban for heavy trucks.`}
            </dd>
            <dt>Reserve</dt>
            <dd>
              One spare vehicle and a stand-by driver for the first four weeks of each step. <Tag kind="assumption" />
            </dd>
          </dl>
          {!hub.feasible ? (
            <p className="ins-bad" style={{ marginTop: 10 }}>
              The modelled plan misses {plural(lateIds.size || ev.bestHub.routing?.lateStopIds?.length || 1, 'deadline')}. Do not start the pilot with these settings:
              add a vehicle, start earlier or reduce the stop list on the Model tab first.
            </p>
          ) : null}
        </section>
      </div>

      {/* ---------------------------------------------------------------- main haul emulation */}
      <section className="card">
        <h3>The funicular does not exist yet: how the pilot stands in for it</h3>
        <p className="muted ins-sub">
          The pilot tests everything around the line: bundling, container handling, the city hub and the last mile. The main haul is emulated by a
          shuttle truck. That is exactly the leg the funicular replaces, so shuttle cost and emissions are reported separately and not held against
          the concept.
        </p>
        <div className="ins-chain">
          <div className="ins-chain-step">
            <b>Bundling</b>
            {sc.origin?.name}: pallets from {activeShippers.length > 1 ? `${activeShippers.length} shippers` : first?.name ?? 'the shipper'} sorted by
            tour into containers the evening before.
          </div>
          <div className="ins-chain-step is-emulated">
            <b>Main haul, emulated</b>
            Shuttle truck over {fmtNum(sc.mainHaulKm, 1)} km to the city edge. Final system: funicular, {fmtNum(transitMin)} min at{' '}
            {fmtNum(params.funicularSpeedKmh)} km/h. <Tag kind="live" />
          </div>
          <div className="ins-chain-step">
            <b>City hub</b>
            {sc.cityHub?.name}: a rented micro-hub of a few hundred m², cross-dock only, {fmtNum(params.cityHubHandlingMinPerPallet, 1)} min handling per
            pallet in the model. <Tag kind="live" />
          </div>
          <div className="ins-chain-step">
            <b>Last mile</b>
            {plural(tourCount, 'tour')} with {veh?.name}, from {fmtClock(firstDepart)}, last shop served by {fmtClock(lastArrival)}.
          </div>
        </div>
        <ul className="ins-list" style={{ marginTop: 12 }}>
          <li>
            <b>Shuttle timing.</b> A truck over 3.5 t may not drive 22:00–{fmtClock(params.nightBanEndMin)}. The shuttle therefore arrives at the micro-hub
            before 22:00 for goods that can stage overnight, or runs with vehicles up to 3.5 t for goods baked or picked at night. Whether a night
            permit is available for fresh food has to be clarified with the canton in the setup phase. <Tag kind="assumption" />
          </li>
          <li>
            <b>What transfers to the real system.</b> Handling minutes per pallet, damage rate, hub dwell time, last-mile cost and punctuality carry
            over one to one. Main-haul cost and CO2 do not: for those the Model tab's funicular tariff stays an assumption until the line is priced.
          </li>
          <li>
            <b>Containers.</b> Use the planned container footprint from day one (roll cages or a mock-up box on a pallet base), so transfer times are
            measured on the real handling unit.
          </li>
        </ul>
      </section>

      {/* ---------------------------------------------------------------- timeline */}
      <section className="card">
        <h3>Timeline: 20 weeks, three phases, three gates</h3>
        <svg className="ins-svg" viewBox={`0 0 ${W} 92`} role="img" aria-label="Pilot timeline: weeks 1 to 4 setup, weeks 5 to 12 step 1, weeks 13 to 20 step 2, with decision gates after weeks 4, 12 and 20">
          {PHASES.map((p) => (
            <g key={p.key}>
              <rect x={wk(p.from) + 2} y={22} width={wk(p.from + p.weeks) - wk(p.from) - 4} height={30} rx={5} className={p.cls} />
              <text x={wk(p.from) + 12} y={42} className={p.key === 'p0' ? undefined : 't-inv'}>
                {p.name}
              </text>
              <text x={wk(p.from) + 2} y={14} className="t-muted">
                Weeks {p.from + 1}–{p.from + p.weeks}
              </text>
            </g>
          ))}
          {[4, 12, 20].map((w, i) => {
            const x = Math.min(wk(w), tx1 - 7);
            return (
              <g key={w}>
                <path d={`M ${x} 58 l 7 9 l -7 9 l -7 -9 z`} className="f-truck" />
                <text x={x - 12} y={72} textAnchor="end" className="t-muted">
                  Gate {i + 1}
                </text>
              </g>
            );
          })}
          <line x1={tx0} x2={tx1} y1={88} y2={88} className="s-axis" />
        </svg>
        <div className="ins-phases">
          <div className="ins-phase p0">
            <b>Setup, 4 weeks</b> <Tag kind="assumption" />
            <ul>
              <li>Lease the micro-hub; agree access and loading hours with the landlord.</li>
              <li>Sign up the {fmtNum(area.stopCount)} shops; agree key or drop-box handover for delivery before opening.</li>
              <li>Hire or contract {plural(vehicles, 'vehicle')} of type {veh?.name}; train drivers on the route.</li>
              <li>Record four weeks of today's truck deliveries as the baseline (cost, arrival times, km).</li>
              <li>Gate 1: hub, vehicles, baseline data and all shop agreements in place.</li>
            </ul>
          </div>
          <div className="ins-phase p1">
            <b>Step 1, 8 weeks</b> <Tag kind="assumption" />
            <ul>
              <li>
                {first?.name ?? 'First shipper'} only: {fmtNum(firstPallets)} pallets of {first?.goods ?? 'goods'} per day before {fmtClock(deadline)}.
              </li>
              <li>Two weeks parallel run with the existing truck as fallback, then the hub chain alone.</li>
              <li>Weekly review of the KPIs below; route and loading sequence adjusted once a week, not daily.</li>
              <li>Gate 2: step-1 targets met for four consecutive weeks.</li>
            </ul>
          </div>
          <div className="ins-phase p2">
            <b>Step 2, 8 weeks</b> <Tag kind="assumption" />
            <ul>
              <li>
                {second
                  ? `Add ${second.name}: ${fmtNum(secondPallets)} pallets of ${second.goods} per day on the same tours.`
                  : 'Add a second shipper with different goods on the same tours.'}
              </li>
              <li>
                {cons ? (
                  <>
                    Model expectation: {fmtNum(cons.combinedTours)} shared tours instead of {fmtNum(cons.separateTours)}, {fmtChf(cons.savingChf, 0)} per day (
                    {fmtPct(cons.savingPct)}) saved against separate tours. <Tag kind="live" />
                  </>
                ) : secondActive ? (
                  'Shared tours are already in the modelled fleet above.'
                ) : (
                  'Activate the second shipper on the Model tab to see the expected saving from shared tours.'
                )}
              </li>
              <li>Mixed loads: produce needs a temperature-controlled compartment and separation from bakery goods.</li>
              <li>Gate 3: go / no-go on a permanent service and on sizing the first funicular-fed hub.</li>
            </ul>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- KPIs */}
      <section className="card">
        <h3>KPIs and targets</h3>
        <p className="muted ins-sub">
          Large figure: what the model predicts for the current settings <Tag kind="live" />. Targets allow a tolerance on top{' '}
          <Tag kind="assumption" />. The truck figure is replaced by the measured baseline after the setup phase.
        </p>
        <div className="ins-grid-3">
          <Kpi
            name="Cost per pallet, door to door"
            value={fmtChf(hub.chfPerPallet)}
            baseline={`Truck benchmark ${fmtChf(truck.chfPerPallet)} (${saving >= 0 ? 'chain cheaper by' : 'chain dearer by'} ${fmtChf(Math.abs(saving))})`}
            target={`at most ${fmtChf(fin(hub.chfPerPallet) * 1.1)} excluding the shuttle leg (model + 10%)`}
            measured="weekly cost ledger by leg"
          />
          <Kpi
            name={`On time before ${fmtClock(deadline)}`}
            value={fmtPct(onTimePct)}
            baseline={`${fmtNum(visited.size - lateIds.size)} of ${fmtNum(visited.size)} stops in the modelled plan${slackMin !== null && slackMin >= 0 ? `, ${fmtNum(slackMin)} min slack at the last stop` : ''}`}
            target="at least 98% of deliveries, and no shop late twice in a month"
            measured="driver app timestamp at each drop"
          />
          <Kpi
            name="Vehicle-km per pallet"
            value={`${fmtNum(kmPerPalletHub, 2)} km`}
            baseline={`Truck benchmark ${fmtNum(kmPerPalletTruck, 2)} km per pallet`}
            target={`at most ${fmtNum(kmPerPalletHub * 1.1, 2)} km in the city (model + 10%)`}
            measured="vehicle telematics, last mile only"
          />
          <Kpi
            name="CO2e per pallet"
            value={`${fmtNum(hub.co2KgPerPallet, 2)} kg`}
            baseline={`Truck benchmark ${fmtNum(truck.co2KgPerPallet, 2)} kg (${fmtPct(ev.co2SavingPct)} less in the model)`}
            target="last mile at model value; shuttle leg reported separately"
            measured="km and kWh logs × emission factors of the Model tab"
          />
          <Kpi
            name="Tours per vehicle per morning"
            value={fmtNum(toursPerVehicle, 1)}
            baseline={`${plural(tourCount, 'tour')} on ${plural(vehicles, 'vehicle')}`}
            target={`${fmtNum(Math.max(1, Math.round(toursPerVehicle)))} or more without breaching the deadline`}
            measured="dispatch log"
          />
          <Kpi
            name="Transfer quality"
            value="not in model"
            baseline="Two extra handlings per pallet compared with a direct truck"
            target="damaged or rejected pallets at most 0.5%; hub handling at most the modelled minutes per pallet"
            measured="receiver sign-off, hub stopwatch sample"
          />
        </div>
      </section>

      {/* ---------------------------------------------------------------- stakeholders + risks */}
      <div className="ins-grid">
        <section className="card">
          <h3>Who has to be at the table</h3>
          <p className="muted ins-sub">Roles to fill. None of these parties has been approached.</p>
          <div className="ins-table-wrap">
            <table className="ins-table">
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Needed for</th>
                  <th>What they get</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="ins-seg-name">City of Zurich (transport and civil engineering offices)</td>
                  <td>Loading-zone use before 07:00, night-delivery conditions, later the zero-emission zone rules</td>
                  <td>Measured truck-km and noise data from a real neighbourhood</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Shippers{activeShippers.length ? `: ${sc.shippers.map((s) => s.name).join(', ')}` : ''}</td>
                  <td>Volume, earlier cut-off times, goods in the pilot handling unit</td>
                  <td>Cost and punctuality comparison against their own truck run</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Shop owners ({fmtNum(area.stopCount)})</td>
                  <td>Access before opening, sign-off of each delivery, feedback</td>
                  <td>Goods on the shelf before {fmtClock(deadline)}, one delivery instead of several</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Hub landlord at the city edge</td>
                  <td>A few hundred m² with ramp or level access, usable from 04:00</td>
                  <td>A short lease with an option to extend</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Rail freight operator (e.g. SBB Cargo)</td>
                  <td>Rail feed into the countryside hub in the final system; not needed for the pilot itself</td>
                  <td>Early view of volumes for a later rail-fed hub</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Last-mile carrier</td>
                  <td>Vehicles, drivers, insurance if the operator does not run its own fleet</td>
                  <td>A paid minimum shift ({fmtNum(params.minPaidHoursPerVehicle, 1)} h per vehicle in the model)</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <h3>Risks and mitigations</h3>
          <div className="ins-table-wrap">
            <table className="ins-table">
              <thead>
                <tr>
                  <th>Risk</th>
                  <th>Mitigation</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="ins-seg-name">Nobody at the shop before opening</td>
                  <td>Key safe, coded delivery box or agreed drop zone per shop, signed off in setup; photo proof of delivery; shops without a solution are not in step 1.</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Transfer damage to fresh goods</td>
                  <td>Goods stay in one container from bundling hub to vehicle; no re-stacking at the city hub; damage logged per handling point so the cause is visible.</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Cold chain for produce (step 2)</td>
                  <td>Insulated containers with temperature loggers; hub dwell time capped; produce loaded last, delivered first; step 2 does not start until loggers show a clean week.</td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Noise at night</td>
                  <td>
                    {veh?.powertrain === 'diesel' ? 'The chosen vehicle is diesel: this is a real exposure; consider the electric option on the Model tab.' : `${veh?.powertrain === 'e-assist' ? 'Assisted' : 'Electric'} vehicle, no engine noise.`}{' '}
                    Rubber-wheeled roll cages, no tail-lift alarms, a resident hotline; complaints are a KPI reviewed weekly.
                  </td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Hub capacity and timing</td>
                  <td>
                    {fmtNum(pallets)} pallets must cross the hub between shuttle arrival and {fmtClock(firstDepart)}; at {fmtNum(params.cityHubHandlingMinPerPallet, 1)} min per pallet that
                    is {fmtNum(pallets * fin(params.cityHubHandlingMinPerPallet))} labour minutes. Staff for the peak, pre-sort by tour at the bundling hub.
                  </td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Little slack before the deadline</td>
                  <td>
                    {slackMin === null
                      ? 'Check tour timing on the Model tab.'
                      : slackMin < 0
                        ? `The modelled plan is ${fmtNum(-slackMin)} min late at the last stop. Fix before launch.`
                        : `The modelled plan has ${fmtNum(slackMin)} min of slack at the last stop${slackMin < 20 ? ', which is thin: start earlier or add a vehicle for the first weeks' : ''}. A spare vehicle covers breakdowns.`}
                  </td>
                </tr>
                <tr>
                  <td className="ins-seg-name">Pilot too small to prove the cost</td>
                  <td>
                    Report cost per leg and state hub rent at pilot volume and at the modelled {fmtNum(params.cityHubPalletsPerDay)} pallets/day side by side; do not claim the modelled cost
                    was reached if it was not.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* ---------------------------------------------------------------- go / no-go */}
      <section className="card">
        <h3>Go / no-go after week 20</h3>
        <p className="muted ins-sub">
          Thresholds are our proposal <Tag kind="assumption" />; the cost figures in them are <Tag kind="live" />.
        </p>
        <div className="ins-gate">
          <div className="go">
            <b className="ins-hub">Go, if all hold over the last four weeks</b>
            <ul>
              <li>At least 98% of deliveries before {fmtClock(deadline)}.</li>
              <li>
                Measured cost per pallet, excluding the shuttle, within 10% of the model ({fmtChf(fin(hub.chfPerPallet) * 1.1)} or less)
                {saving > 0 ? ` and, with the modelled funicular tariff added, still below the truck at ${fmtChf(truck.chfPerPallet)}` : ''}.
              </li>
              {saving <= 0 ? (
                <li>
                  The chain is dearer than the truck in the model by {fmtChf(-saving)} per pallet: at least one shipper commits in writing to a price that
                  covers it.
                </li>
              ) : null}
              <li>Damaged or rejected pallets at 0.5% or less; no cold-chain breach in step 2.</li>
              <li>At least 8 in 10 shops and both shippers want to continue.</li>
              <li>Fewer than one noise complaint per month.</li>
            </ul>
          </div>
          <div className="nogo">
            <b className="ins-truck">No-go or redesign, if any holds</b>
            <ul>
              <li>Punctuality below 95% after the parallel-run weeks.</li>
              <li>Hub handling takes more than 1.5 times the modelled {fmtNum(params.cityHubHandlingMinPerPallet, 1)} min per pallet with no path to fix it.</li>
              <li>Step 2 does not reduce tours per pallet against step 1: then bundling, the core of the concept, is not working.</li>
              <li>No shipper is willing to pay a price at or above the measured cost.</li>
              <li>The city withdraws early-morning access to loading zones.</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
