# Liquid Streets

**The last street ever painted.** A hackathon MVP for the u-blox challenge at START Hack.

## The challenge

Assume seamless, centimetre-level positioning exists everywhere: open sky, urban canyon, indoors,
underground. What use case does it unlock? Deliverables: a job to be done, an end-to-end demo and a
business case. Judging: 40 % user value and business, 30 % creativity, 20 % feasibility, 10 % global scale.

## The idea in five lines

1. Street paint is a 1950s API: one fixed answer to "who may be where", 24 hours a day.
2. If every vehicle, bike, bot and phone knows where it is to the centimetre, and never loses it in a
   canyon or an underpass, the allocation of street space can live in software.
3. One 22 m street becomes a rush-hour artery at 08:00, a school street at 08:15, a logistics dock at
   10:00, a market at 12:00 and a terrace at 20:00.
4. The kerb is booked and priced by the metre-minute; an ambulance gets a corridor that opens in front
   of it and closes behind it.
5. Take the precision away and it stops working: a virtual lane is only as narrow as the position
   error, so the demo lets you degrade positioning and watch the street freeze back to paint.

See [CONCEPT.md](CONCEPT.md) for the full brief.

## Run it

```bash
npm install
npm run dev      # development server; open the printed URL
npm run build    # typecheck + build → one self-contained dist/index.html
npm test         # unit tests (vitest)
```

`npm run build` produces a single `dist/index.html` with all code and styles inlined. It opens from
disk with a double-click: no server and no network needed on demo day.

## A tour of the demo

| What | Where | What it shows |
| --- | --- | --- |
| The street | Centre canvas | A 240 m × 22 m street seen from above. Eight strips whose use, direction and width change through the day. Open sky, urban canyon and an underpass are marked along it. |
| Timeline | Under the street | The day's schedule. Drag to jump to any time; the street snaps to the layout for that minute. |
| Liquid / painted | Top bar, or `L` | The same demand on the 1950s painted street. Vans double-park because the kerb is full of parked cars. |
| Kerb exchange | On the kerb strips | Bookable slots with a live price. Vans book a bay before they arrive. |
| Ambulance | Button, or `A` | A corridor opens ahead of the ambulance and closes behind it (liquid mode only). |
| Precision slider | Positioning panel | 1σ error from 1 cm to 10 m. Agents steer by their *estimated* position, so lanes visibly smear. Past 35 cm the street falls back to paint. |
| Seamless toggle | Positioning panel | Off = today: canyon multiplies the error and the underpass means dead-reckoning drift. The lanes break exactly there. |
| Street Conductor | Right panel | Type a policy in plain language ("School street from 8 to 9") and the schedule changes. Offline rule-based parser; no network. |
| Business case | Top bar button | Runs a full liquid day and a full painted day headless, then shows the comparison and an interactive business model. `Esc` closes it. |
| Guided demo | Top bar button, or `D` | A captioned 3-minute run through all of the above. Any key or click hands control back. |

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `A` | Dispatch an ambulance |
| `L` | Toggle liquid / painted |
| `D` | Start the guided demo |
| `Esc` | Stop the guided demo, close the business case |

### Things to type into the Conductor

```
School street from 8 to 9
Market with stalls from 10 until 14
Open the terraces this evening
More buses into town from 7am to 9am
Loading bays for deliveries 09:30–11:30
Freeze to paint for 2 hours from 15:30
Back to default
```

It understands synonyms (kids / play street, stalls / fair, cafés / outdoor dining, deliveries /
loading, inbound / outbound, quiet / night, paint / freeze) and time forms such as `8 to 9`,
`08:00–09:15`, `3pm-6pm`, `noon`, `midnight`, `all day`, `this afternoon`, `tonight` and
`for 2 hours from 15:30`. With no time it uses a usual window for that use and says so. If it does not
understand, it changes nothing and lists what it can do.

## Architecture

```
src/types.ts        The contract. Every module depends on it; nothing else is shared.
src/sim/            Simulation engine. Pure TypeScript, no DOM, deterministic (seeded), runs headless.
                    createSim(), runDay(), LAYOUTS, DEFAULT_KEYFRAMES, effectiveSigma().
src/ui/             Canvas renderer, panels, guided demo, and the pitch overlay (pitch.ts).
src/conductor/      compilePolicy(text, keyframes) → PolicyResult. Rule-based, offline, deterministic.
src/business/       businessCase(assumptions) → BusinessCase. Pure functions, assumptions documented inline.
docs/               PITCH.md (3-minute script), DEMO_SCRIPT.md (runbook), BUSINESS_CASE.md.
```

- The UI reads the simulation state every frame and calls a small command set
  (`setMode`, `setPositioning`, `setMinute`, `dispatchAmbulance`, `setConductorKeyframes`). It never
  writes to the state.
- The Conductor turns a sentence into a time window and a layout, and returns the full set of
  conductor keyframes: one at the start of the window, one at the end restoring whatever the default
  schedule has at that minute. Earlier conductor windows are kept unless the new one overlaps them.
- The business model is a pure function of seven assumptions. The pitch overlay seeds the kerb revenue
  from the simulated liquid day and recomputes everything live as the sliders move.
- The liquid-vs-painted comparison is two calls to `runDay()` with the same seed; the page computes
  the deltas itself.

## What is simulated and what is real

Simulated:

- **Traffic and demand.** Agents (cars, vans, buses, bikes, pedestrians, bots) follow simple rules.
  Arrival rates are plausible for a busy high street, not calibrated to a measured one.
- **Positioning.** Each agent's estimate is ground truth plus an error drawn from the current σ, with a
  canyon multiplier and tunnel drift when "seamless" is off. This is an error model, not a GNSS receiver.
- **The kerb exchange.** Prices and bookings come from a simple rule in the engine. No payments.
- **The comparison numbers.** They are outputs of this simulation with one seed. They show direction
  and mechanism; they are not a forecast for a specific street.
- **The Conductor.** A keyword-and-pattern parser, not a language model. It covers the phrasings listed
  above and declines the rest.

Assumed:

- **Every business input.** Segments per city, take rate, SaaS fee, module price and the rest are our
  assumptions, written down with their reasoning in `src/business/index.ts` and
  [docs/BUSINESS_CASE.md](docs/BUSINESS_CASE.md). None is quoted market data.
- **How road users perceive the lanes.** HUD, haptics, AR and LED studs are described, not built.

Real:

- **The geometry argument.** A lane defined in software needs a safety margin proportional to position
  error. At σ = 3 m a 3 m lane with 3σ margins occupies the whole 22 m street; at σ = 2 cm the margin
  is 6 cm. That holds whatever the simulation does.
- **The need for continuity.** A lane that disappears under a bridge cannot be used as a lane.
- **The code.** Deterministic, tested, and built into one file you can open offline.

Not addressed in the MVP: unequipped road users, liability when a virtual lane is wrong, and traffic
law written for paint. The business case document covers how we would approach each.
