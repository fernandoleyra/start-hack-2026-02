import type {
  DistanceMatrix,
  RoutingInput,
  RoutingResult,
  Tour,
  TourStop,
  VehicleType,
} from '../types';

/** the first URBAN_KM of every leg are driven at urban speed (and suffer congestion) */
export const URBAN_KM = 4;

const EPS = 1e-6;

/**
 * Travel time of leg i -> j in minutes. Speed profile: the first 4 km are urban
 * (urbanSpeedKmh, multiplied by congestionFactor), the remainder runs at highwaySpeedKmh.
 */
export function travelMin(
  matrix: DistanceMatrix,
  i: number,
  j: number,
  vehicle: VehicleType,
  congestionFactor: number,
): number {
  const km = matrix.km[i][j];
  if (!(km > 0)) return 0;
  const urban = Math.min(km, URBAN_KM);
  const rest = km - urban;
  return (urban / vehicle.urbanSpeedKmh) * 60 * congestionFactor + (rest / vehicle.highwaySpeedKmh) * 60;
}

interface Visit {
  stopId: string;
  node: number;
  pallets: number;
  deadline: number;
  shipperIds: string[];
  /** handling time for these pallets (the per-stop time is charged once per stop, see evalRoute) */
  service: number;
  /** cannot be on time even as a direct trip at the earliest departure */
  hopeless: boolean;
}

interface RouteEval {
  km: number;
  /** depot -> depot, drive + service, without loading */
  dur: number;
  drive: number;
  load: number;
  /** minutes the departure could be postponed without making an on-time stop late */
  slack: number;
  ok: boolean;
}

interface Ctx {
  visits: Visit[];
  km: number[][];
  tt: number[][];
  cap: number;
  maxKm: number | undefined;
  /** earliest possible departure of a first trip */
  depart0: number;
  loadMin: number;
  /** fixed service time charged once per stop (consecutive visits to one node are one stop) */
  stopSvc: number;
  /** max loading + tour duration for multi-stop tours (variant parameter) */
  cycleCap: number;
}

function evalRoute(ctx: Ctx, route: number[]): RouteEval {
  let km = 0;
  let t = 0;
  let drive = 0;
  let load = 0;
  let slack = Infinity;
  let hasHopeless = false;
  let prev = 0;
  let arrival = 0;
  let singleNode = true;
  for (let k = 0; k < route.length; k++) {
    const v = ctx.visits[route[k]];
    if (k === 0 || v.node !== prev) {
      // a new stop; consecutive visits to the same node share arrival and per-stop service
      if (k > 0) singleNode = false;
      const leg = ctx.tt[prev][v.node];
      km += ctx.km[prev][v.node];
      drive += leg;
      t += leg;
      arrival = t;
      t += ctx.stopSvc;
    }
    if (v.hopeless) hasHopeless = true;
    else slack = Math.min(slack, v.deadline - (ctx.depart0 + arrival));
    t += v.service;
    load += v.pallets;
    prev = v.node;
  }
  km += ctx.km[prev][0];
  drive += ctx.tt[prev][0];
  t += ctx.tt[prev][0];
  let ok = load <= ctx.cap + EPS;
  // a direct out-and-back to one stop is always allowed (it has to be served somehow)
  if (ok && !singleNode) {
    ok =
      slack >= -EPS &&
      (ctx.maxKm === undefined || km <= ctx.maxKm + EPS) &&
      ctx.loadMin + t <= ctx.cycleCap + EPS;
  }
  // a tour with a hopeless stop must leave as early as possible to limit the lateness
  if (hasHopeless) slack = Math.min(slack, 0);
  return { km, dur: t, drive, load, slack: Math.max(slack, 0), ok };
}

/** maximal runs of consecutive visits to the same node, as [start, end) index pairs */
function blocksOf(ctx: Ctx, route: number[]): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  for (let k = 1; k <= route.length; k++) {
    if (k === route.length || ctx.visits[route[k]].node !== ctx.visits[route[start]].node) {
      out.push([start, k]);
      start = k;
    }
  }
  return out;
}

