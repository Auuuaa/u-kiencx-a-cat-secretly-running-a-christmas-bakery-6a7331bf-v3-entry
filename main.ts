// Caught at Closing Time — a cat secretly running a Christmas bakery.
// Procedural picture-contest entry: hand-rolled SDF rasterizer + PNG encoder.
// Node built-ins only, no network, deterministic.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const buf = new Float32Array(W * H * 3);

// ---------- small utilities ----------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function mix(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}
// deterministic rng
let seed = 20261226 >>> 0;
function rnd() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
const rr = (a, b) => a + rnd() * (b - a);

// ---------- core painter ----------
// color: [r,g,b] or [r,g,b,a] or (x,y)=>[r,g,b(,a)]
function paint(x0, y0, x1, y1, sdf, color, soft = 1.7, alphaScale = 1) {
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(W - 1, Math.ceil(x1));
  const iy1 = Math.min(H - 1, Math.ceil(y1));
  const isFn = typeof color === "function";
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      if (d >= soft * 0.5) continue;
      let a = clamp((soft * 0.5 - d) / soft, 0, 1) * alphaScale;
      if (a <= 0) continue;
      const c = isFn ? color(x + 0.5, y + 0.5) : color;
      if (c.length > 3) a *= c[3];
      if (a <= 0) continue;
      const i = (y * W + x) * 3;
      buf[i] = lerp(buf[i], c[0], a);
      buf[i + 1] = lerp(buf[i + 1], c[1], a);
      buf[i + 2] = lerp(buf[i + 2], c[2], a);
    }
  }
}
function overlay(fn) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = fn(x + 0.5, y + 0.5);
      if (!r) continue;
      const [c, a] = r;
      if (a <= 0) continue;
      const i = (y * W + x) * 3;
      buf[i] = lerp(buf[i], c[0], a);
      buf[i + 1] = lerp(buf[i + 1], c[1], a);
      buf[i + 2] = lerp(buf[i + 2], c[2], a);
    }
  }
}

// SDF primitives
const sdCircle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
function sdEllipse(cx, cy, rx, ry, rot = 0) {
  const cs = Math.cos(-rot), sn = Math.sin(-rot);
  const m = Math.min(rx, ry);
  return (x, y) => {
    let dx = x - cx, dy = y - cy;
    if (rot) { const t = dx * cs - dy * sn; dy = dx * sn + dy * cs; dx = t; }
    const k = Math.hypot(dx / rx, dy / ry);
    return (k - 1) * m;
  };
}
function sdRRect(cx, cy, w, h, r, rot = 0) {
  const cs = Math.cos(-rot), sn = Math.sin(-rot);
  return (x, y) => {
    let dx = x - cx, dy = y - cy;
    if (rot) { const t = dx * cs - dy * sn; dy = dx * sn + dy * cs; dx = t; }
    const qx = Math.abs(dx) - (w / 2 - r);
    const qy = Math.abs(dy) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
}
function sdCapsule(x1, y1, x2, y2, r) {
  const vx = x2 - x1, vy = y2 - y1;
  const len2 = vx * vx + vy * vy || 1;
  return (x, y) => {
    const t = clamp(((x - x1) * vx + (y - y1) * vy) / len2, 0, 1);
    return Math.hypot(x - (x1 + vx * t), y - (y1 + vy * t)) - r;
  };
}
function sdPoly(pts) {
  return (x, y) => {
    let d = 1e9;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      // distance to segment
      const vx = xi - xj, vy = yi - yj;
      const len2 = vx * vx + vy * vy || 1;
      const t = clamp(((x - xj) * vx + (y - yj) * vy) / len2, 0, 1);
      const dd = Math.hypot(x - (xj + vx * t), y - (yj + vy * t));
      if (dd < d) d = dd;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? -d : d;
  };
}

// shape helpers
function ellipse(cx, cy, rx, ry, color, rot = 0, soft = 1.7, alpha = 1) {
  const R = Math.max(rx, ry) + soft;
  paint(cx - R, cy - R, cx + R, cy + R, sdEllipse(cx, cy, rx, ry, rot), color, soft, alpha);
}
function circle(cx, cy, r, color, soft = 1.7, alpha = 1) {
  paint(cx - r - soft, cy - r - soft, cx + r + soft, cy + r + soft, sdCircle(cx, cy, r), color, soft, alpha);
}
function rrect(cx, cy, w, h, r, color, rot = 0, soft = 1.7, alpha = 1) {
  const R = Math.hypot(w, h) / 2 + soft;
  paint(cx - R, cy - R, cx + R, cy + R, sdRRect(cx, cy, w, h, r, rot), color, soft, alpha);
}
function capsule(x1, y1, x2, y2, r, color, soft = 1.7, alpha = 1) {
  paint(Math.min(x1, x2) - r - soft, Math.min(y1, y2) - r - soft,
        Math.max(x1, x2) + r + soft, Math.max(y1, y2) + r + soft,
        sdCapsule(x1, y1, x2, y2, r), color, soft, alpha);
}
function poly(pts, color, soft = 1.7, alpha = 1) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  paint(x0 - soft, y0 - soft, x1 + soft, y1 + soft, sdPoly(pts), color, soft, alpha);
}
function strokePath(pts, r, color, alpha = 1) {
  for (let i = 0; i < pts.length - 1; i++) capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r, color, 1.7, alpha);
  if (alpha >= 1) for (const [x, y] of pts) circle(x, y, r, color, 1.7, alpha);
}
function arcPts(cx, cy, rx, ry, a0, a1, n = 28) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = lerp(a0, a1, i / n);
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}
// gradients
const vGrad = (y0, y1, cTop, cBot) => (x, y) => mix(cTop, cBot, clamp((y - y0) / (y1 - y0), 0, 1));
const radGrad = (cx, cy, r, cIn, cOut) => (x, y) =>
  mix(cIn, cOut, clamp(Math.hypot(x - cx, y - cy) / r, 0, 1));

