import { describe, expect, it } from 'vitest';
import { DEFAULT_LAST_MILE_IDS, DEFAULT_PARAMS, DEFAULT_TRUCK_ID, PARAM_META, VEHICLES } from '../data/assumptions';
import type { CostBreakdown, GlobalParams, RoutingResult, Scenario, Tour, VehicleType } from '../types';
import { computeHubChainCost, computeTruckCost, vehicleDuties } from './cost';

const vehicle = (id: string): VehicleType => {
  const v = VEHICLES.find((x) => x.id === id);
  if (!v) throw new Error(`unknown vehicle ${id}`);
  return v;
};

const scenario = (mainHaulKm = 20): Scenario => ({
  id: 't',
  name: 'Test',
  description: '',
  origin: { name: 'Origin', pos: { lat: 47.5, lng: 8.3 } },
  cityHub: { name: 'Hub', pos: { lat: 47.4, lng: 8.5 } },
  mainHaulKm,
  shippers: [],
  stops: [],
});

const tour = (vehicleIndex: number, tripIndex: number, departMin: number, returnMin: number, km: number): Tour => ({
  vehicleIndex,
  tripIndex,
  departMin,
  returnMin,
  stops: [],
  km,
  driveMin: (returnMin - departMin) / 2,
  serviceMin: (returnMin - departMin) / 2,
  loadPallets: 4,
});

const routing = (v: VehicleType, tours: Tour[], lateStopIds: string[] = []): RoutingResult => ({
  vehicle: v,
  tours,
  vehiclesUsed: new Set(tours.map((t) => t.vehicleIndex)).size,
  totalKm: tours.reduce((s, t) => s + t.km, 0),
  totalDriveMin: tours.reduce((s, t) => s + t.driveMin, 0),
  totalDutyMin: 0,
  feasible: lateStopIds.length === 0,
  lateStopIds,
});

const P: GlobalParams = { ...DEFAULT_PARAMS };
const sumLines = (c: CostBreakdown) => c.lines.reduce((s, l) => s + l.chf, 0);
const line = (c: CostBreakdown, key: string) => c.lines.find((l) => l.key === key);

// two e-vans: vehicle 0 runs two trips 03:30-06:30 (duty 3.25 h incl. loading), vehicle 1 one short trip (1 h duty)
const vanTours = [tour(0, 0, 210, 290, 18), tour(0, 1, 305, 390, 20), tour(1, 0, 210, 255, 9)];

describe('assumptions', () => {
  it('PARAM_META covers every param exactly once with defaults in range', () => {
    const keys = Object.keys(DEFAULT_PARAMS).sort();
    expect(PARAM_META.map((m) => m.key).sort()).toEqual(keys);
    for (const m of PARAM_META) {
      const val = DEFAULT_PARAMS[m.key];
      expect(Number.isFinite(val), m.key).toBe(true);
      expect(val, m.key).toBeGreaterThanOrEqual(m.min);
      expect(val, m.key).toBeLessThanOrEqual(m.max);
      expect(m.step, m.key).toBeGreaterThan(0);
      expect(m.source.length, m.key).toBeGreaterThan(10);
      if (m.kind === 'toggle') expect([m.min, m.max, m.step], m.key).toEqual([0, 1, 1]);
    }
  });

  it('vehicles follow the contract', () => {
    expect(VEHICLES.map((v) => v.id)).toEqual([
      'cargo-bike',
      'e-van',
      'diesel-van',
      'e-truck-7t5',
      'diesel-truck-18t',
      'e-truck-18t',
    ]);
    for (const v of VEHICLES) {
      expect(v.nightBanApplies, v.id).toBe(v.gvwTonnes > 3.5);
      expect(v.source, v.id).toBeTruthy();
      if (v.powertrain !== 'diesel' || v.gvwTonnes <= 3.5) expect(v.lsvaPerKm, v.id).toBe(0);
      else expect(v.lsvaPerKm, v.id).toBeGreaterThan(0);
    }
    const bike = vehicle('cargo-bike');
    expect(bike.highwaySpeedKmh).toBe(bike.urbanSpeedKmh);
    expect(bike.capacityPallets).toBe(1);
    for (const id of [...DEFAULT_LAST_MILE_IDS, DEFAULT_TRUCK_ID]) expect(() => vehicle(id)).not.toThrow();
  });
});

