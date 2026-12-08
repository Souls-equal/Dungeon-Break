// World Code (F8). Made with Bloxd Particle Studio.
// Bloxd Particle Studio: 59 particles.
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
  minLifeTime: 0.9, maxLifeTime: 0.9, minSize: 0.4, maxSize: 0.4,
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
P("generic_2", [212, 165, 116], [212, 165, 116], 0, {}, [
400,-140,600,360,-140,166,249,-140,-182,89,-140,-375,-89,-140,-375,-249,-140,
-182,-360,-140,166,-400,-140,600,-360,-140,1034,-249,-140,1382,-89,-140,1575,89,
-140,1575,249,-140,1382,360,-140,1034,288,-40,389,196,-40,33,43,-40,-142,-125,
-40,-82,-252,-40,195,-300,-40,600,-252,-40,1005,-125,-40,1282,43,-40,1342,196,
-40,1167,288,-40,811,200,60,600,125,60,209,-45,60,113,-180,60,383,-180,60,817,
-45,60,1087,125,60,991,50,160,383,-100,160,600,50,160,817,0,260,600,
])
P("effect_5", [255, 107, 0], [255, 107, 0], 0,
  {
    minLifeTime: 0.8, maxLifeTime: 0.8, minSize: 0.35, maxSize: 0.35,
  }, [
0,100,700,
])
P("critical_hit", [255, 255, 255], [255, 255, 255], 0,
  {
    minLifeTime: 0.5, maxLifeTime: 0.5, minSize: 0.5, maxSize: 0.5,
  }, [
0,220,900,40,156,900,143,151,900,64,106,900,88,39,900,0,75,900,-88,39,900,-64,
106,900,-143,151,900,-40,156,900,13,199,900,26,178,900,74,155,900,108,153,900,
103,128,900,76,73,900,44,57,900,-44,57,900,-76,73,900,-103,128,900,-91,154,900,
-20,188,900,
])
}