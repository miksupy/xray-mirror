// Scores the lower-back warning on the labelled MyDeadlift clips (https://doi.org/10.17632/w5prmmxyt9.1).
// usage: node score_deadlifts.mjs <folder>; it holds one folder per clip, named like the clip (GB_S01_R01), with
//   lm.json          [{f, lm: 33 x [x, y, z, visibility] in 0..1, w, h}], pose tracker output at 10 pictures a second
//   <f>.mask.gz      person mask of picture f, w x h bytes (f without its .jpg)
// GB = correct form, LLK = knees too far forward, PB = rounded back.
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib";
import * as B from "../src/biomech.js";
const dir = process.argv[2], rig = JSON.parse(fs.readFileSync(new URL("../src/anatomy.json", import.meta.url))).rig, dt = 0.1;

function replay(name) {                                            // the same steps as analyse() in app.js, without the drawing
  const out = [], bend = new B.Steady(7, 0.1); let filters = null, facing = 0, hidden = 0, flexion = 0;
  for (const r of JSON.parse(fs.readFileSync(path.join(dir, name, "lm.json")))) {
    if (!r.lm) { filters = null; continue; }
    if (![11, 12, 23, 24].every(i => r.lm[i][3] > 0.5)) continue;
    filters = filters || r.lm.map(() => [0, 1, 2].map(() => new B.OneEuro(1.2, 8)));
    const P = r.lm.map((p, i) => [filters[i][0].next(p[0], dt) * r.w, filters[i][1].next(p[1] * r.h / r.w, dt) * r.w, filters[i][2].next(p[2], dt) * r.w, p[3]]);
    const body = B.readPose(P, facing); facing = body.facing;
    const mask = { data: Float32Array.from(zlib.gunzipSync(fs.readFileSync(path.join(dir, name, r.f.replace(".jpg", ".mask.gz")))), v => v / 255), width: r.w, height: r.h };
    const profile = B.backProfile(mask, body.hip, body.shoulder, facing), fit = B.outlineBend(profile), why = B.outlineCheck(body, profile, fit);
    if (why) hidden += dt; else { if (hidden > 0.5) bend.reset(); hidden = 0; }
    const lean = B.solveTrunk(rig, body.hip, body.shoulder, facing, 0).lean;
    if (!why) flexion = B.flexionFromBend(bend.next(fit.bend, dt));
    else if (hidden > 0.4) flexion += (B.flexionGuess(lean) - flexion) * (1 - Math.exp(-dt / 0.3));
    const hip = B.legAngles(body, B.solveTrunk(rig, body.hip, body.shoulder, facing, flexion).tilt).hipFlexion;
    out.push({ why, measured: hidden <= 0.4, flexion, hip });
  }
  return out;
}
const clips = fs.readdirSync(dir).sort().filter(n => fs.existsSync(path.join(dir, n, "lm.json"))).map(n => {
  const [label, lifter] = n.split("_"), frames = replay(n);
  return { n, label, lifter, frames, bent: frames.filter(f => !f.why && f.hip > 45).map(f => f.flexion) };
});
const red = (clip, me) => { const h = new B.ZoneHold(); return clip.frames.some(f => h.next(f.measured ? B.spineZone(f.flexion, me) : "unknown", dt) === "extreme"); };
const usable = clips.filter(c => c.bent.length >= 5), show = v => `${Math.round(100 * v[0] / v[1])}% (of ${+v[1].toFixed(1)})`;
console.log("clips", clips.length, "with the back visible", usable.length);
const lifters = [...new Set(usable.map(c => c.lifter))];
const score = (name, test, who) => {
  const rounded = [0, 0], other = [0, 0];
  for (const c of usable.filter(c => who.includes(c.lifter))) { const v = test(c); if (v === null) continue; const t = c.label === "PB" ? rounded : other; t[0] += v; t[1]++; }
  console.log(name.padEnd(48), "warned on rounded", show(rounded), "| warned on others", show(other));
};
const fixed = c => +red(c, {});
// Good reps: every run of three consecutive correct clips serves as the reference in turn, scored on that lifter's other clips.
const saved = c => {
  const good = usable.filter(g => g.lifter === c.lifter && g.label === "GB"); let hits = 0, n = 0;
  for (let i = 0; i + 3 <= good.length; i++) { const set = good.slice(i, i + 3); if (set.includes(c)) continue; n++; hits += red(c, { good: B.goodLevel(set.flatMap(g => g.bent)) }); }
  return n ? hits / n : null;
};
const both = lifters.filter(s => usable.some(c => c.lifter === s && c.label === "PB"));
score("no set-up, all lifters", fixed, lifters); score("no set-up, lifters with rounded clips", fixed, both); score("three good reps saved", saved, both);
for (const s of lifters) { score("  " + s + " no set-up", fixed, [s]); if (both.includes(s)) score("  " + s + " good reps", saved, [s]); }
