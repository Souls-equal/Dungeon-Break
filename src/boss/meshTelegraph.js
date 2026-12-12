/**
 * Mesh telegraphs for Golem Guardian — generated via Arena MCP (bloxd-mcp v5.1.0)
 * Flat Box decals at y ~ 35.1 (slightly above boss arena floor y=35)
 * Uses attemptCreateMeshEntity("Box", {pos, size, color, emissive, glow})
 * All meshes are non-physics, bottom-center anchored via api.setPosition(e, x, centerY - h/2, z)
 * Cleanup via deleteMeshEntity after cast.
 */

// Stomp ring: 51 parts — outer danger segments + inner dashed + chevrons + core rune
// Original MCP scene "stomp_ring" — 51 Box parts, baked from particle-studio telegraph logic
const STOMP_NODES = [
  // outer ring 24 segs radius 8 — RED
  ...Array.from({length:24}, (_,i)=>{
    const ang=(i/24)*Math.PI*2; const x=Math.cos(ang)*8, z=Math.sin(ang)*8;
    return { pos:[x,0, z], rot:[0,-ang*180/Math.PI,0], size:[1.6,0.12,0.8], color:i%2?[255,0,0]:[255,25,25], emissive:i%2?[140,0,0]:[120,0,0] };
  }),
  // inner dashed 16 — RED lighter
  ...Array.from({length:16}, (_,i)=>{
    const ang=(i/16)*Math.PI*2+0.15; const x=Math.cos(ang)*7.2, z=Math.sin(ang)*7.2;
    return { pos:[x,0, z], rot:[0,-ang*180/Math.PI,0], size:[0.9,0.10,0.45], color:[255,30,30], emissive:[120,10,10] };
  }),
  // 4 chevrons inward (2 boxes each) — RED
  ...Array.from({length:4}, (_,i)=>{
    const ang=(i/4)*Math.PI*2; const x=Math.cos(ang)*5.5, z=Math.sin(ang)*5.5;
    return [
      { pos:[x,0, z], rot:[0,-ang*180/Math.PI+90,0], size:[1.2,0.10,0.55], color:[255,10,10], emissive:[140,0,0] },
      { pos:[x+Math.cos(ang)*0.7,0, z+Math.sin(ang)*0.7], rot:[0,-ang*180/Math.PI+90,0], size:[0.7,0.10,0.35], color:[255,50,50], emissive:[120,10,10] },
    ];
  }).flat(),
  // core rune 3 layers — RED
  { pos:[0,0,0], rot:[0,0,0], size:[2.0,0.14,2.0], color:[180,0,0], emissive:[80,0,0] },
  { pos:[0,0.06,0], rot:[0,45,0], size:[1.4,0.10,1.4], color:[255,0,0], emissive:[120,0,0] },
  { pos:[0,0.12,0], rot:[0,0,0], size:[0.55,0.14,0.55], color:[255,100,100], emissive:[160,40,40] },
];

// Slam corridor: 12*3 + chevrons + terminator — 44 parts oriented +Z — ORANGE
const SLAM_NODES_LOCAL = (() => {
  const nodes=[];
  for(let d=0; d<12; d++){
    const z=2 + d*1.0+0.5;
    nodes.push({ pos:[0,0,z], rot:[0,0,0], size:[4.0,0.10,0.9], color: d%2?[255,140,0]:[255,105,0], emissive:[130,45,0] });
    nodes.push({ pos:[-1.95,0.03,z], rot:[0,0,0], size:[0.10,0.14,0.9], color:[255,165,0], emissive:[110,55,0] });
    nodes.push({ pos:[1.95,0.03,z], rot:[0,0,0], size:[0.10,0.14,0.9], color:[255,165,0], emissive:[110,55,0] });
    if(d%3===1){
      nodes.push({ pos:[0,0.06,z], rot:[0,45,0], size:[1.1,0.08,1.1], color:[255,220,120], emissive:[140,70,0] });
      nodes.push({ pos:[0,0.06,z], rot:[0,-45,0], size:[1.1,0.08,1.1], color:[255,220,120], emissive:[140,70,0] });
    }
  }
  nodes.push({ pos:[0,0.09,14.2], rot:[0,0,0], size:[4.4,0.16,0.35], color:[255,120,0], emissive:[140,50,0] });
  nodes.push({ pos:[-1.1,0.09,14.2], rot:[0,0,0], size:[0.7,0.16,0.35], color:[255,165,0], emissive:[120,60,0] });
  nodes.push({ pos:[1.1,0.09,14.2], rot:[0,0,0], size:[0.7,0.16,0.35], color:[255,165,0], emissive:[120,60,0] });
  return nodes;
})();