// clip shapes to the window glass so snow/hills never spill onto the wall
const GLASS_SDF = sdRRect(848, 308, 232, 354, 104);
function clipCircle(cx, cy, r, color, soft = 1.7, alpha = 1) {
  const s = sdCircle(cx, cy, r);
  paint(cx - r - soft, cy - r - soft, cx + r + soft, cy + r + soft,
        (x, y) => Math.max(s(x, y), GLASS_SDF(x, y)), color, soft, alpha);
}
function clipEllipse(cx, cy, rx, ry, color, rot = 0, soft = 1.7, alpha = 1) {
  const s = sdEllipse(cx, cy, rx, ry, rot);
  const R = Math.max(rx, ry) + soft;
  paint(cx - R, cy - R, cx + R, cy + R,
        (x, y) => Math.max(s(x, y), GLASS_SDF(x, y)), color, soft, alpha);
}
function clipPoly(pts, color) {
  const s = sdPoly(pts);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  paint(x0 - 2, y0 - 2, x1 + 2, y1 + 2, (x, y) => Math.max(s(x, y), GLASS_SDF(x, y)), color);
}

// ---------- palette ----------
const INK = [43, 30, 38];
const CREAM = [255, 243, 220];
const GINGER = [240, 154, 74];
const GINGER_D = [199, 106, 45];
const GINGER_L = [252, 196, 128];
const PINK = [244, 140, 160];
const WOOD = [122, 79, 46];
const WOOD_D = [84, 52, 32];
const WOOD_L = [168, 116, 70];
const PINE = [34, 92, 62];
const PINE_D = [22, 64, 46];
const PINE_L = [58, 130, 84];
const RED = [196, 48, 56];
const GOLD = [244, 190, 84];

// ---------- background wall ----------
overlay((x, y) => {
  const t = y / H;
  let c = mix([24, 30, 58], [66, 44, 58], Math.pow(t, 1.2));
  // warm pool of light around the cat / oven
  const glow = Math.exp(-((x - 470) ** 2 + (y - 520) ** 2) / (2 * 430 ** 2));
  c = mix(c, [112, 74, 58], glow * 0.55);
  return [c, 1];
});
// faint wall planks
for (let y = 96; y < 720; y += 78) capsule(0, y, W, y, 1.6, [16, 18, 40], 2.5, 0.35);
// hanging pendant lamps (behind garland)
for (const lx of [196, 838]) {
  capsule(lx, 0, lx, 92, 3, [20, 20, 34]);
  poly([[lx - 52, 140], [lx + 52, 140], [lx + 24, 92], [lx - 24, 92]], vGrad(92, 140, [52, 96, 84], [30, 66, 58]));
  ellipse(lx, 142, 52, 10, [24, 48, 42]);
  circle(lx, 148, 15, [255, 216, 140]);
  ellipse(lx, 190, 120, 90, [255, 190, 110], 0, 160, 0.16);
}

// ---------- window (right): moon, snow, pines ----------
rrect(848, 308, 262, 384, 118, vGrad(116, 500, WOOD_L, WOOD_D)); // frame
rrect(848, 308, 232, 354, 104, vGrad(130, 486, [13, 24, 58], [44, 70, 116])); // night glass
// stars
for (let i = 0; i < 46; i++) {
  const sx = rr(752, 946), sy = rr(150, 400);
  if (Math.hypot(sx - 848, sy - 308) > 150 && sy < 210) continue;
  clipCircle(sx, sy, rr(1.2, 2.6), [230, 238, 255], 2, rr(0.35, 0.95));
}
// moon + crescent shadow
circle(902, 206, 40, [250, 240, 205]);
clipCircle(902, 206, 52, [250, 240, 205], 60, 0.18);
circle(922, 192, 34, [24, 40, 78]);
// snowy hills + pine silhouettes
clipEllipse(790, 512, 150, 62, [196, 216, 240]);
clipEllipse(922, 522, 140, 70, [222, 234, 250]);
for (const [px, ps] of [[780, 1], [812, 0.7], [928, 0.85]]) {
  const base = 474;
  clipPoly([[px - 26 * ps, base], [px + 26 * ps, base], [px, base - 86 * ps]], [18, 44, 52]);
  clipPoly([[px - 20 * ps, base - 44 * ps], [px + 20 * ps, base - 44 * ps], [px, base - 116 * ps]], [22, 54, 60]);
}
// falling snow inside window
for (let i = 0; i < 70; i++) clipCircle(rr(742, 954), rr(142, 478), rr(1.6, 4.2), [245, 250, 255], 2.4, rr(0.4, 0.95));
// mullions
capsule(848, 140, 848, 478, 7, WOOD_D);
capsule(742, 308, 954, 308, 7, WOOD_D);
rrect(848, 308, 262, 384, 118, [0, 0, 0, 0]); // noop keep order clear
// frosty corners
clipEllipse(758, 478, 66, 40, [235, 244, 255], -0.5, 70, 0.35);
clipEllipse(942, 470, 58, 44, [235, 244, 255], 0.5, 70, 0.3);