describe('time billing', () => {
  it('derives duty per vehicle and applies the minimum shift', () => {
    const d = vehicleDuties(routing(vehicle('e-van'), vanTours), P);
    expect(d).toHaveLength(2);
    expect(d[0].dutyHours).toBeCloseTo((390 - (210 - 15)) / 60);
    expect(d[0].paidHours).toBeCloseTo(3.25);
    expect(d[0].minShiftApplied).toBe(false);
    expect(d[1].dutyHours).toBeCloseTo(1);
    expect(d[1].paidHours).toBe(2);
    expect(d[1].minShiftApplied).toBe(true);
  });

  it('bills driver and fixed cost on paid hours', () => {
    const v = vehicle('e-van');
    const c = computeHubChainCost({ scenario: scenario(), params: P, lastMile: routing(v, vanTours), pallets: 20 });
    expect(line(c, 'last-mile-driver')!.chf).toBeCloseTo(5.25 * v.driverCostPerHour);
    expect(line(c, 'last-mile-fixed')!.chf).toBeCloseTo(5.25 * v.fixedCostPerHour);
    expect(line(c, 'last-mile-km')!.chf).toBeCloseTo(47 * v.costPerKm);
    expect(c.notes.some((n) => n.includes('Minimum shift billed'))).toBe(true);

    const noMin = computeHubChainCost({
      scenario: scenario(),
      params: { ...P, minPaidHoursPerVehicle: 0 },
      lastMile: routing(v, vanTours),
      pallets: 20,
    });
    expect(line(noMin, 'last-mile-driver')!.chf).toBeCloseTo(4.25 * v.driverCostPerHour);
    expect(noMin.notes.some((n) => n.includes('Minimum shift billed'))).toBe(false);
  });
});