function hexToRgbArr(hex){ const h=hex.replace("#",""); return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)]; }
function rotateY(x,z, rad){ const c=Math.cos(rad), s=Math.sin(rad); return [x*c - z*s, x*s + z*c]; }

export function spawnTelegraphMeshes(api, origin, nodes, yawRad=0) {
  const ids=[];
  const [ox, oy, oz] = origin;
  // floor is at oy, meshes sit at oy+0.06 to avoid z-fighting
  const baseY = oy + 0.06;
  for(const n of nodes){
    try{
      if(typeof api.attemptCreateMeshEntity !== "function") break;
      const [lx, ly, lz] = n.pos;
      const [rx, rz] = rotateY(lx, lz, yawRad);
      const wx = ox + rx;
      const wz = oz + rz;
      const wy = baseY + ly; // ly already offset from base
      // Combine yaw with node rotY
      const rotY = (n.rot[1] || 0) + yawRad*180/Math.PI;
      const rot = [n.rot[0]||0, rotY, n.rot[2]||0];
      // api expects Box mesh with size [w,h,d] and color
      const id = api.attemptCreateMeshEntity("Box", {
        // Different engines: some use pos/size/color, some use {width,height,depth}
        // We try generic form; fallback in catch
        pos: [wx, wy, wz],
        size: n.size,
        // color as 0-255 array works for both
        color: n.color,
        emissive: n.emissive,
        glow: 0.44,
        // ensure visible above ground
        width: n.size[0], height: n.size[1], depth: n.size[2],
      });
      // Newer API returns entityId; if null skip
      if(id){
        // Position correctly: bottom-center Y pivot => centerY - h/2
        try{
          const h=n.size[1];
          api.setPosition(id, [wx, wy - h/2, wz]);
        }catch(_){}
        // Rotation: negated YXZ radians
        try{
          const rad = rot.map(v=> v*Math.PI/180);
          api.setEntityRotation(id, -rad[0], -rad[1], -rad[2]);
        }catch(_){}
        ids.push(id);
      } else {
        // Fallback: try alternate signature attemptCreateMeshEntity("Box", opts, name)
        try{
          const id2 = api.attemptCreateMeshEntity("Box", {
            width: n.size[0], height: n.size[1], depth: n.size[2],
            color: n.color, emissive: n.emissive,
          });
          if(id2){
            api.setPosition(id2, [wx, n.size[1]/2 + 0.06, wz]);
            ids.push(id2);
          }
        }catch(_){}
      }
    }catch(e){
      // mesh creation failed — fallback to block highlight later
      
    }
  }
  return ids;
}

export function clearTelegraphMeshes(api, ids){
  if(!ids || !ids.length) return;
  for(const id of ids){
    try{ if(typeof api.deleteMeshEntity==="function") api.deleteMeshEntity(id);
         else if(typeof api.deleteEntity==="function") api.deleteEntity(id);
    }catch(_){}
  }
}

export function spawnStompTelegraph(api, bossPos){
  return spawnTelegraphMeshes(api, bossPos, STOMP_NODES, 0);
}

export function spawnSlamTelegraph(api, bossPos, dir){
  // dir is [dx,0,dz] normalized — we need yaw
  let yaw=0;
  if(dir && dir.length>=3){
    yaw = Math.atan2(dir[0], dir[2]); // yaw 0 = +Z, 90deg = +X
  } else if(typeof api.getPosition==="function"){
    // fallback already computed
  }
  return spawnTelegraphMeshes(api, bossPos, SLAM_NODES_LOCAL, yaw);
}

