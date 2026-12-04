# Liquid Streets — business case

## Summary

Liquid Streets is an operating system for street space. It replaces fixed paint with a software
allocation that changes through the day, and it sells the kerb by the metre-minute. It needs every
participating road user to know its position to a few centimetres, continuously — which is why it is a
use case for seamless centimetre-level positioning and not for today's GNSS.

Three parties pay: cities (a fee per managed segment), kerb users (per booking, shared between city and
platform) and fleets (an API for guaranteed kerb). A positioning-silicon vendor gains a demand driver
that comes from cities rather than vehicle makers.

Everything numeric below is either an output of our simulation or a stated assumption. We have not
used market reports and we do not quote any.

## Job to be done

| Who | Job | How they pay |
| --- | --- | --- |
| City mobility director | "Get more people, goods and life through the street space I already have, without digging anything up." | SaaS per managed segment; keeps most of the kerb revenue |
| Fleet operator | "Guarantee me 6 m of kerb at 10:42 so my driver never double-parks." | Per booking, plus API subscription for guaranteed slots |
| Resident | "Give me my street back when the cars don't need it." | Does not pay; is the reason the city can adopt it politically |

## Value: what the simulation measures

The app runs the same 24 hours twice — same seed, same arrivals — once on the painted street and once
on the liquid street, and reports people moved, kerb revenue, double-park minutes, average vehicle
delay, deliveries completed, the share of space given to people, and lane incursions. The "Business
case" overlay shows the two days side by side and computes the deltas on the page.

We do not copy those numbers into this document, because they change with the engine build. Read them
from the overlay. Treat them as evidence of mechanism (why liquid moves more people and removes
double-parking), not as a forecast for a particular street.

## Revenue model

1. **City SaaS.** A yearly fee per managed 240 m segment for the schedule, the policy conductor, the
   live geometry feed and the audit log.
2. **Kerb take rate.** The kerb is priced dynamically and booked by the metre-minute. The city keeps
   the large majority; the platform takes a percentage.
3. **Fleet API.** Fleets pay for guaranteed kerb and routing against the kerb schedule. This stream is
   **not counted** in the model; it is upside.

The silicon opportunity is separate: it belongs to the positioning vendor, not to the platform.

## Assumptions

These mirror `DEFAULT_ASSUMPTIONS` and the constants in `src/business/index.ts`. Each is our own
assumption with the reasoning stated. Where there was a choice, we took the lower figure.

| Assumption | Default | Reasoning |
| --- | --- | --- |
| Kerb revenue per segment per day | €300 (placeholder) | Replaced in the app by the simulated liquid day's kerb revenue. Sanity check: 480 m of kerb, about 40 % bookable and booked 6 h a day at about €0.005 per metre-minute ≈ €345. |
| Managed segments per city | 200 | 200 × 240 m = 48 km: the high streets and centre of a mid-size city, a few percent of its network. |
| Cities | 50 | A year-5 target of mid-size cities; Europe alone has several hundred. |
| Take rate on kerb revenue | 10 % | Set low because the city owns the asset and will negotiate. |
| SaaS per segment per year | €6,000 | €500 a month per segment; covered by under two weeks of that segment's kerb income at the default. |
| Equipped road users per city | 150,000 | About half the motor vehicles of a 500 k city plus shared bikes, scooters, cargo bikes and delivery bots. Phones excluded. |
| Positioning silicon per road user | €12 | A volume price for a mass-market multi-band GNSS + inertial module. High-precision modules cost several times this today; the model assumes the volume price. |
| Earning days per year (fixed) | 300 | 365 minus Sundays and public holidays; low-demand days earn nothing in the model. |
| Realisation factor (fixed) | 50 % | The demo street is a busy high street; the average managed segment is assumed to earn half as much. |
| Capex avoided per segment per year (fixed) | €3,000 | Remarking every 4 years at about €4,000 (€1,000/yr) + signs and their upkeep (€500/yr) + one physical re-allocation per 20 years at about €30,000 (€1,500/yr). Larger schemes with kerb realignment are excluded. |

## Outputs at the defaults

Computed by `businessCase(DEFAULT_ASSUMPTIONS)`; the unit tests check the arithmetic.

| Line | Formula | Result |
| --- | --- | --- |
| Kerb revenue per average segment per year | €300 × 50 % × 300 days | €45,000 |
| Gross kerb revenue per city per year | × 200 segments | €9.0 M |
| City keeps from kerb | × (1 − 10 %) | €8.1 M |
| City pays SaaS | 200 × €6,000 | €1.2 M |
| City avoids paint, signs and works | 200 × €3,000 | €0.6 M |
| City net position per year | 8.1 − 1.2 + 0.6 | €7.5 M |
| Platform: kerb take, 50 cities | €0.9 M × 50 | €45 M |
| Platform: SaaS, 50 cities | €1.2 M × 50 | €60 M |
| **Platform revenue per year** | take + SaaS | **€105 M** |
| Positioning modules, installed base | 150,000 × 50 | 7.5 M units |
| **Positioning silicon opportunity (one-off)** | × €12 | **€90 M** |