// CLOSED sign hanging on the window
capsule(788, 330, 806, 396, 2.4, [30, 24, 30]);
capsule(908, 330, 890, 396, 2.4, [30, 24, 30]);
rrect(848, 430, 216, 72, 12, vGrad(394, 466, [96, 60, 38], [66, 40, 26]), -0.02);
rrect(848, 430, 196, 54, 9, [52, 34, 30], -0.02);
drawClosed(848, 430, 1.0);

// ---------- shelf (left) with jars & bread ----------
rrect(172, 196, 272, 20, 8, vGrad(186, 206, WOOD_L, WOOD_D));
poly([[64, 206], [92, 206], [64, 238]], WOOD_D);
poly([[280, 206], [252, 206], [280, 238]], WOOD_D);
// jars
for (const [jx, jc, jh] of [[96, [232, 180, 96], 62], [152, [214, 96, 84], 50], [204, [150, 196, 150], 58]]) {
  rrect(jx, 186 - jh / 2, 44, jh, 10, [...jc, 0.92]);
  rrect(jx, 186 - jh - 4, 38, 12, 5, WOOD_D);
  ellipse(jx - 10, 186 - jh / 2, 7, jh / 3, [255, 255, 255], 0, 10, 0.28);
}
// bread loaves on shelf
for (const bx of [262, 310]) {
  ellipse(bx, 172, 34, 20, vGrad(152, 192, [238, 186, 112], [196, 132, 66]));
  for (let s = -1; s <= 1; s++) capsule(bx + s * 16 - 6, 160, bx + s * 16 + 6, 170, 2.6, [250, 222, 170]);
}
// little candle
rrect(48, 168, 20, 36, 5, CREAM);
ellipse(48, 142, 7, 13, [255, 196, 92]);
ellipse(48, 146, 3.4, 7, [255, 240, 190]);
ellipse(48, 150, 44, 40, [255, 190, 110], 0, 70, 0.22);

// clock showing 3:00 — deep night
circle(392, 158, 54, WOOD_D);
circle(392, 158, 46, vGrad(112, 204, [255, 248, 230], [238, 222, 192]));
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2;
  circle(392 + Math.sin(a) * 38, 158 - Math.cos(a) * 38, i % 3 === 0 ? 3.4 : 2, INK);
}
capsule(392, 158, 392, 126, 4.4, INK); // minute -> 12
capsule(392, 158, 418, 158, 5.4, INK); // hour -> 3
circle(392, 158, 5.5, RED);

// chalk menu board on the left wall
rrect(118, 318, 188, 154, 12, vGrad(241, 395, WOOD_L, WOOD_D));
rrect(118, 318, 168, 134, 8, vGrad(251, 385, [38, 58, 54], [28, 44, 42]));
star(118, 276, 13, GOLD);
capsule(66, 300, 170, 300, 3.6, [244, 238, 220], 2, 0.9);
for (const [ly, lw] of [[326, 104], [348, 82], [370, 94]]) {
  capsule(118 - lw / 2, ly, 118 + lw / 2 - 22, ly, 3, [230, 234, 222], 2, 0.75);
  for (let d = 0; d < 3; d++) circle(118 + lw / 2 - 14 + d * 9, ly, 2.2, [230, 234, 222], 2, 0.75);
}
for (const hx of [52, 184]) {
  ellipse(hx - 9, 274, 11, 6, PINE_L, -0.6);
  ellipse(hx + 9, 274, 11, 6, PINE_L, 0.6);
  circle(hx, 281, 5, RED);
}

// ---------- brick oven (left) with fire & bread ----------
ellipse(188, 600, 190, 210, [255, 150, 70], 0, 220, 0.20); // fire glow spill
rrect(182, 596, 292, 300, 30, vGrad(446, 746, [146, 84, 66], [104, 58, 48]));
// brick courses
for (let y = 486; y < 740; y += 34) capsule(60, y, 316, y, 2, [80, 44, 38], 2.5, 0.5);
for (let row = 0; row < 8; row++)
  for (let x = 92 + (row % 2) * 34; x < 316; x += 68)
    capsule(x, 452 + row * 34, x, 486 + row * 34, 2, [80, 44, 38], 2.5, 0.45);
