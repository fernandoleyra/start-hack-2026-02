import { describe, expect, it } from 'vitest';
import {
  co2ValuePerPallet,
  corridor,
  earnings,
  fmtChf,
  fmtClock,
  fmtNum,
  paybackYears,
  priceAtPremium,
  priceFromSplit,
  rentPerPallet,
  safeDiv,
  serviceArea,
  utilisationLadder,
} from './business';
import type { Stop } from '../types';

describe('business calculations', () => {
  it('builds a positive corridor and splits the saving', () => {
    const c = corridor(40, 50);
    expect(c.positive).toBe(true);
    expect(c.room).toBe(10);
    expect(c.roomPct).toBeCloseTo(20);
    expect(priceFromSplit(c, 0.5)).toBe(45);
    expect(priceFromSplit(c, 2)).toBe(50);
  });

  it('reports the break-even premium when the hub chain is dearer', () => {
    const c = corridor(60, 50);
    expect(c.positive).toBe(false);
    expect(c.breakEvenPremiumPct).toBeCloseTo(20);
    expect(priceFromSplit(c, 0.5)).toBe(60);
    expect(priceAtPremium(50, 20)).toBeCloseTo(60);
  });

  it('never returns NaN or Infinity for zero input', () => {
    const c = corridor(NaN, 0);
    expect(Number.isFinite(c.roomPct)).toBe(true);
    expect(safeDiv(1, 0)).toBe(0);
    expect(rentPerPallet(200, 500, 0, 300)).toBe(0);
    expect(fmtNum(NaN)).toBe('–');
    expect(fmtChf(Infinity)).toBe('–');
    expect(serviceArea([], undefined).stopCount).toBe(0);
  });

  it('values avoided CO2', () => {
    expect(co2ValuePerPallet(10, 2, 125)).toBeCloseTo(1);
    expect(co2ValuePerPallet(2, 10, 125)).toBe(0);
  });

  it('computes earnings, ladder and payback', () => {
    const e = earnings(100, 300, 50, 45);
    expect(e.revenuePerYear).toBe(1_500_000);
    expect(e.contributionPerYear).toBe(150_000);
    expect(paybackYears(300_000, 150_000)).toBe(2);
    expect(paybackYears(300_000, -1)).toBeNull();
    const ladder = utilisationLadder({
      utilisationPcts: [1, 20],
      hoursPerDay: 20,
      palletsPerContainer: 1,
      daysPerYear: 300,
      price: 50,
      costPerPallet: 45,
      capexChf: 1e6,
    });
    expect(ladder[0].containersPerHour).toBe(18);
    expect(ladder[0].palletsPerDay).toBe(360);
    expect(ladder[1].contributionPerYear).toBe(20 * ladder[0].contributionPerYear);
  });

  it('formats', () => {
    expect(fmtClock(420)).toBe('07:00');
    expect(fmtNum(12345.6, 1)).toBe("12'345.6");
    expect(fmtNum(-0.001, 2)).toBe('0.00');
  });

  it('describes the service area from stops', () => {
    const stops: Stop[] = [
      { id: 'a', name: 'A', kind: 'Bakery', address: 'Langstrasse 1, 8004 Zürich', pos: { lat: 47.38, lng: 8.52 }, demand: {}, deadlineMin: 420 },
      { id: 'b', name: 'B', kind: 'bakery', address: 'Josefstrasse 2, 8005 Zürich', pos: { lat: 47.39, lng: 8.53 }, demand: {}, deadlineMin: 420 },
    ];
    const a = serviceArea(stops, { lat: 47.39, lng: 8.45 });
    expect(a.kinds).toEqual([{ kind: 'bakery', count: 2 }]);
    expect(a.postcodes).toEqual(['8004', '8005']);
    expect(a.radiusKm).toBeGreaterThan(0.3);
    expect(a.bearing).toBe('east');
  });
});
