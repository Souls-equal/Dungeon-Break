// Bloxd Mesh Studio: 47 parts.
// Click the block: the model appears in front of it and stays there.
// (A model that moves needs the World Code: press F8 in the world.)
const msFace = api.getPlayerFacingInfo(myId).dir
const msClear = 4
const MS_POS = [thisPos[0] + msFace[0] * msClear, thisPos[1], thisPos[2] + msFace[2] * msClear]

// The little bit of maths the model needs. Every part of the model has a
// list of keyframes: [time, x, y, z, rx, ry, rz, sx, sy, sz, how it gets there].
const msEase = (f, e) => {
  if (f <= 0) return 0;
  if (f >= 1) return 1;
  if (e === 1) return f;
  if (e === 2) return f * f;
  if (e === 3) return 1 - (1 - f) * (1 - f);
  if (e === 4) return 0;
  return f < 0.5 ? 2 * f * f : 1 - 2 * (1 - f) * (1 - f);
};
const msLerp = (a, b, u) => a + (b - a) * u;
const msLerp3 = (a, b, u) => [msLerp(a[0], b[0], u), msLerp(a[1], b[1], u), msLerp(a[2], b[2], u)];
const msAngleStep = (a, b) => ((b - a + 540) % 360) - 180;
const msLerpRot = (a, b, u) => [
  a[0] + msAngleStep(a[0], b[0]) * u,
  a[1] + msAngleStep(a[1], b[1]) * u,
  a[2] + msAngleStep(a[2], b[2]) * u,
];
// Where a part is at a moment.
const msPose = (k, t) => {
  if (t <= k[0][0]) return k[0];
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i][0]) {
      const a = k[i - 1], b = k[i];
      const u = (b[0] - a[0]) > 0 ? (t - a[0]) / (b[0] - a[0]) : 1;
      const e = msEase(u, b[10]);
      const p = msLerp3([a[1], a[2], a[3]], [b[1], b[2], b[3]], e);
      const r = msLerpRot([a[4], a[5], a[6]], [b[4], b[5], b[6]], e);
      const s = msLerp3([a[7], a[8], a[9]], [b[7], b[8], b[9]], e);
      return [t, p[0], p[1], p[2], r[0], r[1], r[2], s[0], s[1], s[2]];
    }
  }
  return k[k.length - 1];
};
// Angles in degrees, as a turn.
const msQ = (r) => {
  const h = Math.PI / 360;
  const c1 = Math.cos(r[0] * h), s1 = Math.sin(r[0] * h);
  const c2 = Math.cos(r[1] * h), s2 = Math.sin(r[1] * h);
  const c3 = Math.cos(r[2] * h), s3 = Math.sin(r[2] * h);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
};
const msQM = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const msQR = (q, v) => {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
};
// A turn, as intrinsic YXZ Euler angles in RADIANS for Bloxd.io.
// Pass negated values (-rx, -ry, -rz) to api.setEntityRotation().
const msE = (q) => {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const m11 = 1 - 2 * (y * y + z * z), m13 = 2 * (x * z + y * w);
  const m21 = 2 * (x * y + z * w), m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - x * w);
  const m31 = 2 * (x * z - y * w), m33 = 1 - 2 * (x * x + y * y);
  const rx = Math.asin(Math.max(-1, Math.min(1, -m23)));
  if (Math.abs(m23) < 0.9999999) {
    return [rx, Math.atan2(m13, m33), Math.atan2(m21, m22)];
  }
  return [rx, Math.atan2(-m31, m11), 0];
};
// The size of a mesh, in the way its kind of mesh wants it.
const msSize = (type, s) => {
  if (type === "Box") return { width: s[0], height: s[1], depth: s[2] };
  if (type === "BloxdBlock") return { size: [s[0], s[1], s[2]] };
  return { size: s[0] };
};
const msSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);


