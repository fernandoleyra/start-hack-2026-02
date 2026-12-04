/**
 * Shared contracts. Every module (data, routing, cost model, engine, UI) codes against this file.
 * Units: CHF, km, minutes, kg CO2e. Clock times are minutes after midnight (07:00 = 420).
 */

export interface LatLng {
  lat: number;
  lng: number;
}

// ---------------------------------------------------------------- vehicles

export type Powertrain = 'diesel' | 'electric' | 'e-assist';

export interface VehicleType {
  id: string;
  name: string;
  powertrain: Powertrain;
  /** gross vehicle weight in tonnes (drives night ban / LSVA eligibility) */
  gvwTonnes: number;
  capacityPallets: number;
  /** CHF/h ownership cost (depreciation, insurance, tax) prorated to hours in use */
  fixedCostPerHour: number;
  /** CHF/km energy + maintenance + tyres, excluding LSVA */
  costPerKm: number;
  /** CHF/km Swiss heavy-vehicle fee (0 for <=3.5 t and for electric) */
  lsvaPerKm: number;
  /** CHF/h fully loaded driver / rider cost */
  driverCostPerHour: number;
  urbanSpeedKmh: number;
  highwaySpeedKmh: number;
  serviceMinPerStop: number;
  serviceMinPerPallet: number;
  /** kg CO2e per km, well-to-wheel */
  co2KgPerKm: number;
  /** Swiss night driving ban (22:00-05:00) applies to vehicles > 3.5 t */
  nightBanApplies: boolean;
  /** optional range limit per tour */
  maxTourKm?: number;
  /** where the number comes from; shown in the UI */
  source?: string;
}

// ---------------------------------------------------------------- scenario

export interface Shipper {
  id: string;
  name: string;
  goods: string;
  color: string;
}

export interface Stop {
  id: string;
  name: string;
  kind: string;
  address?: string;
  pos: LatLng;
  /** shipperId -> pallets to deliver */
  demand: Record<string, number>;
  /** latest allowed arrival, minutes after midnight */
  deadlineMin: number;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  /** countryside bundling hub; also where the benchmark truck starts */
  origin: { name: string; pos: LatLng };
  /** distribution hub at the city edge; depot of the last mile */
  cityHub: { name: string; pos: LatLng };
  /** length of the funicular line origin -> cityHub */
  mainHaulKm: number;
  shippers: Shipper[];
  stops: Stop[];
}

// ---------------------------------------------------------------- parameters

/** All numbers; toggles are 0/1 so the UI can render every parameter generically from PARAM_META. */
export interface GlobalParams {
  // rural bundling hub
  ruralHubHandlingPerPallet: number; // CHF/pallet
  // main haul (funicular)
  palletsPerContainer: number;
  funicularCostPerContainerKm: number; // CHF/container-km
  funicularSpeedKmh: number; // 36
  funicularKwhPerContainerKm: number;
  gridCo2KgPerKwh: number;
  // city distribution hub
  cityHubHandlingMinPerPallet: number; // labour minutes per pallet, container -> vehicle
  hubLaborCostPerHour: number;
  cityHubRentPerM2Year: number;
  cityHubAreaM2: number;
  cityHubPalletsPerDay: number; // throughput the rent is spread over
  operatingDaysPerYear: number;
  // last mile
  lastMileEarliestDepartMin: number;
  loadMinPerTour: number; // loading at the depot before each tour
  // truck benchmark
  truckEarliestDepartMin: number;
  truckNightBanExempt: number; // 0/1
  nightBanEndMin: number; // 300 = 05:00
  // city conditions
  congestionFactor: number; // multiplies urban travel time, 1 = free flow
  zeroEmissionZone: number; // 0/1
  zezDieselFeePerEntry: number; // CHF per diesel vehicle entering the zone
  // commercial
  minPaidHoursPerVehicle: number; // minimum billed shift
  overheadPct: number; // % on top of operating cost
  roadCircuity: number; // straight line -> road distance factor (fallback matrix)
}

