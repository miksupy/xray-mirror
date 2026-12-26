import test from "node:test";
import assert from "node:assert/strict";
import * as B from "../src/biomech.js";
import { rig, silhouette } from "./synthetic.mjs";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ""} got ${a.toFixed(2)}, wanted ${b} +- ${tol}`);

test("lumbar joints add up to the asked flexion", () => {
  near(B.LEVEL_SHARE.reduce((a, b) => a + b), 1, 1e-9);
  near(B.spinePose(rig, 40)[6].a, 40, 1e-9);
});
test("trunk solution puts the shoulder on the tracked shoulder", () => {
  for (const facing of [1, -1]) for (const flexion of [-10, 0, 45]) {
    const hip = [300, 400], sh = [300 + facing * 120, 290], t = B.solveTrunk(rig, hip, sh, facing, flexion);
    const v = B.apply({ a: t.tilt, t: [0, 0] }, B.apply(t.pose[6], rig.shoulder));
    near(hip[0] + facing * v[0] * t.scale, sh[0], 1e-6); near(hip[1] - v[1] * t.scale, sh[1], 1e-6);
  }
});
test("rounding the back at the same trunk lean means a less tilted pelvis", () => {
  const a = B.solveTrunk(rig, [0, 0], [40, -30], 1, 0).tilt, b = B.solveTrunk(rig, [0, 0], [40, -30], 1, 40).tilt;
  assert.ok(b < a - 15);
});
test("outline recovers known lumbar flexion within 5 degrees, for any hip bend, size or side", () => {
  let worst = 0;
  for (const hipFlexion of [0, 45, 90, 110]) for (const flexion of [-10, 0, 10, 20, 30, 40, 50, 60]) for (const [scale, facing] of [[3, 1], [1.7, -1]]) {
    const s = silhouette({ flexion, hipFlexion, tilt: hipFlexion * 0.6, scale, facing });
    const got = B.flexionFromBend(B.outlineBend(B.backProfile(s.mask, s.hip, s.shoulder, facing)).bend);
    worst = Math.max(worst, Math.abs(got - flexion));
    near(got, flexion, 5, `hip ${hipFlexion} flexion ${flexion} scale ${scale}`);
  }
  console.log("worst outline error", worst.toFixed(1), "degrees");
});
test("outline tolerates the tracked shoulder and hip being a little off", () => {
  for (const flexion of [0, 30, 55]) {
    const s = silhouette({ flexion, hipFlexion: 80, tilt: 45 }), L = Math.hypot(s.shoulder[0] - s.hip[0], s.shoulder[1] - s.hip[1]);
    for (const [dx, dy] of [[.05, 0], [-.05, 0], [0, .05], [0, -.05]]) {
      const got = B.flexionFromBend(B.outlineBend(B.backProfile(s.mask, [s.hip[0] + dx * L, s.hip[1] + dy * L], s.shoulder, 1)).bend);
      near(got, flexion, 13, `flexion ${flexion} hip shifted ${dx},${dy}`);
    }
  }
});
test("zones", () => {
  const set = { neutral: -50 };
  assert.equal(B.spineZone(10, set), "neutral"); assert.equal(B.spineZone(32, set), "rounding");
  assert.equal(B.spineZone(50, set), "extreme"); assert.equal(B.spineZone(-15, set), "arched");
  assert.equal(B.spineZone(50), "rounding", "without set-up the limit sits higher"); assert.equal(B.spineZone(55), "extreme");
  assert.equal(B.spineZone(40, { max: 40 }), "extreme");
});
test("saved good reps set the limit", () => {
  const good = B.goodLevel([20, 22, 24, 26, 28, 30, 31, 32, 40, 41]); assert.equal(good, 41);
  assert.equal(B.spineZone(44, { good }), "neutral"); assert.equal(B.spineZone(47, { good }), "rounding"); assert.equal(B.spineZone(51, { good }), "extreme");
});
test("the red zone has to be held", () => {
  const h = new B.ZoneHold(); assert.equal(h.next("extreme", 0.2), "rounding"); assert.equal(h.next("extreme", 0.2), "extreme");
  h.next("neutral", 0.1); assert.equal(h.next("extreme", 0.2), "rounding");
});
test("a person standing behind is not taken for a rounded back", () => {
  const body = B.readPose(figure({ thigh: 40, shank: 10, lean: 60 })), flat = B.PROFILE_S.map(() => 0.3);
  assert.equal(B.outlineCheck(body, flat, { bend: 30, cover: 1, rms: 0 }), ""); assert.equal(B.outlineCheck(body, flat, { bend: 77, cover: 1, rms: 0 }), "unclear");
  const jump = B.PROFILE_S.map(s => s < 0.35 ? 0.3 : 0.5); assert.ok(B.outlineBend(jump).cover < 0.85);
});

// ---- loads: a stick figure in pixels, 100 px = 1 m ----
function figure({ thigh, shank, lean, reach = 0, arms = 0.55 }) {
  const D = Math.PI / 180, ankle = [100, 200, 0, 1], knee = [ankle[0] + 40 * Math.sin(shank * D), ankle[1] - 40 * Math.cos(shank * D), 0, 1];
  const hip = [knee[0] - 42 * Math.sin(thigh * D), knee[1] - 42 * Math.cos(thigh * D), 0, 1], sh = [hip[0] + 50 * Math.sin(lean * D), hip[1] - 50 * Math.cos(lean * D), 0, 1];
  const P = Array.from({ length: 33 }, () => [0, 0, 0, 1]), set = (i, p) => { P[i] = P[i + 1] = p; };
  set(11, sh); set(23, hip); set(25, knee); set(27, ankle); set(29, [95, 205, 0, 1]); set(31, [118, 205, 0, 1]);
  const ear = [sh[0] + 25 * Math.sin(lean * D), sh[1] - 25 * Math.cos(lean * D), 0, 1]; set(7, ear); P[0] = [ear[0] + 8, ear[1], 0, 1];
  set(13, [sh[0] + reach * 50, sh[1] + arms * 50, 0, 1]); set(15, [sh[0] + reach * 100, sh[1] + arms * 100, 0, 1]);
  return P;
}
function solve(shape, opt) {
  const body = B.readPose(figure(shape)), trunk = B.solveTrunk(rig, body.hip, body.shoulder, body.facing, opt.flexion || 0), angles = B.legAngles(body, trunk.tilt);
  return { ...B.loads(rig, body, trunk, angles, { pxPerM: 100, mass: 75, ...opt }), angles };
}
const STAND = { thigh: 0, shank: 0, lean: 0 }, HINGE = { thigh: 25, shank: 0, lean: 75 }, SQUAT = { thigh: 85, shank: 30, lean: 40 };

test("segment masses add up to the body", () => near(solve(STAND, { load: 0 }).compression / 9.81 / 75, .0694 + .3229 + 2 * (.0271 + .0162 + .0061), 0.1));
test("standing is easy, a loaded hinge loads the back, a squat loads the thighs", () => {
  const st = solve(STAND, {}), hi = solve(HINGE, { load: 60 }), sq = solve({ ...SQUAT, arms: 0, reach: 0 }, { load: 60 });
  for (const k in st.effort) assert.ok(st.effort[k] < 0.15, k + " " + st.effort[k]);
  assert.ok(hi.effort.erectors > 3 * st.effort.erectors + 0.3); assert.ok(hi.effort.hamstrings > 0.2);
  assert.ok(sq.effort.vasti > hi.effort.vasti * 1.5, `${sq.effort.vasti} ${hi.effort.vasti}`); assert.ok(sq.back < hi.back);
});
test("lifting 20 kg against standing: load ratio is in the range measured inside a disc", () => {
  // Wilke 1999 (one 70 kg man, L4/L5 pressure): standing 0.5 MPa, 20 kg lifted 1.7 MPa (knees bent) and 2.3 MPa (round back)
  const s = solve(STAND, { mass: 70 }).compression, r = solve({ thigh: 10, shank: 0, lean: 70 }, { mass: 70, load: 20, flexion: 45 }).compression / s;
  console.log("disc load, stooped 20 kg lift / standing:", r.toFixed(1), "(measured 4.6)");
  assert.ok(r > 3.4 && r < 9, "ratio " + r);
});
test("further-out bar loads the back more", () => assert.ok(solve({ ...HINGE, reach: .3 }, { load: 60 }).back > solve(HINGE, { load: 60 }).back + 50));

test("arm hanging over the back is noticed", () => {
  const body = B.readPose(figure({ thigh: 0, shank: 0, lean: 0 })), flat = B.PROFILE_S.map(() => 0.15);
  body.elbows = body.elbows.map(p => [p[0] - 6, p[1]]); assert.equal(B.armOverBack(body, flat), true);
  const bent = B.readPose(figure({ thigh: 40, shank: 10, lean: 60 })); assert.equal(B.armOverBack(bent, B.PROFILE_S.map(() => 0.3)), false);
});
test("a front view is refused", () => {
  const P = figure(STAND); P[11] = [P[11][0] + 18, P[11][1], 0, 1]; P[12] = [P[12][0] - 18, P[12][1], 0, 1];
  const body = B.readPose(P); assert.equal(B.outlineCheck(body, [], { bend: 0, cover: 1, rms: 0 }), "turned");
});
test("reps are counted with the worst back position and the tuck", () => {
  const c = new B.RepCounter(), out = [];
  for (let r = 0; r < 3; r++) for (let i = 0; i <= 40; i++) {
    const h = 110 * Math.sin(i / 40 * Math.PI), flexion = h > 95 ? 40 : 10;
    const rep = c.next({ hipFlexion: h, kneeFlexion: h, flexion, fraction: B.rangeFraction(flexion), measured: true }); if (rep) out.push(rep);
  }
  assert.equal(out.length, 3); assert.equal(out[0].kind, "squat"); near(out[0].tuck, 30, 1e-9); near(out[0].flexion, 40, 1e-9);
});
