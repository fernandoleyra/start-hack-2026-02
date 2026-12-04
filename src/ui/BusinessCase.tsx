import { useState, type ReactNode } from 'react';
import type { Evaluation, GlobalParams } from '../types';
import {
  LINE_CONTAINERS_PER_HOUR,
  clamp,
  co2ValuePerPallet,
  corridor,
  earnings,
  fin,
  fmtChf,
  fmtChfShort,
  fmtClock,
  fmtNum,
  fmtPct,
  fmtSigned,
  groupPerPallet,
  paybackYears,
  priceAtPremium,
  priceFromSplit,
  rentPerPallet,
  safeDiv,
  utilisationLadder,
} from '../model/business';
import './insights.css';

function Tag({ kind }: { kind: 'live' | 'assumption' }) {
  return (
    <span className={`ins-tag is-${kind}`} title={kind === 'live' ? 'Computed from the live model on the Model tab' : 'Our assumption, not from the organiser data package; edit to test'}>
      {kind === 'live' ? 'live model' : 'assumption'}
    </span>
  );
}

function NumInput(props: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  label: string;
}) {
  const { value, onChange, min = 0, max = 1e9, step = 1, unit, label } = props;
  return (
    <span className="ins-input">
      <input
        type="number"
        aria-label={label}
        value={Number.isFinite(value) ? value : 0}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          onChange(clamp(Number.isFinite(n) ? n : 0, min, max));
        }}
      />
      {unit ? <span className="muted">{unit}</span> : null}
    </span>
  );
}

function Stat(props: { label: ReactNode; value: ReactNode; note?: ReactNode; tone?: 'hub' | 'truck' | 'bad' }) {
  return (
    <div className="ins-stat">
      <div className="ins-stat-label">{props.label}</div>
      <div className={`ins-stat-value${props.tone ? ` ins-${props.tone}` : ''}`}>{props.value}</div>
      {props.note ? <div className="ins-stat-note">{props.note}</div> : null}
    </div>
  );
}

function fmtPayback(y: number | null): string {
  if (y === null) return 'never (negative contribution)';
  if (y === 0) return 'no capex set';
  if (y > 99) return 'over 99 years';
  return `${fmtNum(y, y < 10 ? 1 : 0)} years`;
}

interface SegmentDef {
  id: string;
  name: string;
  driver: ReactNode;
  defaultPremium: number;
  /** absolute add-on in CHF per pallet (CO2 value) */
  extra?: number;
}

