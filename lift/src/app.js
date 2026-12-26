import * as B from "./biomech.js";

const $ = id => document.getElementById(id), video = $("video"), stage = $("stage");
const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";
const MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const META = JSON.parse($("meshmeta").textContent), RIG = META.rig;
const MODEL_STATURE = 171.9, MODEL_CHAIN = 50.1 + 42.1 + 39.7;       // cm: whole body, and shoulder-hip-knee-ankle

// ------------------------------ settings ------------------------------
const DEFAULTS = { bones: true, muscles: true, ribs: true, labels: false, solid: false, sound: false, dim: 0.45,
                   height: 175, mass: 75, load: 20, strength: B.STRENGTH.new, neutral: null, max: null, good: null };
const S = { ...DEFAULTS };
try { Object.assign(S, JSON.parse(localStorage.getItem("xr_lift") || "{}")); } catch (e) {}
const save = () => { try { localStorage.setItem("xr_lift", JSON.stringify(S)); } catch (e) {} };
for (const k of ["bones", "muscles", "ribs", "labels", "solid", "sound"]) {
  $("L_" + k).checked = S[k];
  $("L_" + k).onchange = e => { S[k] = e.target.checked; save(); applyLook(); if (k === "sound" && S.sound) beep(660, 0.1); };
}
for (const k of ["height", "mass", "load", "strength"]) {
  $(k).value = S[k];
  $(k).onchange = e => { const v = parseFloat(e.target.value); if (v >= (k === "load" ? 0 : 0.1)) { S[k] = v; save(); } else e.target.value = S[k]; };
}
$("dim").value = S.dim; $("dim").oninput = e => { S.dim = +e.target.value; save(); };
function calNote() {
  $("calnote").textContent = S.good !== null
    ? "Good reps saved. You are warned when your back is " + B.GOOD_MARGIN + "° rounder than in those. Press Good reps again if you change your top or your lift."
    : (S.neutral === null ? "" : "Upright position saved. ") + (S.max ? "Your full bend is " + Math.round(S.max) + "°. " : "") +
      "For the most reliable warning, press Good reps and do three light reps with the back position you want to keep.";
  const at = B.limits(S), spot = v => B.clamp(22 + v / (S.max || B.MAX_FLEXION) * 78, 0, 100) + "%";
  $("gauge").style.setProperty("--amber", spot(at.rounding)); $("gauge").style.setProperty("--red", spot(at.extreme));
}
calNote();

let audio = null;
function beep(freq, len) {
  try {
    audio = audio || new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.frequency.value = freq; g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
  } catch (e) {}
}

// ------------------------------ muscles shown ------------------------------
const MUSCLES = [["erectors", "Lower back", ["erectors"]], ["gluteus", "Glutes", ["gluteus"]], ["hamstrings", "Hamstrings", ["hamstrings"]],
                 ["vasti", "Quads", ["vasti", "rectus"]], ["adductor", "Adductors", ["adductor"]], ["calf", "Calves", ["calf", "soleus"]]];
const heat = v => { const t = B.clamp(v, 0, 1); return t < 0.5 ? [0.35 + 1.3 * t, 0.45 + 0.6 * t, 0.75 - 0.9 * t] : [1, 0.75 - 1.1 * (t - 0.5), 0.3 - 0.3 * (t - 0.5)]; };
const css = c => "rgb(" + c.map(v => Math.round(v * 255)).join(",") + ")";
const bars = {};
for (const [key, name] of MUSCLES) {
  const label = document.createElement("span"), bar = document.createElement("div"), fill = document.createElement("i"), num = document.createElement("span");
  label.textContent = name; num.textContent = "–"; bar.append(fill); $("mus").append(label, bar, num); bars[key] = { fill, num };
}

