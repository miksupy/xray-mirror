// Lift-mode body model: spine and pelvis geometry, the back outline, joint loads and muscle effort.
// Pure functions with no browser code, so `node --test lift/test/*.test.mjs` can check them.
//
// Conventions: angles in degrees; x forward, y up in the body frame; image y points down.
// "Flexion" is the L1-S1 angle relative to the person's own upright stance: + is rounding, - is arching.

const RAD = Math.PI / 180, G = 9.81;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const atan2d = (y, x) => Math.atan2(y, x) / RAD;

// ------------------------------ published values ------------------------------
export const SOURCES = {
  maxFlexion:   "Tafazzol 2014, doi:10.1016/j.clinbiomech.2013.10.021",
  levelShare:   "Dvorak 1991, doi:10.1097/00007632-199105000-00014, table 1",
  segmentMass:  "de Leva 1996, doi:10.1016/0021-9290(95)00178-6",
  muscleSize:   "Arnold 2010, doi:10.1007/s10439-009-9852-5, table 1",
  hipArms:      "Nemeth & Ohlsen 1985, doi:10.1016/0021-9290(85)90005-3",
  backArm:      "McGill & Norman 1987, doi:10.1016/0021-9290(87)90280-6",
};
export const MAX_FLEXION = 60;          // mean peak lumbar flexion of healthy men, 60.2 (SD 8.6)
export const MAX_EXTENSION = 17;        // total L1-S1 range of 76.9 minus that flexion
// Share of lumbar motion taken by each joint, L5/S1 first.
export const LEVEL_SHARE = [17.0, 18.2, 15.3, 14.5, 11.9].map(v => v / 76.9);
export const ZONES = { arched: -0.75, rounding: 0.45, extreme: 0.75 };   // fractions of the available range (our choice)

// ------------------------------ trunk geometry ------------------------------
const rot = (p, a) => { const c = Math.cos(a * RAD), s = Math.sin(a * RAD); return [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]; };
/** Apply {a, t}: lean forward by a, then shift by t. */
export const apply = (T, p) => { const q = rot(p, T.a); return [q[0] + T.t[0], q[1] + T.t[1]]; };

/** Pose of pelvis, L5..L1 and thorax in the pelvis frame for a lumbar flexion angle. */
export function spinePose(rig, flexion) {
  const out = [{ a: 0, t: [0, 0] }];
  rig.spine.forEach((j, i) => {
    const prev = out[i], a = prev.a + LEVEL_SHARE[i] * flexion, at = apply(prev, j), r = rot(j, a);
    out.push({ a, t: [at[0] - r[0], at[1] - r[1]] });
  });
  out.push(out[5]);                                  // the rib cage moves with L1
  return out;
}

/** Pelvis tilt and size that make the modelled hip and shoulder land on the tracked ones. */
export function solveTrunk(rig, hip, shoulder, facing, flexion) {
  const pose = spinePose(rig, flexion), v = apply(pose[6], rig.shoulder);
  const lean = atan2d((shoulder[0] - hip[0]) * facing, hip[1] - shoulder[1]);
  return { pose, lean, tilt: lean - atan2d(v[0], v[1]), scale: Math.hypot(shoulder[0] - hip[0], shoulder[1] - hip[1]) / Math.hypot(v[0], v[1]) };
}

// ------------------------------ outline of the back ------------------------------
export const PROFILE_S = Array.from({ length: 41 }, (_, i) => -0.05 + i * 0.02);    // 0 = hip, 1 = shoulder

/** Distance from the hip-shoulder line back to the edge of the person, in trunk lengths. NaN where there is no edge.
 *  mask: {data, width, height} with values 0..1; hip and shoulder in mask pixels. */
export function backProfile(mask, hip, shoulder, facing) {
  const { data, width: w, height: h } = mask, L = Math.hypot(shoulder[0] - hip[0], shoulder[1] - hip[1]);
  const ux = (shoulder[0] - hip[0]) / L, uy = (shoulder[1] - hip[1]) / L;
  const bx = uy * facing, by = -ux * facing;                       // unit vector out of the back
  const at = (x, y) => {
    if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return -1;       // outside the picture
    const x0 = Math.min(w - 2, x | 0), y0 = Math.min(h - 2, y | 0), fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + w] * (1 - fx) + data[i + w + 1] * fx) * fy;
  };
  const step = Math.max(0.5, L / 300);
  return PROFILE_S.map(s => {
    const x = hip[0] + ux * s * L, y = hip[1] + uy * s * L;
    let last = at(x, y);
    if (last < 0.5) return NaN;
    for (let t = step; t < 0.75 * L; t += step) {
      const v = at(x + bx * t, y + by * t);
      if (v < 0) return NaN;
      if (v < 0.5) return (t - step * (0.5 - v) / Math.max(1e-6, last - v)) / L;
      last = v;
    }
    return NaN;
  });
}

