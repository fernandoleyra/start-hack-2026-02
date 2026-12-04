/**
 * Business case — pure functions, no DOM, no state.
 *
 * Every number below is an ASSUMPTION made by the team for a hackathon model, not a quoted
 * statistic. Each one is stated with its reasoning so a judge can disagree with a specific line
 * and move the slider. Where we had a choice we took the lower figure.
 */
import type { BusinessAssumptions, BusinessCase } from '../types';

/**
 * Days per year the kerb exchange earns like the simulated day.
 * Assumption: 365 minus Sundays and public holidays ≈ 300. Low-demand days earn nothing in the model.
 */
export const OPERATING_DAYS_PER_YEAR = 300;

/**
 * Share of the simulated segment's kerb revenue that an average managed segment earns.
 * Assumption: the demo street is a busy high street; a city's managed portfolio includes quieter
 * segments, so the average is haircut to half.
 */
export const KERB_REALISATION = 0.5;

/**
 * € per segment per year a city no longer spends on paint, signage and physical reconfiguration.
 * Assumption, built bottom-up for one 240 m segment:
 *   - remarking lanes, bays and symbols every 4 years, about €4,000 per pass  → €1,000 / yr
 *   - signs, posts and their maintenance                                       → €500 / yr
 *   - one physical re-allocation (bus lane, cycle track, loading bays) per 20 years at
 *     about €30,000 of civil works and traffic management                      → €1,500 / yr
 * Total €3,000 / segment / yr. Real schemes with kerb realignment cost far more; they are excluded.
 */
export const CAPEX_AVOIDED_PER_SEGMENT_YEAR = 3000;

export const DEFAULT_ASSUMPTIONS: BusinessAssumptions = {
  /**
   * € per segment per day. Placeholder until the simulation supplies it: the pitch overlay replaces
   * this with the liquid day's kerb revenue. Sanity check for €300: 480 m of kerb (both sides),
   * about 40 % bookable and booked for 6 h a day at roughly €0.005 per metre-minute ≈ €345.
   */
  kerbRevenuePerSegmentDay: 300,
  /**
   * Managed segments per city. Assumption: 200 segments × 240 m = 48 km — the high streets and
   * centre of a mid-size city (300–700 k inhabitants), a few percent of its road network.
   */
  segmentsPerCity: 200,
  /** Cities under contract at year 5. Assumption: 50 mid-size cities; Europe alone has several hundred. */
  cities: 50,
  /**
   * Platform share of kerb revenue. Assumption: 10 %, below typical marketplace and parking-payment
   * commissions, because the city owns the asset and will negotiate.
   */
  takeRate: 0.1,
  /**
   * SaaS fee per segment per year. Assumption: €6,000 (€500 a month) — an order of magnitude below
   * the yearly cost of one maintained signalised junction, and covered by under two weeks of kerb income.
   */
  saasPerSegmentYear: 6000,
  /**
   * Road users per city that need a centimetre-grade module to take part. Assumption: 150,000 —
   * about half the motor vehicles of a 500 k city plus shared bikes, scooters, cargo bikes and
   * delivery bots. Phones are excluded (they already carry GNSS silicon).
   */
  modulesPerCity: 150_000,
  /**
   * € of positioning silicon per equipped road user. Assumption: €12 at volume — a
   * multi-band GNSS + inertial module priced for mass-market vehicles and micromobility. High-precision
   * modules sell for several times this today; the model assumes the volume price, not today's.
   */
  modulePrice: 12,
};

const nonNeg = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);
const clamp01 = (v: number): number => Math.min(1, nonNeg(v));

export function businessCase(a: BusinessAssumptions): BusinessCase {
  const kerbDay = nonNeg(a.kerbRevenuePerSegmentDay);
  const segments = nonNeg(a.segmentsPerCity);
  const cities = nonNeg(a.cities);
  const take = clamp01(a.takeRate);
  const saas = nonNeg(a.saasPerSegmentYear);
  const modulesPerCity = nonNeg(a.modulesPerCity);
  const modulePrice = nonNeg(a.modulePrice);

  // Kerb: simulated day → average segment-year → city-year.
  const kerbPerSegmentYear = kerbDay * KERB_REALISATION * OPERATING_DAYS_PER_YEAR;
  const grossKerbPerCityYear = kerbPerSegmentYear * segments;
  const takePerCityYear = grossKerbPerCityYear * take;
  const cityKerbRevenueYear = grossKerbPerCityYear - takePerCityYear; // what the city keeps

  // Platform: take on kerb + SaaS, across all cities. Fleet API revenue is NOT counted (upside).
  const saasPerCityYear = saas * segments;
  const platformTakeYear = takePerCityYear * cities;
  const platformSaasYear = saasPerCityYear * cities;
  const platformRevenueYear = platformTakeYear + platformSaasYear;

  // Silicon: one module per equipped road user. A one-off installed-base figure, not yearly revenue.
  const moduleTamUnits = Math.round(modulesPerCity * cities);
  const moduleTam = moduleTamUnits * modulePrice;

  const cityCapexAvoidedYear = segments * CAPEX_AVOIDED_PER_SEGMENT_YEAR;
  const cityNetYear = cityKerbRevenueYear + cityCapexAvoidedYear - saasPerCityYear;

  return {
    cityKerbRevenueYear,
    platformRevenueYear,
    moduleTamUnits,
    moduleTam,
    cityCapexAvoidedYear,
    lines: [
      { label: 'Kerb revenue per segment per day (simulated)', value: kerbDay, unit: '€' },
      { label: `Kerb revenue per average segment per year (${OPERATING_DAYS_PER_YEAR} days × ${KERB_REALISATION * 100} % realisation)`, value: kerbPerSegmentYear, unit: '€' },
      { label: 'Gross kerb revenue per city per year', value: grossKerbPerCityYear, unit: '€' },
      { label: 'Platform take rate', value: take * 100, unit: '%' },
      { label: 'City keeps from kerb, per year', value: cityKerbRevenueYear, unit: '€' },
      { label: 'City pays SaaS, per year', value: saasPerCityYear, unit: '€' },
      { label: 'City avoids paint, signage and works, per year', value: cityCapexAvoidedYear, unit: '€' },
      { label: 'City net position per year', value: cityNetYear, unit: '€' },
      { label: 'Platform: kerb take, all cities, per year', value: platformTakeYear, unit: '€' },
      { label: 'Platform: SaaS, all cities, per year', value: platformSaasYear, unit: '€' },
      { label: 'Platform revenue per year (fleet API not counted)', value: platformRevenueYear, unit: '€' },
      { label: 'Positioning modules, installed base', value: moduleTamUnits, unit: 'units' },
      { label: 'Positioning silicon opportunity (one-off)', value: moduleTam, unit: '€' },
    ],
  };
}