export interface ParamMeta {
  key: keyof GlobalParams;
  label: string;
  unit: string;
  group: 'Main haul' | 'City hub' | 'Last mile' | 'Truck benchmark' | 'City conditions' | 'Commercial';
  kind: 'slider' | 'toggle' | 'time';
  min: number;
  max: number;
  step: number;
  /** provenance; 'ASSUMPTION' values are placeholders until the organiser data package is plugged in */
  source: string;
  help?: string;
}

// ---------------------------------------------------------------- routing

/** Square matrix over nodes; index 0 is always the depot. */
export interface DistanceMatrix {
  km: number[][];
  /** free-flow car minutes if a routing service provided them */
  carMin?: number[][];
  source: 'haversine' | 'ors';
}

export interface RoutingOrder {
  stopId: string;
  /** index into the matrix (>= 1) */
  nodeIndex: number;
  pallets: number;
  deadlineMin: number;
  shipperIds: string[];
}

export interface RoutingInput {
  matrix: DistanceMatrix;
  orders: RoutingOrder[];
  vehicle: VehicleType;
  earliestDepartMin: number;
  loadMinPerTour: number;
  congestionFactor: number;
  /** a vehicle may return to the depot and run another tour if the deadline allows */
  allowMultiTrip: boolean;
}

export interface TourStop {
  stopId: string;
  nodeIndex: number;
  pallets: number;
  arrivalMin: number;
  departMin: number;
  late: boolean;
  shipperIds: string[];
}

export interface Tour {
  vehicleIndex: number;
  tripIndex: number;
  /** leaves the depot (after loading) */
  departMin: number;
  /** back at the depot */
  returnMin: number;
  stops: TourStop[];
  km: number;
  driveMin: number;
  serviceMin: number;
  loadPallets: number;
}

export interface RoutingResult {
  vehicle: VehicleType;
  tours: Tour[];
  vehiclesUsed: number;
  totalKm: number;
  totalDriveMin: number;
  /** per vehicle: last return - first loading start, summed */
  totalDutyMin: number;
  /** every stop reached before its deadline */
  feasible: boolean;
  lateStopIds: string[];
}

// ---------------------------------------------------------------- cost model

export type CostGroup = 'Rural hub' | 'Main haul' | 'City hub' | 'Last mile' | 'Truck' | 'Fees' | 'Overhead';

export interface CostLine {
  key: string;
  label: string;
  group: CostGroup;
  chf: number;
}

export interface CostBreakdown {
  label: string;
  pallets: number;
  lines: CostLine[];
  totalChf: number;
  chfPerPallet: number;
  co2Kg: number;
  co2KgPerPallet: number;
  vehicleKm: number;
  vehiclesUsed: number;
  tours: number;
  feasible: boolean;
  notes: string[];
}

// ---------------------------------------------------------------- engine

export interface VehicleOption {
  vehicle: VehicleType;
  routing: RoutingResult;
  cost: CostBreakdown;
}

export interface Consolidation {
  /** each shipper running its own last-mile tours from the hub */
  separate: { shipperId: string; option: VehicleOption }[];
  separateTotalChf: number;
  separateKm: number;
  separateTours: number;
  combinedTotalChf: number;
  combinedKm: number;
  combinedTours: number;
  savingChf: number;
  savingPct: number;
}

export interface Evaluation {
  scenario: Scenario;
  activeShipperIds: string[];
  pallets: number;
  /** one per candidate last-mile vehicle, feasible first, then cheapest first */
  hubOptions: VehicleOption[];
  bestHub: VehicleOption;
  /** today's benchmark: each shipper sends its own truck from the origin; costs summed */
  truck: CostBreakdown;
  truckRuns: { shipperId: string; option: VehicleOption }[];
  savingPerPallet: number; // truck - hub, CHF; positive = hub chain cheaper
  savingPct: number;
  co2SavingPct: number;
  /** only when more than one shipper is active */
  consolidation?: Consolidation;
  matrixSource: DistanceMatrix['source'];
}

export interface EvaluateOptions {
  activeShipperIds: string[];
  lastMileVehicleIds: string[];
  truckVehicleId: string;
}