const MAX_STEP = 0.03;                    // change in depth between neighbouring samples; 95% of real backs stay under 0.022
/** Bend of the outline between the top of the glutes and the mid back, from a least-squares arc.
 *  Being a second derivative it ignores small offsets or tilts of the tracked hip-shoulder line.
 *  Returns {bend, rms, cover}; bend is in degrees, + when the back bulges outwards. */
export function outlineBend(profile, lo = 0.13, hi = 0.57) {
  let pts = PROFILE_S.map((s, i) => [s, profile[i]]).filter(p => p[0] > lo - 1e-9 && p[0] < hi + 1e-9);
  const total = pts.length;
  // An arm or a bar behind the back shows as a jump in depth. Keep the longest run without one.
  let best = [], run = [];
  for (const p of pts) {
    if (Number.isNaN(p[1]) || (run.length && Math.abs(p[1] - run[run.length - 1][1]) > MAX_STEP)) { if (run.length > best.length) best = run; run = []; }
    if (!Number.isNaN(p[1])) run.push(p);
  }
  if (run.length > best.length) best = run;
  pts = best;
  if (pts.length < 8) return { bend: NaN, rms: NaN, cover: pts.length / total };
  const m = (lo + hi) / 2, A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const [s, d] of pts) { const r = [1, s - m, (s - m) ** 2]; for (let i = 0; i < 3; i++) { b[i] += r[i] * d; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; } }
  const k = solve3(A, b);
  const rms = Math.sqrt(pts.reduce((e, [s, d]) => e + (d - k[0] - k[1] * (s - m) - k[2] * (s - m) ** 2) ** 2, 0) / pts.length);
  return { bend: -2 * k[2] * (hi - lo) / RAD, rms, cover: pts.length / total };
}
function solve3(A, b) {
  const det = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const D = det(...A);
  return [0, 1, 2].map(k => det(...A.map((r, i) => r.map((v, j) => j === k ? b[i] : v))) / D);
}

// ------------------------------ outline -> lumbar flexion ------------------------------
// Found by bending the anatomical model's own skin by known amounts and measuring its outline (test/synthetic.mjs).
// [lumbar flexion, outline bend]; standing hips or hips flexed to 110 degrees change the bend by under 5.
export const BEND_TABLE = [[-15, -86], [0, -52.5], [15, -23], [30, -1], [45, 15.5], [60, 27.5]];
const interp = (tab, v, from, to) => {
  let i = 0; while (i < tab.length - 2 && v > tab[i + 1][from]) i++;
  const a = tab[i], b = tab[i + 1];
  return a[to] + (v - a[from]) / (b[from] - a[from]) * (b[to] - a[to]);
};
export const NEUTRAL_BEND = BEND_TABLE[1][1];
/** neutralBend is the person's own outline when standing tall; it absorbs body shape and clothing. */
export function flexionFromBend(bend, neutralBend = NEUTRAL_BEND) {
  return clamp(interp(BEND_TABLE, bend - neutralBend + NEUTRAL_BEND, 1, 0), -30, 75);
}
/** Only a guess for drawing the skeleton while the back is hidden; never used for warnings. */
export const flexionGuess = lean => clamp(0.35 * lean, 0, 30);

/** Fraction of the available range: 1 = as rounded as this person can go, -1 = as arched. */
export const rangeFraction = (flexion, maxFlexion = MAX_FLEXION) => flexion >= 0 ? flexion / maxFlexion : flexion / MAX_EXTENSION;
// Without any set-up, shirts and body shape read as 20 to 50 degrees even in good lifts, so the limit has to sit higher.
// These three values were set on the labelled deadlifts described in lift/README.md.
export const UNSET_EXTREME = 52 / MAX_FLEXION;   // fraction of the range
export const GOOD_MARGIN = 10;                     // degrees
export const WARN_HOLD = 0.35;                     // seconds
/** Flexion at which the colours change. me: {neutral, max, good}, each null until the person has set it. */
export function limits({ neutral = null, max = null, good = null } = {}) {
  if (good !== null) return { rounding: good + GOOD_MARGIN / 2, extreme: good + GOOD_MARGIN };
  const top = max || MAX_FLEXION;
  return { rounding: ZONES.rounding * top, extreme: (neutral === null && !max ? UNSET_EXTREME : ZONES.extreme) * top };
}
export function spineZone(flexion, me) {
  const at = limits(me);
  return flexion / MAX_EXTENSION <= ZONES.arched ? "arched" : flexion >= at.extreme ? "extreme" : flexion >= at.rounding ? "rounding" : "neutral";
}
/** Flexion of a person's own good repetitions: the 90th percentile of what was seen while bent over. */
export const goodLevel = seen => [...seen].sort((a, b) => a - b)[Math.min(seen.length - 1, Math.floor(seen.length * 0.9))];
/** The red zone only counts once it has been held, so that a misread moment does not raise it. */
export class ZoneHold {
  constructor() { this.time = 0; }
  next(zone, dt) { this.time = zone === "extreme" ? this.time + dt : 0; return zone === "extreme" && this.time < WARN_HOLD ? "rounding" : zone; }
}

