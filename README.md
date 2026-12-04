# Last-Mile Lab

Hackathon MVP for the freight-funicular last-mile case: 20 pallets of bakery and café supplies to 10 Zurich shops before 07:00, hub chain vs. today's direct truck, **every figure per pallet**. Step 2 adds a fruit-and-vegetable shipper and combines both into shared tours.

## What it does

| Deliverable | Where |
|---|---|
| Live cost model, hub chain vs. truck benchmark, per pallet | Model tab: verdict strip, cost bars with every line item, sliders for all assumptions |
| Routing / simulation of tours | Model tab: map, vehicle comparison, tour schedule (capacitated VRP with deadline, multi-trip and split deliveries) |
| Second shipper | "Step 2" switch: combined vs. separate tours |
| Digital twin (bonus) | Clock scrubber under the map: funicular convoy, vehicles, deliveries |
| Business case (bonus) | Business case tab: price corridor, premium segments, earnings, payback |
| Pilot design (bonus) | Pilot tab: scope, fleet, 20-week timeline, KPIs, risks, go/no-go |
| Break-even | Model tab: sweep congestion, funicular tariff or hub throughput |

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 57 unit and integration tests
npm run build      # static site in dist/, works from any host or sub-path
```

It works offline with no API key (straight-line distance × a road circuity factor). Paste an [OpenRouteService](https://openrouteservice.org) key into the Assumptions panel to switch to real road distances and road-following route lines.

## Plugging in the organisers' data package

**Every number is a placeholder until this is done.** All inputs live in one file, `src/data/assumptions.ts`: global parameters (`DEFAULT_PARAMS`, with provenance in `PARAM_META`) and the six vehicle types (`VEHICLES`). Entries whose `source` starts with `ASSUMPTION` are our estimates and are tagged as such in the UI. Shops, hubs and demand are in `src/data/scenarios.ts`; the shop names are fictional.

## How the model works

- **Hub chain per pallet** = rural hub handling + funicular (containers × line km × tariff) + city-hub handling and rent share + last mile (driver time, vehicle fixed cost, distance) + fees + overhead.
- **Truck benchmark per pallet** = driver time + vehicle fixed cost + distance + LSVA heavy-vehicle fee + fees + overhead, driving direct from the countryside hub. With two shippers, each sends its own truck.
- **Night ban**: vehicles over 3.5 t may not drive 22:00–05:00 in Switzerland. The benchmark truck therefore has a two-hour window and needs two trucks for ten shops; the funicular and vehicles up to 3.5 t are not affected. A toggle models an exempt truck.
- **Routing**: Clarke-Wright savings, local search and tour elimination; deterministic, a few milliseconds per solve, so every slider move re-plans the tours.

## Layout

```
src/types.ts              shared contracts
src/data/                 assumptions and scenario
src/routing/              distance matrices (haversine, ORS) and VRP solver
src/model/                cost model, business-case maths
src/engine/evaluate.ts    scenario -> routing -> costs -> comparison
src/ui/, src/App.tsx      interface
```

## Known limits

- The OpenRouteService path is covered by mocked tests only; it has not been run against the live API.
- Shop coordinates are plausible but hand-placed.
- Funicular capex is outside the cost model; the per-container-km tariff stands in for it.
- The solver is a heuristic, not a proven optimum.
