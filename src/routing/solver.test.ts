import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../data/scenarios';
import type { DistanceMatrix, RoutingInput, RoutingOrder, RoutingResult, VehicleType } from '../types';
import { buildHaversineMatrix } from './matrix';
import { solveRouting, travelMin } from './solver';

const base = {
  powertrain: 'electric' as const,
  fixedCostPerHour: 10,
  costPerKm: 0.3,
  lsvaPerKm: 0,
  driverCostPerHour: 45,
  co2KgPerKm: 0.1,
  nightBanApplies: false,
};
const VAN: VehicleType = {
  ...base,
  id: 'van',
  name: 'e-van',
  gvwTonnes: 3.5,
  capacityPallets: 4,
  urbanSpeedKmh: 25,
  highwaySpeedKmh: 60,
  serviceMinPerStop: 4,
  serviceMinPerPallet: 2,
};
const BIKE: VehicleType = {
  ...base,
  id: 'bike',
  name: 'cargo bike',
  powertrain: 'e-assist',
  gvwTonnes: 0.4,
  capacityPallets: 1,
  urbanSpeedKmh: 18,
  highwaySpeedKmh: 22,
  serviceMinPerStop: 2,
  serviceMinPerPallet: 2,
};
const TRUCK: VehicleType = {
  ...base,
  id: 'truck',
  name: '18 t truck',
  powertrain: 'diesel',
  gvwTonnes: 18,
  capacityPallets: 18,
  urbanSpeedKmh: 22,
  highwaySpeedKmh: 70,
  serviceMinPerStop: 6,
  serviceMinPerPallet: 2,
};

const zurich = SCENARIOS[0];

function buildInput(
  vehicle: VehicleType,
  shipperIds: string[],
  overrides: Partial<RoutingInput> = {},
): RoutingInput {
  const stops = zurich.stops.filter((s) => shipperIds.some((id) => (s.demand[id] ?? 0) > 0));
  const matrix = buildHaversineMatrix([zurich.cityHub.pos, ...stops.map((s) => s.pos)], 1.3);
  const orders: RoutingOrder[] = stops.map((s, k) => ({
    stopId: s.id,
    nodeIndex: k + 1,
    pallets: shipperIds.reduce((sum, id) => sum + (s.demand[id] ?? 0), 0),
    deadlineMin: s.deadlineMin,
    shipperIds: shipperIds.filter((id) => (s.demand[id] ?? 0) > 0),
  }));
  return {
    matrix,
    orders,
    vehicle,
    earliestDepartMin: 240,
    loadMinPerTour: 10,
    congestionFactor: 1,
    allowMultiTrip: true,
    ...overrides,
  };
}

/** structural invariants every result must satisfy */
function checkInvariants(input: RoutingInput, res: RoutingResult): void {
  const { matrix, vehicle, congestionFactor } = input;
  const delivered = new Map<string, number>();
  const lateIds = new Set<string>();
  const byVehicle = new Map<number, typeof res.tours>();

  for (const tour of res.tours) {
    expect(tour.stops.length).toBeGreaterThan(0);
    const load = tour.stops.reduce((s, st) => s + st.pallets, 0);
    expect(load).toBeLessThanOrEqual(vehicle.capacityPallets);
    expect(tour.loadPallets).toBeCloseTo(load, 9);

    let t = tour.departMin;
    let prev = 0;
    let km = 0;
    let drive = 0;
    let service = 0;
    for (const st of tour.stops) {
      const leg = travelMin(matrix, prev, st.nodeIndex, vehicle, congestionFactor);
      t += leg;
      drive += leg;
      km += matrix.km[prev][st.nodeIndex];
      expect(st.arrivalMin).toBeCloseTo(t, 6);
      const svc = vehicle.serviceMinPerStop + vehicle.serviceMinPerPallet * st.pallets;
      t += svc;
      service += svc;
      expect(st.departMin).toBeCloseTo(t, 6);
      const order = input.orders.find((o) => o.stopId === st.stopId)!;
      expect(st.nodeIndex).toBe(order.nodeIndex);
      expect(st.late).toBe(st.arrivalMin > order.deadlineMin + 1e-6);
      if (st.late) lateIds.add(st.stopId);
      delivered.set(st.stopId, (delivered.get(st.stopId) ?? 0) + st.pallets);
      prev = st.nodeIndex;
    }
    const back = travelMin(matrix, prev, 0, vehicle, congestionFactor);
    km += matrix.km[prev][0];
    drive += back;
    expect(tour.returnMin).toBeCloseTo(t + back, 6);
    expect(tour.km).toBeCloseTo(km, 6);
    expect(tour.driveMin).toBeCloseTo(drive, 6);
    expect(tour.serviceMin).toBeCloseTo(service, 6);
    byVehicle.set(tour.vehicleIndex, [...(byVehicle.get(tour.vehicleIndex) ?? []), tour]);
  }

  for (const o of input.orders) expect(delivered.get(o.stopId) ?? 0).toBeCloseTo(o.pallets, 9);
  expect(delivered.size).toBe(input.orders.length);

  let duty = 0;
  for (const [, tours] of byVehicle) {
    tours.sort((a, b) => a.tripIndex - b.tripIndex);
    tours.forEach((tour, k) => {
      expect(tour.tripIndex).toBe(k);
      const readyAt = k === 0 ? input.earliestDepartMin : tours[k - 1].returnMin;
      expect(tour.departMin).toBeGreaterThanOrEqual(readyAt + input.loadMinPerTour - 1e-6);
    });
    expect(tours[0].departMin).toBeCloseTo(input.earliestDepartMin + input.loadMinPerTour, 6);
    if (!input.allowMultiTrip) expect(tours).toHaveLength(1);
    duty += tours[tours.length - 1].returnMin - input.earliestDepartMin;
  }
  expect(res.vehiclesUsed).toBe(byVehicle.size);
  expect([...byVehicle.keys()].sort((a, b) => a - b)).toEqual([...Array(byVehicle.size).keys()]);
  expect(res.totalDutyMin).toBeCloseTo(duty, 6);
  expect(res.totalKm).toBeCloseTo(res.tours.reduce((s, t) => s + t.km, 0), 6);
  expect(res.totalDriveMin).toBeCloseTo(res.tours.reduce((s, t) => s + t.driveMin, 0), 6);
  expect([...res.lateStopIds].sort()).toEqual([...lateIds].sort());
  expect(res.feasible).toBe(lateIds.size === 0);
}

