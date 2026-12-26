// Bends the BodyParts3D skin by a known lumbar angle and draws its side view, to check what the camera method recovers.
import fs from "node:fs";
import { spinePose, apply } from "../src/biomech.js";
const here = new URL(".", import.meta.url);
export const rig = JSON.parse(fs.readFileSync(new URL("../src/anatomy.json", here))).rig;
const skin = JSON.parse(fs.readFileSync(new URL("skin_fixture.json", here)));

/** scale is pixels per cm; facing -1 mirrors the picture. */
export function silhouette({ flexion, hipFlexion, tilt, scale = 3, facing = 1 }) {
  const pose = spinePose(rig, flexion), seg = [...pose, { a: -hipFlexion, t: [0, 0] }];
  const W = 500, H = 500, cx = 250, cy = 320;
  const place = p => { const q = apply({ a: tilt, t: [0, 0] }, p); return [cx + q[0] * scale * facing, cy - q[1] * scale]; };
  const P = skin.xy.map((p, i) => {
    let x = 0, y = 0, s = 0;
    seg.forEach((T, k) => { const w = skin.w[i][k]; if (w) { const q = apply(T, p); x += w * q[0]; y += w * q[1]; s += w; } });
    return s ? place([x / s, y / s]) : null;
  });
  const data = new Float32Array(W * H);
  for (const t of skin.tri) {
    if (t.some(i => !P[i] || skin.w[i][8] + skin.w[i][9] > 0.5)) continue;
    const [a, b, c] = t.map(i => P[i]), area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (!area) continue;
    const lo = k => Math.max(0, Math.floor(Math.min(a[k], b[k], c[k]))), hi = k => Math.min(499, Math.ceil(Math.max(a[k], b[k], c[k])));
    for (let y = lo(1); y <= hi(1); y++) for (let x = lo(0); x <= hi(0); x++) {
      const u = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area, v = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area;
      if (u >= -.01 && v >= -.01 && u + v <= 1.01) data[y * W + x] = 1;
    }
  }
  // the arms were cut off the skin: fill the armholes
  const out = new Uint8Array(W * H), q = [0]; out[0] = 1;
  while (q.length) { const i = q.pop(), x = i % W; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !out[j] && !data[j]) { out[j] = 1; q.push(j); } }
  for (let i = 0; i < W * H; i++) data[i] = out[i] ? 0 : 1;
  return { mask: { data, width: W, height: H }, hip: [cx, cy], shoulder: place(apply(pose[6], rig.shoulder)) };
}
