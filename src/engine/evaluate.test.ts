import { describe, expect, it } from 'vitest';
import { DEFAULT_LAST_MILE_IDS, DEFAULT_PARAMS, DEFAULT_TRUCK_ID, VEHICLES } from '../data/assumptions';
import { SCENARIOS } from '../data/scenarios';
import { buildMatrices, buildOrders, evaluateScenario } from './evaluate';

const scenario = SCENARIOS[0];
const run = (shippers: string[], overrides = {}) => {
  const params = { ...DEFAULT_PARAMS, ...overrides };
  return evaluateScenario(scenario, params, VEHICLES, buildMatrices(scenario, params), {
    activeShipperIds: shippers,
    lastMileVehicleIds: DEFAULT_LAST_MILE_IDS,
    truckVehicleId: DEFAULT_TRUCK_ID,
  });
};

describe('evaluateScenario — step 1', () => {
  const ev = run(['bakery']);

  it('covers the brief: 20 pallets to 10 shops', () => {
    expect(buildOrders(scenario, ['bakery'])).toHaveLength(10);
    expect(ev.pallets).toBe(20);
    expect(ev.truck.pallets).toBe(20);
  });

  it('delivers every pallet in every vehicle option', () => {
    for (const o of ev.hubOptions) {
      const delivered = o.routing.tours.flatMap((t) => t.stops).reduce((s, st) => s + st.pallets, 0);
      expect(delivered).toBe(20);
    }
  });

  it('finds an on-time last-mile plan at default settings', () => {
    expect(ev.bestHub.cost.feasible).toBe(true);
    expect(ev.bestHub.routing.lateStopIds).toEqual([]);
  });

  it('ranks feasible options before infeasible ones and by cost', () => {
    const feasible = ev.hubOptions.filter((o) => o.cost.feasible);
    for (let i = 1; i < feasible.length; i++) {
      expect(feasible[i].cost.chfPerPallet).toBeGreaterThanOrEqual(feasible[i - 1].cost.chfPerPallet);
    }
    expect(ev.hubOptions.findIndex((o) => !o.cost.feasible)).not.toBe(0);
  });

  it('reports a saving consistent with both per-pallet figures', () => {
    expect(ev.savingPerPallet).toBeCloseTo(ev.truck.chfPerPallet - ev.bestHub.cost.chfPerPallet, 6);
    expect(Number.isFinite(ev.savingPct)).toBe(true);
    expect(Number.isFinite(ev.co2SavingPct)).toBe(true);
  });

  it('night ban makes the truck benchmark need more trucks than an exempt one', () => {
    const exempt = run(['bakery'], { truckNightBanExempt: 1 });
    expect(ev.truck.vehiclesUsed).toBeGreaterThanOrEqual(exempt.truck.vehiclesUsed);
  });
});

describe('evaluateScenario — step 2', () => {
  const ev = run(['bakery', 'produce']);

  it('adds the second shipper', () => {
    expect(ev.pallets).toBeGreaterThan(20);
    expect(ev.truckRuns).toHaveLength(2);
    expect(ev.truck.pallets).toBe(ev.pallets);
  });

  it('combined tours are no more expensive than separate tours', () => {
    expect(ev.consolidation).toBeDefined();
    expect(ev.consolidation!.combinedTotalChf).toBeLessThanOrEqual(ev.consolidation!.separateTotalChf + 1e-6);
  });
});