describe('computeHubChainCost', () => {
  const v = vehicle('e-van');
  const c = computeHubChainCost({ scenario: scenario(20), params: P, lastMile: routing(v, vanTours), pallets: 20 });

  it('total equals the sum of lines and per-pallet maths holds', () => {
    expect(c.totalChf).toBeCloseTo(sumLines(c), 9);
    expect(c.chfPerPallet).toBeCloseTo(c.totalChf / 20, 9);
    expect(c.co2KgPerPallet).toBeCloseTo(c.co2Kg / 20, 9);
    expect(c.pallets).toBe(20);
    expect(c.vehiclesUsed).toBe(2);
    expect(c.tours).toBe(3);
    expect(c.vehicleKm).toBe(47);
    expect(c.feasible).toBe(true);
  });

  it('computes hub lines from the parameters', () => {
    expect(line(c, 'rural-handling')!.chf).toBeCloseTo(20 * P.ruralHubHandlingPerPallet);
    expect(line(c, 'city-hub-handling')!.chf).toBeCloseTo(((20 * P.cityHubHandlingMinPerPallet) / 60) * P.hubLaborCostPerHour);
    const rentPerPallet = (P.cityHubRentPerM2Year * P.cityHubAreaM2) / (P.operatingDaysPerYear * P.cityHubPalletsPerDay);
    expect(line(c, 'city-hub-rent')!.chf).toBeCloseTo(20 * rentPerPallet);
  });

  it('overhead is a percentage of non-fee lines', () => {
    const base = c.lines.filter((l) => l.group !== 'Fees' && l.group !== 'Overhead').reduce((s, l) => s + l.chf, 0);
    expect(line(c, 'overhead')!.chf).toBeCloseTo((base * P.overheadPct) / 100);
  });

  it('funicular line scales with mainHaulKm and container size', () => {
    expect(line(c, 'funicular')!.chf).toBeCloseTo(20 * 20 * P.funicularCostPerContainerKm);
    const twice = computeHubChainCost({ scenario: scenario(40), params: P, lastMile: routing(v, vanTours), pallets: 20 });
    expect(line(twice, 'funicular')!.chf).toBeCloseTo(2 * line(c, 'funicular')!.chf);
    // 20 pallets, 3 per container -> 7 containers
    const big = computeHubChainCost({
      scenario: scenario(20),
      params: { ...P, palletsPerContainer: 3 },
      lastMile: routing(v, vanTours),
      pallets: 20,
    });
    expect(line(big, 'funicular')!.chf).toBeCloseTo(7 * 20 * P.funicularCostPerContainerKm);
  });

  it('CO2 = last-mile km + funicular electricity', () => {
    const expected = 47 * v.co2KgPerKm + 20 * 20 * P.funicularKwhPerContainerKm * P.gridCo2KgPerKwh;
    expect(c.co2Kg).toBeCloseTo(expected);
  });

  it('has no zero lines, no LSVA and no ZEZ fee for an e-van', () => {
    expect(c.lines.every((l) => l.chf > 0)).toBe(true);
    expect(line(c, 'lsva')).toBeUndefined();
    expect(line(c, 'zez-fee')).toBeUndefined();
  });

  it('guards pallets = 0 and empty routing', () => {
    const z = computeHubChainCost({ scenario: scenario(), params: P, lastMile: routing(v, []), pallets: 0 });
    expect(z.totalChf).toBe(0);
    expect(z.chfPerPallet).toBe(0);
    expect(z.co2KgPerPallet).toBe(0);
    expect(z.vehiclesUsed).toBe(0);
    expect(Number.isFinite(z.co2Kg)).toBe(true);
  });

  it('mirrors feasibility and reports late stops', () => {
    const late = computeHubChainCost({
      scenario: scenario(),
      params: P,
      lastMile: routing(v, vanTours, ['s3', 's7']),
      pallets: 20,
    });
    expect(late.feasible).toBe(false);
    expect(late.notes.some((n) => n.startsWith('2 stops late'))).toBe(true);
  });
});

