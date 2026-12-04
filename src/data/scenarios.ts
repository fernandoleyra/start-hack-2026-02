import type { Scenario, Stop } from '../types';

/** 07:00 delivery deadline, minutes after midnight */
const DEADLINE = 420;

const stop = (
  id: string,
  name: string,
  kind: string,
  address: string,
  lat: number,
  lng: number,
  demand: Record<string, number>,
): Stop => ({ id, name, kind, address, pos: { lat, lng }, demand, deadlineMin: DEADLINE });

/**
 * Zurich case. Shop names are fictional; coordinates are real street locations spread over Kreis 1-8.
 * Step 1: 10 cafés/bakeries x 2 pallets = 20 pallets (shipper `bakery`).
 * Step 2: shipper `produce` delivers 1 pallet to 6 of the same shops and 2-3 pallets to 4 further
 * grocers/restaurants = 15 pallets.
 */
const zurich: Scenario = {
  id: 'zurich',
  name: 'Zurich — cafés & bakeries before 07:00',
  description:
    '20 pallets of bakery and café supplies for 10 shops in Zurich (2 pallets each), delivered before 07:00. ' +
    'Goods are bundled at a countryside hub in Mägenwil (A1 / SBB freight corridor), carried by freight funicular ' +
    'to a distribution hub in Zürich-Herdern and distributed over the last mile. ' +
    'Step 2 adds a fruit & vegetable shipper serving partly the same shops.',
  origin: {
    name: 'Bundling hub Mägenwil (AG)',
    pos: { lat: 47.4135, lng: 8.233 },
  },
  cityHub: {
    name: 'City hub Zürich-Herdern (Altstetten)',
    pos: { lat: 47.3915, lng: 8.4965 },
  },
  // straight line Mägenwil -> Herdern is ~20 km; the line follows the Limmat valley corridor (+10 %)
  mainHaulKm: 22,
  shippers: [
    { id: 'bakery', name: 'Bakery & café supplies', goods: 'Dough pieces, pastries, coffee, dairy', color: '#d97706' },
    { id: 'produce', name: 'Fruit & vegetables', goods: 'Fresh fruit, vegetables, herbs', color: '#16a34a' },
  ],
  stops: [
    stop('s01', 'Café Limmatquai', 'café', 'Niederdorf, Kreis 1', 47.3725, 8.544, { bakery: 2, produce: 1 }),
    stop('s02', 'Bäckerei Paradebrot', 'bakery', 'Paradeplatz, Kreis 1', 47.3697, 8.539, { bakery: 2 }),
    stop('s03', 'Kaffeehaus Enge', 'café', 'Bahnhof Enge, Kreis 2', 47.364, 8.531, { bakery: 2, produce: 1 }),
    stop('s04', 'Backstube Wollishofen', 'bakery', 'Albisstrasse, Kreis 2', 47.344, 8.529, { bakery: 2 }),
    stop('s05', 'Café Idaplatz', 'café', 'Idaplatz, Kreis 3', 47.3745, 8.5175, { bakery: 2, produce: 1 }),
    stop('s06', 'Brotwerk Langstrasse', 'bakery', 'Helvetiaplatz, Kreis 4', 47.3765, 8.5265, { bakery: 2 }),
    stop('s07', 'Viadukt Kaffee', 'café', 'Viaduktstrasse, Kreis 5', 47.3875, 8.527, { bakery: 2, produce: 1 }),
    stop('s08', 'Bäckerei Schaffhauserplatz', 'bakery', 'Schaffhauserplatz, Kreis 6', 47.3915, 8.5385, {
      bakery: 2,
    }),
    stop('s09', 'Café Hottingen', 'café', 'Hottingerplatz, Kreis 7', 47.369, 8.556, { bakery: 2, produce: 1 }),
    stop('s10', 'Seefeld Bakery', 'bakery', 'Seefeldstrasse, Kreis 8', 47.3592, 8.5552, { bakery: 2, produce: 1 }),
    // step 2: produce-only customers
    stop('s11', 'Quartierladen Wiedikon', 'grocer', 'Birmensdorferstrasse, Kreis 3', 47.3712, 8.5222, {
      produce: 3,
    }),
    stop('s12', 'Restaurant Escher', 'restaurant', 'Escher-Wyss-Platz, Kreis 5', 47.3905, 8.5225, { produce: 2 }),
    stop('s13', 'Gemüse Oberstrass', 'grocer', 'Rigiplatz, Kreis 6', 47.3838, 8.5475, { produce: 2 }),
    stop('s14', 'Bistro Kreuzplatz', 'restaurant', 'Kreuzplatz, Kreis 8', 47.365, 8.5545, { produce: 2 }),
  ],
};

export const SCENARIOS: Scenario[] = [zurich];