// ------------------------------ 3D scene ------------------------------
let THREE, renderer, scene, cam, W = 640, H = 360;
const meshes = [], nearSeg = [], farSeg = [];
const VERT = `
uniform mat4 uSeg[10];
attribute vec3 aSkin; varying vec3 vN;
void main() {
  float w = aSkin.z / 255.0;
  mat4 M = uSeg[int(aSkin.x + 0.5)] * w + uSeg[int(aSkin.y + 0.5)] * (1.0 - w);
  vN = mat3(M) * normal;
  gl_Position = projectionMatrix * viewMatrix * M * vec4(position, 1.0);
}`;
const FRAG = `
uniform vec3 uColor; uniform float uGain, uSolid; varying vec3 vN;
void main() {
  vec3 n = normalize(vN); float ndv = abs(n.z);
  if (uSolid > 0.5) {
    if (n.z < 0.0) n = -n;
    gl_FragColor = vec4(uColor * (0.3 + 0.8 * max(dot(n, normalize(vec3(0.3, 0.6, 0.75))), 0.0)), min(1.0, uGain * 1.6));
  } else gl_FragColor = vec4(uColor, clamp((0.05 + 0.9 * pow(1.0 - ndv, 1.8)) * uGain, 0.0, 1.0));
}`;
const COLORS = { spine: [1, 0.96, 0.8], discs: [0.5, 0.85, 1], pelvis: [0.8, 0.92, 1], thorax: [0.6, 0.75, 0.95], leg: [0.75, 0.9, 1], muscle: [0.5, 0.5, 0.7] };
const GAIN = { spine: 0.95, discs: 0.9, pelvis: 0.6, thorax: 0.28, leg: 0.6, muscle: 0.4 };
const ORDER = { thorax: 1, leg: 1, muscle: 2, pelvis: 3, spine: 4, discs: 5 };

async function buildScene() {
  if (renderer) return;
  THREE = await import(THREE_URL);
  renderer = new THREE.WebGLRenderer({ canvas: $("gl"), alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0, 0);
  scene = new THREE.Scene(); cam = new THREE.OrthographicCamera(0, W, H, 0, -5000, 5000);
  for (let i = 0; i < 10; i++) { nearSeg.push(new THREE.Matrix4()); farSeg.push(new THREE.Matrix4()); }
  const bin = atob($("meshdata").textContent.trim()), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  for (const m of META.meshes) {
    const q = new Uint16Array(u8.buffer, m.offV, m.nv * 3), pos = new Float32Array(m.nv * 3);
    for (let i = 0; i < q.length; i++) pos[i] = m.min[i % 3] + q[i] / 65535 * m.size[i % 3];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aSkin", new THREE.BufferAttribute(Float32Array.from(new Uint8Array(u8.buffer, m.offW, m.nv * 3)), 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(u8.buffer, m.offI, m.ni).slice(), 1));
    geo.computeVertexNormals();
    const paired = m.layer === "leg" || m.name === "hipbone" || m.name === "ribs";
    for (const far of paired ? [false, true] : [false]) {
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true,
        uniforms: { uSeg: { value: far ? farSeg : nearSeg }, uColor: { value: new THREE.Vector3(...COLORS[m.layer]) }, uGain: { value: 1 }, uSolid: { value: 0 } } });
      const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = ORDER[m.layer] - (far ? 5 : 0);
      scene.add(mesh); meshes.push({ mesh, mat, name: m.name, layer: m.layer, far });
    }
  }
  applyLook(); resize();
}
function applyLook() {
  for (const { mesh, mat, name, layer, far } of meshes) {
    mesh.visible = layer === "muscle" ? S.muscles && !(S.solid && name === "psoas") : layer === "thorax" ? S.ribs && (S.bones || name === "ribs") : S.bones;
    mat.uniforms.uSolid.value = S.solid ? 1 : 0;
    mat.uniforms.uGain.value = S.solid ? (far ? 0.35 : 1) : GAIN[layer] * (far ? 0.35 : 1);
    mat.blending = S.solid ? THREE.NormalBlending : THREE.AdditiveBlending;
    mat.depthTest = mat.depthWrite = S.solid; mat.needsUpdate = true;
  }
}
function resize() {
  const r = stage.getBoundingClientRect();
  W = Math.max(2, Math.round(r.width)); H = Math.max(2, Math.round(r.height));
  if (renderer) { renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setSize(W, H, false); cam.right = W; cam.top = H; cam.updateProjectionMatrix(); }
  const d = Math.min(devicePixelRatio || 1, 2); $("hud").width = W * d; $("hud").height = H * d;
}
new ResizeObserver(resize).observe(stage);

