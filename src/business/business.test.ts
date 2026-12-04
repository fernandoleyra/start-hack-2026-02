import { describe, expect, it } from 'vitest';
import {
  businessCase,
  CAPEX_AVOIDED_PER_SEGMENT_YEAR,
  DEFAULT_ASSUMPTIONS,
  KERB_REALISATION,
  OPERATING_DAYS_PER_YEAR,
} from './index';

describe('businessCase', () => {
  it('computes the default case from its stated assumptions', () => {
    const a = DEFAULT_ASSUMPTIONS;
    const c = businessCase(a);
    const gross = a.kerbRevenuePerSegmentDay * KERB_REALISATION * OPERATING_DAYS_PER_YEAR * a.segmentsPerCity;
    expect(c.cityKerbRevenueYear).toBeCloseTo(gross * (1 - a.takeRate), 6);
    expect(c.platformRevenueYear).toBeCloseTo((gross * a.takeRate + a.saasPerSegmentYear * a.segmentsPerCity) * a.cities, 6);
    expect(c.moduleTamUnits).toBe(a.modulesPerCity * a.cities);
    expect(c.moduleTam).toBe(c.moduleTamUnits * a.modulePrice);
    expect(c.cityCapexAvoidedYear).toBe(a.segmentsPerCity * CAPEX_AVOIDED_PER_SEGMENT_YEAR);
  });

  it('worked example with round numbers', () => {
    const c = businessCase({
      kerbRevenuePerSegmentDay: 100,
      segmentsPerCity: 10,
      cities: 2,
      takeRate: 0.2,
      saasPerSegmentYear: 1000,
      modulesPerCity: 5000,
      modulePrice: 10,
    });
    // 100 × 0.5 × 300 = 15,000 per segment-year → 150,000 per city gross
    expect(c.cityKerbRevenueYear).toBe(120_000);
    expect(c.platformRevenueYear).toBe((30_000 + 10_000) * 2);
    expect(c.moduleTamUnits).toBe(10_000);
    expect(c.moduleTam).toBe(100_000);
    expect(c.cityCapexAvoidedYear).toBe(30_000);
  });

  it('city share plus platform take equals gross kerb revenue', () => {
    const a = { ...DEFAULT_ASSUMPTIONS, takeRate: 0.17, saasPerSegmentYear: 0 };
    const c = businessCase(a);
    const gross = a.kerbRevenuePerSegmentDay * KERB_REALISATION * OPERATING_DAYS_PER_YEAR * a.segmentsPerCity;
    expect(c.cityKerbRevenueYear + c.platformRevenueYear / a.cities).toBeCloseTo(gross, 6);
  });

  it('scales linearly with cities and is monotonic in take rate', () => {
    const one = businessCase({ ...DEFAULT_ASSUMPTIONS, cities: 1 });
    const ten = businessCase({ ...DEFAULT_ASSUMPTIONS, cities: 10 });
    expect(ten.platformRevenueYear).toBeCloseTo(one.platformRevenueYear * 10, 6);
    expect(ten.cityKerbRevenueYear).toBe(one.cityKerbRevenueYear); // per city
    const lo = businessCase({ ...DEFAULT_ASSUMPTIONS, takeRate: 0.05 });
    const hi = businessCase({ ...DEFAULT_ASSUMPTIONS, takeRate: 0.2 });
    expect(hi.platformRevenueYear).toBeGreaterThan(lo.platformRevenueYear);
    expect(hi.cityKerbRevenueYear).toBeLessThan(lo.cityKerbRevenueYear);
  });

  it('survives bad input: negatives, NaN and take rates above 1', () => {
    const c = businessCase({
      kerbRevenuePerSegmentDay: -5,
      segmentsPerCity: NaN,
      cities: -1,
      takeRate: 3,
      saasPerSegmentYear: Infinity,
      modulesPerCity: -10,
      modulePrice: NaN,
    });
    for (const v of [c.cityKerbRevenueYear, c.platformRevenueYear, c.moduleTamUnits, c.moduleTam, c.cityCapexAvoidedYear]) {
      expect(v).toBe(0);
    }
    expect(c.lines.every((l) => Number.isFinite(l.value))).toBe(true);
    expect(businessCase({ ...DEFAULT_ASSUMPTIONS, takeRate: 3 }).cityKerbRevenueYear).toBe(0);
  });

  it('gives a readable breakdown and does not mutate its input', () => {
    const a = { ...DEFAULT_ASSUMPTIONS };
    const c = businessCase(a);
    expect(a).toEqual(DEFAULT_ASSUMPTIONS);
    expect(c.lines.length).toBeGreaterThanOrEqual(8);
    expect(c.lines.every((l) => l.label.length > 0 && ['€', 'units', '%'].includes(l.unit))).toBe(true);
    expect(c.lines.find((l) => l.unit === '%')?.value).toBeCloseTo(10, 6);
  });

  it('default assumptions are conservative and in range', () => {
    expect(DEFAULT_ASSUMPTIONS.takeRate).toBeGreaterThan(0);
    expect(DEFAULT_ASSUMPTIONS.takeRate).toBeLessThanOrEqual(0.15);
    for (const v of Object.values(DEFAULT_ASSUMPTIONS)) expect(v).toBeGreaterThan(0);
  });
});