describe('fees', () => {
  // truck leaves the origin at 05:00 after loading, back at 08:30, 90 km
  const truckTours = [tour(0, 0, 300, 510, 90)];

  it('LSVA only for diesel > 3.5 t', () => {
    const diesel = vehicle('diesel-truck-18t');
    const d = computeTruckCost({ scenario: scenario(), params: P, truckRouting: routing(diesel, truckTours), pallets: 20 });
    expect(line(d, 'lsva')!.chf).toBeCloseTo(90 * diesel.lsvaPerKm);
    expect(line(d, 'lsva')!.group).toBe('Fees');
    // per-tkm rate stays in the 2-3 Rp range
    expect(diesel.lsvaPerKm / diesel.gvwTonnes).toBeGreaterThan(0.02);
    expect(diesel.lsvaPerKm / diesel.gvwTonnes).toBeLessThan(0.03);

    const e = computeTruckCost({ scenario: scenario(), params: P, truckRouting: routing(vehicle('e-truck-18t'), truckTours), pallets: 20 });
    expect(line(e, 'lsva')!.chf).toBe(0); // informative zero: exempt

    const van = computeTruckCost({ scenario: scenario(), params: P, truckRouting: routing(vehicle('diesel-van'), truckTours), pallets: 4 });
    expect(line(van, 'lsva')).toBeUndefined();

    const hubVan = computeHubChainCost({ scenario: scenario(), params: P, lastMile: routing(vehicle('diesel-van'), vanTours), pallets: 20 });
    expect(line(hubVan, 'lsva')).toBeUndefined();
  });

  it('ZEZ fee: toggle on, diesel only, one entry per vehicle', () => {
    const on = { ...P, zeroEmissionZone: 1 };
    const dieselVan = routing(vehicle('diesel-van'), vanTours);
    expect(line(computeHubChainCost({ scenario: scenario(), params: P, lastMile: dieselVan, pallets: 20 }), 'zez-fee')).toBeUndefined();
    const hubOn = computeHubChainCost({ scenario: scenario(), params: on, lastMile: dieselVan, pallets: 20 });
    expect(line(hubOn, 'zez-fee')!.chf).toBe(2 * P.zezDieselFeePerEntry);
    expect(hubOn.totalChf).toBeCloseTo(sumLines(hubOn), 9);
    const eVanOn = computeHubChainCost({ scenario: scenario(), params: on, lastMile: routing(vehicle('e-van'), vanTours), pallets: 20 });
    expect(line(eVanOn, 'zez-fee')).toBeUndefined();

    const truckOn = computeTruckCost({
      scenario: scenario(),
      params: on,
      truckRouting: routing(vehicle('diesel-truck-18t'), [...truckTours, tour(1, 0, 300, 500, 80)]),
      pallets: 20,
    });
    expect(line(truckOn, 'zez-fee')!.chf).toBe(2 * P.zezDieselFeePerEntry);
    const eTruckOn = computeTruckCost({ scenario: scenario(), params: on, truckRouting: routing(vehicle('e-truck-18t'), truckTours), pallets: 20 });
    expect(line(eTruckOn, 'zez-fee')).toBeUndefined();
  });

  it('fees carry no overhead', () => {
    const diesel = routing(vehicle('diesel-truck-18t'), truckTours);
    const off = computeTruckCost({ scenario: scenario(), params: P, truckRouting: diesel, pallets: 20 });
    const on = computeTruckCost({ scenario: scenario(), params: { ...P, zeroEmissionZone: 1 }, truckRouting: diesel, pallets: 20 });
    expect(on.totalChf - off.totalChf).toBeCloseTo(P.zezDieselFeePerEntry);
  });
});

describe('computeTruckCost', () => {
  const v = vehicle('diesel-truck-18t');
  const tours = [tour(0, 0, 300, 510, 90), tour(1, 0, 300, 480, 80)];
  const c = computeTruckCost({ scenario: scenario(), params: P, truckRouting: routing(v, tours, ['s9']), pallets: 20 });

  it('total equals the sum of lines and per-pallet maths holds', () => {
    expect(c.totalChf).toBeCloseTo(sumLines(c), 9);
    expect(c.chfPerPallet).toBeCloseTo(c.totalChf / 20, 9);
    const paid = (510 - 285) / 60 + (480 - 285) / 60;
    const operating = paid * (v.driverCostPerHour + v.fixedCostPerHour) + 170 * v.costPerKm;
    expect(c.totalChf).toBeCloseTo(operating * (1 + P.overheadPct / 100) + 170 * v.lsvaPerKm);
    expect(c.co2Kg).toBeCloseTo(170 * v.co2KgPerKm);
    expect(c.vehiclesUsed).toBe(2);
    expect(c.lines.filter((l) => l.group === 'Truck')).toHaveLength(3);
  });

  it('explains night ban, lateness and uses the label', () => {
    expect(c.feasible).toBe(false);
    expect(c.notes.some((n) => n.includes('night ban') && n.includes('05:00'))).toBe(true);
    expect(c.notes.some((n) => n.startsWith('1 stop late'))).toBe(true);
    expect(c.label).toContain('Diesel truck 18 t');
    const labelled = computeTruckCost({ scenario: scenario(), params: { ...P, truckNightBanExempt: 1 }, truckRouting: routing(v, tours), pallets: 20, label: 'Bakery truck' });
    expect(labelled.label).toBe('Bakery truck');
    expect(labelled.notes.some((n) => n.includes('exempt from the night driving ban'))).toBe(true);
    expect(computeTruckCost({ scenario: scenario(), params: P, truckRouting: routing(v, []), pallets: 0 }).chfPerPallet).toBe(0);
  });
});