rrect(188, 452, 296, 26, 10, vGrad(439, 465, WOOD_L, WOOD_D)); // mantel
// arch opening + fire glow (shifted right/up so fire shows beside the cake dome)
rrect(215, 590, 182, 232, 90, [40, 20, 18]);
rrect(215, 600, 162, 212, 80, radGrad(215, 648, 150, [255, 196, 96], [168, 62, 30]));
// loaves baking on a rack
capsule(142, 568, 288, 568, 4, [60, 34, 28]);
for (const bx of [168, 218, 264]) {
  ellipse(bx, 550, 28, 18, vGrad(532, 568, [250, 206, 130], [214, 146, 72]));
  capsule(bx - 11, 541, bx + 2, 550, 2.6, [255, 232, 186]);
  capsule(bx + 2, 541, bx + 13, 550, 2.6, [255, 232, 186]);
}
// logs + flames
capsule(175, 684, 285, 668, 13, [74, 44, 30]);
capsule(185, 668, 292, 686, 12, [92, 56, 36]);
for (const [fx, fh, fc] of [[205, 54, [255, 128, 48]], [242, 80, [255, 158, 56]], [275, 52, [255, 128, 48]]]) {
  poly([[fx - 19, 680], [fx + 19, 680], [fx + 6, 680 - fh * 0.55], [fx, 680 - fh], [fx - 8, 680 - fh * 0.5]], [...fc, 0.92]);
  poly([[fx - 10, 680], [fx + 10, 680], [fx + 3, 680 - fh * 0.4], [fx, 680 - fh * 0.62], [fx - 4, 680 - fh * 0.36]], [255, 224, 140, 0.95]);
}
for (let i = 0; i < 16; i++) circle(rr(175, 295), rr(600, 670), rr(1.6, 3.4), [255, 220, 150], 3, rr(0.5, 1));
// stockings on the mantel
stocking(72, 466, RED);
stocking(128, 466, PINE);
// gingerbread figure on mantel
gingerbread(284, 408, 0.72);
// pot on mantel
rrect(150, 428, 56, 34, 10, vGrad(411, 445, [96, 104, 118], [58, 64, 78]));
ellipse(150, 412, 28, 8, [70, 76, 90]);
circle(150, 404, 6, INK);

// ---------- small Christmas tree (right, behind counter) ----------
rrect(930, 706, 44, 40, 6, WOOD_D);
for (const [ty, tw] of [[700, 132], [640, 108], [585, 80]]) {
  poly([[930 - tw / 2, ty], [930 + tw / 2, ty], [930, ty - 104]], vGrad(ty - 104, ty, PINE_L, PINE_D));
  // snowy branch tips
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    ellipse(930 - tw / 2 + 10 + (tw - 20) * t, ty - 4 - Math.abs(t - 0.5) * 30, 9, 5, [226, 240, 248], 0, 8, 0.55);
  }
}
star(930, 494, 19, GOLD);
const bulbCols = [[255, 92, 92], GOLD, [110, 200, 255], [255, 150, 210], [150, 255, 170]];
for (let i = 0; i < 26; i++) {
  const ty = rr(524, 688);
  const half = lerp(22, 58, (ty - 512) / 190);
  const bx = 930 + rr(-half, half);
  const c = bulbCols[i % bulbCols.length];
  circle(bx, ty, 9, c, 26, 0.35);
  circle(bx, ty, 5, c);
  circle(bx - 1.6, ty - 1.6, 1.8, [255, 255, 255]);
}

// ---------- THE CAT ----------
const CX = 512;
// tail curling up on the right behind the tray, striped, cream tip
const tailPts = [];
for (let i = 0; i <= 24; i++) {
  const t = i / 24;
  tailPts.push([CX + 178 + Math.sin(t * 2.0) * 118 + t * t * 42, 716 - t * 232 + Math.sin(t * 5) * 6]);
}
for (let i = 0; i < 24; i++) {
  const r = lerp(31, 20, i / 24);
  capsule(tailPts[i][0], tailPts[i][1], tailPts[i + 1][0], tailPts[i + 1][1], r,
          vGrad(470, 720, GINGER_L, GINGER_D));
}
for (let i = 5; i < 22; i += 4) {
  const [tx, ty] = tailPts[i];
  capsule(tx - 20, ty - 10, tx + 24, ty + 6, 7.5, GINGER_D, 3, 0.8);
}
circle(tailPts[24][0], tailPts[24][1], 20, CREAM);

// body
ellipse(CX, 706, 208, 196, radGrad(CX, 620, 300, GINGER_L, GINGER_D));
// body side stripes
for (const s of [-1, 1]) for (let i = 0; i < 3; i++)
  capsule(CX + s * (168 - i * 8), 640 + i * 44, CX + s * (196 - i * 6), 664 + i * 44, 8, GINGER_D, 3, 0.65);
// apron
poly([[CX - 118, 612], [CX + 118, 612], [CX + 148, 812], [CX - 148, 812]],
     vGrad(612, 812, [255, 250, 240], [232, 222, 204]));
capsule(CX - 118, 612, CX - 62, 556, 13, [250, 244, 230]); // straps
capsule(CX + 118, 612, CX + 62, 556, 13, [250, 244, 230]);
// chest pocket with a candy cane peeking out (above the counter line)
strokePath(arcPts(CX + 104, 638, 13, 13, Math.PI, Math.PI * 2.15, 14), 6.5, [214, 62, 70]);
capsule(CX + 117, 638, CX + 117, 672, 6.5, [214, 62, 70]);
for (let i = 0; i < 3; i++) capsule(CX + 111, 644 + i * 9, CX + 123, 650 + i * 9, 3.2, [255, 250, 244]);
rrect(CX + 88, 668, 62, 50, 11, [206, 192, 168]);
rrect(CX + 88, 668, 54, 44, 10, [240, 232, 214]);
capsule(CX + 62, 650, CX + 114, 650, 3, [206, 192, 168]);
// neckerchief
poly([[CX - 98, 576], [CX + 98, 576], [CX, 682]], vGrad(576, 682, [214, 62, 70], [168, 40, 52]));
circle(CX, 602, 17, [150, 34, 46]);
for (let i = 0; i < 9; i++) circle(CX + rr(-64, 64), rr(608, 654), 3.2, [255, 226, 226], 2, 0.8);

