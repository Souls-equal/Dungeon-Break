// World Code (F8). Made with Bloxd Particle Studio.
// Bloxd Particle Studio: 74 particles.
// psPlay(pos, facing) plays them. pos: where the middle of the floor
// of the studio's code block goes. facing (optional): the scene is
// turned so that what points along +Z in the studio points this way.
const psPlay = (pos, facing) => {
const [X, Y, Z] = pos
let R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
if (facing && Math.hypot(...facing) > 1e-6) {
  const far = Math.hypot(...facing)
  const ahead = facing.map((v) => v / far)
  const flat = Math.hypot(ahead[0], ahead[2])
  const side = flat > 1e-6
    ? [ahead[2] / flat, 0, -ahead[0] / flat] : [1, 0, 0]
  R = [side, [
    ahead[1] * side[2] - ahead[2] * side[1],
    ahead[2] * side[0] - ahead[0] * side[2],
    ahead[0] * side[1] - ahead[1] * side[0],
  ], ahead]
}
const W = (v) => [0, 1, 2].map((j) =>
  v[0] * R[0][j] + v[1] * R[1][j] + v[2] * R[2][j])
const B = {
  dir1: [0, 1, 0], dir2: [0, 1, 0], minEmitPower: 0, maxEmitPower: 0,
  minLifeTime: 1.6, maxLifeTime: 1.6, minSize: 0.22, maxSize: 0.22,
  manualEmitCount: 1, gravity: [0, 0, 0], blendMode: 1,
  velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
}
const G = (t, a, b, o) =>
  ({ timeFraction: t, minColor: a.concat(o), maxColor: b.concat(o) })
const P = (texture, a, b, f, o, d) => {
  const colorGradients = f
    ? [G(0, a, b, 1), G(0.8, a, b, 1), G(1, a, b, 0)]
    : [G(0, a, b, 1)]
  for (let i = 0; i < d.length; i += 3) {
    const p = W([d[i] / 100 - .5, d[i + 1] / 100, d[i + 2] / 100 - .5])
      .map((v, j) => v + [X, Y, Z][j])
    const q = { texture, colorGradients, pos1: p, pos2: p }
    const O = Object.assign({}, B, o, q)
    const m = W(O.dir1.map((v, j) => (v + O.dir2[j]) / 2))
    const s = O.dir1.map((v, j) => (O.dir2[j] - v) / 2)
    O.dir1 = m.map((v, j) => v - s[j])
    O.dir2 = m.map((v, j) => v + s[j])
    api.playParticleEffect(O)
  }
}
P("glint", [255, 77, 0], [255, 77, 0], 0, { minSize: 0.28, maxSize: 0.28 }, [
0,-85,600,0,115,600,-210,45,600,210,45,600,0,-67,600,0,-49,600,0,-30,600,0,-12,
600,0,6,600,0,24,600,0,42,600,0,60,600,0,79,600,0,97,600,-35,103,600,-70,92,600,
-105,80,600,-140,68,600,-175,57,600,35,103,600,70,92,600,105,80,600,140,68,600,
175,57,600,
])
P("bubble", [255, 170, 0], [255, 170, 0], 0,
  {
    minLifeTime: 1.4, maxLifeTime: 1.4,
  }, [
-58,122,800,58,122,800,131,110,800,213,77,800,243,48,800,243,2,800,213,-27,800,
131,-60,800,58,-72,800,-58,-72,800,-131,-60,800,-213,-27,800,-243,2,800,-243,48,
800,-213,77,800,-131,110,800,-20,125,800,20,125,800,162,101,800,190,90,800,249,
33,800,249,17,800,190,-40,800,162,-51,800,20,-75,800,-20,-75,800,-162,-51,800,
-190,-40,800,-249,17,800,-249,33,800,-190,90,800,-162,101,800,
])
P("glint", [255, 136, 0], [255, 136, 0], 0,
  {
    minLifeTime: 1.5, maxLifeTime: 1.5,
  }, [
0,-85,300,0,115,300,-154,45,300,154,45,300,0,-63,300,0,-41,300,0,-18,300,0,4,
300,0,26,300,0,48,300,0,71,300,0,93,300,-39,98,300,-77,80,300,-116,63,300,39,98,
300,77,80,300,116,63,300,
])
}