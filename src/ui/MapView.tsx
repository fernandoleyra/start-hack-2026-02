import { memo, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Evaluation, LatLng, Tour } from '../types';
import { stopNodes } from '../engine/evaluate';
import { fetchOrsRouteGeometry } from '../routing/matrix';
import { distKm, hhmm, num, tourColor } from './format';

interface Props {
  evaluation: Evaluation;
  showTruck: boolean;
  /** null = static plan view; a number = digital-twin clock (minutes after midnight) */
  clockMin: number | null;
  loadMinPerTour: number;
  orsKey: string;
}

interface Track {
  tour: Tour;
  color: string;
  /** depot, stops..., depot */
  pts: LatLng[];
  /** polyline to draw (road geometry or straight) */
  line: LatLng[];
  /** one polyline per leg, stops.length + 1 legs */
  legs: LatLng[][];
}

function ptsKey(pts: LatLng[]): string {
  return pts.map((p) => p.lat.toFixed(5) + ',' + p.lng.toFixed(5)).join(';');
}

function tourPts(nodes: LatLng[], tour: Tour): LatLng[] | null {
  const depot = nodes[0];
  if (!depot) return null;
  const mid = tour.stops.map((s) => nodes[s.nodeIndex]).filter((p): p is LatLng => !!p);
  if (mid.length !== tour.stops.length) return null;
  return [depot, ...mid, depot];
}

