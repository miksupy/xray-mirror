"""Build the lift-mode anatomy pack from BodyParts3D OBJ files.

    python3 build_anatomy.py <folder with FJ*.obj> <output folder>

Writes anatomy.json (rig, mesh table) and anatomy.bin (quantised vertices, skin
weights, indices). Needs numpy, scipy and fast-simplification.

Model frame: centimetres, x forward, y up, z to the person's right, origin at the hip centre.
Anatomy: BodyParts3D, (c) The Database Center for Life Science, CC BY-SA 2.1 Japan.
"""
import json, sys
import numpy as np
import fast_simplification
from scipy.optimize import least_squares

SRC, OUT = sys.argv[1], sys.argv[2]
SEG = ["pelvis", "L5", "L4", "L3", "L2", "L1", "thorax", "femur", "shank", "foot"]
S = {n: i for i, n in enumerate(SEG)}


def load(fj):
    v, f = [], []
    for line in open(f"{SRC}/{fj}.obj"):
        if line.startswith("v "):
            v.append([float(a) for a in line.split()[1:4]])
        elif line.startswith("f "):
            idx = [int(a.split("/")[0]) - 1 for a in line.split()[1:]]
            f += [[idx[0], idx[k], idx[k + 1]] for k in range(1, len(idx) - 1)]
    v = np.array(v)
    # source: x to the left, y backwards, z up, in millimetres
    return np.c_[-v[:, 1], v[:, 2], -v[:, 0]] / 10, np.array(f)


def sphere_centre(p):
    r = least_squares(lambda q: np.linalg.norm(p - q[:3], axis=1) - q[3], [*p.mean(0), 2.4])
    return r.x[:3], r.x[3]


# ---- joints ----------------------------------------------------------------
femur, tibia, talus, humerus = (load(k)[0] for k in ("FJ3365", "FJ3387", "FJ3385", "FJ3368"))
side = np.sign(femur[:, 2].mean())
top = femur[femur[:, 1] > femur[:, 1].max() - 5]
hip, r_hip = sphere_centre(top[np.abs(top[:, 2]) < np.abs(top[:, 2]).min() + 3.2])
cond = femur[femur[:, 1] < femur[:, 1].min() + 4]
knee = np.array([cond[:, 0].mean(), cond[:, 1].min() + 2.2, cond[:, 2].mean()])
ankle = np.array([talus[:, 0].mean(), talus[:, 1].max() - 1.0, talus[:, 2].mean()])
hh = humerus[humerus[:, 1] > humerus[:, 1].max() - 4]
shoulder = np.array([hh[:, 0].mean(), humerus[:, 1].max() - 2.4, hh[:, 2].mean()])
discs = {"L5S1": "FJ3217", "L4L5": "FJ3216", "L3L4": "FJ3215", "L2L3": "FJ3214", "L1L2": "FJ3212"}
joint = {k: load(v)[0].mean(0) for k, v in discs.items()}
O = np.array([hip[0], hip[1], 0.0])
rel = lambda p: [round(float(a), 3) for a in (p - O)[:2]]
rig = {"segments": SEG, "hip": [0, 0], "knee": rel(knee), "ankle": rel(ankle), "shoulder": rel(shoulder),
       "spine": [rel(joint[k]) for k in ("L5S1", "L4L5", "L3L4", "L2L3", "L1L2")],
       "spineNames": ["L5/S1", "L4/L5", "L3/L4", "L2/L3", "L1/L2"], "hipZ": round(float(hip[2]), 3)}

# ---- skin weights ----------------------------------------------------------
jy = [joint[k][1] for k in ("L5S1", "L4L5", "L3L4", "L2L3", "L1L2")]
HIP, KNEE, ANK = hip[1], knee[1], ankle[1]