describe('travelMin', () => {
  const m: DistanceMatrix = { km: [[0, 3, 10], [3, 0, 0], [10, 0, 0]], source: 'haversine' };
  it('short legs are fully urban and congested', () => {
    expect(travelMin(m, 0, 1, VAN, 1)).toBeCloseTo((3 / 25) * 60, 9);
    expect(travelMin(m, 0, 1, VAN, 1.5)).toBeCloseTo((3 / 25) * 60 * 1.5, 9);
  });
  it('long legs: first 4 km urban, rest highway', () => {
    expect(travelMin(m, 0, 2, VAN, 1.5)).toBeCloseTo((4 / 25) * 60 * 1.5 + (6 / 60) * 60, 9);
    expect(travelMin(m, 1, 1, VAN, 2)).toBe(0);
  });
});

describe('solveRouting', () => {
  it('delivers the bakery case with vans, on time, within capacity', () => {
    const input = buildInput(VAN, ['bakery']);
    const res = solveRouting(input);
    checkInvariants(input, res);
    expect(res.feasible).toBe(true);
    expect(res.tours.length).toBeGreaterThanOrEqual(5); // 20 pallets / 4
    expect(res.tours.reduce((s, t) => s + t.loadPallets, 0)).toBe(20);
  });

  it('combined shippers (step 2) keep all invariants', () => {
    for (const vehicle of [VAN, TRUCK, BIKE]) {
      const input = buildInput(vehicle, ['bakery', 'produce']);
      const res = solveRouting(input);
      checkInvariants(input, res);
      expect(res.tours.reduce((s, t) => s + t.loadPallets, 0)).toBe(35);
    }
  });

  it('splits orders for a capacity-1 cargo bike', () => {
    const input = buildInput(BIKE, ['bakery']);
    const res = solveRouting(input);
    checkInvariants(input, res);
    expect(res.tours).toHaveLength(20);
    for (const t of res.tours) {
      expect(t.stops).toHaveLength(1);
      expect(t.stops[0].pallets).toBe(1);
    }
  });

  it('splits an order larger than the vehicle into capacity-sized chunks', () => {
    const input = buildInput(VAN, ['bakery']);
    input.orders = [{ ...input.orders[0], pallets: 9 }];
    const res = solveRouting(input);
    checkInvariants(input, res);
    expect(res.tours.map((t) => t.loadPallets).sort()).toEqual([1, 4, 4]);
  });

  it('multi-trip reuses vehicles when time allows', () => {
    const input = buildInput(VAN, ['bakery'], { earliestDepartMin: 180 });
    const multi = solveRouting(input);
    const single = solveRouting({ ...input, allowMultiTrip: false });
    checkInvariants(input, multi);
    checkInvariants({ ...input, allowMultiTrip: false }, single);
    expect(single.vehiclesUsed).toBe(single.tours.length);
    expect(multi.vehiclesUsed).toBeLessThan(single.vehiclesUsed);
    expect(multi.tours.some((t) => t.tripIndex > 0)).toBe(true);
    expect(multi.feasible).toBe(true);
  });

  it('opens more vehicles when the window is tight', () => {
    const wide = solveRouting(buildInput(VAN, ['bakery'], { earliestDepartMin: 180 }));
    const tightInput = buildInput(VAN, ['bakery'], { earliestDepartMin: 370 });
    const tight = solveRouting(tightInput);
    checkInvariants(tightInput, tight);
    expect(tight.feasible).toBe(true);
    expect(tight.vehiclesUsed).toBeGreaterThan(wide.vehiclesUsed);
  });

  it('flags lateness when a stop cannot be reached in time', () => {
    const input = buildInput(VAN, ['bakery'], { earliestDepartMin: 415 });
    const res = solveRouting(input);
    checkInvariants(input, res);
    expect(res.feasible).toBe(false);
    expect(res.lateStopIds.length).toBeGreaterThan(0);
    expect(new Set(res.lateStopIds).size).toBe(res.lateStopIds.length);
  });

  it('respects maxTourKm for multi-stop tours', () => {
    const limited: VehicleType = { ...VAN, maxTourKm: 16 };
    const input = buildInput(limited, ['bakery']);
    const res = solveRouting(input);
    checkInvariants(input, res);
    for (const t of res.tours) if (t.stops.length > 1) expect(t.km).toBeLessThanOrEqual(16 + 1e-6);
  });

  it('reports consecutive visits to one node as a single stop with one per-stop service', () => {
    const input = buildInput(VAN, ['bakery']);
    const first = input.orders[0];
    // two shippers as two separate orders at the same node
    input.orders = [
      { ...first, pallets: 2, shipperIds: ['bakery'] },
      { ...first, pallets: 1, shipperIds: ['produce'] },
    ];
    const res = solveRouting(input);
    expect(res.tours).toHaveLength(1);
    expect(res.tours[0].stops).toHaveLength(1);
    const st = res.tours[0].stops[0];
    expect(st.pallets).toBe(3);
    expect([...st.shipperIds].sort()).toEqual(['bakery', 'produce']);
    expect(st.departMin - st.arrivalMin).toBeCloseTo(VAN.serviceMinPerStop + 3 * VAN.serviceMinPerPallet, 9);
    for (const t of solveRouting(buildInput(VAN, ['bakery', 'produce'])).tours) {
      for (let k = 1; k < t.stops.length; k++) expect(t.stops[k].nodeIndex).not.toBe(t.stops[k - 1].nodeIndex);
    }
  });

  it('combined shippers are never worse than separate runs (split deliveries)', () => {
    const EVAN: VehicleType = {
      ...VAN,
      urbanSpeedKmh: 28,
      highwaySpeedKmh: 80,
      serviceMinPerStop: 5,
      serviceMinPerPallet: 3,
      maxTourKm: 150,
    };
    const setups: Partial<RoutingInput>[] = [
      { earliestDepartMin: 210, loadMinPerTour: 15, congestionFactor: 1.15 },
      { earliestDepartMin: 300, loadMinPerTour: 10, congestionFactor: 1 },
      { earliestDepartMin: 240, loadMinPerTour: 15, congestionFactor: 1.6 },
    ];
    for (const vehicle of [EVAN, VAN]) {
      for (const setup of setups) {
        const bakery = solveRouting(buildInput(vehicle, ['bakery'], setup));
        const produce = solveRouting(buildInput(vehicle, ['produce'], setup));
        const input = buildInput(vehicle, ['bakery', 'produce'], setup);
        const combined = solveRouting(input);
        checkInvariants(input, combined);
        expect(combined.feasible).toBe(true);
        expect(combined.tours.length).toBeLessThanOrEqual(bakery.tours.length + produce.tours.length);
        expect(combined.totalKm).toBeLessThanOrEqual(bakery.totalKm + produce.totalKm + 1e-6);
        expect(combined.vehiclesUsed).toBeLessThanOrEqual(bakery.vehiclesUsed + produce.vehiclesUsed);
      }
    }
    // the reference case packs 35 pallets into the minimum of ceil(35 / 4) = 9 tours
    const ref = solveRouting(buildInput(EVAN, ['bakery', 'produce'], setups[0]));
    expect(ref.tours.length).toBe(9);
  });

  it('is deterministic', () => {
    const a = solveRouting(buildInput(VAN, ['bakery', 'produce']));
    const b = solveRouting(buildInput(VAN, ['bakery', 'produce']));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('handles an empty order list', () => {
    const input = buildInput(VAN, ['bakery']);
    input.orders = [];
    const res = solveRouting(input);
    expect(res.tours).toEqual([]);
    expect(res.vehiclesUsed).toBe(0);
    expect(res.feasible).toBe(true);
  });

  it('is fast enough to re-solve on every slider move', () => {
    const input = buildInput(BIKE, ['bakery', 'produce']); // 35 visits
    solveRouting(input); // warm-up
    const t0 = performance.now();
    for (let k = 0; k < 5; k++) solveRouting(input);
    expect((performance.now() - t0) / 5).toBeLessThan(100);
    const vanInput = buildInput({ ...VAN, capacityPallets: 1.0001 }, ['bakery', 'produce']);
    const t1 = performance.now();
    solveRouting(buildInput(TRUCK, ['bakery', 'produce']));
    solveRouting(vanInput);
    expect(performance.now() - t1).toBeLessThan(200);
  });
});