/** Place all segments. k scales tracker pixels to stage pixels. */
function poseSkeleton(body, trunk, k) {
  const f = body.facing, s = trunk.scale * k, hx = body.trunkHip[0] * k, hy = H - body.trunkHip[1] * k;
  const set = (M, ax, ay, bx, by, z, tx, ty) => M.set(ax, bx, 0, tx, ay, by, 0, ty, 0, 0, z, 0, 0, 0, 0, 1);
  const rad = Math.PI / 180;
  trunk.pose.forEach((T, i) => {
    const a = (T.a + trunk.tilt) * rad, c = Math.cos(a) * s, n = Math.sin(a) * s, o = B.apply({ a: trunk.tilt, t: [0, 0] }, T.t);
    set(nearSeg[i], f * c, -n, f * n, c, s, hx + f * o[0] * s, hy + o[1] * s);
    set(farSeg[i], f * c, -n, f * n, c, -s, hx + f * o[0] * s, hy + o[1] * s);
  });
  body.legs.forEach((leg, i) => {
    const seg = i ? farSeg : nearSeg, z = i ? -s : s;
    const pt = p => [p[0] * k, H - p[1] * k], hip = [hx, hy], knee = pt(leg.knee), ankle = pt(leg.ankle), heel = pt(leg.heel), toe = pt(leg.toe);
    const bone = (M, A, D, a, d) => {                 // stretch a bone between two tracked joints; its width keeps the body's scale
      const L = Math.hypot(a[1] - d[1], a[0] - d[0]), ux = (A[0] - D[0]) / L, uy = (A[1] - D[1]) / L, n = Math.hypot(ux, uy) || 1;
      const bx = uy / n * s * f, by = -ux / n * s * f;
      set(M, bx, by, ux, uy, z, A[0] - bx * a[0] - ux * a[1], A[1] - by * a[0] - uy * a[1]);
    };
    bone(seg[7], hip, knee, RIG.hip, RIG.knee); bone(seg[8], knee, ankle, RIG.knee, RIG.ankle);
    const flat = Math.hypot(toe[0] - heel[0], toe[1] - heel[1]) || 1, ux = (toe[0] - heel[0]) / flat * f, uy = (toe[1] - heel[1]) / flat * f;
    const X = [ux * s * f, uy * s * f], Y = [-uy * s, ux * s];
    set(seg[9], X[0], X[1], Y[0], Y[1], z, ankle[0] - X[0] * RIG.ankle[0] - Y[0] * RIG.ankle[1], ankle[1] - X[1] * RIG.ankle[0] - Y[1] * RIG.ankle[1]);
  });
}

// ------------------------------ analysis of one frame ------------------------------
const track = {};
function resetTracking() {
  Object.assign(track, { filters: null, bend: new B.Steady(7, 0.1), scale: new B.Steady(61, 0.5), effort: {}, facing: 0, flexion: 0, shift: { shoulder: 0.1, hip: 0.04 }, hiddenFor: 0, hold: new B.ZoneHold(), reps: new B.RepCounter(), cal: null });
  $("reps").textContent = ""; $("reppanel").hidden = true;
}
resetTracking();