export function BusinessCase(props: { evaluation: Evaluation; params: GlobalParams }) {
  const { evaluation: ev, params } = props;

  const [splitPct, setSplitPct] = useState(50);
  const [premiumPct, setPremiumPct] = useState(10);
  const [co2Price, setCo2Price] = useState(120);
  const [hoursPerDay, setHoursPerDay] = useState(20);
  const [capexPerKmM, setCapexPerKmM] = useState(15);
  const [segPremium, setSegPremium] = useState<Record<string, number>>({});

  const hub = ev?.bestHub?.cost;
  const truck = ev?.truck;
  const pallets = Math.max(0, fin(ev?.pallets));

  if (!hub || !truck || pallets <= 0) {
    return (
      <div className="ins">
        <div className="card">
          <h2>Business case</h2>
          <p className="muted">No pallets in the current scenario. Activate at least one shipper on the Model tab to price the service.</p>
        </div>
      </div>
    );
  }

  const hubPP = fin(hub.chfPerPallet);
  const truckPP = fin(truck.chfPerPallet);
  const c = corridor(hubPP, truckPP);
  const price = c.positive ? priceFromSplit(c, splitPct / 100) : priceAtPremium(truckPP, premiumPct);
  const margin = price - c.floor;
  const discount = c.ceiling - price;

  // ---- live facts used in the segment reasoning
  const groups = groupPerPallet(hub);
  const transferPP = fin(groups['Rural hub']) + fin(groups['Main haul']) + fin(groups['City hub']);
  const lastMilePP = fin(groups['Last mile']);
  const co2Saved = Math.max(0, fin(truck.co2KgPerPallet) - fin(hub.co2KgPerPallet));
  const co2Value = co2ValuePerPallet(truck.co2KgPerPallet, hub.co2KgPerPallet, co2Price);
  const zezOn = fin(params.zeroEmissionZone) >= 0.5;
  const zezFeePP = safeDiv(fin(params.zezDieselFeePerEntry) * fin(truck.vehiclesUsed), pallets);
  const truckSeats = (ev.truckRuns ?? []).reduce(
    (s, r) => s + fin(r.option?.vehicle?.capacityPallets) * Math.max(1, fin(r.option?.cost?.tours)),
    0,
  );
  const truckLoadPct = safeDiv(pallets, truckSeats) * 100;
  const banExempt = fin(params.truckNightBanExempt) >= 0.5;
  const lastMileVehicle = ev.bestHub.vehicle;

  const segments: SegmentDef[] = [
    {
      id: 'fresh',
      name: 'Time-critical fresh goods before opening',
      driver: (
        <>
          Bakeries, cafés, produce. A pallet that arrives after {fmtClock(Math.max(...ev.scenario.stops.map((s) => fin(s.deadlineMin)), 0))} is a lost
          sales morning, so reliability is worth more than the freight rate. In the model the hub chain is{' '}
          {hub.feasible ? 'on time at every stop' : 'NOT on time at every stop'} and the truck is {truck.feasible ? 'on time' : 'NOT on time'}.
        </>
      ),
      defaultPremium: 8,
    },
    {
      id: 'zez',
      name: 'Shippers into a zero-emission zone',
      driver: zezOn ? (
        <>
          The zone is switched ON in the model: the diesel entry fee ({fmtChf(zezFeePP)} per pallet on the benchmark truck) is already inside the
          ceiling. Keep the premium at 0 to avoid counting it twice; a premium here stands for avoided fleet conversion only.
        </>
      ) : (
        <>
          The zone is OFF in the model. Once it applies, a diesel truck pays an entry fee or the carrier must buy electric trucks; the hub chain
          delivers with {lastMileVehicle?.powertrain === 'diesel' ? 'a diesel vehicle today, which would have to change' : 'a vehicle without a combustion engine'}. Switch the zone on in the Model tab to see the fee move the ceiling.
        </>
      ),
      defaultPremium: zezOn ? 0 : 5,
    },
    {
      id: 'co2',
      name: 'Retailers with scope-3 / CO2 reporting targets',
      driver: (
        <>
          The chain saves {fmtNum(co2Saved, 1)} kg CO2e per pallet against the truck ({fmtPct(ev.co2SavingPct)}). Priced at the carbon price below this
          is worth {fmtChf(co2Value)} per pallet. Small in CHF: the real driver is a reportable, auditable reduction, not the cash value.
        </>
      ),
      defaultPremium: 0,
      extra: co2Value,
    },
    {
      id: 'night',
      name: 'Night-time and pre-dawn delivery',
      driver: (
        <>
          Trucks over 3.5 t may not drive 22:00–{fmtClock(params.nightBanEndMin)} in Switzerland. The benchmark truck in the model{' '}
          {banExempt ? 'is set as exempt from the ban' : `cannot leave before ${fmtClock(Math.max(fin(params.truckEarliestDepartMin), fin(params.nightBanEndMin)))}`}; the
          funicular runs all night and the last mile starts at {fmtClock(params.lastMileEarliestDepartMin)}
          {lastMileVehicle?.nightBanApplies ? ' (note: the chosen last-mile vehicle is itself subject to the ban)' : ''}.
        </>
      ),
      defaultPremium: 10,
    },
    {
      id: 'partload',
      name: 'Shippers with poorly filled trucks (part loads)',
      driver: (
        <>
          A dedicated truck costs the same half empty. In the current scenario the benchmark trucks are {fmtPct(truckLoadPct)} full, so the shipper
          already pays for empty space. The advantage is structural and sits inside the ceiling; a premium on top is hard to argue.
        </>
      ),
      defaultPremium: 0,
    },
  ];

  const segRows = segments.map((s) => {
    const p = segPremium[s.id] ?? s.defaultPremium;
    const wtp = priceAtPremium(truckPP, p, s.extra ?? 0);
    return { ...s, premium: p, wtp, margin: wtp - c.floor };
  });
  const maxSegPremium = Math.max(0, ...segRows.map((s) => safeDiv(s.wtp - truckPP, truckPP) * 100));
  const clearing = segRows.filter((s) => s.margin > 0);

  // ---- earnings
  const days = Math.max(0, fin(params.operatingDaysPerYear));
  const hubE = earnings(params.cityHubPalletsPerDay, days, price, c.floor);
  const scenarioE = earnings(pallets, days, price, c.floor);
  const capex = Math.max(0, capexPerKmM) * 1e6 * Math.max(0, fin(ev.scenario.mainHaulKm));
  const ladder = utilisationLadder({
    utilisationPcts: [1, 5, 20],
    hoursPerDay,
    palletsPerContainer: params.palletsPerContainer,
    daysPerYear: days,
    price,
    costPerPallet: c.floor,
    capexChf: capex,
  });
  const chartRows = [
    {
      key: 'hub',
      label: 'City hub as modelled',
      sub: `${fmtNum(hubE.palletsPerDay)} pallets/day`,
      contribution: hubE.contributionPerYear,
      payback: paybackYears(capex, hubE.contributionPerYear),
    },
    ...ladder.map((l) => ({
      key: `u${l.utilisationPct}`,
      label: `${l.utilisationPct}% of line capacity`,
      sub: `${fmtNum(l.containersPerHour)} containers/h · ${fmtNum(l.palletsPerDay)} pallets/day`,
      contribution: l.contributionPerYear,
      payback: l.paybackYears,
    })),
  ];
  const chartMax = Math.max(1, ...chartRows.map((r) => Math.abs(r.contribution)));

  // ---- sensitivity
  const rentNow = rentPerPallet(params.cityHubRentPerM2Year, params.cityHubAreaM2, params.cityHubPalletsPerDay, days);
  const rentHalf = rentPerPallet(params.cityHubRentPerM2Year, params.cityHubAreaM2, fin(params.cityHubPalletsPerDay) / 2, days);
  const cons = ev.consolidation;

  // ---- corridor chart geometry
  const W = 720;
  const x0 = 150;
  const x1 = 610;
  const scaleMax = Math.max(c.floor, c.ceiling, price, 1) * 1.05;
  const sx = (v: number) => x0 + (clamp(v, 0, scaleMax) / scaleMax) * (x1 - x0);
  const priceX = sx(price);
  const priceAnchor = priceX > x1 - 70 ? 'end' : priceX < x0 + 70 ? 'start' : 'middle';

  return (
    <div className="ins">
      <div>
        <h2>Business case</h2>
        <p className="muted ins-lead">
          Who pays, how much, and what the operator can earn. Figures tagged <Tag kind="live" /> follow the sliders on the Model tab; figures tagged{' '}
          <Tag kind="assumption" /> are ours and editable here. The organisers' data package is not loaded, so every input of the model itself is
          also provisional.
        </p>
      </div>

      <div className={`ins-verdict${c.positive ? '' : ' is-neg'}`}>
        {c.positive ? (
          <>
            <b>
              At the current settings the hub chain is {fmtChf(c.room)} per pallet cheaper than the truck ({fmtPct(c.roomPct, 1)}).
            </b>{' '}
            That saving is the room to price in: the operator can keep part of it as margin and pass the rest on as a discount. Premium segments
            widen the room further.
          </>
        ) : (
          <>
            <b>
              At the current settings the hub chain is {fmtChf(-c.room)} per pallet more expensive than the truck ({fmtPct(-c.roomPct, 1)}).
            </b>{' '}
            There is no saving to share. The service only sells to customers who pay at least {fmtPct(c.breakEvenPremiumPct, 1)} above the truck
            price for something the truck cannot deliver; the premium segments below are the whole case.
          </>
        )}
      </div>

      {/* ---------------------------------------------------------------- corridor */}
      <section className="card">
        <h3>Price corridor per pallet</h3>
        <p className="muted ins-sub">
          Floor: what the hub chain costs to run. Ceiling: what the same pallet costs by truck today. A price-only customer never pays above the
          ceiling; the operator never sells below the floor for long.
        </p>

        <svg className="ins-svg" viewBox={`0 0 ${W} 132`} role="img" aria-label={`Hub chain cost ${fmtChf(c.floor)} per pallet, truck benchmark ${fmtChf(c.ceiling)} per pallet, price ${fmtChf(price)} per pallet`}>
          <text x={priceX} y={14} textAnchor={priceAnchor} className="t-accent">
            Price {fmtChf(price)}
          </text>
          <text x={0} y={50} className="t-muted">
            Truck benchmark
          </text>
          <rect x={x0} y={32} width={x1 - x0} height={28} rx={4} className="f-track" />
          <rect x={x0} y={32} width={Math.max(2, sx(c.ceiling) - x0)} height={28} rx={4} className="f-truck" />
          <text x={sx(c.ceiling) + 8} y={51} className="t-num">
            {fmtNum(c.ceiling, 2)}
          </text>
          <text x={0} y={92} className="t-muted">
            Hub chain cost
          </text>
          <rect x={x0} y={74} width={x1 - x0} height={28} rx={4} className="f-track" />
          <rect x={x0} y={74} width={Math.max(2, sx(c.floor) - x0)} height={28} rx={4} className="f-hub" />
          <text x={sx(c.floor) + 8} y={93} className="t-num">
            {fmtNum(c.floor, 2)}
          </text>
          <line x1={priceX} x2={priceX} y1={20} y2={110} className="s-accent" />
          <line x1={x0} x2={x0} y1={28} y2={106} className="s-axis" />
          <text x={x0} y={126} className="t-muted">
            CHF 0
          </text>
          <text x={x1} y={126} textAnchor="end" className="t-muted">
            CHF {fmtNum(scaleMax, 0)} per pallet
          </text>
        </svg>

        {c.positive ? (
          <div className="ins-slider-row">
            <label htmlFor="ins-split">Share of the saving kept by the operator</label>
            <input id="ins-split" type="range" min={0} max={100} step={5} value={splitPct} onChange={(e) => setSplitPct(Number(e.target.value))} />
            <span className="num">
              <b>{fmtPct(splitPct)}</b> operator · {fmtPct(100 - splitPct)} customer
            </span>
            <Tag kind="assumption" />
          </div>
        ) : (
          <div className="ins-slider-row">
            <label htmlFor="ins-prem">Premium charged over the truck price</label>
            <input
              id="ins-prem"
              type="range"
              min={0}
              max={Math.max(30, Math.ceil(c.breakEvenPremiumPct / 5) * 5 + 15)}
              step={1}
              value={premiumPct}
              onChange={(e) => setPremiumPct(Number(e.target.value))}
            />
            <span className="num">
              <b>{fmtPct(premiumPct)}</b> · break-even at {fmtPct(c.breakEvenPremiumPct, 1)}
            </span>
            <Tag kind="assumption" />
          </div>
        )}

        <div className="ins-grid-3">
          <Stat label={<>Cost floor <Tag kind="live" /></>} value={fmtChf(c.floor)} note="hub chain, per pallet" tone="hub" />
          <Stat label={<>Ceiling <Tag kind="live" /></>} value={fmtChf(c.ceiling)} note="truck benchmark, per pallet" tone="truck" />
          <Stat
            label="Margin room"
            value={`${fmtSigned(c.room)} CHF`}
            note={c.positive ? `${fmtPct(c.roomPct, 1)} of the truck price` : 'negative: no price-only customer'}
            tone={c.positive ? undefined : 'bad'}
          />
          <Stat label="Price charged" value={fmtChf(price)} note={c.positive ? 'from the split above' : 'truck price plus premium'} />
          <Stat label="Operator margin" value={`${fmtSigned(margin)} CHF`} note={`${fmtPct(safeDiv(margin, price) * 100, 1)} of price`} tone={margin < 0 ? 'bad' : undefined} />
          <Stat
            label={discount >= 0 ? 'Customer discount vs. truck' : 'Customer pays above truck'}
            value={fmtChf(Math.abs(discount))}
            note={`${fmtPct(safeDiv(Math.abs(discount), c.ceiling) * 100, 1)} of the truck price`}
          />
        </div>
      </section>

      {/* ---------------------------------------------------------------- segments */}
      <section className="card">
        <h3>Who pays a premium</h3>
        <p className="muted ins-sub">
          Premium = what the segment would pay above the truck price for the same pallet. The percentages are our judgement{' '}
          <Tag kind="assumption" /> and need customer interviews in the pilot; the reasoning next to each is computed from the live model. Segment
          ceiling = truck benchmark × (1 + premium) + priced CO2.
        </p>
        <div className="ins-assumptions">
          <span>
            Carbon price <NumInput label="Carbon price in CHF per tonne CO2" value={co2Price} onChange={setCo2Price} max={2000} step={10} unit="CHF / t CO2e" />{' '}
            <Tag kind="assumption" />
          </span>
          <span className="muted">Default set at the level of the Swiss CO2 levy on heating fuels; internal carbon prices of retailers differ.</span>
        </div>
        <div className="ins-table-wrap">
          <table className="ins-table">
            <thead>
              <tr>
                <th>Segment</th>
                <th>Why they would pay</th>
                <th className="r">Premium</th>
                <th className="r">Segment ceiling</th>
                <th className="r">Margin over cost</th>
              </tr>
            </thead>
            <tbody>
              {segRows.map((s) => (
                <tr key={s.id}>
                  <td className="ins-seg-name">{s.name}</td>
                  <td className="muted">{s.driver}</td>
                  <td className="r">
                    <NumInput
                      label={`Premium in percent for ${s.name}`}
                      value={s.premium}
                      onChange={(n) => setSegPremium((prev) => ({ ...prev, [s.id]: n }))}
                      max={100}
                      unit="%"
                    />
                    {s.extra ? <div className="muted">+ {fmtChf(s.extra)} CO2</div> : null}
                  </td>
                  <td className="r">{fmtChf(s.wtp)}</td>
                  <td className="r">
                    <div>{fmtSigned(s.margin)} CHF</div>
                    <span className={`ins-pill ${s.margin > 0 ? 'is-yes' : 'is-no'}`}>{s.margin > 0 ? 'covers cost' : 'below cost'}</span>
                  </td>
                </tr>
              ))}
              <tr className="is-no">
                <td className="ins-seg-name">Will not pay: full truckloads to a site with a ramp, on a clear road</td>
                <td className="muted" colSpan={2}>
                  One truck, one stop, no congestion, no access rule. Every pallet in the hub chain carries {fmtChf(transferPP)} of transfer cost
                  (bundling hub, funicular, city hub) before the last mile starts; a full truck has none of it. Do not sell to this segment, and do
                  not count it in the market size.
                </td>
                <td className="r">{fmtChf(truckPP)} at most</td>
                <td className="r">
                  <span className="ins-pill is-no">no premium</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted ins-foot" style={{ marginTop: 10 }}>
          {clearing.length === segRows.length
            ? 'With these premiums every listed segment covers the hub chain cost.'
            : clearing.length === 0
              ? `With these premiums no segment covers the hub chain cost of ${fmtChf(c.floor)} per pallet. The case needs a higher premium, more throughput or a tighter city (see below).`
              : `With these premiums ${clearing.length} of ${segRows.length} segments cover the hub chain cost of ${fmtChf(c.floor)} per pallet.`}{' '}
          Premiums are not additive across segments: a customer belongs to the segment with their strongest reason.
        </p>
      </section>

      {/* ---------------------------------------------------------------- earnings */}
      <section className="card">
        <h3>What can be earned</h3>
        <p className="muted ins-sub">
          At the price of {fmtChf(price)} per pallet set above and the live cost of {fmtChf(c.floor)}. Contribution = price minus the full modelled
          chain cost per pallet, held constant across volumes. That is conservative for the hub (rent per pallet falls with volume) and optimistic if
          more volume needs a second hub.
        </p>
        <div className="ins-grid-3">
          <Stat label={<>City hub throughput <Tag kind="live" /></>} value={`${fmtNum(hubE.palletsPerDay)} pallets/day`} note={`${fmtNum(days)} operating days per year`} />
          <Stat label="Revenue per day" value={fmtChfShort(hubE.revenuePerDay)} note={`${fmtChfShort(hubE.revenuePerYear)} per year`} />
          <Stat
            label="Contribution per day"
            value={fmtChfShort(hubE.contributionPerDay)}
            note={`${fmtChfShort(hubE.contributionPerYear)} per year`}
            tone={hubE.contributionPerDay < 0 ? 'bad' : 'hub'}
          />
          <Stat
            label={<>This scenario alone <Tag kind="live" /></>}
            value={`${fmtChfShort(scenarioE.contributionPerDay)} / day`}
            note={`${fmtNum(pallets)} pallets: far too small to carry a hub by itself`}
          />
        </div>

        <h4 style={{ marginTop: 18 }}>Utilisation ladder of the main line</h4>
        <p className="muted ins-sub">
          The funicular can move {fmtNum(LINE_CONTAINERS_PER_HOUR)} containers per hour. Annual contribution at 1%, 5% and 20% of that, with{' '}
          {fmtNum(params.palletsPerContainer, params.palletsPerContainer % 1 ? 1 : 0)} pallet(s) per container <Tag kind="live" />.
        </p>
        <div className="ins-assumptions">
          <span>
            Line operating hours <NumInput label="Line operating hours per day" value={hoursPerDay} onChange={setHoursPerDay} max={24} unit="h / day" />{' '}
            <Tag kind="assumption" />
          </span>
          <span>
            Funicular capex <NumInput label="Funicular capex in million CHF per km" value={capexPerKmM} onChange={setCapexPerKmM} max={500} unit="CHF m / km" />{' '}
            <Tag kind="assumption" />
          </span>
          <span className="num">
            × {fmtNum(ev.scenario.mainHaulKm, 1)} km line <Tag kind="live" /> = <b>{fmtChfShort(capex)}</b>
          </span>
        </div>

        <svg className="ins-svg" viewBox={`0 0 ${W} ${chartRows.length * 46 + 8}`} role="img" aria-label="Annual contribution by utilisation of the main line">
          {chartRows.map((r, i) => {
            const y = i * 46 + 6;
            const w = Math.max(2, (Math.abs(r.contribution) / chartMax) * 300);
            return (
              <g key={r.key}>
                <text x={0} y={y + 14}>
                  {r.label}
                </text>
                <text x={0} y={y + 30} className="t-muted">
                  {r.sub}
                </text>
                <rect x={250} y={y + 4} width={300} height={24} rx={4} className="f-track" />
                <rect x={250} y={y + 4} width={w} height={24} rx={4} className={r.contribution < 0 ? 'f-bad' : r.key === 'hub' ? 'f-accent' : 'f-hub'} />
                <text x={560} y={y + 14} className="t-num">
                  {fmtChfShort(r.contribution)} / yr
                </text>
                <text x={560} y={y + 30} className="t-muted">
                  payback {fmtPayback(r.payback)}
                </text>
              </g>
            );
          })}
        </svg>
        <p className="muted ins-foot" style={{ marginTop: 8 }}>
          Funicular capex is outside the cost model: the Model tab charges {fmtChf(params.funicularCostPerContainerKm)} per container-km{' '}
          <Tag kind="live" /> as an operating tariff. The payback line is simple capex divided by annual contribution, without interest, and uses
          our capex figure. If the tariff is meant to include depreciation of the line, set capex to 0 to avoid counting it twice. Filling 20% of
          the line means {fmtNum(ladder[2]?.palletsPerDay)} pallets every day, which needs many shippers and several city hubs, not one.
        </p>
      </section>

      {/* ---------------------------------------------------------------- sensitivity */}
      <section className="card">
        <h3>What makes or breaks the case</h3>
        <ul className="ins-list">
          <li>
            <b>The transfer penalty.</b> Bundling hub, funicular and city hub cost {fmtChf(transferPP)} per pallet before the last mile (
            {fmtChf(lastMilePP)}) begins; that is {fmtPct(safeDiv(transferPP, c.floor) * 100)} of the chain cost. The chain{' '}
            {c.positive ? 'currently wins' : 'currently loses'} by {fmtChf(Math.abs(c.room))} per pallet, so{' '}
            {c.positive
              ? `a rise of ${fmtPct(safeDiv(c.room, transferPP) * 100)} in transfer cost would erase the advantage.`
              : `transfer cost would have to fall by ${fmtPct(safeDiv(-c.room, transferPP) * 100)} to break even on price alone.`}
          </li>
          <li>
            <b>Hub throughput.</b> City hub rent is {fmtChf(rentNow)} per pallet at {fmtNum(params.cityHubPalletsPerDay)} pallets/day. At half that
            volume it is {fmtChf(rentHalf)}, i.e. {fmtChf(rentHalf - rentNow)} more per pallet
            {c.positive
              ? rentHalf - rentNow >= c.room
                ? ', which wipes out the whole saving.'
                : `, which takes ${fmtPct(safeDiv(rentHalf - rentNow, c.room) * 100)} of the saving.`
              : ', widening the gap further.'}{' '}
            A hub that is not filled is the fastest way to lose the case.
          </li>
          <li>
            <b>How tight the city is.</b> The model runs at a congestion factor of {fmtNum(params.congestionFactor, 2)} with the zero-emission zone{' '}
            {zezOn ? 'on' : 'off'} and the truck {banExempt ? 'exempt from' : 'subject to'} the night ban. On a clear road without access rules the
            truck is faster and cheaper; congestion, a diesel entry fee and the 22:00–{fmtClock(params.nightBanEndMin)} ban each move the ceiling up.
            Move those three sliders on the Model tab to see the corridor open or close.
          </li>
          <li>
            <b>Bundling on the last mile.</b>{' '}
            {cons ? (
              <>
                With {ev.activeShipperIds.length} shippers sharing the last-mile tours the chain needs {fmtNum(cons.combinedTours)} tours instead of{' '}
                {fmtNum(cons.separateTours)} and saves {fmtChf(cons.savingChf, 0)} per day ({fmtPct(cons.savingPct)}) against each shipper running
                its own tours from the hub. This is the effect a single shipper's truck cannot copy.
              </>
            ) : (
              <>
                Only one shipper is active, so the last-mile vehicle carries one customer's goods. Add the second shipper on the Model tab: shared
                tours are the effect a single shipper's truck cannot copy.
              </>
            )}
          </li>
          <li>
            <b>Service, not only price.</b> {hub.feasible ? 'The hub chain meets every delivery deadline in the model' : 'The hub chain misses at least one delivery deadline in the model, which no premium customer accepts'}
            ; the truck {truck.feasible ? 'does too' : 'does not'}. {!truck.feasible && hub.feasible ? 'Where the truck cannot be on time, the comparison is no longer about cost.' : 'Premium segments pay for a reliable arrival before opening, so a late pallet costs more than the margin on many on-time ones.'}
          </li>
        </ul>
      </section>

      <p className="muted ins-foot">
        Largest premium in the table: {fmtPct(maxSegPremium, 1)} over the truck price. Vehicle and tariff inputs behind the live figures are listed
        with their sources on the Model tab. Nothing on this page is a quote.
      </p>
    </div>
  );
}
