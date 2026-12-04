import { memo, useState } from 'react';
import type { CostBreakdown, Evaluation } from '../types';
import { chf0, chf2, groupColor, isNum, niceMax, perPalletByGroup } from './format';

function Bar({ label, color, cost, scaleMax }: { label: string; color: string; cost: CostBreakdown; scaleMax: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const segs = perPalletByGroup(cost).filter((s) => s.chf > 0);
  return (
    <div className="cbar-row">
      <div className="cbar-name">
        <span className="swatch" style={{ background: color }} />
        {label}
      </div>
      <div className="cbar-track">
        {segs.map((s, i) => (
          <div
            key={s.group}
            className="cbar-seg"
            style={{ width: `${(s.chf / scaleMax) * 100}%`, background: groupColor(s.group), opacity: hover === null || hover === i ? 1 : 0.45 }}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            {hover === i && (
              <div className="tip">
                <strong>{s.group}</strong>
                <span className="num">{chf2(s.chf)} CHF / pallet</span>
                <span className="num muted">
                  {isNum(cost.chfPerPallet) && cost.chfPerPallet > 0 ? Math.round((s.chf / cost.chfPerPallet) * 100) : 0} % of {label.toLowerCase()}
                </span>
              </div>
            )}
          </div>
        ))}
        <div className="cbar-total num">{chf2(cost.chfPerPallet)}</div>
      </div>
    </div>
  );
}

function Lines({ title, color, cost }: { title: string; color: string; cost: CostBreakdown }) {
  const pallets = cost.pallets > 0 ? cost.pallets : NaN;
  return (
    <div className="lines">
      <table className="tbl">
        <thead>
          <tr>
            <th>
              <span className="swatch" style={{ background: color }} />
              {title}
            </th>
            <th className="r">CHF</th>
            <th className="r">CHF / pallet</th>
          </tr>
        </thead>
        <tbody>
          {cost.lines.map((l) => (
            <tr key={l.key}>
              <td>
                <span className="swatch sm" style={{ background: groupColor(l.group) }} title={l.group} />
                {l.label}
              </td>
              <td className="r num">{chf0(l.chf)}</td>
              <td className="r num">{chf2(l.chf / pallets)}</td>
            </tr>
          ))}
          {cost.lines.length === 0 && (
            <tr>
              <td colSpan={3} className="muted">
                No cost lines.
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td>Total · {cost.pallets} pallets</td>
            <td className="r num">{chf0(cost.totalChf)}</td>
            <td className="r num">{chf2(cost.chfPerPallet)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export const CostCompare = memo(function CostCompare({ evaluation: ev }: { evaluation: Evaluation }) {
  const hub = ev.bestHub.cost;
  const truck = ev.truck;
  const maxVal = Math.max(isNum(hub.chfPerPallet) ? hub.chfPerPallet : 0, isNum(truck.chfPerPallet) ? truck.chfPerPallet : 0);
  const scaleMax = niceMax(maxVal * 1.12);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * scaleMax);
  const groups: string[] = [];
  for (const s of [...perPalletByGroup(hub), ...perPalletByGroup(truck)]) if (s.chf > 0 && !groups.includes(s.group)) groups.push(s.group);

  return (
    <section className="card span-2">
      <div className="card-head">
        <h3>Cost per pallet</h3>
        <span className="muted">CHF per pallet, origin to shop door · {ev.pallets} pallets</span>
      </div>

      <div className="cbars">
        <Bar label="Hub chain" color="var(--hub)" cost={hub} scaleMax={scaleMax} />
        <Bar label="Truck today" color="var(--truck)" cost={truck} scaleMax={scaleMax} />
        <div className="cbar-row cbar-axis">
          <div className="cbar-name" />
          <div className="cbar-track axis num muted">
            {ticks.map((t, i) => (
              <span key={i} style={{ left: `${(t / scaleMax) * 100}%` }}>
                {t >= 100 || Number.isInteger(t) ? chf0(t) : chf2(t)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="legend">
        {groups.map((g) => (
          <span key={g} className="legend-item">
            <span className="swatch" style={{ background: groupColor(g) }} />
            {g}
          </span>
        ))}
      </div>

      <div className="lines-grid">
        <Lines title={`Hub chain · ${ev.bestHub.vehicle.name}`} color="var(--hub)" cost={hub} />
        <Lines title="Truck today" color="var(--truck)" cost={truck} />
      </div>
    </section>
  );
});