def ramp(y, lo, hi):
    t = np.clip((y - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def trunk_w(y, W):
    """soft tissue of the back: hand over from one vertebra to the next around each disc"""
    left = np.ones(len(y))
    for i, h in enumerate(jy):
        up = ramp(y, h - 1.7, h + 1.7)
        W[:, i] += left * (1 - up)
        left = left * up
    W[:, S["thorax"]] += left


def weights(v, kind):
    y, W = v[:, 1], np.zeros((len(v), len(SEG)))
    if kind in S:
        W[:, S[kind]] = 1
    elif kind == "trunk":
        trunk_w(y, W)
    elif kind == "patella":
        W[:, S["femur"]] = W[:, S["shank"]] = .5
    elif kind == "psoas":
        up = ramp(y, HIP - 3, HIP + 4)
        trunk_w(y, W); W *= up[:, None]; W[:, S["femur"]] += 1 - up
    else:
        top, bottom = {"glute": ((HIP - 9, HIP + 7), None), "ham": ((HIP - 13, HIP - 5), (KNEE - 5, KNEE + 5)),
                       "rectus": ((HIP - 9, HIP + 3), (KNEE - 4, KNEE + 7)), "vasti": (None, (KNEE - 4, KNEE + 7)),
                       "gastroc": (None, (KNEE - 5, KNEE + 4)), "soleus": (None, None),
                       "skin": ((HIP - 9, HIP + 7), (KNEE - 6, KNEE + 6))}[kind]
        w = np.ones(len(y))
        if top:
            up = ramp(y, *top)
            if kind == "skin":
                trunk_w(y, W); W *= up[:, None]
            else:
                W[:, S["pelvis"]] += up
            w = w - up
        if kind == "soleus":
            f = ramp(y, KNEE - 6, KNEE + 6) * 0
        else:
            f = ramp(y, *bottom) if bottom else ramp(y, KNEE - 5, KNEE + 4)
        foot = 1 - ramp(y, ANK - 3, ANK + 3)
        W[:, S["femur"]] += w * f
        W[:, S["shank"]] += w * (1 - f) * (1 - foot)
        W[:, S["foot"]] += w * (1 - f) * foot
    return W / W.sum(1, keepdims=True)


# name, files, weight kind, layer, triangle target
V = dict(zip(["L1", "L2", "L3", "L4", "L5"], ["FJ3157", "FJ3159", "FJ3162", "FJ3165", "FJ3168"]))
PARTS = [(k, [f], k, "spine", 1300) for k, f in V.items()]
PARTS += [("disc_" + k, [f], "trunk", "discs", 260) for k, f in discs.items()]
PARTS += [("sacrum", ["FJ3393"], "pelvis", "pelvis", 1500), ("hipbone", ["FJ3152"], "pelvis", "pelvis", 2200),
          ("thoracic", ["FJ3158", "FJ3160", "FJ3163", "FJ3166", "FJ3169", "FJ3171", "FJ3173", "FJ3174", "FJ3175", "FJ3154", "FJ3155", "FJ3156"], "thorax", "thorax", 5200),
          ("ribs", ["FJ3334", "FJ3336", "FJ3338", "FJ3340", "FJ3342", "FJ3344", "FJ3346", "FJ3347", "FJ3348", "FJ3330", "FJ3331", "FJ3332"], "thorax", "thorax", 4200),
          ("femur", ["FJ3365"], "femur", "leg", 1800), ("tibia", ["FJ3387"], "shank", "leg", 1100),
          ("fibula", ["FJ3366"], "shank", "leg", 500), ("patella", ["FJ3381"], "patella", "leg", 240),
          ("hindfoot", ["FJ3385", "FJ3360"], "foot", "leg", 700),
          ("erectors", ["FJ1535", "FJ1527", "FJ1544"], "trunk", "muscle", 6500),
          ("gluteus", ["FJ1418"], "glute", "muscle", 1800),
          ("hamstrings", ["FJ1395", "FJ1436", "FJ1435"], "ham", "muscle", 3600),
          ("rectus", ["FJ1433"], "rectus", "muscle", 1400), ("vasti", ["FJ1442", "FJ1443", "FJ1441"], "vasti", "muscle", 3600),
          ("adductor", ["FJ1403"], "ham_add", "muscle", 1300),
          ("calf", ["FJ1397", "FJ1394"], "gastroc", "muscle", 1500), ("soleus", ["FJ1437"], "soleus", "muscle", 1200),
          ("psoas", ["FJ1431"], "psoas", "muscle", 900)]


def reduce(files, target):
    vs, fs, n = [], [], 0
    parts = [load(f) for f in files]
    total = sum(len(f) for _, f in parts)
    for v, f in parts:
        # weld duplicated vertices first, or the reducer tears the surface
        u, inv = np.unique(np.round(v, 4), axis=0, return_inverse=True)
        f = inv.reshape(-1)[f]; f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
        want = max(60, int(target * len(f) / total))
        if len(f) > want:
            u, f = fast_simplification.simplify(u.astype(np.float32), f.astype(np.int32), 1 - want / len(f))
        vs.append(u); fs.append(f + n); n += len(u)
    return np.vstack(vs), np.vstack(fs)


blob, table = b"", []
for name, files, kind, layer, target in PARTS:
    v, f = reduce(files, target)
    W = weights(v, "ham" if kind == "ham_add" else kind)
    if kind == "ham_add":                       # crosses the hip only
        W[:, S["femur"]] += W[:, S["shank"]]; W[:, S["shank"]] = 0
    two = np.argsort(-W, axis=1)[:, :2]          # each vertex follows at most two segments
    w = np.take_along_axis(W, two, 1); w = w[:, 0] / w.sum(1)
    v = v - O
    lo, size = v.min(0), np.maximum(np.ptp(v, axis=0), 1e-6)
    q = np.round((v - lo) / size * 65535).astype("<u2")
    skin = np.c_[two, np.round(w * 255)].astype(np.uint8)
    assert len(v) < 65536
    e = {"name": name, "layer": layer, "nv": len(v), "ni": int(f.size), "min": np.round(lo, 4).tolist(), "size": np.round(size, 4).tolist()}
    for key, arr in (("offV", q), ("offI", f.astype("<u2")), ("offW", skin)):
        blob += b"\0" * (-len(blob) % 2); e[key] = len(blob); blob += arr.tobytes()
    table.append(e)

json.dump({"rig": rig, "meshes": table}, open(f"{OUT}/anatomy.json", "w"), separators=(",", ":"))
open(f"{OUT}/anatomy.bin", "wb").write(blob)
print("rig", json.dumps(rig)); print("hip radius", round(r_hip, 2), "triangles", sum(m["ni"] for m in table) // 3, "bytes", len(blob))

# ---- outline of the back, used by the tests to check the camera method on a body of known shape ----
v, f = load("FJ2810")
band = np.abs(v[:, 2]) < 18                       # the arms start further out than this
keep = band & (v[:, 1] > KNEE) & (v[:, 1] < shoulder[1] + 4)
f = f[keep[f].all(1)]
used = np.unique(f); remap = -np.ones(len(v), int); remap[used] = np.arange(len(used))
v, f = v[used], remap[f]
v, f = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), max(0, 1 - 9000 / len(f)))
W = weights(v, "skin"); v = v - O
json.dump({"xy": np.round(v[:, :2], 2).tolist(), "w": np.round(W, 3).tolist(), "tri": f.tolist()}, open(f"{OUT}/skin_fixture.json", "w"), separators=(",", ":"))
print("skin fixture", len(v), len(f))