function analyse(landmarks, mask, tw, th, dt) {
  if (!track.filters) track.filters = landmarks.map(() => [0, 1, 2].map(() => new B.OneEuro(1.2, 8)));
  const P = landmarks.map((p, i) => [track.filters[i][0].next(p.x, dt) * tw, track.filters[i][1].next(p.y * th / tw, dt) * tw, track.filters[i][2].next(p.z, dt) * tw, p.visibility]);
  let body = B.readPose(P, track.facing); track.facing = body.facing;
  const profile = B.backProfile(mask, body.hip, body.shoulder, body.facing), fit = B.outlineBend(profile);
  const why = B.outlineCheck(body, profile, fit), lean = B.solveTrunk(RIG, body.hip, body.shoulder, body.facing, 0).lean;
  const neutral = S.neutral === null ? B.NEUTRAL_BEND : S.neutral;
  if (why) track.hiddenFor += dt; else { if (track.hiddenFor > 0.5) track.bend.reset(); track.hiddenFor = 0; }
  if (!why) track.flexion = B.flexionFromBend(track.bend.next(fit.bend, dt), neutral);
  else if (track.hiddenFor > 0.4) track.flexion += (B.flexionGuess(lean) - track.flexion) * (1 - Math.exp(-dt / 0.3));
  const measured = track.hiddenFor <= 0.4, flexion = track.flexion, fraction = B.rangeFraction(flexion, S.max || B.MAX_FLEXION);
  const want = why ? track.shift : B.depthShift(profile, flexion), ease = 1 - Math.exp(-dt / 0.25);
  for (const k in want) track.shift[k] += (want[k] - track.shift[k]) * ease;
  body = B.shiftTrunk(body, track.shift);
  const trunk = B.solveTrunk(RIG, body.trunkHip, body.trunkShoulder, body.facing, flexion), angles = B.legAngles(body, trunk.tilt);
  const leg = body.legs[0], len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const pxPerM = track.scale.next(body.trunk + len(leg.hip, leg.knee) + len(leg.knee, leg.ankle), dt) / (S.height / 100 * MODEL_CHAIN / MODEL_STATURE);
  const load = B.loads(RIG, body, trunk, angles, { pxPerM, mass: S.mass, load: S.load, strength: S.strength });
  for (const k in load.effort) track.effort[k] = (track.effort[k] || 0) + (load.effort[k] - (track.effort[k] || 0)) * (1 - Math.exp(-dt / 0.15));
  const zone = track.hold.next(measured ? B.spineZone(flexion, S) : "unknown", dt);
  const rep = track.reps.next({ ...angles, flexion, fraction, measured, compression: load.compression });
  return { body, profile, fit, why, measured, flexion, fraction, zone, trunk, angles, load, rep, lean };
}

// ------------------------------ guided set-up ------------------------------
$("cal").onclick = () => startCal("neutral"); $("calmax").onclick = () => startCal("max"); $("calgood").onclick = () => startCal("good");
function startCal(kind) {
  if (!running) { $("calnote").textContent = "Start the camera or open a video first."; return; }
  track.cal = { kind, wait: video.srcObject ? 5 : 0, got: [], time: 0, beeped: 6, reps: 0 };
}
function stepCal(r, dt) {
  const c = track.cal; if (!c) return null;
  if (c.wait > 0) { c.wait -= dt; const n = Math.ceil(c.wait); if (n < c.beeped) { c.beeped = n; beep(520, 0.08); } return { max: "Bend forward in ", neutral: "Stand tall, arms crossed, in ", good: "Start your good reps in " }[c.kind] + Math.max(1, n); }
  c.time += dt;
  if (c.kind === "good") {
    if (!r.why && r.angles.hipFlexion > 45) c.got.push(r.flexion);
    if (r.rep) c.reps++;
    if (c.reps < 3 && c.time < 45) return "Good rep " + (c.reps + 1) + " of 3";
    track.cal = null;
    if (c.got.length < 10) { $("calnote").textContent = "Could not see your back clearly in those reps. Turn side-on and try again."; beep(220, 0.4); return null; }
    S.good = B.goodLevel(c.got); save(); calNote(); beep(880, 0.25); return null;
  }
  if (!r.why && (c.kind === "max" ? r.lean > 40 : r.lean < 20)) c.got.push(c.kind === "max" ? B.flexionFromBend(r.fit.bend, S.neutral === null ? undefined : S.neutral) : r.fit.bend);
  if (c.got.length >= 25 || c.time > 12) {
    track.cal = null; c.got.sort((a, b) => a - b);
    if (c.got.length < 10) { $("calnote").textContent = "Could not see your back clearly. Turn side-on, keep your arms in front, and try again."; beep(220, 0.4); return null; }
    if (c.kind === "max") { S.max = B.clamp(c.got[Math.floor(c.got.length * 0.8)], 35, 75); S.good = null; }
    else { S.neutral = c.got[c.got.length >> 1]; S.max = S.good = null; track.bend.reset(); }
    save(); calNote(); beep(880, 0.25); return null;
  }
  return c.kind === "max" ? "Hold the full bend" : "Hold still";
}