/** split a road geometry into legs at the vertices closest to each stop (searching forward) */
function splitLegs(pts: LatLng[], geom: LatLng[] | null | undefined): LatLng[][] {
  const straight = pts.slice(1).map((p, i) => [pts[i], p]);
  if (!geom || geom.length < 2) return straight;
  const cuts: number[] = [0];
  for (let s = 1; s < pts.length - 1; s++) {
    const from = cuts[cuts.length - 1];
    let best = from;
    let bestD = Infinity;
    for (let i = from; i < geom.length; i++) {
      const d = distKm(geom[i], pts[s]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    cuts.push(best);
  }
  cuts.push(geom.length - 1);
  return cuts.slice(1).map((c, i) => {
    const seg = geom.slice(cuts[i], c + 1);
    return seg.length >= 2 ? seg : straight[i];
  });
}

function pointAlong(line: LatLng[], f: number): LatLng {
  if (line.length === 1) return line[0];
  const t = Math.min(1, Math.max(0, f));
  const lens = line.slice(1).map((p, i) => distKm(line[i], p));
  const total = lens.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return line[0];
  let target = t * total;
  for (let i = 0; i < lens.length; i++) {
    if (target <= lens[i] || i === lens.length - 1) {
      const g = lens[i] > 0 ? Math.min(1, target / lens[i]) : 0;
      return { lat: line[i].lat + (line[i + 1].lat - line[i].lat) * g, lng: line[i].lng + (line[i + 1].lng - line[i].lng) * g };
    }
    target -= lens[i];
  }
  return line[line.length - 1];
}

/** position of the vehicle on this tour at time t, or null if the tour is not running */
function positionOnTour(tr: Track, t: number, loadMin: number): { pos: LatLng; state: string } | null {
  const { tour, legs, pts } = tr;
  if (t < tour.departMin - loadMin || t > tour.returnMin) return null;
  if (t < tour.departMin) return { pos: pts[0], state: 'loading' };
  let legStart = tour.departMin;
  for (let i = 0; i < tour.stops.length; i++) {
    const s = tour.stops[i];
    if (t < s.arrivalMin) {
      const span = s.arrivalMin - legStart;
      return { pos: pointAlong(legs[i], span > 0 ? (t - legStart) / span : 1), state: 'driving' };
    }
    if (t <= s.departMin) return { pos: pts[i + 1], state: 'unloading' };
    legStart = s.departMin;
  }
  const span = tour.returnMin - legStart;
  return { pos: pointAlong(legs[legs.length - 1], span > 0 ? (t - legStart) / span : 1), state: 'returning' };
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

const ll = (p: LatLng): L.LatLngTuple => [p.lat, p.lng];

export const MapView = memo(function MapView({ evaluation: ev, showTruck, clockMin, loadMinPerTour, orsKey }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layers = useRef<{ tours: L.LayerGroup; truck: L.LayerGroup; stops: L.LayerGroup; vehicles: L.LayerGroup } | null>(null);
  const stopMarkers = useRef(new Map<string, L.Marker>());
  const vehicleMarkers = useRef(new Map<number, L.Marker>());
  const geomCache = useRef(new Map<string, LatLng[] | null>());
  const geomKeyFor = useRef('');
  const [geomVer, setGeomVer] = useState(0);
  const [tilesFailed, setTilesFailed] = useState(false);

  const scenario = ev.scenario;
  const hubNodes = useMemo(() => stopNodes(scenario, scenario.cityHub.pos), [scenario]);
  const truckNodes = useMemo(() => stopNodes(scenario, scenario.origin.pos), [scenario]);

  // ---- map lifecycle
  useEffect(() => {
    if (!elRef.current) return;
    const map = L.map(elRef.current, { zoomControl: true, attributionControl: true, zoomSnap: 0.25 });
    map.setView([47.3769, 8.5417], 12);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    });
    let errors = 0;
    let loaded = 0;
    tiles.on('tileerror', () => {
      errors++;
      if (errors >= 3 && loaded === 0) setTilesFailed(true);
    });
    tiles.on('tileload', () => {
      loaded++;
      setTilesFailed(false);
    });
    tiles.addTo(map);
    layers.current = {
      truck: L.layerGroup().addTo(map),
      tours: L.layerGroup().addTo(map),
      stops: L.layerGroup().addTo(map),
      vehicles: L.layerGroup().addTo(map),
    };
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(elRef.current);
    const stops = stopMarkers.current;
    const vehicles = vehicleMarkers.current;
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layers.current = null;
      stops.clear();
      vehicles.clear();
    };
  }, []);

  // ---- fit to hub + stops (never to the far-away origin)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts = [scenario.cityHub.pos, ...scenario.stops.map((s) => s.pos)];
    if (pts.length) map.fitBounds(L.latLngBounds(pts.map(ll)), { padding: [36, 36] });
  }, [scenario]);

  // ---- tracks
  const tracks = useMemo<Track[]>(() => {
    const useGeom = !!orsKey;
    const out: Track[] = [];
    for (const tour of ev.bestHub.routing.tours) {
      const pts = tourPts(hubNodes, tour);
      if (!pts) continue;
      const geom = useGeom ? geomCache.current.get(ptsKey(pts)) : null;
      out.push({ tour, color: tourColor(tour.vehicleIndex), pts, line: geom && geom.length > 1 ? geom : pts, legs: splitLegs(pts, geom) });
    }
    return out;
    // geomVer: re-read the cache when a geometry arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ev, hubNodes, orsKey, geomVer]);

  const truckLines = useMemo(() => {
    if (!showTruck) return [];
    const out: { line: LatLng[]; pts: LatLng[]; tour: Tour; label: string }[] = [];
    for (const run of ev.truckRuns) {
      const shipper = scenario.shippers.find((s) => s.id === run.shipperId)?.name ?? run.shipperId;
      for (const tour of run.option.routing.tours) {
        const pts = tourPts(truckNodes, tour);
        if (!pts) continue;
        const geom = orsKey ? geomCache.current.get(ptsKey(pts)) : null;
        out.push({ line: geom && geom.length > 1 ? geom : pts, pts, tour, label: `${run.option.vehicle.name} · ${shipper}` });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ev, truckNodes, showTruck, orsKey, geomVer, scenario]);

  // ---- road geometry (optional, cached per tour)
  useEffect(() => {
    if (geomKeyFor.current !== orsKey) {
      geomCache.current.clear();
      geomKeyFor.current = orsKey;
    }
    if (!orsKey) return;
    let cancelled = false;
    const wanted: LatLng[][] = [];
    for (const tour of ev.bestHub.routing.tours) {
      const pts = tourPts(hubNodes, tour);
      if (pts) wanted.push(pts);
    }
    if (showTruck) {
      for (const run of ev.truckRuns)
        for (const tour of run.option.routing.tours) {
          const pts = tourPts(truckNodes, tour);
          if (pts) wanted.push(pts);
        }
    }
    const timer = window.setTimeout(async () => {
      for (const pts of wanted) {
        if (cancelled) return;
        const k = ptsKey(pts);
        if (geomCache.current.has(k)) continue;
        try {
          const g = await fetchOrsRouteGeometry(pts, orsKey);
          geomCache.current.set(k, Array.isArray(g) && g.length > 1 ? g : null);
        } catch {
          geomCache.current.set(k, null); // straight lines for this tour
        }
        if (!cancelled) setGeomVer((v) => v + 1);
      }
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ev, orsKey, showTruck, hubNodes, truckNodes]);

  // ---- tours + truck overlay
  useEffect(() => {
    const lg = layers.current;
    if (!lg) return;
    lg.tours.clearLayers();
    lg.truck.clearLayers();

    for (const t of truckLines) {
      L.polyline(t.line.map(ll), { color: '#c2410c', weight: 3, opacity: 0.85, dashArray: '8 7' })
        .bindTooltip(
          `<strong>Truck benchmark</strong><br>${esc(t.label)}<br>departs origin ${hhmm(t.tour.departMin)} · ${num(t.tour.km, 1)} km · back ${hhmm(t.tour.returnMin)}`,
          { sticky: true },
        )
        .addTo(lg.truck);
    }
    if (showTruck) {
      L.marker(ll(scenario.origin.pos), {
        icon: L.divIcon({ className: 'lml-icon', html: '<div class="pin-depot pin-origin">Origin</div>', iconSize: [52, 22], iconAnchor: [26, 11] }),
        keyboard: false,
      })
        .bindTooltip(`<strong>${esc(scenario.origin.name)}</strong><br>countryside hub · truck benchmark starts here`)
        .addTo(lg.truck);
    }

    for (const tr of tracks) {
      const t = tr.tour;
      // white casing keeps overlapping tours separable
      L.polyline(tr.line.map(ll), { color: '#ffffff', weight: 7, opacity: 0.9, interactive: false }).addTo(lg.tours);
      L.polyline(tr.line.map(ll), { color: tr.color, weight: 4, opacity: 0.95, dashArray: t.tripIndex > 0 ? '2 8' : undefined })
        .bindTooltip(
          `<strong>Vehicle ${t.vehicleIndex + 1} · tour ${t.tripIndex + 1}</strong><br>${hhmm(t.departMin)} – ${hhmm(t.returnMin)} · ${t.stops.length} stops · ${num(t.loadPallets)} pallets · ${num(t.km, 1)} km`,
          { sticky: true },
        )
        .addTo(lg.tours);
    }
  }, [tracks, truckLines, showTruck, scenario]);

  // ---- hub + stop markers
  const deliveredAt = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of ev.bestHub.routing.tours) for (const s of t.stops) m.set(s.stopId, Math.max(m.get(s.stopId) ?? -Infinity, s.arrivalMin));
    return m;
  }, [ev]);

  useEffect(() => {
    const lg = layers.current;
    if (!lg) return;
    lg.stops.clearLayers();
    stopMarkers.current.clear();

    L.marker(ll(scenario.cityHub.pos), {
      icon: L.divIcon({ className: 'lml-icon', html: '<div class="pin-depot">City hub</div>', iconSize: [64, 22], iconAnchor: [32, 11] }),
      zIndexOffset: 500,
      keyboard: false,
    })
      .bindTooltip(`<strong>${esc(scenario.cityHub.name)}</strong><br>funicular terminal · last-mile depot`)
      .addTo(lg.stops);

    const visits = new Map<string, { t: Tour; arrival: number; pallets: number; late: boolean }[]>();
    for (const t of ev.bestHub.routing.tours)
      for (const s of t.stops) {
        const list = visits.get(s.stopId) ?? [];
        list.push({ t, arrival: s.arrivalMin, pallets: s.pallets, late: s.late });
        visits.set(s.stopId, list);
      }

    for (const stop of scenario.stops) {
      const parts = scenario.shippers
        .filter((sh) => ev.activeShipperIds.includes(sh.id) && (stop.demand[sh.id] ?? 0) > 0)
        .map((sh) => ({ sh, pallets: stop.demand[sh.id] }));
      const total = parts.reduce((a, p) => a + p.pallets, 0);
      const v = visits.get(stop.id) ?? [];
      const late = v.some((x) => x.late);

      if (total === 0) {
        L.marker(ll(stop.pos), {
          icon: L.divIcon({ className: 'lml-icon', html: '<div class="pin-idle"></div>', iconSize: [12, 12], iconAnchor: [6, 6] }),
          keyboard: false,
        })
          .bindTooltip(`<strong>${esc(stop.name)}</strong><br>no delivery in this step`)
          .addTo(lg.stops);
        continue;
      }

      const bg =
        parts.length > 1
          ? `linear-gradient(90deg, ${parts[0].sh.color} 0 50%, ${parts[1].sh.color} 50% 100%)`
          : parts[0].sh.color;
      const html = `<div class="pin-stop${late ? ' is-late' : ''}" style="background:${bg}"><span>${num(total)}</span></div>`;
      const tip =
        `<strong>${esc(stop.name)}</strong> <span class="tt-muted">${esc(stop.kind)}</span><br>` +
        parts.map((p) => `<span class="tt-dot" style="background:${p.sh.color}"></span>${num(p.pallets)} pal ${esc(p.sh.name)}`).join('<br>') +
        '<br>' +
        (v.length
          ? v
              .map(
                (x) =>
                  `arrives <strong>${hhmm(x.arrival)}</strong>${x.late ? ' (late)' : ''} · vehicle ${x.t.vehicleIndex + 1}, tour ${x.t.tripIndex + 1}`,
              )
              .join('<br>')
          : 'not served') +
        `<br><span class="tt-muted">deadline ${hhmm(stop.deadlineMin)}</span>`;
      const m = L.marker(ll(stop.pos), {
        icon: L.divIcon({ className: 'lml-icon', html, iconSize: [30, 30], iconAnchor: [15, 15] }),
        zIndexOffset: 300,
        keyboard: false,
      })
        .bindTooltip(tip, { direction: 'top', offset: [0, -14] })
        .addTo(lg.stops);
      stopMarkers.current.set(stop.id, m);
    }
  }, [ev, scenario]);

  // ---- digital twin: vehicles + delivered state
  useEffect(() => {
    const lg = layers.current;
    if (!lg) return;
    const twin = clockMin !== null;
    for (const [id, m] of stopMarkers.current) {
      const el = m.getElement();
      if (!el) continue;
      const at = deliveredAt.get(id);
      const done = twin && at !== undefined && clockMin >= at;
      el.classList.toggle('is-delivered', done);
      el.classList.toggle('is-pending', twin && !done);
    }

    const present = new Set<number>();
    if (twin) {
      const byVehicle = new Map<number, Track[]>();
      for (const tr of tracks) {
        const l = byVehicle.get(tr.tour.vehicleIndex) ?? [];
        l.push(tr);
        byVehicle.set(tr.tour.vehicleIndex, l);
      }
      for (const [vi, list] of byVehicle) {
        let cur: { pos: LatLng; state: string } | null = null;
        for (const tr of list) {
          cur = positionOnTour(tr, clockMin, loadMinPerTour);
          if (cur) break;
        }
        const lastReturn = Math.max(...list.map((tr) => tr.tour.returnMin));
        const state = cur?.state ?? (clockMin > lastReturn ? 'done' : 'waiting');
        const pos = cur?.pos ?? scenario.cityHub.pos;
        present.add(vi);
        let m = vehicleMarkers.current.get(vi);
        if (!m) {
          m = L.marker(ll(pos), {
            icon: L.divIcon({
              className: 'lml-icon',
              html: `<div class="pin-vehicle" style="background:${tourColor(vi)}">V${vi + 1}</div>`,
              iconSize: [30, 22],
              iconAnchor: [15, 11],
            }),
            zIndexOffset: 1000,
            keyboard: false,
          }).addTo(lg.vehicles);
          m.bindTooltip('');
          vehicleMarkers.current.set(vi, m);
        }
        m.setLatLng(ll(pos));
        m.setTooltipContent(`<strong>Vehicle ${vi + 1}</strong><br>${state} · ${hhmm(clockMin)}`);
        // idle vehicles tuck under the hub label, slightly offset so they stay visible
        const el = m.getElement();
        if (el) {
          el.classList.toggle('is-idle', !cur || state === 'loading');
          const inner = el.firstElementChild as HTMLElement | null;
          if (inner) inner.style.transform = !cur || state === 'loading' ? `translateY(${20 + vi * 18}px)` : '';
        }
      }
    }
    for (const [vi, m] of vehicleMarkers.current) {
      if (!present.has(vi)) {
        lg.vehicles.removeLayer(m);
        vehicleMarkers.current.delete(vi);
      }
    }
  }, [clockMin, tracks, deliveredAt, loadMinPerTour, scenario]);

  const activeShippers = scenario.shippers.filter((s) => ev.activeShipperIds.includes(s.id));
  const vehicleIdx = [...new Set(tracks.map((t) => t.tour.vehicleIndex))].sort((a, b) => a - b);

  return (
    <div className="map-wrap">
      <div ref={elRef} className="map" />
      {tilesFailed && <div className="map-note">Base map tiles unavailable — showing the plan on a blank canvas.</div>}
      <div className="map-legend">
        {activeShippers.map((s) => (
          <span key={s.id} className="legend-item">
            <span className="swatch round" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
        {vehicleIdx.map((vi) => (
          <span key={vi} className="legend-item">
            <span className="swatch line" style={{ background: tourColor(vi) }} />
            Vehicle {vi + 1}
          </span>
        ))}
        {showTruck && (
          <span className="legend-item">
            <span className="swatch line dashed" />
            Truck today
          </span>
        )}
        <span className="legend-item muted">number = pallets</span>
      </div>
    </div>
  );
});