// ------------------------------ reading a tracked pose ------------------------------
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Turn 33 pose landmarks in pixels ([x, y, z, visibility]) into the side-view body. */
export function readPose(P, lastFacing = 0) {
  const toes = P[31][0] + P[32][0] - P[29][0] - P[30][0], face = 2 * P[0][0] - P[7][0] - P[8][0];
  const hip = mid(P[23], P[24]), shoulder = mid(P[11], P[12]), trunk = dist(hip, shoulder), vote = toes + face;
  const facing = lastFacing && Math.abs(vote) < 0.25 * trunk ? lastFacing : Math.sign(vote) || 1;
  const near = P[11][2] + P[23][2] < P[12][2] + P[24][2] ? 0 : 1;           // 0 = left side is closer to the camera
  const leg = k => ({ hip: P[23 + k], knee: P[25 + k], ankle: P[27 + k], heel: P[29 + k], toe: P[31 + k] });
  return { hip, shoulder, trunk, facing, near, legs: [leg(near), leg(1 - near)], ear: mid(P[7], P[8]),
           elbows: [P[13], P[14]], wrists: [P[15], P[16]], shoulders: [P[11], P[12]], hands: mid(P[15], P[16]),
           turn: Math.max(dist(P[11], P[12]), dist(P[23], P[24]) * 1.4) / trunk };        // about 0.7 when seen from the front
}
export const TURN_LIMIT = 0.45;

/** Is an arm in front of the part of the back outline that we measure? */
export function armOverBack(body, profile, lo = 0.13, hi = 0.57) {
  const { hip, shoulder, facing, trunk: L } = body, ux = (shoulder[0] - hip[0]) / L, uy = (shoulder[1] - hip[1]) / L;
  const local = p => { const x = p[0] - hip[0], y = p[1] - hip[1]; return [(x * ux + y * uy) / L, (x * uy - y * ux) * facing / L]; };
  for (const k of [0, 1]) for (const [a, b] of [[body.shoulders[k], body.elbows[k]], [body.elbows[k], body.wrists[k]]]) {
    const A = local(a), B = local(b);
    for (let t = 0; t <= 1; t += 0.1) {
      const s = A[0] + (B[0] - A[0]) * t, d = A[1] + (B[1] - A[1]) * t;
      if (s < lo || s > hi) continue;
      const edge = profile[Math.round((s - PROFILE_S[0]) / 0.02)];
      if (!(edge - d > 0.10)) return true;                                  // an arm is about 0.08 trunk lengths from its middle to its edge
    }
  }
  return false;
}

const MAX_BEND = 45;
/** Can this frame's outline be trusted? Gives a reason when it cannot. */
export function outlineCheck(body, profile, fit) {
  if (body.turn > TURN_LIMIT) return "turned";
  if (Number.isNaN(fit.bend) || fit.cover < 0.85) return "hidden";
  if (armOverBack(body, profile)) return "arm";
  // More bend than a fully rounded spine can make is something else, usually a person standing behind.
  return fit.rms > 0.011 || fit.bend > MAX_BEND ? "unclear" : "";
}

/** The tracked shoulder and hip points lie deeper in the body than the model's joints, more so when the arms reach forward.
 *  Returns how far (in trunk lengths) to move them towards the back so that the drawn spine sits under the measured outline. */
