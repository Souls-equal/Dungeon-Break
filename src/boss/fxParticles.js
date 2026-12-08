/**
 * Boss FX particles — wrappers around MCP-generated presets
 * Uses src/particles/config.js PRESETS + service.spawn()
 */
import { spawn } from "../particles/service.js";

function p(api, pos, presetFn, opts){
  const { PRESETS } = globalThis.__PARTICLE_PRESETS || {};
  if(!PRESETS || !presetFn) return null;
  const preset = presetFn(PRESETS);
  if(!preset) return null;
  // opts: radius,height,dir1,dir2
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