How to read these:

- The **city** is net positive in the first year at the defaults, because kerb income exceeds the
  SaaS fee several times over. If kerb revenue is a quarter of the default the city still covers the
  fee (€2.0 M kept against €1.2 M paid).
- The **platform** does not depend on the take rate alone: at a 0 % take it still earns the €60 M SaaS
  line.
- The **silicon** figure is an installed base for 50 cities, not yearly revenue. Replacement cycles
  and further cities add to it; we have not modelled them.

## Sensitivities worth checking in the app

- **Kerb revenue.** The largest uncertainty. It scales the city's income and the platform take
  linearly. The 50 % realisation factor already halves the simulated figure.
- **Segments per city.** A cautious city starts with 5–10 segments. The model is linear, so divide.
- **Module price.** The opportunity is linear in price; volume, not price, is the argument.

## Go-to-market

1. **Kerb only, one high street.** Bookable loading bays priced by the metre-minute. Lanes stay
   painted. The only equipped road users needed are the delivery vans of one or two fleets. The city
   sees revenue and fewer double-parked vans within weeks. This step fits inside time-limited loading
   rules that cities already operate.
2. **Dynamic bus and cycle lanes.** One flex strip per side changes use by time of day. LED studs and
   in-vehicle feeds show the current state to everyone. Enforcement by position log.
3. **Full liquid street.** The whole cross-section in software: tidal lanes, school street, market,
   terrace, emergency corridor.

Buyers and channel: the city's mobility or public-works department is the customer; the first two
fleets are design partners and bring the equipped vehicles. Sales cycles with cities are long, so step
1 is sized to fit a pilot budget and an existing legal basis.

## Competition and prior art

We did not invent the idea that street space should change through the day, and we say so.

- **Dynamic kerb management pilots.** Several cities and vendors have trialled bookable or
  dynamically priced loading zones, usually enforced by cameras or in-ground sensors and limited to
  the kerb strip.
- **LED-paver "dynamic street" prototypes.** Design studios and research groups have built street
  surfaces with embedded lights that redraw lanes. They show the concept works for people, and they
  need hardware in every square metre of road.
- **Time-based rules on signs.** Bus-lane hours, loading hours, school streets with timed closures and
  tidal lanes on gantries are the existing, coarse version of the same idea.
- **Lane-level navigation and ADAS.** They help a vehicle follow lanes that are painted. They do not
  change who the lane belongs to.

What is different here:

| | Kerb pilots | LED pavers | Liquid Streets |
| --- | --- | --- | --- |
| Roadside infrastructure | Cameras or sensors | Lights in the surface | None required (LED studs optional as a transition aid) |
| Scope | Kerb strip | Whole surface, one site | Whole cross-section, any street |
| Enabler | Detection | Display | Seamless centimetre positioning in every road user |
| Cost of the next street | Hardware and installation | Reconstruction | Configuration |

The honest limit of that comparison: the alternatives work with today's positioning and ours does
not. Our case holds only under the challenge premise.

## Risks

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| Unequipped road users | A lane nobody can see is dangerous. Full equipment will take years. | Start with kerb-only, where only booking vehicles need equipment. LED studs show the layout to everyone during the transition. Pedestrians need no device for basic use. |
| Liability | If a virtual lane is wrong and someone is hurt, responsibility must be clear. | A signed log of every layout change and every reported position. A fail-safe: when precision degrades the street freezes to a known painted layout (shown in the demo). Insurance and legal design with the pilot city from day one. |
| Regulation | Traffic law assumes signs and paint. | Begin with rules that are already time-dependent (loading hours, bus-lane hours, school streets). Work with one regulator on a defined trial rather than asking for a general change. |
| Positioning integrity | Centimetre accuracy is not enough; the system must know when it is wrong. | Treat integrity as a product requirement: each road user reports its own error estimate, and the street only allocates what the worst reported estimate allows. |
| Spoofing and tampering | A false position could claim kerb or a corridor. | Authenticated position reports, plausibility checks against neighbours, and no safety-critical grant based on a single unauthenticated source. |
| Equity and acceptance | Pricing the kerb can look like charging for what was free. | The city sets the policy: resident allowances, exemptions and price caps are configuration. Revenue is visible and stays with the city. |
| Adoption speed | Cities buy slowly. | A first step small enough for a pilot budget, with revenue that pays the fee. |
| Our own numbers | The comparison comes from a simplified simulation; the business inputs are assumptions. | Everything is adjustable in the app, the reasoning is written down, and the first pilot exists to replace assumptions with measurements. |

## What we would measure in a pilot

1. Kerb revenue per metre per day on real bookings, against the assumption above.
2. Double-park minutes before and after, from the same observation method.
3. Bus journey time through the segment at peak.
4. Share of delivery stops made in a booked slot.
5. Complaints and incidents, with their cause.
