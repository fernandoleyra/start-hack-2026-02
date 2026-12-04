# Liquid Streets — concept brief (for builders)

**Challenge (u-blox, START Hack):** assume seamless, centimetre-level positioning exists everywhere
(open sky, urban canyon, indoors, underground). What killer use case does it unlock?
Judging: 40% user value + business, 30% creativity (surprise), 20% feasibility, 10% global scale.
Deliverable: job-to-be-done, end-to-end demo, solid business case.

**Idea: the last street ever painted.** Street paint is a 1950s API: one fixed answer to "who may be
where", 24 h a day. If every vehicle, bike, bot and phone knows where it is to the centimetre — and never
loses it in a canyon or an underpass — the allocation of street space can live in software and change by
the minute. One 22 m street becomes a rush-hour artery at 08:00, a school street at 08:15, a logistics
dock at 10:00, a market at 12:00 and a terrace at 20:00. The kerb is sold by the centimetre-second.
An ambulance gets a corridor that opens in front of it and closes behind it.

**Job to be done.** City mobility director: "Get more people, goods and life through the street space I
already have, without digging anything up." Fleet operator: "Guarantee me 6 m of kerb at 10:42 so my
driver never double-parks." Resident: "Give me my street back when the cars don't need it."

**Why positioning is the enabler (must be visible in the demo).** A virtual lane is only as narrow as
your position error. At sigma = 3 m (phone GNSS) a 3 m lane needs a 9 m safety buffer — the liquid street
is impossible. At sigma = 2 cm the buffer is 6 cm. And it must be *seamless*: a lane that disappears in
an underpass is not a lane. The demo has a precision slider and a "seamless" toggle; degrade them and the
street visibly breaks, then freezes back to paint.

**How road users perceive lanes with no paint:** vehicle HUD / ADAS lane-keeping fed by the street's
geometry feed, handlebar and phone haptics, AR glasses, and sparse in-road LED studs as a transition aid.

**Business.** Cities: SaaS per managed segment + kerb revenue (kerb is the most under-priced real estate
in any city). Fleets: API for guaranteed kerb. Silicon: every vehicle, e-bike, scooter, delivery bot,
traffic cone and phone becomes a cm-positioning socket. Scales globally and suits cities that cannot
afford physical infrastructure: no paint, no gantries, no digging.

**The demo street.** 240 m long, 22 m facade to facade. x 0–90 m open sky, 90–165 m urban canyon,
165–215 m underpass (GNSS-denied), 215–240 m open sky. See `src/types.ts` for the full contract.

**Tone.** Confident, concrete, a little audacious. No lorem ipsum, no vague claims: numbers come from the
simulation or from stated assumptions.