// ------------------------------------------------------------ construction

function clarkeWright(ctx: Ctx): number[][] {
  const n = ctx.visits.length;
  const routeOf: number[][] = [];
  for (let i = 0; i < n; i++) routeOf.push([i]);

  const savings: { i: number; j: number; s: number }[] = [];
  for (let i = 0; i < n; i++) {
    const ni = ctx.visits[i].node;
    for (let j = i + 1; j < n; j++) {
      const nj = ctx.visits[j].node;
      const s = ctx.km[ni][0] + ctx.km[0][nj] - ctx.km[ni][nj];
      if (s > EPS) savings.push({ i, j, s });
    }
  }
  savings.sort((a, b) => b.s - a.s || a.i - b.i || a.j - b.j);

  const loadOf = (r: number[]): number => r.reduce((sum, v) => sum + ctx.visits[v].pallets, 0);

  for (const { i, j } of savings) {
    const ra = routeOf[i];
    const rb = routeOf[j];
    if (ra === rb) continue;
    const iLast = ra[ra.length - 1] === i;
    const iFirst = ra[0] === i;
    const jFirst = rb[0] === j;
    const jLast = rb[rb.length - 1] === j;
    if (!(iLast || iFirst) || !(jFirst || jLast)) continue;
    if (loadOf(ra) + loadOf(rb) > ctx.cap + EPS) continue;

    const a = iLast ? ra : ra.slice().reverse();
    const b = jFirst ? rb : rb.slice().reverse();
    const cand1 = a.concat(b);
    const cand2 = cand1.slice().reverse();
    const e1 = evalRoute(ctx, cand1);
    const e2 = evalRoute(ctx, cand2);
    let merged: number[] | null = null;
    if (e1.ok && (!e2.ok || e1.km <= e2.km + EPS)) merged = cand1;
    else if (e2.ok) merged = cand2;
    if (!merged) continue;
    for (const v of merged) routeOf[v] = merged;
  }

  const seen = new Set<number[]>();
  const routes: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (!seen.has(routeOf[i])) {
      seen.add(routeOf[i]);
      routes.push(routeOf[i]);
    }
  }
  return routes;
}

// ------------------------------------------------------------ improvement

/** 2-opt + or-opt inside one tour; first improvement, deterministic. */
function improveIntra(ctx: Ctx, input: number[]): number[] {
  let route = input;
  if (route.length < 2) return route;
  let cur = evalRoute(ctx, route).km;
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 500) {
    improved = false;
    const n = route.length;
    // 2-opt: reverse segment [a..b]
    for (let a = 0; a < n - 1 && !improved; a++) {
      for (let b = a + 1; b < n && !improved; b++) {
        const cand = route
          .slice(0, a)
          .concat(route.slice(a, b + 1).reverse(), route.slice(b + 1));
        const e = evalRoute(ctx, cand);
        if (e.ok && e.km < cur - EPS) {
          route = cand;
          cur = e.km;
          improved = true;
        }
      }
    }
    // or-opt: move one stop (or two consecutive stops) elsewhere
    const blocks = blocksOf(ctx, route);
    for (let len = 1; len <= 2 && len < blocks.length && !improved; len++) {
      for (let p = 0; p + len <= blocks.length && !improved; p++) {
        const from = blocks[p][0];
        const to = blocks[p + len - 1][1];
        const seg = route.slice(from, to);
        const rest = route.slice(0, from).concat(route.slice(to));
        for (const [q] of blocksOf(ctx, rest).concat([[rest.length, rest.length]])) {
          if (q === from) continue;
          const cand = rest.slice(0, q).concat(seg, rest.slice(q));
          const e = evalRoute(ctx, cand);
          if (e.ok && e.km < cur - EPS) {
            route = cand;
            cur = e.km;
            improved = true;
            break;
          }
        }
      }
    }
  }
  return route;
}

