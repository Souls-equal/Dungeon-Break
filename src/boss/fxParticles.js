/**
 * Boss FX particles — wrappers around MCP-generated presets
 * Uses src/particles/config.js PRESETS + service.spawn()
 */
import { spawn } from "../particles/service.js";

function p(api, pos, presetFn, opts){
  const { PRESETS } = globalThis.__PARTICLE_PRESETS || {};
  function fallbackColors(fn){
    try{
      const s = fn ? fn.toString() : "";
      if(/golem/i.test(s)){
        if(/slam/i.test(s)) return { min:[255,110,0,1], max:[255,170,40,1] };
        if(/stomp/i.test(s)) return { min:[200,0,0,1], max:[255,50,50,1] };
        return { min:[220,0,0,1], max:[255,130,0,1] };
      }
      if(/void/i.test(s)) return { min:[76,29,149,1], max:[167,139,250,1] };
      if(/ice/i.test(s)) return { min:[60,180,255,1], max:[200,230,255,1] };
    }catch(_){}
    return { min:[60,60,150,1], max:[200,200,255,1] };
  }
  if(!PRESETS || !presetFn) {
    try {
      const [x,y,z]=pos; const r=opts?.radius??0.5, h=opts?.height??0.5;
      const fc = fallbackColors(presetFn);
      try { api.playParticleEffect({ presetId:"stomp", pos1:[x-r,y,z-r], pos2:[x+r,y+h,z+r], dir1:opts?.dir1||[-1,-1,-1], dir2:opts?.dir2||[1,1,1] }); } catch(_){}
      api.playParticleEffect({
        pos1:[x-r,y,z-r], pos2:[x+r,y+h,z+r],
        dir1:opts?.dir1||[-1,-1,-1], dir2:opts?.dir2||[1,1,1],
        texture:"bubble", minLifeTime:0.3, maxLifeTime:0.7, minEmitPower:1.5, maxEmitPower:2.5, minSize:0.28, maxSize:0.42, manualEmitCount:24, gravity:[0,-0.8,0],
        colorGradients:[{timeFraction:0,minColor:fc.min,maxColor:fc.max}],
        velocityGradients:[{timeFraction:0,factor:1,factor2:1}], blendMode:1
      });
    } catch(_){}
    return null;
  }
  let preset=null;
  try { preset = presetFn(PRESETS); } catch(e){
    
  }
  if(!preset || !preset.texture){
    try {
      const [x,y,z]=pos; const r=opts?.radius??0.5, h=opts?.height??0.5;
      const fallback = opts?.fallbackPresetId || "stomp";
      try { api.playParticleEffect({ presetId: fallback, pos1:[x-r,y,z-r], pos2:[x+r,y+h,z+r], dir1:opts?.dir1||[-1,0,-1], dir2:opts?.dir2||[1,1,1] }); } catch(_){}
      const fc = fallbackColors(presetFn);
      const y1=y;
      api.playParticleEffect({
        pos1:[x-r,y1,z-r], pos2:[x+r,y1+h,z+r],
        dir1:opts?.dir1||[-1,-1,-1], dir2:opts?.dir2||[1,1,1],
        texture:"bubble", minLifeTime:0.3, maxLifeTime:0.7, minEmitPower:1.5, maxEmitPower:2.5, minSize:0.28, maxSize:0.42, manualEmitCount:24, gravity:[0,-0.8,0],
        colorGradients:[{timeFraction:0,minColor:fc.min,maxColor:fc.max}],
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
  const mp = 6;
  for(let i=0;i<mp;i++){
    const t=(i+0.5)/mp;
    const x=bossPos[0]+dir[0]* (2 + t*10);
    const z=bossPos[2]+dir[2]* (2 + t*10);
    p(api, [x, bossPos[1]+0.2, z], ps=>ps.golemSlamTelegraph, { radius:0.6, height:0.4, dir1:[-0.4,0.2,-0.4], dir2:[0.4,0.8,0.4] });
  }
  p(api, [bossPos[0]+dir[0]*12, bossPos[1]+0.8, bossPos[2]+dir[2]*12], ps=>ps.golemStompRingInner, { radius:0.7, height:0.8, dir1:[-0.5,0.3,-0.5], dir2:[0.5,1.2,0.5] });
}
export function slamImpactFX(api, bossPos, dir){
  const front = [bossPos[0]+dir[0]*8, bossPos[1]+0.5, bossPos[2]+dir[2]*8];
  p(api, front, ps=>ps.golemSlamImpact, { radius:1.4, height:1.2, dir1:[-1.6,0,-1.6], dir2:[1.6,1.8,1.6] });
  p(api, [front[0], front[1], front[2]], ps=>ps.golemSlamDust, { radius:2.0, height:1.0, dir1:[-2,0,-2], dir2:[2,1.4,2] });
}

// ── Ice — Eclat Glacial — MCP ice palette ──
function iceFallback(api, pos, colorRgb, opts={}){
  try{
    const [x,y,z]=pos; const r=opts.radius??1, h=opts.height??0.6;
    api.playParticleEffect({
      pos1:[x-r,y,z-r], pos2:[x+r,y+h,z+r],
      dir1:opts.dir1||[-0.8,-0.2,-0.8], dir2:opts.dir2||[0.8,1.2,0.8],
      texture:"bubble", minLifeTime:0.4, maxLifeTime:0.9, minEmitPower:1, maxEmitPower:2.5, minSize:0.22, maxSize:0.38, manualEmitCount:22, gravity:[0,-1,0],
      colorGradients:[{timeFraction:0,minColor:[colorRgb[0],colorRgb[1],colorRgb[2],1],maxColor:[200,230,255,1]}], velocityGradients:[{timeFraction:0,factor:1,factor2:1}], blendMode:1
    });
  }catch(_){}
}
export function iceDashTelegraphFX(api, bossPos, targetPos){
  const mid=[(bossPos[0]+targetPos[0])/2,bossPos[1]+0.2,(bossPos[2]+targetPos[2])/2];
  const dist=Math.hypot(targetPos[0]-bossPos[0], targetPos[2]-bossPos[2]);
  p(api, mid, ps=>ps.golemSlamTelegraph, { radius:Math.min(1.2, dist*0.18), height:0.3, dir1:[-1,0,-1], dir2:[1,0.6,1] });
  iceFallback(api, [bossPos[0],bossPos[1]+0.5,bossPos[2]], [60,180,255], {radius:1.2,height:1.2});
  iceFallback(api, mid, [90,200,255], {radius:1.0,height:0.4});
}
export function iceDashImpactFX(api, pos){
  p(api, [pos[0],pos[1]+0.4,pos[2]], ps=>ps.golemSlamImpact, { radius:1.6,height:0.8, dir1:[-1.6,0.2,-1.6], dir2:[1.6,1.4,1.6] });
  iceFallback(api, pos, [30,160,255], {radius:2.2,height:0.7});
  for(let i=0;i<6;i++){ const ang=i/6*Math.PI*2; iceFallback(api, [pos[0]+Math.cos(ang)*1.8,pos[1]+0.2,pos[2]+Math.sin(ang)*1.8], [120,210,255], {radius:0.5,height:0.6}); }
}
export function iceDashTrailFX(api, pos){
  iceFallback(api, [pos[0],pos[1]+0.3,pos[2]], [80,190,255], {radius:0.7,height:0.4});
}
export function iceballChargeFX(api, bossPos){
  p(api, [bossPos[0],bossPos[1]+1.2,bossPos[2]], ps=>ps.golemStompCharge, { radius:0.7,height:1.0, dir1:[-0.5,0.4,-0.5], dir2:[0.5,1.6,0.5] });
  iceFallback(api, [bossPos[0],bossPos[1]+1.0,bossPos[2]], [100,210,255], {radius:0.9,height:1.4});
}
export function iceballTelegraphFX(api, targetPos){
  iceFallback(api, [targetPos[0],targetPos[1]+0.2,targetPos[2]], [90,200,255], {radius:1.1,height:0.3});
  p(api, [targetPos[0],targetPos[1]+0.15,targetPos[2]], ps=>ps.golemStompRingOuter, { radius:2.2,height:0.15, dir1:[-2.2,0,-2.2], dir2:[2.2,0.3,2.2] });
}
export function iceballImpactFX(api, pos){
  p(api, [pos[0],pos[1]+0.5,pos[2]], ps=>ps.golemStompImpact, { radius:1.4,height:1.0, dir1:[-1.5,0.2,-1.5], dir2:[1.5,1.8,1.5] });
  iceFallback(api, pos, [180,230,255], {radius:2.5,height:1.0});
  for(let i=0;i<8;i++){ const ang=i/8*Math.PI*2; p(api, [pos[0]+Math.cos(ang)*1.2,pos[1]+0.3,pos[2]+Math.sin(ang)*1.2], ps=>ps.golemSlamDust, {radius:0.4,height:0.5}); }
}
export function iceSmashTelegraphFX(api, bossPos){
  p(api, [bossPos[0],bossPos[1]+0.1,bossPos[2]], ps=>ps.golemStompRingInner, { radius:2.5,height:0.15, dir1:[-2.5,0,-2.5], dir2:[2.5,0.3,2.5] });
  iceFallback(api, bossPos, [70,180,255], {radius:2.0,height:0.25});
}
export function iceSmashImpactFX(api, bossPos){
  p(api, [bossPos[0],bossPos[1]+0.3,bossPos[2]], ps=>ps.golemStompImpact, { radius:1.6,height:0.9, dir1:[-1.8,0.2,-1.8], dir2:[1.8,1.6,1.8] });
  iceFallback(api, bossPos, [20,140,255], {radius:3.5,height:0.6});
  p(api, [bossPos[0],bossPos[1]+0.6,bossPos[2]], ps=>ps.golemStompShockwave, { radius:3.8,height:0.5, dir1:[-3.8,0,-3.8], dir2:[3.8,1.0,3.8] });
}

// ── Void Titan — palette #7C3AED / #A78BFA / #4C1D95 ──
function voidFallback(api, pos, colorRgb, opts={}){
  try{
    const [x,y,z]=pos; const r=opts.radius??1, h=opts.height??0.6;
    api.playParticleEffect({
      pos1:[x-r,y,z-r], pos2:[x+r,y+h,z+r],
      dir1:opts.dir1||[-0.7,-0.2,-0.7], dir2:opts.dir2||[0.7,1.4,0.7],
      texture:"bubble", minLifeTime:0.45, maxLifeTime:0.95, minEmitPower:1, maxEmitPower:2.6, minSize:0.24, maxSize:0.42, manualEmitCount:24, gravity:[0,-0.8,0],
      colorGradients:[{timeFraction:0,minColor:[colorRgb[0],colorRgb[1],colorRgb[2],1],maxColor:[220,190,255,1]}], velocityGradients:[{timeFraction:0,factor:1,factor2:1}], blendMode:1
    });
  }catch(_){}
}
export function voidRiftTelegraphFX(api, riftPos){
  // purple ring + rising column at rift
  p(api, [riftPos[0],riftPos[1]+0.12,riftPos[2]], ps=>ps.golemStompRingOuter, { radius:3.0, height:0.18, dir1:[-3,0,-3], dir2:[3,0.35,3] });
  voidFallback(api, [riftPos[0],riftPos[1]+0.2,riftPos[2]], [124,58,237], {radius:2.8,height:0.35});
  voidFallback(api, [riftPos[0],riftPos[1]+0.6,riftPos[2]], [167,139,250], {radius:1.0,height:1.4});
}
export function voidRiftImpactFX(api, riftPos){
  p(api, [riftPos[0],riftPos[1]+0.3,riftPos[2]], ps=>ps.golemStompImpact, { radius:1.5,height:0.9, dir1:[-1.6,0.2,-1.6], dir2:[1.6,1.6,1.6] });
  voidFallback(api, riftPos, [76,29,149], {radius:3.2,height:0.7});
  p(api, [riftPos[0],riftPos[1]+0.5,riftPos[2]], ps=>ps.golemStompShockwave, { radius:3.6,height:0.5, dir1:[-3.6,0,-3.6], dir2:[3.6,1.0,3.6] });
  for(let i=0;i<6;i++){ const ang=i/6*Math.PI*2; voidFallback(api, [riftPos[0]+Math.cos(ang)*2.2,riftPos[1]+0.3,riftPos[2]+Math.sin(ang)*2.2], [167,139,250], {radius:0.55,height:0.6}); }
}
export function voidPullTelegraphFX(api, center){
  p(api, [center[0],center[1]+0.10,center[2]], ps=>ps.golemStompRingInner, { radius:2.8,height:0.15, dir1:[-2.8,0,-2.8], dir2:[2.8,0.35,2.8] });
  voidFallback(api, [center[0],center[1]+0.2,center[2]], [124,58,237], {radius:2.6,height:0.35});
}
export function voidPullVortexFX(api, center){
  // swirling vortex column 3 blocks high at center
  voidFallback(api, [center[0],center[1]+0.4,center[2]], [124,58,237], {radius:1.4,height:2.2, dir1:[-0.8,1.2,-0.8], dir2:[0.8,3.0,0.8]});
  voidFallback(api, [center[0],center[1]+0.2,center[2]], [167,139,250], {radius:2.2,height:0.4});
  p(api, [center[0],center[1]+0.6,center[2]], ps=>ps.golemStompCharge, { radius:1.1,height:1.6, dir1:[-0.7,0.6,-0.7], dir2:[0.7,2.0,0.7] });
}
export function voidPullImpactFX(api, center){
  p(api, [center[0],center[1]+0.3,center[2]], ps=>ps.golemStompImpact, { radius:1.4,height:0.9, dir1:[-1.5,0.2,-1.5], dir2:[1.5,1.6,1.5] });
  voidFallback(api, center, [76,29,149], {radius:3.0,height:0.6});
  p(api, [center[0],center[1]+0.5,center[2]], ps=>ps.golemStompShockwave, { radius:3.4,height:0.5, dir1:[-3.4,0,-3.4], dir2:[3.4,1.0,3.4] });
}
export function voidMeteorTelegraphFX(api, meteorPos){
  p(api, [meteorPos[0],meteorPos[1]+0.14,meteorPos[2]], ps=>ps.golemStompRingOuter, { radius:2.4,height:0.15, dir1:[-2.4,0,-2.4], dir2:[2.4,0.35,2.4] });
  voidFallback(api, [meteorPos[0],meteorPos[1]+0.2,meteorPos[2]], [76,29,149], {radius:2.2,height:0.3});
  // shadow falling marker above
  voidFallback(api, [meteorPos[0],meteorPos[1]+1.2,meteorPos[2]], [167,139,250], {radius:0.9,height:1.2, dir1:[-0.4,0.4,-0.4], dir2:[0.4,1.6,0.4]});
}
export function voidMeteorImpactFX(api, meteorPos){
  p(api, [meteorPos[0],meteorPos[1]+0.4,meteorPos[2]], ps=>ps.golemStompImpact, { radius:1.6,height:1.0, dir1:[-1.6,0.2,-1.6], dir2:[1.6,1.8,1.6] });
  voidFallback(api, meteorPos, [76,29,149], {radius:3.0,height:0.8});
  voidFallback(api, [meteorPos[0],meteorPos[1]+0.6,meteorPos[2]], [124,58,237], {radius:1.2,height:1.4});
  for(let i=0;i<8;i++){ const ang=i/8*Math.PI*2; p(api, [meteorPos[0]+Math.cos(ang)*1.4,meteorPos[1]+0.3,meteorPos[2]+Math.sin(ang)*1.4], ps=>ps.golemSlamDust, {radius:0.45,height:0.55}); }
}
