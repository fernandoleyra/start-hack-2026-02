# Demo runbook

Click by click, with what to say. Two ways to run it: **guided** (press `D` and talk over the
captions) or **manual** (the steps below). Rehearse both; use manual when judges interrupt.

## Before you walk up

1. Run `npm run build` and open `dist/index.html` from disk in Chrome. Use the built file, not the dev
   server: it needs no network.
2. Full screen (`F11`), browser zoom 100 %. Close other tabs.
3. Open "Business case" once and close it with `Esc`. The two simulated days are computed on first
   open; doing it in advance means it opens instantly during the pitch.
4. Clear the Conductor: type `reset`, press Enter.
5. Set liquid/painted to **painted**, drag the timeline to about **10:30**, press play.
6. Keep a second tab with the same file loaded as a spare.

## Manual run (about 3 minutes)

| # | Do | Say | Check on screen |
| --- | --- | --- | --- |
| 1 | Nothing. Painted street at 10:30 is running. | "Every street is painted once and is wrong for most of the day. Watch the vans." | Vans stopped in the live lane; the double-park minutes counter climbing. |
| 2 | Press `L`. | "Now assume every road user knows where it is to two centimetres, everywhere. The street can live in software." | Strips morph; the layout name changes in the top bar. |
| 3 | Point at the kerb. | "The kerb is booked by the metre-minute. Vans reserve a bay before they arrive. Nobody double-parks." | Kerb slots with prices; bookings in the street log; kerb revenue counting up. |
| 4 | Drag the timeline to just before the morning rush layout. | "Rush hour: the street leans into town. Extra inbound lane, bus lane, protected cycle track." | Tidal lanes, bus lane. |
| 5 | Drag to just before the school street. | "The school bell rings. Through traffic goes; the same asphalt is a playground." | Play zone appears. |
| 6 | Click the Conductor chip **Market with stalls from 10 until 14** (or type it). | "A city official changes the street with a sentence. No works order, no crew." | Summary line confirms the window; a conductor block appears on the timeline. Drag to 10:00 to show it. |
| 7 | Drag to the evening rush, press `A`. | "An ambulance is 200 metres out. The street opens a corridor in front of it and closes it behind." | Corridor rectangle moving ahead of the ambulance; vehicles yield and return. |
| 8 | Drag the precision slider to about **3 m**. | "Now take the precision away. Phone GNSS: a three-metre lane needs a nine-metre buffer. The street cannot trust itself and freezes to paint." | Agents wander out of lanes, incursions count, fallback banner, layout becomes painted. |
| 9 | Slider back to **2 cm**. Untick **seamless**. | "Centimetres in open sky only is not enough. Look at the canyon and the underpass." | Lanes hold in open sky and break in the canyon and underpass. |
| 10 | Tick **seamless** again. | "Seamless centimetres is what makes paint obsolete. That is the premise of this challenge." | Street recovers. |
| 11 | Click **Business case**. | "Same street, same day, same demand." Read two lines: people moved and double-parking. | Paired bars with deltas. |
| 12 | Scroll to section 3. | "This is the whole argument in one picture: how many lanes fit at 3 m, 30 cm and 2 cm." | One lane, four lanes, seven lanes. |
| 13 | Scroll to section 4. Drag **Cities** up, then **Take rate** down. | "Three revenue streams; every input is a slider. Halve the take rate and the platform still works because of the per-segment fee." | The four large numbers update live. |
| 14 | Scroll to section 6, stop. | "And here is what is not solved: unequipped road users, liability, regulation — and how we start anyway: loading bays on one high street." | Scorecard. |
| 15 | `Esc`. | "Liquid Streets. The last street ever painted." | Street running in liquid mode. |

## Guided run

Press `D` (or the "3-minute demo" button). Captions appear on the street and the app drives the
timeline, mode, ambulance and positioning controls by itself. Speak over it using the same lines as
above. Any key, click or scroll hands control back to you. When it finishes, open "Business case" and
continue from step 11.

## Timing

- Steps 1–3: 35 s
- Steps 4–7: 60 s
- Steps 8–10: 35 s
- Steps 11–15: 50 s

If you are at 2:15 and not yet at step 11, skip steps 9–10 and go straight to the business case.

## If something breaks

| Problem | Do this |
| --- | --- |
| The page is frozen or looks wrong | Switch to the spare tab. If that fails, reload (`Ctrl+R`): the simulation is seeded, so it restarts in the same state within a second. |
| The guided demo is out of step with what you are saying | Press any key to stop it and continue manually from the nearest step. |
| The Conductor replies that it did not understand | Do not retype under pressure. Click one of the example chips; they are tested. |
| The Conductor schedule is in a confusing state | Type `reset` and press Enter. |
| The ambulance does nothing | You are in painted mode or in fallback. Press `L`, or set precision back to 2 cm and tick seamless, then press `A` again. |
| The street is stuck on "painted" in liquid mode | Precision is above 35 cm or seamless is off. Restore both. |
| "Business case" shows the spinner for long | It is simulating two full days. Keep talking through section 2 from memory ("more people moved, far less double-parking, kerb revenue where there was none"); it normally appears within a few seconds. |
| "The business case could not be computed" | Close it and tell the story from the live counters on the main screen instead: toggle `L` at 10:30 and compare double-park minutes and kerb revenue by eye. |
| No projector or no laptop | Use `docs/PITCH.md` as a spoken pitch and draw the section 3 picture on a whiteboard: one 22 m street, a 3 m lane, a 9 m buffer either side versus a 6 cm one. |
| The numbers on the comparison surprise you | Read them as they are. The page computes them from the simulation and marks the lines where liquid is worse; saying so is part of the pitch. |

## Things not to say

- Do not quote a comparison number from memory; read it off the screen. It depends on the build.
- Do not call the business inputs market data. They are assumptions, and the page says so.
- Do not claim the Conductor is an AI model. It is a rule-based parser that runs offline.