/** Move whole stops between tours, or swap two stops, when that shortens the total distance. */
function improveInter(ctx: Ctx, input: number[][]): number[][] {
  let routes = input;
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 300) {
    improved = false;
    const evals = routes.map((r) => evalRoute(ctx, r));
    const blocks = routes.map((r) => blocksOf(ctx, r));
    outer: for (let a = 0; a < routes.length; a++) {
      const ra = routes[a];
      for (const [s, e] of blocks[a]) {
        const seg = ra.slice(s, e);
        let segLoad = 0;
        for (const v of seg) segLoad += ctx.visits[v].pallets;
        // relocate the stop into another tour
        const newA = ra.slice(0, s).concat(ra.slice(e));
        const eA = newA.length ? evalRoute(ctx, newA) : null;
        if (!eA || eA.ok) {
          const kmA = eA ? eA.km : 0;
          for (let b = 0; b < routes.length; b++) {
            if (b === a || evals[b].load + segLoad > ctx.cap + EPS) continue;
            const rb = routes[b];
            for (const [q] of blocks[b].concat([[rb.length, rb.length]])) {
              const newB = rb.slice(0, q).concat(seg, rb.slice(q));
              const eB = evalRoute(ctx, newB);
              if (eB.ok && kmA + eB.km < evals[a].km + evals[b].km - EPS) {
                const next = routes.slice();
                next[a] = newA;
                next[b] = newB;
                routes = next.filter((r) => r.length > 0);
                improved = true;
                break outer;
              }
            }
          }
        }
        // swap the stop with a stop of a later tour
        for (let b = a + 1; b < routes.length; b++) {
          const rb = routes[b];
          for (const [s2, e2] of blocks[b]) {
            const seg2 = rb.slice(s2, e2);
            const swA = ra.slice(0, s).concat(seg2, ra.slice(e));
            const swB = rb.slice(0, s2).concat(seg, rb.slice(e2));
            const xA = evalRoute(ctx, swA);
            if (!xA.ok) continue;
            const xB = evalRoute(ctx, swB);
            if (xB.ok && xA.km + xB.km < evals[a].km + evals[b].km - EPS) {
              const next = routes.slice();
              next[a] = swA;
              next[b] = swB;
              routes = next;
              improved = true;
              break outer;
            }
          }
        }
      }
    }
  }
  return routes;
}

/**
 * Tour elimination with split deliveries: dissolve one tour by moving its pallets, one by one,
 * into spare capacity of the other tours (cheapest feasible insertion; an order may end up on
 * several tours). Each round dissolves the tour whose removal is cheapest; repeats while possible.
 */
function eliminateTours(ctx: Ctx, input: number[][]): number[][] {
  let routes = input;
  let guard = 0;
  while (routes.length > 1 && guard++ < 200) {
    const evals = routes.map((r) => evalRoute(ctx, r));
    const totalSpare = evals.reduce((sum, e) => sum + (ctx.cap - e.load), 0);
    let best: number[][] | null = null;
    let bestKm = Infinity;
    for (let t = 0; t < routes.length; t++) {
      if (totalSpare - (ctx.cap - evals[t].load) < evals[t].load - EPS) continue;
      const others = routes.filter((_, k) => k !== t);
      const oe = evals.filter((_, k) => k !== t);
      let placedAll = true;
      for (const v of routes[t]) {
        let bi = -1;
        let bestRoute: number[] | null = null;
        let bestEval: RouteEval | null = null;
        let bestDelta = Infinity;
        for (let b = 0; b < others.length; b++) {
          if (oe[b].load + ctx.visits[v].pallets > ctx.cap + EPS) continue;
          const rb = others[b];
          for (let q = 0; q <= rb.length; q++) {
            const cand = rb.slice(0, q).concat([v], rb.slice(q));
            const e = evalRoute(ctx, cand);
            if (e.ok && e.km - oe[b].km < bestDelta - EPS) {
              bestDelta = e.km - oe[b].km;
              bi = b;
              bestRoute = cand;
              bestEval = e;
            }
          }
        }
        if (bi < 0 || !bestRoute || !bestEval) {
          placedAll = false;
          break;
        }
        others[bi] = bestRoute;
        oe[bi] = bestEval;
      }
      if (!placedAll) continue;
      const km = oe.reduce((sum, e) => sum + e.km, 0);
      if (km < bestKm - EPS) {
        bestKm = km;
        best = others;
      }
    }
    if (!best) break;
    routes = best;
  }
  return routes;
}