// ------------------------------ what the person sees ------------------------------
const ZONE = { neutral: ["Lower back close to neutral", "ok"], rounding: ["Lower back is rounding", "warn"],
               extreme: ["Lower back near its limit. Reset your back", "bad"], arched: ["Lower back strongly arched", "warn"] };
const WHY = { turned: "Turn side-on to the camera", arm: "Arm is hiding your lower back", hidden: "Lower back is not visible", unclear: "Lower back outline is unclear. Keep the space behind you empty" };
const ZONE_COLOR = { neutral: "#57d98a", rounding: "#ffc24b", extreme: "#ff5d73", arched: "#ffc24b", unknown: "#8b95b2" };
let lastBeep = 0, textAt = 0;
function banner(text, cls) { const b = $("banner"); b.hidden = !text; if (b.textContent !== text) b.textContent = text; b.className = cls || ""; }

function show(r, dt, now, k) {
  const calText = stepCal(r, dt);
  if (calText) banner(calText, "");
  else if (!r.measured) banner(WHY[r.why], "");
  else if (S.good !== null && r.zone === "extreme") banner("Rounder than your good reps. Reset your back", "bad");
  else banner(...ZONE[r.zone]);
  if (S.sound && r.zone === "extreme" && now - lastBeep > 700) { beep(330, 0.25); lastBeep = now; }

  poseSkeleton(r.body, r.trunk, k);
  for (const { mat, name, layer } of meshes) {
    if (layer === "muscle") {
      const e = track.effort[name] === undefined ? 0 : track.effort[name];
      mat.uniforms.uColor.value.set(...heat(e)); if (!S.solid) mat.uniforms.uGain.value = 0.26 + 0.65 * B.clamp(e, 0, 1);
    } else if (layer === "spine" || layer === "discs") {
      const c = r.zone === "extreme" ? [1, 0.35, 0.42] : r.zone === "rounding" || r.zone === "arched" ? [1, 0.8, 0.4] : COLORS[layer];
      mat.uniforms.uColor.value.set(...c);
    }
  }
  renderer.render(scene, cam);
  drawHud(r, k);
  if (r.rep) addRep(r.rep);
  if (now - textAt < 120) return;
  textAt = now;
  const deg = v => Math.round(v) + "°";
  $("gauge").classList.toggle("off", !r.measured);
  // the scale runs from -1 (fully arched) at 0% over upright at 22% to 1 (fully rounded)
  $("needle").style.left = B.clamp(r.fraction >= 0 ? 22 + r.fraction * 78 : 22 + r.fraction * 22, 0, 100) + "%";
  $("n_flex").textContent = !r.measured ? "not visible" : Math.abs(r.flexion) < 3 ? "upright shape" : deg(Math.abs(r.flexion)) + (r.flexion > 0 ? " rounded" : " arched");
  $("n_tilt").textContent = deg(Math.abs(r.trunk.tilt)) + (r.trunk.tilt >= 0 ? " forward" : " back");
  $("n_hip").textContent = deg(Math.max(0, r.angles.hipFlexion)); $("n_knee").textContent = deg(Math.max(0, r.angles.kneeFlexion));
  $("n_disc").textContent = "about " + Math.round(r.load.compression / 9.81 / 10) * 10 + " kg";
  for (const [key] of MUSCLES) {
    const v = track.effort[key] || 0; bars[key].fill.style.width = B.clamp(v, 0, 1) * 100 + "%"; bars[key].fill.style.background = css(heat(v));
    bars[key].num.textContent = v > 1 ? "max" : Math.round(v * 100) + "%";
  }
}
function addRep(rep) {
  $("reppanel").hidden = false;
  const tr = document.createElement("tr"), n = track.reps.reps.length, seen = rep.seen > 0.4;
  const cells = [n + ". " + (rep.kind === "squat" ? "Squat" : "Hinge"), seen ? Math.round(rep.flexion) + "°" : "not seen", seen ? (rep.tuck > B.TUCK_LIMIT ? Math.round(rep.tuck) + "°" : "no") : "–", Math.round(rep.compression / 98.1) * 10 + " kg"];
  cells.forEach((t, i) => { const td = document.createElement("td"); td.textContent = t; if (seen && ((i === 1 && ["extreme", "arched"].includes(B.spineZone(rep.flexion, S))) || (i === 2 && rep.tuck > B.TUCK_LIMIT))) td.style.color = "var(--warn)"; tr.append(td); });
  $("reps").prepend(tr); while ($("reps").children.length > 12) $("reps").lastChild.remove();
}

