import { STREET } from '../types';
import type { Agent, Env, KerbSlot, LiveStrip, SimState, Use } from '../types';
import {
  AGENT_RGB,
  KERB_RGB,
  USE_FILL,
  USE_LABEL,
  USE_RGB,
  clamp,
  desat,
  mix,
  rgba,
  type RGB,
} from './palette';

const WHITE: RGB = [255, 255, 255];
const RED: RGB = [255, 60, 72];
const FONT = '"Inter", "SF Pro Display", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

/** Deterministic hash → 0..1, for the static cityscape. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

export interface Renderer {
  resize(): void;
  draw(state: SimState, timeSec: number, dtSec: number): void;
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  let W = 0;
  let H = 0;
  let dpr = 1;
  let band = 50; // facade band height (px), top and bottom
  let sx = 1;
  let sy = 1;
  let bg: HTMLCanvasElement | null = null;
  let bgEnvKey = '';

  // eased presentation state
  let painted = 0; // 0 liquid … 1 painted
  let labelA = 0;
  let seamlessA = 1;

  const X = (x: number): number => x * sx;
  const Y = (y: number): number => band + y * sy;

  function resize(): void {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(320, Math.round(r.width));
    H = Math.max(200, Math.round(r.height));
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    sx = W / STREET.length;
    band = clamp(H * 0.13, 40, 76);
    sy = (H - band * 2) / STREET.width;
    bg = null;
  }

  // ───────────── static cityscape (pre-rendered) ─────────────

  function envAt(state: SimState, x: number): Env {
    for (const s of state.env) if (x >= s.x0 && x < s.x1) return s.env;
    return 'open';
  }

  function buildBackground(state: SimState): void {
    bg = document.createElement('canvas');
    bg.width = canvas.width;
    bg.height = canvas.height;
    const c = bg.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#04060b';
    c.fillRect(0, 0, W, H);

    // rooftops along both facades
    for (const side of [0, 1]) {
      let x = -3;
      let i = side * 1000;
      while (x < STREET.length) {
        const env = envAt(state, x + 2);
        const w = env === 'canyon' ? 9 + hash(i) * 9 : 7 + hash(i) * 12;
        const gap = env === 'canyon' ? 0.4 : env === 'tunnel' ? 0 : 1.2 + hash(i + 7) * 5;
        const depth = env === 'canyon' ? 1 : 0.45 + hash(i + 3) * 0.4;
        const px = X(x);
        const pw = X(w);
        const ph = band * depth - 4;
        const py = side === 0 ? band - 3 - ph : H - band + 3;
        if (env !== 'tunnel') {
          const lum = env === 'canyon' ? 16 + hash(i + 5) * 10 : 13 + hash(i + 5) * 8;
          c.fillStyle = `rgb(${lum},${lum + 3},${lum + 12})`;
          roundRect(c, px, py, pw, ph, 2);
          c.fill();
          c.strokeStyle = 'rgba(140,160,220,0.10)';
          c.lineWidth = 1;
          c.stroke();
          // roof detail + lit windows facing the street
          c.fillStyle = 'rgba(255,255,255,0.03)';
          c.fillRect(px + pw * 0.2, py + ph * 0.25, pw * 0.3, ph * 0.3);
          const n = Math.floor(pw / 9);
          for (let k = 0; k < n; k++) {
            if (hash(i * 31 + k) > 0.55) continue;
            const warm = hash(i * 17 + k) > 0.3;
            c.fillStyle = warm ? 'rgba(255,205,130,0.75)' : 'rgba(170,205,255,0.6)';
            const wy = side === 0 ? band - 6.5 : H - band + 4.5;
            c.fillRect(px + 5 + k * 9, wy, 3.2, 2);
          }
          if (env === 'open' && hash(i + 11) > 0.4) {
            // a tree in the gap
            const tx = px + pw + X(gap) * 0.5;
            const ty = side === 0 ? band - 12 : H - band + 12;
            c.fillStyle = 'rgba(50,170,110,0.28)';
            c.beginPath();
            c.arc(tx, ty, 6, 0, Math.PI * 2);
            c.fill();
          }
        }
        x += w + gap;
        i++;
      }
    }

    // underpass deck spanning both bands
    for (const s of state.env) {
      if (s.env !== 'tunnel') continue;
      const x0 = X(s.x0);
      const w = X(s.x1 - s.x0);
      for (const y of [0, H - band + 2]) {
        c.fillStyle = '#0c0f17';
        c.fillRect(x0, y, w, band - 2);
        c.strokeStyle = 'rgba(255,255,255,0.05)';
        c.lineWidth = 1;
        c.beginPath();
        for (let k = -band; k < w; k += 12) {
          c.moveTo(clamp(x0 + k, x0, x0 + w), y + (k < 0 ? -k : 0));
          c.lineTo(clamp(x0 + k + band, x0, x0 + w), y + Math.min(band - 2, w - k));
        }
        c.stroke();
      }
    }

    // asphalt
    c.fillStyle = '#080b12';
    c.fillRect(0, band, W, H - band * 2);

    // faint distance ruler, bottom
    c.font = `500 10px ${FONT}`;
    c.textBaseline = 'alphabetic';
    c.fillStyle = 'rgba(160,175,215,0.38)';
    for (let m = 0; m <= STREET.length; m += 40) {
      c.textAlign = m === 0 ? 'left' : m === STREET.length ? 'right' : 'center';
      c.fillText(`${m} m`, clamp(X(m), 6, W - 6), H - 6);
    }
    bgEnvKey = state.env.map((e) => `${e.x0}${e.env}`).join();
  }

  // ───────────── strips ─────────────

  function stripColor(use: Use): RGB {
    return desat(USE_RGB[use], painted * 0.92);
  }

  function drawStrips(state: SimState, t: number): void {
    const strips = state.strips;
    const liquid = 1 - painted;
    for (const s of strips) {
      const h = (s.y1 - s.y0) * sy;
      if (h < 0.5) continue;
      const y = Y(s.y0);
      const layers: [Use, number][] =
        s.blend < 1 && s.prevUse !== s.use
          ? [
              [s.prevUse, 1 - s.blend],
              [s.use, s.blend],
            ]
          : [[s.use, 1]];
      for (const [use, a] of layers) {
        const col = stripColor(use);
        const fill = USE_FILL[use] * (1 - painted * 0.45) * a;
        const g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, rgba(col, fill * 1.25));
        g.addColorStop(0.5, rgba(col, fill * 0.7));
        g.addColorStop(1, rgba(col, fill * 1.25));
        ctx.fillStyle = g;
        ctx.fillRect(0, y, W, h);
      }

      // flowing light: chevrons that travel in the lane's direction
      if (s.dir !== 0 && h > 9 && liquid > 0.05 && (s.use === 'drive' || s.use === 'transit' || s.use === 'bike')) {
        const col = USE_RGB[s.use];
        const spacing = 15;
        const speed = s.use === 'bike' ? 5 : 9;
        const off = (((t * speed * s.dir) % spacing) + spacing) % spacing;
        const cy = y + h / 2;
        const ch = Math.min(h * 0.26, 9);
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = rgba(col, 0.5 * liquid * s.blend);
        ctx.beginPath();
        for (let m = -spacing + off; m < STREET.length + spacing; m += spacing) {
          const px = X(m);
          ctx.moveTo(px - ch * 0.7 * s.dir, cy - ch);
          ctx.lineTo(px, cy);
          ctx.lineTo(px - ch * 0.7 * s.dir, cy + ch);
        }
        ctx.stroke();
      }
    }

    // boundaries: lines of light between different uses
    if (liquid > 0.02) {
      for (let i = 0; i <= strips.length; i++) {
        const a = strips[i - 1];
        const b = strips[i];
        const aw = a ? a.y1 - a.y0 : 0;
        const bw = b ? b.y1 - b.y0 : 0;
        let ref: LiveStrip | undefined;
        if (a && b) {
          if (aw < 0.05 && bw < 0.05) continue;
          // pick the more "special" (non-drive) neighbour to colour the edge
          ref = bw < 0.05 ? a : aw < 0.05 ? b : a.use === 'drive' || a.use === 'walk' ? b : a;
          if (a.use === b.use && a.dir === b.dir && aw > 0.05 && bw > 0.05) continue;
        } else ref = a ?? b;
        if (!ref) continue;
        const yy = a ? Y(a.y1) : Y(b!.y0);
        const col = USE_RGB[ref.use];
        const moving = state.morph < 1 ? 1 : 0;
        const pulse = 0.85 + 0.15 * Math.sin(t * 2.2 + i);
        const al = liquid * pulse;
        ctx.fillStyle = rgba(col, 0.05 * al);
        ctx.fillRect(0, yy - 7, W, 14);
        ctx.fillStyle = rgba(col, 0.13 * al);
        ctx.fillRect(0, yy - 3, W, 6);
        ctx.fillStyle = rgba(mix(col, WHITE, 0.35 + 0.4 * moving), 0.85 * al);
        ctx.fillRect(0, yy - 0.75, W, 1.5);
      }
    }
  }

  function drawPaint(state: SimState): void {
    if (painted < 0.02) return;
    const strips = state.strips;
    ctx.lineCap = 'butt';
    for (let i = 1; i < strips.length; i++) {
      const a = strips[i - 1];
      const b = strips[i];
      if (a.y1 - a.y0 < 0.05 || b.y1 - b.y0 < 0.05) continue;
      const yy = Y(a.y1);
      const lane = (u: Use): boolean => u === 'drive' || u === 'transit';
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(W, yy);
      if (lane(a.use) && lane(b.use)) {
        ctx.setLineDash([X(3), X(4.5)]);
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = `rgba(240,240,232,${0.9 * painted})`;
      } else if (a.use === 'walk' || b.use === 'walk') {
        ctx.setLineDash([]);
        ctx.lineWidth = 3;
        ctx.strokeStyle = `rgba(150,152,160,${0.75 * painted})`;
      } else {
        ctx.setLineDash([]);
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = `rgba(235,235,228,${0.7 * painted})`;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // ───────────── kerb ─────────────

  function drawKerb(state: SimState, t: number): void {
    const kN = state.strips.find((s) => s.id === 'kerbN');
    const kS = state.strips.find((s) => s.id === 'kerbS');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const slot of state.kerb as KerbSlot[]) {
      const strip = slot.side === 'N' ? kN : kS;
      if (!strip) continue;
      // the kerb strip can be re-purposed (e.g. as a bus lane): tiles only exist while it is kerb
      const ka = strip.use === 'kerb' ? (strip.prevUse === 'kerb' ? 1 : strip.blend) : strip.prevUse === 'kerb' ? 1 - strip.blend : 0;
      const h = (strip.y1 - strip.y0) * sy;
      if (h < 3 || ka < 0.03) continue;
      const x = X(slot.x0) + 1.5;
      const w = X(slot.x1 - slot.x0) - 3;
      const y = Y(strip.y0) + 2;
      const hh = h - 4;
      const parkedCar = slot.use === 'park' && slot.bookedBy === -1;
      const booked = slot.bookedBy !== null && !parkedCar;
      if (parkedCar) drawParked(x, y, w, hh, slot.x0, ka);
      if (painted > 0.5) {
        // classic painted parking bay
        ctx.strokeStyle = `rgba(235,235,228,${0.5 * painted * ka})`;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x - 1.5, Y(strip.y0), w + 3, h);
        continue;
      }
      const col = KERB_RGB[slot.use];
      const pulse = booked ? 0.5 + 0.5 * Math.sin(t * 3.2 + slot.x0 * 0.3) : 0;
      const a = slot.use === 'closed' ? 0.12 : booked ? 0.34 + 0.22 * pulse : 0.14;
      roundRect(ctx, x, y, w, hh, 3);
      ctx.fillStyle = rgba(col, a * (1 - painted) * ka);
      ctx.fill();
      ctx.lineWidth = booked ? 1.5 : 1;
      ctx.strokeStyle = rgba(mix(col, WHITE, booked ? 0.4 : 0), (booked ? 0.9 : 0.45) * (1 - painted) * ka);
      ctx.stroke();
      if (booked && w > 24 && hh > 10) {
        ctx.font = `600 ${clamp(hh * 0.48, 8, 11)}px ${FONT}`;
        ctx.fillStyle = `rgba(255,255,255,${0.92 * (1 - painted) * ka})`;
        ctx.fillText(`€${slot.price.toFixed(2)}`, x + w / 2, y + hh / 2 + 0.5);
      }
    }
  }

  /** Resident cars are not agents: a 'park' slot with bookedBy === -1 simply has a car sitting in it. */
  function drawParked(x: number, y: number, w: number, h: number, key: number, a: number): void {
    const tone = 70 + hash(key + 3) * 70;
    const cw = Math.min(w - 5, h * 2.6);
    const chh = Math.min(h - 3, 1.8 * sy);
    const cx = x + (w - cw) / 2;
    const cy = y + (h - chh) / 2;
    roundRect(ctx, cx, cy, cw, chh, Math.min(4, chh * 0.3));
    ctx.fillStyle = `rgba(${tone | 0},${(tone * 1.04) | 0},${(tone * 1.2) | 0},${0.9 * a})`;
    ctx.fill();
    roundRect(ctx, cx + cw * 0.28, cy + chh * 0.16, cw * 0.44, chh * 0.68, 2);
    ctx.fillStyle = `rgba(10,14,24,${0.8 * a})`;
    ctx.fill();
  }

  // ───────────── environment ─────────────

  function drawEnvUnder(state: SimState): void {
    for (const s of state.env) {
      const x0 = X(s.x0);
      const w = X(s.x1 - s.x0);
      if (s.env === 'canyon') {
        // tall facades throw long shadows into the street
        const d = sy * 4.2;
        let g = ctx.createLinearGradient(0, band, 0, band + d);
        g.addColorStop(0, 'rgba(0,0,6,0.72)');
        g.addColorStop(1, 'rgba(0,0,6,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x0, band, w, d);
        g = ctx.createLinearGradient(0, H - band, 0, H - band - d * 0.7);
        g.addColorStop(0, 'rgba(0,0,6,0.6)');
        g.addColorStop(1, 'rgba(0,0,6,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x0, H - band - d * 0.7, w, d * 0.7);
        // skewed building shadows
        ctx.fillStyle = 'rgba(0,0,8,0.22)';
        for (let k = 0; k < 6; k++) {
          const bx = x0 + (w / 6) * k + 4;
          const bw = (w / 6) * (0.55 + 0.3 * hash(k + 40));
          const len = sy * (4 + 3.5 * hash(k + 90));
          ctx.beginPath();
          ctx.moveTo(bx, band);
          ctx.lineTo(bx + bw, band);
          ctx.lineTo(bx + bw + len * 0.35, band + len);
          ctx.lineTo(bx + len * 0.35, band + len);
          ctx.closePath();
          ctx.fill();
        }
      } else if (s.env === 'tunnel') {
        ctx.fillStyle = 'rgba(0,0,4,0.52)';
        ctx.fillRect(x0, band, w, H - band * 2);
        const g = ctx.createLinearGradient(x0, 0, x0 + w, 0);
        g.addColorStop(0, 'rgba(0,0,0,0.45)');
        g.addColorStop(0.12, 'rgba(0,0,0,0)');
        g.addColorStop(0.88, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,0.45)');
        ctx.fillStyle = g;
        ctx.fillRect(x0, band, w, H - band * 2);
      }
    }
  }

  function drawEnvOver(state: SimState, t: number): void {
    const lost = 1 - seamlessA;
    for (const s of state.env) {
      const x0 = X(s.x0);
      const w = X(s.x1 - s.x0);
      const cx = x0 + w / 2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (s.env === 'tunnel') {
        // roof beams + portals
        ctx.strokeStyle = 'rgba(190,200,230,0.07)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let bx = x0 + 14; bx < x0 + w - 4; bx += 26) {
          ctx.moveTo(bx, band);
          ctx.lineTo(bx, H - band);
        }
        ctx.stroke();
        const pc = mix([210, 220, 245], RED, lost);
        ctx.fillStyle = rgba(pc, 0.55 + 0.25 * lost);
        ctx.fillRect(x0 - 1, band - 3, 2, H - band * 2 + 6);
        ctx.fillRect(x0 + w - 1, band - 3, 2, H - band * 2 + 6);
      }
      // label pill in the top band
      const text =
        s.env === 'tunnel' ? 'UNDERPASS · GNSS-DENIED' : s.env === 'canyon' ? 'URBAN CANYON' : 'OPEN SKY';
      if (w < 70) continue;
      const fs = clamp(W / 120, 10, 13);
      ctx.font = `600 ${fs}px ${FONT}`;
      setSpacing(1.6);
      const tw = ctx.measureText(text).width + 22;
      const ly = 15;
      const bad = s.env === 'tunnel' ? lost : s.env === 'canyon' ? lost * 0.7 : 0;
      const col = mix(s.env === 'open' ? [150, 200, 255] : [200, 208, 230], RED, bad);
      roundRect(ctx, cx - tw / 2, ly - fs * 0.95, tw, fs * 1.9, fs);
      ctx.fillStyle = 'rgba(4,6,11,0.82)';
      ctx.fill();
      ctx.strokeStyle = rgba(col, 0.35 + 0.4 * bad);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = rgba(col, 0.95);
      ctx.fillText(text, cx + 0.8, ly + 0.5);
      setSpacing(0);

      if (s.env === 'open' && w > 150) {
        // satellite hint: a small bird with faint beams to the street
        const sxp = x0 + w * 0.18 + Math.sin(t * 0.25 + s.x0) * 8;
        const syp = 14;
        ctx.strokeStyle = 'rgba(150,200,255,0.10)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 5]);
        ctx.lineDashOffset = -t * 14;
        ctx.beginPath();
        for (const dx of [-60, 0, 70]) {
          ctx.moveTo(sxp, syp + 5);
          ctx.lineTo(sxp + dx, band + sy * 6);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(190,220,255,0.9)';
        ctx.fillRect(sxp - 2.5, syp - 2.5, 5, 5);
        ctx.fillStyle = 'rgba(120,170,255,0.8)';
        ctx.fillRect(sxp - 10, syp - 1.5, 6, 3);
        ctx.fillRect(sxp + 4, syp - 1.5, 6, 3);
      }
    }
  }

  function setSpacing(px: number): void {
    (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
  }

  // ───────────── corridor ─────────────

  function drawCorridor(state: SimState, t: number): void {
    const c = state.corridor;
    if (!c.active) return;
    const x = X(c.x0);
    const w = X(c.x1 - c.x0);
    const y = Y(c.y0);
    const h = (c.y1 - c.y0) * sy;
    if (w < 2 || h < 2) return;
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, 'rgba(80,255,170,0.05)');
    g.addColorStop(0.15, 'rgba(80,255,170,0.26)');
    g.addColorStop(0.85, 'rgba(80,255,170,0.22)');
    g.addColorStop(1, 'rgba(80,255,170,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const sp = 22;
    const off = (t * 90) % sp;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const cy = y + h / 2;
    for (let px = x - sp + off; px < x + w + sp; px += sp) {
      const f = clamp((px - x) / Math.max(1, w), 0, 1);
      ctx.strokeStyle = `rgba(235,255,245,${0.75 * (1 - f * 0.8)})`;
      ctx.beginPath();
      ctx.moveTo(px - h * 0.22, y + 3);
      ctx.lineTo(px, cy);
      ctx.lineTo(px - h * 0.22, y + h - 3);
      ctx.stroke();
    }
    ctx.restore();
    for (const yy of [y, y + h]) {
      ctx.fillStyle = 'rgba(80,255,170,0.16)';
      ctx.fillRect(x, yy - 4, w, 8);
      ctx.fillStyle = 'rgba(220,255,238,0.95)';
      ctx.fillRect(x, yy - 1, w, 2);
    }
  }

  // ───────────── agents ─────────────

  function drawFog(agents: Agent[]): void {
    for (const a of agents) {
      const rx = 2 * a.sigma * sx;
      const ry = 2 * a.sigma * sy;
      const ex = X(a.ex);
      const ey = Y(a.ey);
      const px = X(a.x);
      const py = Y(a.y);
      if (ry >= 1.6) {
        const col = a.incursion ? RED : mix(AGENT_RGB[a.kind], [150, 180, 255], 0.5);
        ctx.beginPath();
        ctx.ellipse(ex, ey, Math.max(rx, 0.8), ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = rgba(col, a.incursion ? 0.13 : 0.075);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(col, 0.28);
        ctx.stroke();
      }
      const d = Math.abs(ex - px) + Math.abs(ey - py);
      if (d > 2.5) {
        ctx.strokeStyle = a.incursion ? 'rgba(255,90,100,0.8)' : 'rgba(215,228,255,0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(ex, ey);
        ctx.moveTo(ex - 3, ey);
        ctx.lineTo(ex + 3, ey);
        ctx.moveTo(ex, ey - 3);
        ctx.lineTo(ex, ey + 3);
        ctx.stroke();
      }
    }
  }

  function drawAgent(a: Agent, t: number, lf: number): void {
    const px = X(a.x);
    const py = Y(a.y);
    const base = AGENT_RGB[a.kind];
    const flash = Math.sin(t * 14 + a.id) > 0;
    const blink = Math.sin(t * 7 + a.id) > 0;

    if (a.kind === 'ped') {
      const r = clamp(0.27 * sy, 2.4, 4.5);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = a.incursion && flash ? rgba(RED, 1) : rgba(desat(base, painted * 0.5), 0.95);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px, py, r * 2.1, 0, Math.PI * 2);
      ctx.fillStyle = rgba(a.incursion ? RED : base, 0.14);
      ctx.fill();
      return;
    }

    const ang = Math.atan2(Math.sin(a.heading) * sy, Math.cos(a.heading) * sx);
    const L = Math.max(a.length * sx * lf, a.kind === 'bike' ? 11 : a.kind === 'bot' ? 8 : 14);
    const Wd = Math.max(a.width * sy, a.kind === 'bike' ? 5 : 7);
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin, dpr * cos, dpr * px, dpr * py);

    const body = desat(base, painted * 0.35);
    const moving = a.speed > 0.4;

    if (a.kind === 'bike') {
      ctx.beginPath();
      ctx.moveTo(L / 2, 0);
      ctx.lineTo(0, Wd / 2);
      ctx.lineTo(-L / 2, 0);
      ctx.lineTo(0, -Wd / 2);
      ctx.closePath();
      ctx.fillStyle = a.incursion && flash ? rgba(RED, 1) : rgba(body, 0.95);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, Wd * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(8,12,20,0.85)';
      ctx.fill();
    } else if (a.kind === 'bot') {
      roundRect(ctx, -L / 2, -Wd / 2, L, Wd, 2.5);
      ctx.fillStyle = a.incursion && flash ? rgba(RED, 1) : rgba(body, 0.95);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(L / 2 - 2.5, -1, 2, 2);
    } else {
      // headlight beams
      if (moving) {
        const g = ctx.createLinearGradient(L / 2, 0, L / 2 + L * 0.9, 0);
        g.addColorStop(0, 'rgba(255,244,214,0.28)');
        g.addColorStop(1, 'rgba(255,244,214,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(L / 2, -Wd * 0.4);
        ctx.lineTo(L / 2 + L * 0.9, -Wd * 0.9);
        ctx.lineTo(L / 2 + L * 0.9, Wd * 0.9);
        ctx.lineTo(L / 2, Wd * 0.4);
        ctx.closePath();
        ctx.fill();
      }
      // body
      roundRect(ctx, -L / 2, -Wd / 2, L, Wd, a.kind === 'bus' ? 3 : Math.min(5, Wd * 0.3));
      ctx.fillStyle = a.incursion && flash ? rgba(RED, 1) : rgba(body, 0.96);
      ctx.fill();
      if (a.kind === 'car') {
        // glasshouse
        roundRect(ctx, -L * 0.22, -Wd * 0.36, L * 0.44, Wd * 0.72, 3);
        ctx.fillStyle = 'rgba(14,20,36,0.82)';
        ctx.fill();
      } else if (a.kind === 'van') {
        ctx.fillStyle = 'rgba(14,20,36,0.8)';
        ctx.fillRect(L * 0.24, -Wd * 0.38, L * 0.14, Wd * 0.76);
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(-L * 0.42, -Wd * 0.34, L * 0.6, Wd * 0.68);
      } else if (a.kind === 'bus') {
        ctx.fillStyle = 'rgba(14,20,36,0.75)';
        ctx.fillRect(L * 0.4, -Wd * 0.4, L * 0.06, Wd * 0.8);
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        for (let k = -3; k <= 2; k++) ctx.fillRect(k * L * 0.12 + L * 0.02, -Wd * 0.3, L * 0.07, Wd * 0.6);
      } else if (a.kind === 'ambulance') {
        // red cross + alternating blue / red light bar
        ctx.fillStyle = 'rgba(232,40,56,1)';
        ctx.fillRect(-L * 0.2, -Wd * 0.09, L * 0.26, Wd * 0.18);
        ctx.fillRect(-L * 0.115, -Wd * 0.3, L * 0.09, Wd * 0.6);
        ctx.fillStyle = flash ? 'rgba(70,140,255,1)' : 'rgba(255,60,70,1)';
        ctx.fillRect(L * 0.2, -Wd * 0.46, L * 0.09, Wd * 0.4);
        ctx.fillStyle = flash ? 'rgba(255,60,70,1)' : 'rgba(70,140,255,1)';
        ctx.fillRect(L * 0.2, Wd * 0.06, L * 0.09, Wd * 0.4);
        ctx.beginPath();
        ctx.arc(L * 0.24, 0, Wd * 1.5, 0, Math.PI * 2);
        ctx.fillStyle = flash ? 'rgba(70,140,255,0.2)' : 'rgba(255,60,70,0.2)';
        ctx.fill();
      }
      // lamps
      ctx.fillStyle = 'rgba(255,248,225,0.95)';
      ctx.fillRect(L / 2 - 2, -Wd / 2 + 1.5, 2, 3);
      ctx.fillRect(L / 2 - 2, Wd / 2 - 4.5, 2, 3);
      ctx.fillStyle = a.state === 'queued' || !moving ? 'rgba(255,50,50,1)' : 'rgba(255,50,50,0.6)';
      ctx.fillRect(-L / 2, -Wd / 2 + 1.5, 1.8, 3);
      ctx.fillRect(-L / 2, Wd / 2 - 4.5, 1.8, 3);

      if (a.state === 'doubleparked' && blink) {
        // hazard blinkers on all four corners
        ctx.fillStyle = 'rgba(255,170,30,1)';
        for (const [bx, by] of [
          [L / 2, -Wd / 2],
          [L / 2, Wd / 2],
          [-L / 2, -Wd / 2],
          [-L / 2, Wd / 2],
        ]) {
          ctx.beginPath();
          ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(255,170,30,0.16)';
        ctx.beginPath();
        ctx.arc(0, 0, L * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (a.incursion) {
      ctx.strokeStyle = `rgba(255,60,72,${flash ? 0.95 : 0.4})`;
      ctx.lineWidth = 2;
      roundRect(ctx, -L / 2 - 4, -Wd / 2 - 4, L + 8, Wd + 8, 6);
      ctx.stroke();
    } else if (a.state === 'doubleparked') {
      ctx.strokeStyle = 'rgba(255,150,40,0.7)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      roundRect(ctx, -L / 2 - 4, -Wd / 2 - 4, L + 8, Wd + 8, 6);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ───────────── strip labels ─────────────

  function drawLabels(state: SimState): void {
    const a = labelA;
    if (a < 0.02) return;
    const fs = clamp(sy * 0.82, 10, 15);
    ctx.font = `700 ${fs}px ${FONT}`;
    ctx.textBaseline = 'middle';
    setSpacing(1.8);
    for (const s of state.strips) {
      const h = (s.y1 - s.y0) * sy;
      if (h < fs + 3) continue;
      const arrow = s.dir === 1 ? '→  ' : s.dir === -1 ? '←  ' : '';
      const name = (state.effectiveMode === 'painted' && s.use === 'kerb' ? 'Parking' : USE_LABEL[s.use]).toUpperCase();
      const text = arrow + name;
      const col = mix(stripColor(s.use), WHITE, 0.45);
      const cy = Y((s.y0 + s.y1) / 2) + 0.5;
      const tw = ctx.measureText(text).width;
      for (const anchor of [5, 121]) {
        const px = X(anchor);
        if (h > fs + 8) {
          roundRect(ctx, px - 7, cy - fs * 0.85, tw + 13, fs * 1.7, 4);
          ctx.fillStyle = `rgba(4,6,11,${0.62 * a})`;
          ctx.fill();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = rgba(col, a);
        ctx.fillText(text, px, cy);
      }
    }
    setSpacing(0);
  }

  // ───────────── frame ─────────────

  function draw(state: SimState, t: number, dt: number): void {
    if (!W) resize();
    const envKey = state.env.map((e) => `${e.x0}${e.env}`).join();
    if (!bg || envKey !== bgEnvKey) buildBackground(state);

    const k = Math.min(1, dt * 3.2);
    painted += ((state.effectiveMode === 'painted' ? 1 : 0) - painted) * k;
    labelA += ((state.morph >= 1 ? 1 : 0) - labelA) * Math.min(1, dt * (state.morph >= 1 ? 2.2 : 7));
    seamlessA += ((state.positioning.seamless ? 1 : 0) - seamlessA) * k;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bg!, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, band, W, H - band * 2);
    ctx.clip();
    drawStrips(state, t);
    drawPaint(state);
    drawKerb(state, t);
    drawEnvUnder(state);
    drawCorridor(state, t);
    ctx.restore();

    // uncertainty may spill past the facades — that is the point
    drawFog(state.agents);
    const lf = clamp(Math.sqrt(sy / sx), 1, 1.5);
    let amb: Agent | null = null;
    for (const a of state.agents) {
      if (a.kind === 'ambulance') amb = a;
      else drawAgent(a, t, lf);
    }
    if (amb) drawAgent(amb, t, lf);

    drawEnvOver(state, t);
    drawLabels(state);

    // vignette
    const v = ctx.createLinearGradient(0, 0, W, 0);
    v.addColorStop(0, 'rgba(4,6,11,0.55)');
    v.addColorStop(0.05, 'rgba(4,6,11,0)');
    v.addColorStop(0.95, 'rgba(4,6,11,0)');
    v.addColorStop(1, 'rgba(4,6,11,0.55)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }

  return { resize, draw };
}