// ------------------------------------------------------------ scheduling

interface Plan {
  tours: Tour[];
  vehiclesUsed: number;
  totalKm: number;
  totalDriveMin: number;
  totalDutyMin: number;
  lateVisits: number;
  lateStopIds: string[];
}

function schedule(ctx: Ctx, routes: number[][], earliest: number, allowMultiTrip: boolean): Plan {
  const evals = routes.map((r) => evalRoute(ctx, r));
  // most urgent tour first (earliest "latest possible departure"), then longest, then stable
  const order = routes.map((_, k) => k);
  order.sort((x, y) => evals[x].slack - evals[y].slack || evals[y].dur - evals[x].dur || x - y);

  const free: number[] = []; // per vehicle: time it is back at the depot
  const trips: number[] = [];
  const tours: Tour[] = [];
  const late = new Set<string>();
  let lateVisits = 0;

  for (const k of order) {
    const e = evals[k];
    const latestDepart = ctx.depart0 + e.slack;
    let veh = -1;
    if (allowMultiTrip) {
      // best fit: the feasible vehicle that comes back last keeps earlier ones free
      for (let v = 0; v < free.length; v++) {
        if (free[v] + ctx.loadMin <= latestDepart + EPS && (veh < 0 || free[v] > free[veh] + EPS)) veh = v;
      }
    }
    if (veh < 0) {
      veh = free.length;
      free.push(earliest);
      trips.push(0);
    }
    const departMin = free[veh] + ctx.loadMin;
    let t = departMin;
    let prev = 0;
    let serviceMin = 0;
    const stops: TourStop[] = [];
    for (const [from, to] of blocksOf(ctx, routes[k])) {
      const first = ctx.visits[routes[k][from]];
      t += ctx.tt[prev][first.node];
      const arrivalMin = t;
      let svc = ctx.stopSvc;
      let pallets = 0;
      let isLate = false;
      const shipperIds: string[] = [];
      for (let p = from; p < to; p++) {
        const v = ctx.visits[routes[k][p]];
        svc += v.service;
        pallets += v.pallets;
        for (const id of v.shipperIds) if (!shipperIds.includes(id)) shipperIds.push(id);
        if (arrivalMin > v.deadline + EPS) {
          isLate = true;
          lateVisits++;
          late.add(v.stopId);
        }
      }
      t += svc;
      serviceMin += svc;
      stops.push({
        stopId: first.stopId,
        nodeIndex: first.node,
        pallets,
        arrivalMin,
        departMin: t,
        late: isLate,
        shipperIds,
      });
      prev = first.node;
    }
    const returnMin = t + ctx.tt[prev][0];
    tours.push({
      vehicleIndex: veh,
      tripIndex: trips[veh]++,
      departMin,
      returnMin,
      stops,
      km: e.km,
      driveMin: e.drive,
      serviceMin,
      loadPallets: e.load,
    });
    free[veh] = returnMin;
  }

  tours.sort((a, b) => a.vehicleIndex - b.vehicleIndex || a.tripIndex - b.tripIndex);
  return {
    tours,
    vehiclesUsed: free.length,
    totalKm: tours.reduce((s, t) => s + t.km, 0),
    totalDriveMin: tours.reduce((s, t) => s + t.driveMin, 0),
    totalDutyMin: free.reduce((s, back) => s + (back - earliest), 0),
    lateVisits,
    lateStopIds: [...late],
  };
}

// ------------------------------------------------------------ entry point