function drawHud(r, k) {
  const c = $("hud"), g = c.getContext("2d"), d = c.width / W, flip = stage.classList.contains("mirror"), X = x => flip ? W - x : x;
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
  const { hip, shoulder, trunk: L, facing } = r.body, ux = (shoulder[0] - hip[0]) / L, uy = (shoulder[1] - hip[1]) / L, bx = uy * facing, by = -ux * facing;
  if (!r.why) {                                                  // the outline that was measured
    g.beginPath(); let on = false;
    B.PROFILE_S.forEach((s, i) => { const v = r.profile[i]; if (s < 0.12 || s > 0.58 || Number.isNaN(v)) return;
      const x = X((hip[0] + ux * s * L + bx * v * L) * k), y = (hip[1] + uy * s * L + by * v * L) * k; on ? g.lineTo(x, y) : g.moveTo(x, y); on = true; });
    g.lineCap = "round"; g.lineWidth = Math.max(3, L * k * 0.02); g.strokeStyle = ZONE_COLOR[r.zone]; g.stroke();
  }
  if (!S.labels) return;
  const v3 = new THREE.Vector3(), seen = new Set();
  const at = (seg, p) => { v3.set(p[0], p[1], 0).applyMatrix4(nearSeg[seg]); return [X(v3.x), H - v3.y]; };
  const items = [["L1", 5, [-1, 24.5]], ["L3", 3, [-1, 18]], ["L5", 1, [-2, 11.4]], ["Sacrum", 0, [-6, 5]], ["Hip joint", 0, [0, 0]], ["Knee", 7, RIG.knee]];
  if (S.muscles) items.push(["Glutes", 0, [-7, -3]], ["Hamstrings", 7, [-6, -22]], ["Quads", 7, [5, -22]], ["Calves", 8, [-6, -54]], ["Back muscles", 6, [-7, 32]]);
  g.font = "600 13px system-ui,-apple-system,Segoe UI,Roboto,sans-serif"; g.textBaseline = "middle"; g.lineJoin = "round";
  for (const [t, seg, p] of items) {
    const [x, y] = at(seg, p), behind = p[0] < 0, dir = (behind ? -1 : 1) * facing * (flip ? -1 : 1), tx = x + dir * Math.max(46, L * k * 0.42);
    let ty = y; while ([...seen].some(o => o[1] === dir && Math.abs(o[0] - ty) < 17)) ty += 3; seen.add([ty, dir]);
    g.strokeStyle = "rgba(217,240,255,.7)"; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(tx - dir * 4, ty); g.stroke();
    g.textAlign = dir < 0 ? "right" : "left"; g.strokeStyle = "rgba(4,7,13,.9)"; g.lineWidth = 3.5; g.strokeText(t, tx, ty); g.fillStyle = "#d9f0ff"; g.fillText(t, tx, ty);
  }
}