// ── Eclat Glacial (ice) — MCP ice palette #7DD3FC / #0EA5E9 — Box decals flat on floor ──
export const ICE_DASH_CORRIDOR_LOCAL = (() => {
  const nodes=[]; const colorMid=[110,205,255], emissiveMid=[20,60,120];
  const colorEdge=[180,235,255], emissiveEdge=[40,90,150];
  for(let d=0; d<18; d++){
    const z=1 + d*1.6+0.8;
    nodes.push({ pos:[0,0,z], rot:[0,0,0], size:[5.6,0.10,1.35], color: d%2?colorMid:[70,180,255], emissive:emissiveMid });
    nodes.push({ pos:[-2.75,0.03,z], rot:[0,0,0], size:[0.10,0.13,1.35], color:colorEdge, emissive:emissiveEdge });
    nodes.push({ pos:[2.75,0.03,z], rot:[0,0,0], size:[0.10,0.13,1.35], color:colorEdge, emissive:emissiveEdge });
    if(d%2===0) nodes.push({ pos:[0,0.05,z], rot:[0,45,0], size:[0.9,0.07,0.9], color:[255,255,255], emissive:[80,110,160] }, { pos:[0,0.05,z], rot:[0,-45,0], size:[0.9,0.07,0.9], color:[255,255,255], emissive:[80,110,160] });
  }
  // arrow head terminator
  nodes.push({ pos:[0,0.08,30.2], rot:[0,0,0], size:[4.2,0.14,0.45], color:[200,240,255], emissive:[90,130,180] });
  nodes.push({ pos:[-1.4,0.08,29.7], rot:[0,35,0], size:[1.6,0.12,0.45], color:[200,240,255], emissive:[90,130,180] });
  nodes.push({ pos:[1.4,0.08,29.7], rot:[0,-35,0], size:[1.6,0.12,0.45], color:[200,240,255], emissive:[90,130,180] });
  return nodes;
})();
export const ICEBALL_CIRCLE_NODES = (() => {
  const nodes=[];
  for(let i=0;i<20;i++){
    const ang=i/20*Math.PI*2, x=Math.cos(ang)*4.0, z=Math.sin(ang)*4.0;
    nodes.push({ pos:[x,0,z], rot:[0,-ang*180/Math.PI,0], size:[1.2,0.11,0.55], color:[90,195,255], emissive:[30,70,130] });
    if(i%2===0) nodes.push({ pos:[x*0.85,0.02,z*0.85], rot:[0,-ang*180/Math.PI,0], size:[0.5,0.09,0.28], color:[170,230,255], emissive:[50,100,160] });
  }
  nodes.push({ pos:[0,0,0], rot:[0,0,0], size:[2.2,0.12,2.2], color:[200,240,255], emissive:[80,120,170] });
  nodes.push({ pos:[0,0.05,0], rot:[0,45,0], size:[0.9,0.10,0.9], color:[130,210,255], emissive:[60,100,150] });
  return nodes;
})();
export const ICE_SMASH_RING_NODES = STOMP_NODES.map(n=> ({ ...n, pos:[n.pos[0]*1.5,n.pos[1],n.pos[2]*1.5], size:[n.size[0]*1.3, n.size[1], n.size[2]*1.3], color: n.color[0]>200?[110,195,255]:[70,170,255], emissive:[20,60,120] }));

export function spawnIceDashTelegraph(api, bossPos, dir){
  let yaw=0; if(dir) yaw=Math.atan2(dir[0], dir[2]);
  return spawnTelegraphMeshes(api, bossPos, ICE_DASH_CORRIDOR_LOCAL, yaw);
}
export function spawnIceballTelegraph(api, center){
  return spawnTelegraphMeshes(api, center, ICEBALL_CIRCLE_NODES, 0);
}
export function spawnIceSmashTelegraph(api, bossPos){
  return spawnTelegraphMeshes(api, bossPos, ICE_SMASH_RING_NODES, 0);
}

