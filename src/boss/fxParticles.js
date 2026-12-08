/**
 * Boss FX particles — wrappers around MCP-generated presets
 * Uses src/particles/config.js PRESETS + service.spawn()
 */
import { spawn } from "../particles/service.js";

function p(api, pos, presetFn, opts){
  const { PRESETS } = globalThis.__PARTICLE_PRESETS || {};
  if(!PRESETS || !presetFn) {
    // Fallback to engine presetId "stomp" / "aura" if PRESETS missing — guarantees valid particle
    try {
      const [x,y,z]=pos; const r=opts?.radius??0.5, h=opts?.height??0.5;
      api.playParticleEffect({ presetId:"stomp", pos1:[x-r,y,z-r], pos2:[x+r,y+h,z+r], dir1:opts?.dir1||[-1,-1,-1], dir2:opts?.dir2||[1,1,1] });
    } catch(_){}
    return null;
  }
  let preset=null;
  try { preset = presetFn(PRESETS); } catch(e){
    try { api.log(`[BossFX] presetFn threw ${e && e.message?e.message:e}`);} catch(_){}
  }
  if(!preset || !preset.texture){
    // Fallback to direct valid particle using example from docs (bubble blue) tinted
    try {
      const [x,y,z]=pos; const r=opts?.radius??0.5, h=opts?.height??0.5;
      const fallback = opts?.fallbackPresetId || "stomp";
      // Try presetId first, then generic bubble
      try { api.playParticleEffect({ presetId: fallback, pos1:[x-r,y,z-r], pos2:[x+r,y+h,z+r], dir1:opts?.dir1||[-1,0,-1], dir2:opts?.dir2||[1,1,1] }); return true; } catch(_){}
      // Generic valid bubble fallback (from docs example) — always valid
      const y1=y; // keep exactly as example uses y+=0 logic already in spawn
      api.playParticleEffect({
        pos1:[x-r,y1,z-r], pos2:[x+r,y1+h,z+r],
        dir1:opts?.dir1||[-1,-1,-1], dir2:opts?.dir2||[1,1,1],
        texture:"bubble", minLifeTime:0.2, maxLifeTime:0.6, minEmitPower:2, maxEmitPower:2, minSize:0.25, maxSize:0.35, manualEmitCount:20, gravity:[0,-10,0],
        colorGradients:[{timeFraction:0,minColor:[60,60,150,1],maxColor:[200,200,255,1]}],
        velocityGradients:[{timeFraction:0,factor:1,factor2:1}], blendMode:1
      });
    } catch(_){}
    return null;
  }
  return spawn(api, pos, preset, opts);
}

// ── Stomp ──
export function stompChargeFX(api, bossPos){
  // At boss feet + rising column
  p(api, [bossPos[0], bossPos[1]+0.2, bossPos[2]], ps=>ps.golemStompCharge, { radius:0.9, height:1.8, dir1:[-0.6,0.6,-0.6], dir2:[0.6,2.2,0.6] });
  // Ground ring inner glow
  p(api, [bossPos[0], bossPos[1]+0.05, bossPos[2]], ps=>ps.golemStompRingInner, { radius:3.5, height:0.2, dir1:[-3,0,-3], dir2:[3,0.3,3] });
}
export function stompWarningFX(api, bossPos){
  // Outer danger ring 8 blocks at floor
  p(api, [bossPos[0], bossPos[1]+0.15, bossPos[2]], ps=>ps.golemStompRingOuter, { radius:4.0, height:0.2, dir1:[-4,0,-4], dir2:[4,0.4,4] });
}
export function stompImpactFX(api, bossPos){
  p(api, [bossPos[0], bossPos[1]+0.3, bossPos[2]], ps=>ps.golemStompImpact, { radius:1.2, height:0.9, dir1:[-1.4,0.2,-1.4], dir2:[1.4,1.8,1.4] });
  p(api, [bossPos[0], bossPos[1]+0.6, bossPos[2]], ps=>ps.golemStompShockwave, { radius:3.2, height:0.5, dir1:[-3.5,0,-3.5], dir2:[3.5,1.2,3.5] });
  // Dust puffs at cardinal points
  for(let i=0;i<4;i++){
    const ang=(i/4)*Math.PI*2, x=bossPos[0]+Math.cos(ang)*5.5, z=bossPos[2]+Math.sin(ang)*5.5;
    p(api, [x, bossPos[1]+0.4, z], ps=>ps.golemSlamDust, { radius:0.5, height:0.6 });
  }
}

// ── Slam ──
export function slamTelegraphFX(api, bossPos, dir){
  const mp = 6; // midpoints along corridor
  for(let i=0;i<mp;i++){
    const t=(i+0.5)/mp;
    const x=bossPos[0]+dir[0]* (2 + t*10);
    const z=bossPos[2]+dir[2]* (2 + t*10);
    p(api, [x, bossPos[1]+0.2, z], ps=>ps.golemSlamTelegraph, { radius:0.6, height:0.4, dir1:[-0.4,0.2,-0.4], dir2:[0.4,0.8,0.4] });
  }
  // Chevron spark at front
  p(api, [bossPos[0]+dir[0]*12, bossPos[1]+0.8, bossPos[2]+dir[2]*12], ps=>ps.golemStompRingInner, { radius:0.7, height:0.8, dir1:[-0.5,0.3,-0.5], dir2:[0.5,1.2,0.5] });
}
export function slamImpactFX(api, bossPos, dir){
  const front = [bossPos[0]+dir[0]*8, bossPos[1]+0.5, bossPos[2]+dir[2]*8];
  p(api, front, ps=>ps.golemSlamImpact, { radius:1.4, height:1.2, dir1:[-1.6,0,-1.6], dir2:[1.6,1.8,1.6] });
  p(api, [front[0], front[1], front[2]], ps=>ps.golemSlamDust, { radius:2.0, height:1.0, dir1:[-2,0,-2], dir2:[2,1.4,2] });
}