// raised left paw — caught! toe beans to camera
capsule(CX - 162, 680, CX - 230, 566, 42, vGrad(550, 690, GINGER, GINGER_D));
ellipse(CX - 254, 502, 62, 72, [176, 96, 44], -0.14); // outline separates paw from cheek
ellipse(CX - 254, 500, 56, 66, radGrad(CX - 254, 484, 90, [255, 224, 188], GINGER), -0.14);
ellipse(CX - 254, 522, 27, 21, PINK, -0.1);
for (const [tx, ty] of [[-288, 472], [-264, 456], [-238, 454], [-214, 468]])
  ellipse(CX + tx, ty, 11, 14, PINK, 0.1);
// stripes across the raised arm
capsule(CX - 208, 653, CX - 164, 627, 7, GINGER_D, 3, 0.5);
capsule(CX - 228, 619, CX - 184, 593, 7, GINGER_D, 3, 0.5);

// right arm + tray of cookies
capsule(CX + 166, 676, CX + 238, 646, 42, vGrad(630, 700, GINGER, GINGER_D));
ellipse(CX + 252, 652, 46, 34, GINGER_L, 0.3); // paw under tray
ellipse(CX + 262, 630, 122, 24, vGrad(606, 654, [214, 220, 230], [140, 150, 166]));
ellipse(CX + 262, 622, 112, 19, [236, 240, 246]);
for (const [kx, ky] of [[-58, 606], [-8, 596], [44, 604], [-32, 618], [22, 618]]) {
  circle(CX + 262 + kx, ky, 27, radGrad(CX + 262 + kx, ky - 6, 34, [226, 172, 104], [178, 118, 62]));
  for (let i = 0; i < 6; i++) circle(CX + 262 + kx + rr(-16, 16), ky + rr(-14, 14), 3.6, [92, 54, 34]);
}
// steam curls over cookies
for (const sx of [CX + 210, CX + 268, CX + 322]) {
  const pts = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push([sx + Math.sin(t * 6.2) * 9, 578 - t * 62]); }
  strokePath(pts, 4.4, [255, 250, 240], 0.4);
}

// ears (behind hat puffs at the base, tips out)
for (const s of [-1, 1]) {
  poly([[CX + s * 202, 398], [CX + s * 208, 182], [CX + s * 64, 290]],
       vGrad(182, 398, GINGER_D, GINGER));
  poly([[CX + s * 178, 362], [CX + s * 186, 224], [CX + s * 94, 296]], [248, 176, 178]);
  poly([[CX + s * 166, 332], [CX + s * 172, 258], [CX + s * 114, 300]], [252, 205, 205]);
}
// head
ellipse(CX, 438, 220, 188, radGrad(CX, 392, 300, [253, 203, 140], GINGER));
// cheek fluff
for (const s of [-1, 1]) {
  poly([[CX + s * 196, 452], [CX + s * 238, 508], [CX + s * 188, 520], [CX + s * 226, 566], [CX + s * 164, 566]],
       [250, 190, 118]);
}
// forehead + cheek stripes
for (const dx of [-56, 0, 56]) capsule(CX + dx, 336, CX + dx * 0.9, 362, 8, GINGER_D, 3, 0.7);
for (const s of [-1, 1]) for (let i = 0; i < 2; i++)
  capsule(CX + s * (178 - i * 10), 470 + i * 38, CX + s * (214 - i * 8), 486 + i * 38, 7.5, GINGER_D, 3, 0.6);