// ── Void Titan — palette #7C3AED / #A78BFA / #4C1D95 ──
export const VOID_RIFT_CIRCLE_NODES = (() => {
  const nodes=[];
  // outer danger ring radius 6 (damage radius 6) — 20 segments
  for(let i=0;i<20;i++){
    const ang=i/20*Math.PI*2, x=Math.cos(ang)*6, z=Math.sin(ang)*6;
    nodes.push({ pos:[x,0,z], rot:[0,-ang*180/Math.PI,0], size:[1.15,0.13,0.55], color:[124,58,237], emissive:[60,20,110] });
    if(i%2===0) nodes.push({ pos:[x*0.92,0.02,z*0.92], rot:[0,-ang*180/Math.PI,0], size:[0.65,0.10,0.32], color:[167,139,250], emissive:[50,30,90] });
  }
  // chevrons inward every 90°
  for(let qi=0; qi<4; qi++){
    const ang=qi/4*Math.PI*2, x=Math.cos(ang)*4.2, z=Math.sin(ang)*4.2;
    nodes.push({ pos:[x,0,z], rot:[0,-ang*180/Math.PI+90,0], size:[1.0,0.11,0.45], color:[124,58,237], emissive:[50,15,90] });
  }
  // core rune 3 layers
  nodes.push({ pos:[0,0,0], rot:[0,0,0], size:[1.8,0.14,1.8], color:[76,29,149], emissive:[40,10,80] });
  nodes.push({ pos:[0,0.06,0], rot:[0,45,0], size:[1.2,0.10,1.2], color:[124,58,237], emissive:[60,20,110] });
  nodes.push({ pos:[0,0.12,0], rot:[0,0,0], size:[0.5,0.14,0.5], color:[255,200,255], emissive:[120,60,150] });
  return nodes;
})();
export const VOID_PULL_RING_NODES = (() => {
  const nodes=[];
  // implosion radius 5 — double ring outer 5 inner 3
  for(let i=0;i<18;i++){
    const ang=i/18*Math.PI*2, x=Math.cos(ang)*5, z=Math.sin(ang)*5;
    nodes.push({ pos:[x,0,z], rot:[0,-ang*180/Math.PI,0], size:[1.2,0.12,0.55], color:[167,139,250], emissive:[50,30,100] });
  }
  for(let i=0;i<14;i++){
    const ang=i/14*Math.PI*2+0.12, x=Math.cos(ang)*3.2, z=Math.sin(ang)*3.2;
    nodes.push({ pos:[x,0,z], rot:[0,-ang*180/Math.PI,0], size:[0.85,0.10,0.42], color:[124,58,237], emissive:[40,20,90] });
  }
  // vortex arrows (4 chevrons pointing inward)
  for(let qi=0; qi<4; qi++){
    const ang=qi/4*Math.PI*2, x=Math.cos(ang)*4.0, z=Math.sin(ang)*4.0;
    nodes.push({ pos:[x,0,z], rot:[0,-ang*180/Math.PI+90,0], size:[0.9,0.10,0.40], color:[255,180,255], emissive:[80,40,120] });
  }
  nodes.push({ pos:[0,0,0], rot:[0,0,0], size:[1.6,0.13,1.6], color:[76,29,149], emissive:[35,10,75] });
  nodes.push({ pos:[0,0.06,0], rot:[0,45,0], size:[1.0,0.10,1.0], color:[167,139,250], emissive:[55,30,110] });
  return nodes;
})();
export const VOID_METEOR_CIRCLE_NODES = (() => {
  const nodes=[];
  // radius 4 — meteor impact
  for(let i=0;i<16;i++){
    const ang=i/16*Math.PI*2, x=Math.cos(ang)*4, z=Math.sin(ang)*4;
    nodes.push({ pos:[x,0,z], rot:[0,-ang*180/Math.PI,0], size:[1.05,0.13,0.50], color:[76,29,149], emissive:[40,15,85] });
    if(i%2===0) nodes.push({ pos:[x*0.78,0.02,z*0.78], rot:[0,-ang*180/Math.PI,0], size:[0.55,0.10,0.30], color:[167,139,250], emissive:[45,25,95] });
  }
  // inner crater
  nodes.push({ pos:[0,0,0], rot:[0,0,0], size:[1.4,0.14,1.4], color:[76,29,149], emissive:[35,12,75] });
  nodes.push({ pos:[0,0.06,0], rot:[0,45,0], size:[0.9,0.10,0.9], color:[124,58,237], emissive:[55,20,105] });
  nodes.push({ pos:[0,0.12,0], rot:[0,0,0], size:[0.45,0.14,0.45], color:[255,220,255], emissive:[130,70,150] });
  return nodes;
})();

export function spawnVoidRiftTelegraph(api, center){
  return spawnTelegraphMeshes(api, center, VOID_RIFT_CIRCLE_NODES, 0);
}
export function spawnVoidPullTelegraph(api, center){
  return spawnTelegraphMeshes(api, center, VOID_PULL_RING_NODES, 0);
}
export function spawnVoidMeteorTelegraph(api, center){
  return spawnTelegraphMeshes(api, center, VOID_METEOR_CIRCLE_NODES, 0);
}

// For debugging: export raw nodes
export const __STOMP_NODES = STOMP_NODES;
export const __SLAM_NODES = SLAM_NODES_LOCAL;
