import type {
  Consolidation,
  CostBreakdown,
  CostLine,
  DistanceMatrix,
  EvaluateOptions,
  Evaluation,
  GlobalParams,
  LatLng,
  RoutingOrder,
  RoutingResult,
  Scenario,
  VehicleOption,
  VehicleType,
} from '../types';
import { computeHubChainCost, computeTruckCost } from '../model/cost';
import { buildHaversineMatrix } from '../routing/matrix';
import { solveRouting } from '../routing/solver';

/** Node order of every matrix: depot first, then scenario.stops in order. */
export function stopNodes(scenario: Scenario, depot: LatLng): LatLng[] {
  return [depot, ...scenario.stops.map((s) => s.pos)];
}

/** Offline fallback matrices (straight line x circuity). */
export function buildMatrices(scenario: Scenario, params: GlobalParams): { hub: DistanceMatrix; truck: DistanceMatrix } {
  return {
    hub: buildHaversineMatrix(stopNodes(scenario, scenario.cityHub.pos), params.roadCircuity),
    truck: buildHaversineMatrix(stopNodes(scenario, scenario.origin.pos), params.roadCircuity),
  };
}

/**
 * One order per stop by default. With `perShipper`, a stop served by two shippers yields two orders at
 * the same node, which lets the solver fill vehicles more tightly (e.g. 2 + 1 + 1 pallets on a 4-pallet van).
 */
export function buildOrders(scenario: Scenario, shipperIds: string[], perShipper = false): RoutingOrder[] {
  if (perShipper) return shipperIds.flatMap((id) => buildOrders(scenario, [id]));
  const orders: RoutingOrder[] = [];
  scenario.stops.forEach((stop, i) => {
    const served = shipperIds.filter((id) => (stop.demand[id] ?? 0) > 0);
    const pallets = served.reduce((sum, id) => sum + stop.demand[id], 0);
    if (pallets > 0) {
      orders.push({ stopId: stop.id, nodeIndex: i + 1, pallets, deadlineMin: stop.deadlineMin, shipperIds: served });
    }
  });
  return orders;
}

const sumPallets = (orders: RoutingOrder[]) => orders.reduce((s, o) => s + o.pallets, 0);

/**
 * Vehicles over 3.5 t may not drive before the night ban ends. Loading can happen before that,
 * so the loading start is pulled forward by the loading time.
 */
function earliestStart(vehicle: VehicleType, baseMin: number, params: GlobalParams, exempt: boolean): number {
  if (!vehicle.nightBanApplies || exempt) return baseMin;
  return Math.max(baseMin, params.nightBanEndMin - params.loadMinPerTour);
}

function routeLastMile(
  scenario: Scenario,
  params: GlobalParams,
  vehicle: VehicleType,
  matrix: DistanceMatrix,
  shipperIds: string[],
): VehicleOption {
  const whole = routeLastMileOrders(scenario, params, vehicle, matrix, buildOrders(scenario, shipperIds));
  if (shipperIds.length < 2) return whole;
  // Two formulations of the same demand; keep whichever plan is on time and cheaper.
  const split = routeLastMileOrders(scenario, params, vehicle, matrix, buildOrders(scenario, shipperIds, true));
  return rank([whole, split])[0];
}

function routeLastMileOrders(
  scenario: Scenario,
  params: GlobalParams,
  vehicle: VehicleType,
  matrix: DistanceMatrix,
  orders: RoutingOrder[],
): VehicleOption {
  const routing = solveRouting({
    matrix,
    orders,
    vehicle,
    earliestDepartMin: earliestStart(vehicle, params.lastMileEarliestDepartMin, params, false),
    loadMinPerTour: params.loadMinPerTour,
    congestionFactor: params.congestionFactor,
    allowMultiTrip: true,
  });
  const cost = computeHubChainCost({ scenario, params, lastMile: routing, pallets: sumPallets(orders) });
  return { vehicle, routing, cost };
}

function routeTruck(
  scenario: Scenario,
  params: GlobalParams,
  vehicle: VehicleType,
  matrix: DistanceMatrix,
  shipperId: string,
): VehicleOption {
  const orders = buildOrders(scenario, [shipperId]);
  const routing: RoutingResult = solveRouting({
    matrix,
    orders,
    vehicle,
    earliestDepartMin: earliestStart(vehicle, params.truckEarliestDepartMin, params, params.truckNightBanExempt >= 0.5),
    loadMinPerTour: params.loadMinPerTour,
    congestionFactor: params.congestionFactor,
    allowMultiTrip: true,
  });
  const shipper = scenario.shippers.find((s) => s.id === shipperId);
  const cost = computeTruckCost({
    scenario,
    params,
    truckRouting: routing,
    pallets: sumPallets(orders),
    label: `Direct truck — ${shipper?.name ?? shipperId}`,
  });
  return { vehicle, routing, cost };
}