export function depthShift(profile, flexion) {
  const upper = profile[25] - (0.17 + 0.0031 * clamp(flexion, -15, 60)), lower = profile[5] - 0.24;    // model's own depths at 0.45 and 0.05
  const hip = clamp((lower || 0) / 2, 0, 0.08);                                                       // half: glute size varies between people
  return { hip, shoulder: clamp(upper || 0, 0, hip + 0.09) };
}
export function shiftTrunk(body, shift) {
  const { hip, shoulder, trunk: L, facing } = body, bx = (shoulder[1] - hip[1]) * facing, by = -(shoulder[0] - hip[0]) * facing;
  return { ...body, trunkHip: [hip[0] + bx * shift.hip, hip[1] + by * shift.hip], trunkShoulder: [shoulder[0] + bx * shift.shoulder, shoulder[1] + by * shift.shoulder] };
}

/** Joint angles of the near leg. thigh and shank are leans from vertical, knee-forward and shin-forward positive. */
export function legAngles(body, tilt) {
  const { hip, knee, ankle } = body.legs[0], f = body.facing;
  const thigh = atan2d((knee[0] - hip[0]) * f, knee[1] - hip[1]), shank = atan2d((knee[0] - ankle[0]) * f, ankle[1] - knee[1]);
  return { thigh, shank, hipFlexion: thigh + tilt, kneeFlexion: thigh + shank };
}

// ------------------------------ loads and muscles ------------------------------
// Segment mass as a fraction of body mass, men (de Leva 1996).
const MASS = { head: .0694, chest: .3229, pelvis: .1117, upperArm: .0271, forearm: .0162, hand: .0061, thigh: .1416, shank: .0433 };
// Peak isometric force of one leg's muscles in newtons (Arnold 2010).
export const PEAK_FORCE = { gluteus: 1852.6, hamstrings: 705.2 + 1162.7 + 301.9, adductor: 1296.9,
                            rectus: 848.8, vasti: 1024.2 + 2255.4 + 1443.7, calf: 606.4 + 1308.0, soleus: 3585.9 };
const BACK_ARM = 0.075;                   // m, single-muscle equivalent (McGill & Norman 1987)
const BACK_PEAK = 300 / BACK_ARM;         // N, for strength = 1. ASSUMPTION, not a measured value
// ASSUMPTION: multiples of the cadaver-based strength above, set so that a deadlift of roughly 1.2, 1.8 and 2.5 times
// body weight comes out near full effort. Effort is therefore a guide for comparing positions, not an EMG reading.
export const STRENGTH = { new: 1.5, trained: 2.2, strong: 3 };
/** Hip extensor lever arms in metres. Upright values and trends from Nemeth & Ohlsen 1985; the curve shapes are approximations. */
export function hipArms(hipFlexion) {
  const q = clamp(hipFlexion, 0, 120);
  return { gluteus: 0.079 * (1 - 0.0035 * q), hamstrings: 0.061 + 0.006 * Math.sin(clamp(q / 35 * 90, 0, 90) * RAD) - 0.00022 * Math.max(0, q - 35),
           adductor: 0.015 + 0.030 * Math.sin(clamp(q / 75 * 90, 0, 120) * RAD) };
}

/** Static loads for one frame.
 *  body: readPose(); trunk: solveTrunk(); pxPerM: picture scale; mass, load in kg; strength: see STRENGTH. */
export function loads(rig, body, trunk, angles, { pxPerM, mass, load = 0, strength = 1 }) {
  const f = body.facing, X = p => p[0] * f / pxPerM, lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const disc = apply({ a: trunk.tilt, t: [0, 0] }, rig.spine[0]), x5 = X(body.trunkHip || body.hip) + disc[0] * trunk.scale / pxPerM;
  const upper = [[MASS.head * mass, X(body.ear)], [MASS.chest * mass, X(lerp(body.hip, body.shoulder, 0.62))], [load, X(body.hands)]];
  for (const k of [0, 1]) upper.push([MASS.upperArm * mass, X(lerp(body.shoulders[k], body.elbows[k], .577))],
    [MASS.forearm * mass, X(lerp(body.elbows[k], body.wrists[k], .457))], [MASS.hand * mass, X(body.wrists[k])]);
  const moment = (list, x) => list.reduce((m, [kg, at]) => m + kg * G * (at - x), 0);      // + tips the body forward
  const weight = list => list.reduce((m, [kg]) => m + kg * G, 0);

  const back = moment(upper, x5), backForce = Math.max(0, back) / BACK_ARM;
  const compression = backForce + weight(upper) * Math.max(0.2, Math.cos(trunk.lean * RAD));

  const aboveHip = [...upper, [MASS.pelvis * mass, X(lerp(body.hip, body.shoulder, 0.1))]];
  const leg = body.legs[0], aboveKnee = [...aboveHip, [2 * MASS.thigh * mass, X(lerp(leg.hip, leg.knee, .41))]];
  const aboveAnkle = [...aboveKnee, [2 * MASS.shank * mass, X(lerp(leg.knee, leg.ankle, .446))]];
  const hip = moment(aboveHip, X(leg.hip)) / 2, knee = -moment(aboveKnee, X(leg.knee)) / 2, ankle = moment(aboveAnkle, X(leg.ankle)) / 2;

  // Hip extensors share the moment so that the sum of squared activations is smallest.
  const arm = hipArms(angles.hipFlexion), act = {}, cap = strength * mass / 75;
  let sum = 0; for (const k in arm) sum += (PEAK_FORCE[k] * arm[k]) ** 2;
  for (const k in arm) act[k] = Math.max(0, hip) * PEAK_FORCE[k] * arm[k] / sum / cap;
  // The hamstrings also bend the knee, so the quadriceps must cancel that as well.
  const hamPull = act.hamstrings * cap * PEAK_FORCE.hamstrings * 0.028;
  const quadArm = 0.047 - 0.00012 * Math.abs(clamp(angles.kneeFlexion, 0, 130) - 25);
  act.vasti = act.rectus = Math.max(0, knee + hamPull) / quadArm / (PEAK_FORCE.vasti + PEAK_FORCE.rectus) / cap;
  act.calf = act.soleus = Math.max(0, ankle) / 0.05 / (PEAK_FORCE.calf + PEAK_FORCE.soleus) / cap;
  act.erectors = backForce / BACK_PEAK / cap;
  return { back, hip, knee, ankle, compression, effort: act };
}