// The nodes of the model: a group and the parts in it.
const MS_NODES = [
  { p: -1, k: [[0, 0, 0.06, 2.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 2.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 2.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.06, 3.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 3.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 3.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.12, 3.5, 0, 45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.12, 3.5, 0, -45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.06, 4.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 4.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 4.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.06, 5.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 5.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 5.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.06, 6.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 6.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 6.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.12, 6.5, 0, 45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.12, 6.5, 0, -45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.06, 7.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 7.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 7.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.06, 8.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 8.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 8.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.06, 9.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 9.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 9.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.12, 9.5, 0, 45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.12, 9.5, 0, -45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.06, 10.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 10.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 10.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.06, 11.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 11.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 11.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.06, 12.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 12.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 12.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.12, 12.5, 0, 45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.12, 12.5, 0, -45, 0, 1.1, 0.08, 1.1, 0]] },
  { p: -1, k: [[0, 0, 0.06, 13.5, 0, 0, 0, 4, 0.1, 0.9, 0]] },
  { p: -1, k: [[0, -1.95, 0.09, 13.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 1.95, 0.09, 13.5, 0, 0, 0, 0.1, 0.14, 0.9, 0]] },
  { p: -1, k: [[0, 0, 0.15, 14.2, 0, 0, 0, 4.4, 0.16, 0.35, 0]] },
  { p: -1, k: [[0, -1.1, 0.15, 14.2, 0, 0, 0, 0.7, 0.16, 0.35, 0]] },
  { p: -1, k: [[0, 1.1, 0.15, 14.2, 0, 0, 0, 0.7, 0.16, 0.35, 0]] },
];
// The meshes of the model: which node each one belongs to.
const MS_MESHES = [
  { n: 0, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 35, 20], emissiveColor: [90, 10, 0] } },
  { n: 1, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 2, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 3, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 120, 0], emissiveColor: [90, 10, 0] } },
  { n: 4, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 5, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 6, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 7, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 8, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 35, 20], emissiveColor: [90, 10, 0] } },
  { n: 9, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 10, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 11, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 120, 0], emissiveColor: [90, 10, 0] } },
  { n: 12, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 13, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 14, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 35, 20], emissiveColor: [90, 10, 0] } },
  { n: 15, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 16, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 17, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 18, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 19, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 120, 0], emissiveColor: [90, 10, 0] } },
  { n: 20, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 21, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 22, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 35, 20], emissiveColor: [90, 10, 0] } },
  { n: 23, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 24, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 25, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 120, 0], emissiveColor: [90, 10, 0] } },
  { n: 26, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 27, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 28, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 29, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 30, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 35, 20], emissiveColor: [90, 10, 0] } },
  { n: 31, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 32, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 33, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 120, 0], emissiveColor: [90, 10, 0] } },
  { n: 34, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 35, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 36, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 35, 20], emissiveColor: [90, 10, 0] } },
  { n: 37, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 38, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 39, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 40, t: "Box", o: { width: 1.1, height: 0.08, depth: 1.1, diffuseColor: [255, 255, 255], emissiveColor: [120, 80, 0] } },
  { n: 41, t: "Box", o: { width: 4, height: 0.1, depth: 0.9, diffuseColor: [255, 120, 0], emissiveColor: [90, 10, 0] } },
  { n: 42, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 43, t: "Box", o: { width: 0.1, height: 0.14, depth: 0.9, diffuseColor: [255, 200, 0], emissiveColor: [70, 40, 0] } },
  { n: 44, t: "Box", o: { width: 4.4, height: 0.16, depth: 0.35, diffuseColor: [255, 20, 20], emissiveColor: [140, 0, 0] } },
  { n: 45, t: "Box", o: { width: 0.7, height: 0.16, depth: 0.35, diffuseColor: [255, 255, 0], emissiveColor: [100, 100, 0] } },
  { n: 46, t: "Box", o: { width: 0.7, height: 0.16, depth: 0.35, diffuseColor: [255, 255, 0], emissiveColor: [100, 100, 0] } },
];
const msWorld = MS_NODES.map(() => ({ pos: [0, 0, 0], quat: [0, 0, 0, 1], size: [1, 1, 1] }));
for (let i = 0; i < MS_NODES.length; i++) {
  const node = MS_NODES[i];
  const pose = msPose(node.k, 0);
  const par = node.p >= 0 ? msWorld[node.p] : null;
  const q = msQ([pose[4], pose[5], pose[6]]);
  if (!par) {
    msWorld[i].pos = [pose[1], pose[2], pose[3]];
    msWorld[i].quat = q;
    msWorld[i].size = [pose[7], pose[8], pose[9]];
  } else {
    const s = par.size;
    const t = msQR(par.quat, [pose[1] * s[0], pose[2] * s[1], pose[3] * s[2]]);
    msWorld[i].pos = [par.pos[0] + t[0], par.pos[1] + t[1], par.pos[2] + t[2]];
    msWorld[i].quat = msQM(par.quat, q);
    msWorld[i].size = [par.size[0] * pose[7], par.size[1] * pose[8], par.size[2] * pose[9]];
  }
}
for (const m of MS_MESHES) {
  m.e = api.attemptCreateMeshEntity(m.t, m.o);
  if (m.e === null) continue;
  const w = msWorld[m.n];
  const yOff = m.t === "Box" ? w.size[1] / 2 : 0;
  api.setPosition(m.e, MS_POS[0] + w.pos[0], MS_POS[1] + w.pos[1] - yOff, MS_POS[2] + w.pos[2]);
  const rot = msE(w.quat);
  api.setEntityRotation(m.e, -rot[0], -rot[1], -rot[2]);
  const s = msSize(m.t, w.size);
  if (!msSame(s, m.last)) {
    api.updateMeshEntity(m.e, m.t, Object.assign({}, m.o, s));
    m.last = s;
  }
}