/**
 * Capacitated VRP with delivery deadlines and multi-trip.
 * Clarke-Wright savings -> 2-opt / or-opt / relocate / swap -> tour elimination with split
 * deliveries -> greedy vehicle assignment.
 * Deterministic. Priority: no late stops, then fewest vehicles, then least km.
 */
export function solveRouting(input: RoutingInput): RoutingResult {
  const { matrix, vehicle, earliestDepartMin, loadMinPerTour, congestionFactor, allowMultiTrip } = input;
  const cap = vehicle.capacityPallets > 0 ? vehicle.capacityPallets : 1;
  const depart0 = earliestDepartMin + loadMinPerTour;

  const n = matrix.km.length;
  const tt: number[][] = [];
  for (let i = 0; i < n; i++) {
    tt.push([]);
    for (let j = 0; j < n; j++) tt[i].push(i === j ? 0 : travelMin(matrix, i, j, vehicle, congestionFactor));
  }

  // Split orders into small units (normally single pallets) so that an order can be spread over
  // several vehicles or tours; units of one stop that stay together are reported as one TourStop.
  const totalPallets = input.orders.reduce((sum, o) => sum + Math.max(0, o.pallets), 0);
  const unit = Math.min(cap, Math.max(1, Math.ceil(totalPallets / 120)));
  const visits: Visit[] = [];
  for (const o of input.orders) {
    let remaining = o.pallets;
    while (remaining > EPS) {
      const pallets = Math.min(unit, remaining);
      remaining -= pallets;
      visits.push({
        stopId: o.stopId,
        node: o.nodeIndex,
        pallets,
        deadline: o.deadlineMin,
        shipperIds: o.shipperIds,
        service: vehicle.serviceMinPerPallet * pallets,
        hopeless: depart0 + tt[0][o.nodeIndex] > o.deadlineMin + EPS,
      });
    }
  }

  if (visits.length === 0) {
    return {
      vehicle,
      tours: [],
      vehiclesUsed: 0,
      totalKm: 0,
      totalDriveMin: 0,
      totalDutyMin: 0,
      feasible: true,
      lateStopIds: [],
    };
  }

  // Variants: besides the plain min-km tours, also build shorter tours (cycle time capped at a
  // fraction of the delivery window) because those can be chained on fewer vehicles.
  const window = Math.max(...visits.map((v) => v.deadline)) - earliestDepartMin;
  const cycleCaps = [Infinity];
  if (allowMultiTrip && window > 0) cycleCaps.push(window / 2, window / 3, window / 4);

  let best: Plan | null = null;
  for (const cycleCap of cycleCaps) {
    const ctx: Ctx = { visits, km: matrix.km, tt, cap, maxKm: vehicle.maxTourKm, depart0, loadMin: loadMinPerTour, stopSvc: vehicle.serviceMinPerStop, cycleCap };
    const polish = (rs: number[][]): number[][] =>
      improveInter(ctx, rs.map((r) => improveIntra(ctx, r))).map((r) => improveIntra(ctx, r));
    let routes = polish(clarkeWright(ctx));
    for (let round = 0; round < 10; round++) {
      const fewer = eliminateTours(ctx, routes);
      if (fewer.length === routes.length) break;
      routes = polish(fewer);
    }
    const plan = schedule(ctx, routes, earliestDepartMin, allowMultiTrip);
    if (
      !best ||
      plan.lateVisits < best.lateVisits ||
      (plan.lateVisits === best.lateVisits &&
        (plan.vehiclesUsed < best.vehiclesUsed ||
          (plan.vehiclesUsed === best.vehiclesUsed && plan.totalKm < best.totalKm - EPS)))
    ) {
      best = plan;
    }
  }
  const plan = best as Plan;

  return {
    vehicle,
    tours: plan.tours,
    vehiclesUsed: plan.vehiclesUsed,
    totalKm: plan.totalKm,
    totalDriveMin: plan.totalDriveMin,
    totalDutyMin: plan.totalDutyMin,
    feasible: plan.lateVisits === 0,
    lateStopIds: plan.lateStopIds,
  };
}