// ------------------------------ smoothing and repetitions ------------------------------
/** One-euro filter: steady when the body is still, quick when it moves. */
export class OneEuro {
  constructor(minCut = 1.5, beta = 0.02) { this.minCut = minCut; this.beta = beta; this.x = null; this.dx = 0; }
  next(v, dt) {
    if (this.x === null) { this.x = v; return v; }
    const a = c => { const r = 2 * Math.PI * c * dt; return r / (r + 1); };
    this.dx += a(1) * ((v - this.x) / dt - this.dx);
    return this.x += a(this.minCut + this.beta * Math.abs(this.dx)) * (v - this.x);
  }
}
/** Median of the last n values, then a short lag: single bad outlines never reach the screen. */
export class Steady {
  constructor(n = 5, tau = 0.12) { this.n = n; this.tau = tau; this.reset(); }
  reset() { this.buf = []; this.y = null; }
  next(v, dt) {
    this.buf.push(v); if (this.buf.length > this.n) this.buf.shift();
    const s = [...this.buf].sort((a, b) => a - b), m = s[s.length >> 1];
    return this.y = this.y === null ? m : this.y + (m - this.y) * (1 - Math.exp(-dt / this.tau));
  }
}

/** Counts repetitions from hip bend and sums up the back position of each. Uses medians and the 90th percentile,
 *  so that one misread frame does not decide what is reported. */
export class RepCounter {
  constructor() { this.reps = []; this.cur = null; }
  next({ hipFlexion, kneeFlexion, flexion, fraction, measured, compression }) {
    if (!this.cur) { if (hipFlexion > 35) this.cur = { peakHip: 0, peakKnee: 0, n: 0, compression: 0, seen: [] }; else return null; }
    const c = this.cur; c.n++;
    c.peakHip = Math.max(c.peakHip, hipFlexion); c.peakKnee = Math.max(c.peakKnee, kneeFlexion); c.compression = Math.max(c.compression, compression || 0);
    if (measured && hipFlexion > 35) c.seen.push([hipFlexion, flexion, fraction]);
    if (hipFlexion > 20) return null;
    this.cur = null;
    if (c.peakHip < 45 || c.n < 5) return null;
    const pick = (list, q) => { const a = list.sort((x, y) => Math.abs(x) - Math.abs(y)); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * q))] : null; };
    const flex = (lo, hi) => pick(c.seen.filter(v => v[0] >= lo * c.peakHip && v[0] <= hi * c.peakHip).map(v => v[1]), 0.5);
    const deep = flex(0.88, 1), half = flex(0, 0.75);
    const rep = { kind: c.peakKnee > 80 ? "squat" : "hinge", peakHip: c.peakHip, peakKnee: c.peakKnee, compression: c.compression, seen: c.seen.length / c.n,
                  flexion: pick(c.seen.map(v => v[1]), 0.9), tuck: deep === null || half === null ? 0 : Math.max(0, deep - half) };
    this.reps.push(rep); return rep;
  }
}
export const TUCK_LIMIT = 15;             // degrees of extra rounding from half way down to the bottom that we call a pelvic tuck (our choice)