// ------------------------------ start-up ------------------------------
let tracker = null, running = false, busy = false;
async function loadTracker() {
  if (tracker) return;
  const v = await import(MP + "/vision_bundle.mjs"), files = await v.FilesetResolver.forVisionTasks(MP + "/wasm");
  const make = delegate => v.PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: POSE_MODEL, delegate }, runningMode: "VIDEO", numPoses: 1, outputSegmentationMasks: true });
  try { tracker = await make("GPU"); } catch (e) { tracker = await make("CPU"); }
}
const small = document.createElement("canvas");                  // the tracker works on a reduced picture
function loop() {
  if (running) return; running = true;
  let last = -1, lastNow = performance.now(), lost = 0;
  const tick = () => {
    requestAnimationFrame(tick);
    if (video.readyState < 2 || video.currentTime === last || busy) return;
    if (video.currentTime < last - 0.5) { track.filters = null; track.bend.reset(); }          // the clip started again
    last = video.currentTime;
    const now = performance.now(), dt = B.clamp((now - lastNow) / 1000, 0.005, 0.25); lastNow = now;
    const f = Math.min(1, 768 / Math.max(video.videoWidth, video.videoHeight));          // the tracker aborts on widths that 4 does not divide
    small.width = Math.round(video.videoWidth * f / 4) * 4; small.height = Math.round(video.videoHeight * f);
    const sg = small.getContext("2d"); sg.drawImage(video, 0, 0, small.width, small.height);
    video.style.filter = "brightness(" + (1 - S.dim) + ")";
    let result;
    try { result = tracker.detectForVideo(small, now); } catch (e) { banner("The tracker stopped: " + e.message, "bad"); return; }
    const lm = result.landmarks && result.landmarks[0], m = result.segmentationMasks && result.segmentationMasks[0];
    const usable = lm && m && [11, 12, 23, 24].every(i => lm[i].visibility > 0.5);
    if (usable) {
      lost = 0;
      const mask = { data: m.getAsFloat32Array(), width: m.width, height: m.height }, r = analyse(lm, mask, m.width, m.height, dt);
      show(r, dt, now, W / m.width); window.liftState = r;
    } else if ((lost += dt) > 0.4) {
      track.filters = null; renderer.clear(); $("hud").getContext("2d").clearRect(0, 0, $("hud").width, $("hud").height);
      banner("Step back until your whole body is in view", "");
    }
    if (m) m.close();
  };
  tick();
}
async function begin(source) {
  let step = "video"; $("start").disabled = true; busy = true;
  try {
    if (video.srcObject) { video.srcObject.getTracks().forEach(t => t.stop()); video.srcObject = null; }
    if (source) { video.src = URL.createObjectURL(source); stage.classList.remove("mirror"); }
    else {
      step = "camera"; banner("Allow the camera to begin", "");
      if (!navigator.mediaDevices) throw new Error("This browser will not give this page a camera.");
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      stage.classList.add("mirror");
    }
    await video.play();
    stage.style.setProperty("--ar", (video.videoWidth / video.videoHeight).toFixed(4)); $("intro").hidden = true;
    step = "3D anatomy"; banner("Loading the skeleton and body tracker", ""); await buildScene();
    step = "body tracker"; await loadTracker();
    resize(); resetTracking(); busy = false; loop();
  } catch (e) {
    busy = false; $("intro").hidden = false; const denied = e.name === "NotAllowedError";
    banner(denied ? "Camera blocked. Allow it for this page, then press Start camera." : "Could not load the " + step + ": " + e.message, "bad");
  }
  $("start").disabled = false;
}
$("start").onclick = () => begin(null);
$("pick").onclick = $("other").onclick = () => $("file").click();
$("file").onchange = e => { if (e.target.files[0]) begin(e.target.files[0]); e.target.value = ""; };