// muzzle
ellipse(CX, 528, 122, 80, radGrad(CX, 500, 150, [255, 246, 228], [250, 226, 192]));
// blush
ellipse(CX - 148, 522, 40, 24, PINK, 0, 34, 0.4);
ellipse(CX + 148, 522, 40, 24, PINK, 0, 34, 0.4);
// eyes — wide, glancing at the viewer (caught!)
for (const s of [-1, 1]) {
  const ex = CX + s * 88;
  ellipse(ex, 448, 45, 56, [255, 252, 246]); // sclera
  ellipse(ex - 6, 452, 34, 47, radGrad(ex - 6, 428, 58, [255, 196, 84], [196, 116, 32])); // iris
  ellipse(ex - 8, 452, 14, 36, [34, 22, 26]); // pupil
  circle(ex - 20, 428, 11, [255, 255, 255]);
  circle(ex + 6, 472, 5.5, [255, 255, 255], 2, 0.9);
  strokePath(arcPts(ex, 448, 47, 58, Math.PI * 1.08, Math.PI * 1.92, 20), 6, INK); // upper lid line
  // raised brow
  strokePath(arcPts(ex, 392, 42, 26, Math.PI * 1.15, Math.PI * 1.85, 16), 6.5, GINGER_D);
}
// nose + small open "oops" mouth
poly([[CX - 24, 502], [CX + 24, 502], [CX + 10, 524], [CX - 10, 524]], [238, 110, 132]);
ellipse(CX - 8, 508, 8, 4.6, [255, 190, 200], -0.4, 4, 0.9);
capsule(CX, 524, CX, 538, 4, [170, 92, 84]);
ellipse(CX, 560, 19, 24, [122, 44, 52]);
ellipse(CX, 572, 13, 11, [240, 130, 148]);
strokePath(arcPts(CX, 560, 19, 24, 0, Math.PI * 2, 24), 3.4, [150, 80, 72]);
// whiskers
for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
  const wy = 508 + i * 22;
  const pts = [];
  for (let k = 0; k <= 10; k++) {
    const t = k / 10;
    pts.push([CX + s * (66 + t * 150), wy + (i - 1) * 16 * t + Math.sin(t * 2.6) * 5]);
  }
  strokePath(pts, 2.6, [255, 250, 240], 0.95);
}
// flour dust on one cheek (evidence!)
ellipse(CX + 138, 486, 30, 20, [255, 252, 246], 0.4, 26, 0.55);
circle(CX + 118, 462, 7, [255, 252, 246], 8, 0.6);
circle(CX + 158, 512, 5.5, [255, 252, 246], 8, 0.6);

// chef hat, tilted, ears poking out beside it
ellipse(CX, 300, 150, 34, [120, 66, 40], 0, 40, 0.28); // soft shadow on forehead
for (const [hx, hy, hrx, hry] of [[-96, 238, 82, 66], [0, 206, 98, 78], [96, 238, 82, 66], [-48, 262, 84, 56], [52, 262, 84, 56]])
  ellipse(CX + hx, hy, hrx, hry, radGrad(CX + hx - 18, hy - 22, 130, [255, 255, 252], [226, 222, 216]));
rrect(CX, 300, 272, 66, 26, vGrad(267, 333, [255, 255, 250], [224, 218, 208]), -0.045);
capsule(CX - 128, 322, CX + 128, 310, 3, [198, 190, 178], 3, 0.8);
// holly sprig tucked in the hat band
for (const a of [-0.7, 0.1, 0.8])
  ellipse(CX + 108 + Math.sin(a) * 20, 292 - Math.cos(a) * 12, 20, 9, PINE_L, a);
circle(CX + 108, 296, 8, RED);
circle(CX + 122, 306, 7, RED);
circle(CX + 96, 308, 6.5, [222, 70, 76]);

// ---------- counter ----------
rrect(512, 884, 1056, 300, 6, vGrad(734, 1024, [128, 84, 50], [84, 52, 34]));
for (let x = 84; x < 1024; x += 118) capsule(x, 756, x, 1016, 3, [66, 40, 26], 3, 0.55);
capsule(0, 770, W, 770, 3, [66, 40, 26], 3, 0.5);
// recessed front panels
for (const px of [150, 362, 662, 874]) {
  rrect(px, 894, 176, 196, 14, [72, 45, 29]);
  rrect(px, 894, 156, 176, 10, vGrad(806, 982, [114, 74, 45], [92, 58, 36]));
  capsule(px - 70, 812, px + 70, 812, 2.6, [150, 104, 64], 3, 0.7);
}
rrect(512, 730, 1056, 54, 16, vGrad(703, 757, [196, 142, 88], [146, 98, 58])); // counter top
capsule(0, 710, W, 710, 4, [232, 186, 128], 4, 0.8);

// cake stand with layered cake under a glass dome (left)
ellipse(128, 714, 66, 12, [150, 158, 172]);
capsule(128, 714, 128, 688, 8, [170, 178, 192]);
ellipse(128, 686, 80, 14, [206, 212, 222]);
rrect(128, 660, 110, 26, 8, [122, 72, 52]);
rrect(128, 640, 110, 22, 8, [255, 240, 224]);
rrect(128, 619, 110, 24, 10, [244, 150, 168]);
for (let i = 0; i < 5; i++) ellipse(88 + i * 20, 633, 10, 11, [250, 196, 208]); // drips
circle(128, 598, 14, RED);
capsule(128, 586, 140, 572, 3.2, [74, 52, 36]);
circle(122, 592, 4.4, [255, 210, 214]);
ellipse(128, 640, 90, 74, [210, 232, 248], 0, 6, 0.13); // dome glass
strokePath(arcPts(128, 686, 90, 122, Math.PI, Math.PI * 2, 36), 3.2, [226, 242, 252], 0.8);
circle(128, 558, 7.5, [206, 212, 222]);
strokePath(arcPts(88, 636, 30, 64, Math.PI * 1.15, Math.PI * 1.55, 14), 5.5, [255, 255, 255], 0.5);

// rolling pin + dough (center-left on counter)
ellipse(352, 716, 74, 17, [250, 232, 196]); // dough
capsule(300, 692, 420, 668, 19, vGrad(650, 712, [236, 202, 156], [198, 156, 104]));
capsule(282, 696, 302, 691, 8, WOOD_D);
capsule(418, 669, 440, 664, 8, WOOD_D);
// mixing bowl
poly([[452, 668], [540, 668], [522, 716], [470, 716]], vGrad(668, 716, [214, 84, 84], [164, 52, 58]));
ellipse(496, 668, 44, 10, [250, 238, 216]);
capsule(516, 664, 548, 622, 6, WOOD_L); // spoon
ellipse(552, 616, 12, 17, WOOD_L, 0.6);