/** Sum several breakdowns line by line (used when each shipper runs its own truck). */
export function mergeBreakdowns(label: string, parts: CostBreakdown[]): CostBreakdown {
  const lines = new Map<string, CostLine>();
  for (const part of parts) {
    for (const line of part.lines) {
      const existing = lines.get(line.key);
      if (existing) existing.chf += line.chf;
      else lines.set(line.key, { ...line });
    }
  }
  const pallets = parts.reduce((s, p) => s + p.pallets, 0);
  const totalChf = parts.reduce((s, p) => s + p.totalChf, 0);
  const co2Kg = parts.reduce((s, p) => s + p.co2Kg, 0);
  return {
    label,
    pallets,
    lines: [...lines.values()],
    totalChf,
    chfPerPallet: pallets > 0 ? totalChf / pallets : 0,
    co2Kg,
    co2KgPerPallet: pallets > 0 ? co2Kg / pallets : 0,
    vehicleKm: parts.reduce((s, p) => s + p.vehicleKm, 0),
    vehiclesUsed: parts.reduce((s, p) => s + p.vehiclesUsed, 0),
    tours: parts.reduce((s, p) => s + p.tours, 0),
    feasible: parts.every((p) => p.feasible),
    notes: [...new Set(parts.flatMap((p) => p.notes))],
  };
}

/** Feasible options first, then cheapest per pallet. */
function rank(options: VehicleOption[]): VehicleOption[] {
  return [...options].sort(
    (a, b) => Number(b.cost.feasible) - Number(a.cost.feasible) || a.cost.chfPerPallet - b.cost.chfPerPallet,
  );
}

export function evaluateScenario(
  scenario: Scenario,
  params: GlobalParams,
  vehicles: VehicleType[],
  matrices: { hub: DistanceMatrix; truck: DistanceMatrix },
  opts: EvaluateOptions,
): Evaluation {
  const shipperIds = opts.activeShipperIds.filter((id) => scenario.shippers.some((s) => s.id === id));
  const candidates = vehicles.filter((v) => opts.lastMileVehicleIds.includes(v.id));
  const lastMileVehicles = candidates.length > 0 ? candidates : vehicles.slice(0, 1);
  const truckVehicle = vehicles.find((v) => v.id === opts.truckVehicleId) ?? vehicles[vehicles.length - 1];

  const hubOptions = rank(lastMileVehicles.map((v) => routeLastMile(scenario, params, v, matrices.hub, shipperIds)));
  const bestHub = hubOptions[0];

  const truckRuns = shipperIds.map((shipperId) => ({
    shipperId,
    option: routeTruck(scenario, params, truckVehicle, matrices.truck, shipperId),
  }));
  const truck =
    truckRuns.length === 1
      ? truckRuns[0].option.cost
      : mergeBreakdowns(
          'Direct trucks — one per shipper',
          truckRuns.map((r) => r.option.cost),
        );

  let consolidation: Consolidation | undefined;
  if (shipperIds.length > 1) {
    // Same vehicle type as the combined solution, so the saving isolates the effect of sharing tours.
    const separate = shipperIds.map((shipperId) => ({
      shipperId,
      option: routeLastMile(scenario, params, bestHub.vehicle, matrices.hub, [shipperId]),
    }));
    const separateTotalChf = separate.reduce((s, r) => s + r.option.cost.totalChf, 0);
    const savingChf = separateTotalChf - bestHub.cost.totalChf;
    consolidation = {
      separate,
      separateTotalChf,
      separateKm: separate.reduce((s, r) => s + r.option.routing.totalKm, 0),
      separateTours: separate.reduce((s, r) => s + r.option.routing.tours.length, 0),
      combinedTotalChf: bestHub.cost.totalChf,
      combinedKm: bestHub.routing.totalKm,
      combinedTours: bestHub.routing.tours.length,
      savingChf,
      savingPct: separateTotalChf > 0 ? (savingChf / separateTotalChf) * 100 : 0,
    };
  }

  const savingPerPallet = truck.chfPerPallet - bestHub.cost.chfPerPallet;
  return {
    scenario,
    activeShipperIds: shipperIds,
    pallets: bestHub.cost.pallets,
    hubOptions,
    bestHub,
    truck,
    truckRuns,
    savingPerPallet,
    savingPct: truck.chfPerPallet > 0 ? (savingPerPallet / truck.chfPerPallet) * 100 : 0,
    co2SavingPct:
      truck.co2KgPerPallet > 0 ? ((truck.co2KgPerPallet - bestHub.cost.co2KgPerPallet) / truck.co2KgPerPallet) * 100 : 0,
    consolidation,
    matrixSource: matrices.hub.source,
  };
}