// flour sack (right)
poly([[886, 714], [970, 714], [962, 628], [894, 628]], vGrad(628, 714, [244, 232, 206], [212, 194, 162]));
rrect(928, 622, 80, 22, 9, [232, 216, 186]); // rolled sack top
ellipse(928, 614, 36, 11, [255, 252, 246]); // flour surface
star(928, 668, 18, RED);
capsule(900, 694, 956, 694, 4, [196, 176, 140]);
capsule(908, 705, 948, 705, 3.4, [196, 176, 140]);
// scattered flour + pawprints on the counter top
ellipse(620, 722, 130, 16, [255, 252, 246], 0, 30, 0.5);
ellipse(300, 728, 90, 13, [255, 252, 246], 0, 26, 0.45);
pawprint(596, 724, 1, [255, 252, 246]);
pawprint(664, 716, 0.85, [255, 252, 246]);
pawprint(238, 722, 0.9, [255, 252, 246]);

// wreath on the counter front
for (let i = 0; i < 30; i++) {
  const a = (i / 30) * Math.PI * 2;
  const wx = 512 + Math.cos(a) * 74, wy = 892 + Math.sin(a) * 74;
  circle(wx, wy, rr(20, 27), i % 2 ? PINE : PINE_D);
  circle(wx - 6, wy - 7, 10, PINE_L, 8, 0.7);
}
for (let i = 0; i < 12; i++) {
  const a = rr(0, Math.PI * 2);
  circle(512 + Math.cos(a) * 74, 892 + Math.sin(a) * 74, 6.5, i % 2 ? RED : GOLD);
}
poly([[512, 962], [468, 936], [472, 978]], RED); // bow
poly([[512, 962], [556, 936], [552, 978]], RED);
circle(512, 960, 13, [168, 40, 52]);
capsule(500, 970, 490, 1002, 8, RED);
capsule(524, 970, 534, 1002, 8, RED);
// garland swags along counter front with lights, stockings hung over them
garlandSwag(36, 512, 786, 52);
garlandSwag(512, 988, 786, 52);
stocking(196, 764, RED, 1.25);
stocking(828, 764, PINE, 1.25);

// ---------- top garland with glowing bulbs ----------
const garlandPts = [];
for (let i = 0; i <= 60; i++) {
  const t = i / 60;
  garlandPts.push([t * W, 26 + Math.sin(t * Math.PI * 3) * 20 + 16]);
}
strokePath(garlandPts, 17, PINE_D);
for (let i = 0; i <= 60; i += 2) {
  const [gx, gy] = garlandPts[i];
  circle(gx + rr(-8, 8), gy + rr(-9, 9), rr(10, 16), i % 4 ? PINE : PINE_L, 4, 0.9);
}
for (let i = 2; i < 60; i += 4) {
  const [gx, gy] = garlandPts[i];
  const c = bulbCols[(i / 2) % bulbCols.length | 0];
  capsule(gx, gy + 8, gx, gy + 24, 2.6, [24, 30, 28]);
  circle(gx, gy + 34, 17, c, 44, 0.4);
  circle(gx, gy + 34, 9.5, c);
  circle(gx - 3, gy + 30, 3, [255, 255, 255]);
}
for (let i = 0; i < 22; i++) {
  const [gx, gy] = garlandPts[(rnd() * 60) | 0];
  circle(gx + rr(-14, 14), gy + rr(-8, 12), 5, RED);
}

// ---------- finishing light ----------
overlay((x, y) => {
  const d = Math.hypot(x - 512, y - 470) / 760;
  const vig = clamp((d - 0.72) * 0.85, 0, 0.42);
  const warm = Math.exp(-((x - 512) ** 2 + (y - 430) ** 2) / (2 * 380 ** 2)) * 0.10;
  if (warm > vig) return [[255, 214, 160], warm - vig * 0.4];
  return [[10, 10, 26], vig];
});
// sparkle dust in the warm air
for (let i = 0; i < 40; i++) {
  const sx = rr(60, 964), sy = rr(120, 700);
  circle(sx, sy, rr(1.4, 3), [255, 236, 196], 4, rr(0.25, 0.7));
}

// ---------- little scene helpers (hoisted) ----------
function star(cx, cy, r, color) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? r * 0.46 : r;
    pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
  }
  poly(pts, color);
}
function stocking(x, y, color, s = 1) {
  // y = top of cuff
  rrect(x, y + 10 * s, 42 * s, 20 * s, 7 * s, CREAM);
  poly([[x - 19 * s, y + 18 * s], [x + 19 * s, y + 18 * s], [x + 19 * s, y + 62 * s],
        [x + 44 * s, y + 84 * s], [x + 40 * s, y + 108 * s], [x + 8 * s, y + 108 * s],
        [x - 19 * s, y + 88 * s]], vGrad(y, y + 108 * s, color, mix(color, [0, 0, 0], 0.25)));
  ellipse(x + 30 * s, y + 96 * s, 15 * s, 12 * s, CREAM, 0.3);
  star(x, y + 48 * s, 10 * s, [255, 240, 200]);
}
function gingerbread(cx, cy, s) {
  const c = [176, 112, 62];
  circle(cx, cy - 34 * s, 20 * s, c);
  capsule(cx, cy - 16 * s, cx, cy + 30 * s, 17 * s, c);
  capsule(cx - 34 * s, cy - 6 * s, cx + 34 * s, cy - 6 * s, 10 * s, c);
  capsule(cx, cy + 26 * s, cx - 22 * s, cy + 58 * s, 10 * s, c);
  capsule(cx, cy + 26 * s, cx + 22 * s, cy + 58 * s, 10 * s, c);
  circle(cx - 7 * s, cy - 38 * s, 2.8 * s, CREAM);
  circle(cx + 7 * s, cy - 38 * s, 2.8 * s, CREAM);
  strokePath(arcPts(cx, cy - 32 * s, 8 * s, 6 * s, 0.3, Math.PI - 0.3, 10), 2.2 * s, CREAM);
  circle(cx, cy + 2 * s, 4 * s, RED);
  circle(cx, cy + 16 * s, 4 * s, PINE_L);
}
function pawprint(cx, cy, s, color) {
  ellipse(cx, cy, 13 * s, 9 * s, color, 0, 6, 0.85);
  for (const [dx, dy] of [[-15, -9], [-5, -13], [6, -13], [15, -8]])
    ellipse(cx + dx * s, cy + dy * s, 5 * s, 6.5 * s, color, 0, 5, 0.85);
}
function garlandSwag(x0, x1, y, sag) {
  const pts = [];
  for (let i = 0; i <= 36; i++) {
    const t = i / 36;
    pts.push([lerp(x0, x1, t), y + Math.sin(t * Math.PI) * sag]);
  }
  strokePath(pts, 13, PINE_D);
  for (let i = 0; i <= 36; i += 2) {
    const [gx, gy] = pts[i];
    circle(gx + rr(-6, 6), gy + rr(-7, 7), rr(8, 13), i % 4 ? PINE : PINE_L, 4, 0.9);
  }
  for (let i = 3; i < 36; i += 6) {
    const [gx, gy] = pts[i];
    const c = bulbCols[(i / 3) % bulbCols.length | 0];
    circle(gx, gy + 16, 13, c, 34, 0.4);
    circle(gx, gy + 16, 7.5, c);
    circle(gx - 2.4, gy + 13, 2.4, [255, 255, 255]);
  }
}
function drawClosed(cx, cy, s) {
  // hand-drawn vector letters: C L O S E D, each 24x34 box, spacing 6
  const letters = {
    C: [arcPts(13, 17, 10.5, 15, Math.PI * 0.28, Math.PI * 1.72, 22)],
    L: [[[6, 2], [6, 32], [20, 32]]],
    O: [arcPts(12, 17, 10, 15, 0, Math.PI * 2, 26)],
    S: [[[19, 5], [15, 2.5], [9, 2.5], [5, 6], [5.5, 11], [9, 15], [15, 18], [18.5, 21], [18, 27], [14, 31.5], [8, 31.5], [4, 28]]],
    E: [[[19, 2], [6, 2], [6, 32], [19, 32]], [[6, 17], [16, 17]]],
    D: [[[6, 2], [6, 32]], arcPts(6, 17, 14, 15, -Math.PI / 2, Math.PI / 2, 18)],
  };
  const word = "CLOSED";
  const totalW = word.length * 30 - 6;
  let lx = cx - (totalW / 2) * s;
  for (const ch of word) {
    for (const stroke of letters[ch]) {
      const pts = stroke.map(([px, py]) => [lx + px * s, cy + (py - 17) * s]);
      strokePath(pts, 3.1 * s, [255, 240, 208]);
    }
    lx += 30 * s;
  }
}

// ---------- PNG encoder ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function encodePng() {
  const raw = new Uint8Array(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const rowOff = y * (1 + W * 3);
    raw[rowOff] = 1; // Sub filter
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const v = clamp(Math.round(buf[i + ch]), 0, 255);
        const left = x > 0 ? clamp(Math.round(buf[i - 3 + ch]), 0, 255) : 0;
        raw[rowOff + 1 + x * 3 + ch] = (v - left) & 0xff;
      }
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W);
  dv.setUint32(4, H);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor RGB
  const idat = deflateSync(raw, { level: 9 });
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { png.set(p, off); off += p.length; }
  return png;
}

// ---------- write output (grader cwd may be read-only) ----------
const png = encodePng();
const scriptDir = dirname(fileURLToPath(import.meta.url));
const candidates = ["/output/entry.png"];
if (process.env.MAKEFUN_OUTPUT_DIR) candidates.push(join(process.env.MAKEFUN_OUTPUT_DIR, "entry.png"));
candidates.push(join(scriptDir, "output", "entry.png"));
let written = null;
for (const target of candidates) {
  try {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, png);
    written = target;
    break;
  } catch {
    // try next candidate
  }
}
if (!written) throw new Error("could not write entry.png to any output location");
console.log(`wrote ${written} (${png.length} bytes, ${W}x${H})`);
