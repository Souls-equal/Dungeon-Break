/**
 * Ice Shard — Second Boss (Ice, per proposition-boss-endgame.md §3)
 *
 * Fantasy: ice golem that punishes standing still. Crosses the arena.
 * Stats base solo:
 *  - HP: 120 000 (50-200k range)
 *  - Contact damage: 180 (4% of 4500 HP)
 *  - Speed: 1.0 (catchable by sprinting)
 *
 * Kit:
 * 1. Ice Dash — 12s — charges 20 blocks toward top DPS, 220 dmg + slow 30% 2s
 * 2. Iceball — 8s — projectile 10 blocks/s, freeze 5s (attacks still possible)
 * 3. Ice Smash — 18s if <6 blocks — jump AoE 4 blocks, 250 center / 120 edge, frozen ground 4s
 *
 * Visuals: mesh telegraphs (ice corridor/circle/ring) + ice particles + impact/damage.
 */

import { BossBase } from "./base.js";
import { setTimeout as scheduleTimeout } from "../../utils/scheduler.js";
import { BOSS_CONFIG } from "../config.js";
import { spawnIceDashTelegraph, spawnIceballTelegraph, spawnIceSmashTelegraph, clearTelegraphMeshes } from "../meshTelegraph.js";
import { iceDashTelegraphFX, iceDashTrailFX, iceDashImpactFX, iceballChargeFX, iceballTelegraphFX, iceballImpactFX, iceSmashTelegraphFX, iceSmashImpactFX } from "../fxParticles.js";
const CI={ gold:"#FFD700", white:"#FFFFFF", gray:"#AAAAAA", dark:"#777777", red:"#FF3B30", aqua:"#55FFFF", ice:"#7DD3FC", ice2:"#38BDF8", iceDeep:"#0EA5E9", pale:"#E0F2FE", blue:"#3B82F6" };

// ── Arena helpers: prevent dash through walls / outside arena ───────────────
const ARENA_MARGIN = 3.5; // keep boss this far from outer sphere to stay clear of walls
function clampToArena(pos) {
  const center = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.bossSpawn;
  const radius = (BOSS_CONFIG.arena.radius ?? 50) - ARENA_MARGIN;
  const dx = pos[0] - center[0];
  const dz = pos[2] - center[2];
  const distSq = dx*dx + dz*dz;
  const maxR2 = radius*radius;
  if (distSq <= maxR2) return pos;
  const dist = Math.sqrt(distSq) || 1;
  const f = radius / dist;
  return [center[0] + dx*f, pos[1], center[2] + dz*f];
}
function isBlockedAt(api, x, y, z) {
  // Check wall collision: boss occupies ~2 blocks high. Floor is at y-1 so we check y and y+1/y+2.
  const baseY = Math.floor(y);
  for (const dy of [0, 1, 2]) {
    const by = baseY + dy;
    // Prefer solidity API if available
    try {
      if (typeof api.getBlockSolidity === "function") {
        // solidity returns true for walls/ground. We need to ignore floor: only treat as wall if block is solid AND not floor-level?
        // Probe one block up as wall indicator; solidity at feet+1 is reliably wall.
        if (dy >= 1) {
          const solid = api.getBlockSolidity(Math.floor(x), by, Math.floor(z));
          if (solid) return true;
        } else {
          // For dy=0, also check solidity but allow floor (floor is one below, not same Y). So dy=0 at feet should be air in arena.
          const solid = api.getBlockSolidity(Math.floor(x), by, Math.floor(z));
          if (solid) {
            // Check if this is floor vs wall: wall columns are solid for 2+ high
            // If both dy=0 and dy=1 are solid, it's a wall column; if only dy=0 is solid, it could be a low slab/floor — treat as not blocked to allow walking
            // Simpler: require at least dy=1 solid to be wall
            continue;
          }
        }
      }
    } catch(_){}
    try {
      if (typeof api.getBlock === "function") {
        const b = api.getBlock(Math.floor(x), by, Math.floor(z));
        if (!b || b === "Air" || b === "air" || b === "" ) continue;
        // Air-like floor check: dy=0 solid could be floor under feet, not wall. We consider dy=1+ solid as wall.
        if (dy >= 1) return true;
        // For dy=0, if block at feet is solid wall that extends up, dy=1 will also be solid and we will have returned.
        // If only feet is solid but head is air, it's likely floor / slab — ignore.
      }
    } catch(_){}
  }
  return false;
}
function getSafeDashEnd(api, startPos, dir, desiredDist) {
  const center = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.bossSpawn;
  const radius = (BOSS_CONFIG.arena.radius ?? 50) - ARENA_MARGIN;
  // 1) Clamp desired end to arena sphere
  let desiredEnd = [startPos[0] + dir[0]*desiredDist, startPos[1], startPos[2] + dir[2]*desiredDist];
  desiredEnd = clampToArena(desiredEnd);
  // Recompute direction/dist to clamped target (preserves intent)
  let dx = desiredEnd[0]-startPos[0], dz = desiredEnd[2]-startPos[2];
  let dist = Math.hypot(dx, dz);
  if (dist < 0.5) return desiredEnd;
  const ndx = dx/dist, ndz = dz/dist;
  // 2) Raycast in 0.5-block steps, stop before wall
  let lastSafe = [...startPos];
  const steps = Math.ceil(dist * 2); // 0.5 step
  for (let i=1;i<=steps;i++) {
    const t = (i/steps)*dist;
    const cx = startPos[0] + ndx*t;
    const cz = startPos[2] + ndz*t;
    const cy = startPos[1];
    // Arena boundary early out (should already be clamped, but handle)
    const adx = cx - center[0], adz = cz - center[2];
    if (adx*adx+adz*adz > radius*radius) break;
    if (isBlockedAt(api, cx, cy, cz)) break;
    lastSafe = [cx, cy, cz];
  }
  // 3) Ensure final safe point not inside wall (step back 0.8 if needed)
  if (lastSafe !== startPos) {
    // Extra safety: if lastSafe itself is blocked (e.g. starting near wall with rounding), step back
    for (let back=0; back<4 && isBlockedAt(api, lastSafe[0], lastSafe[1], lastSafe[2]); back++) {
      lastSafe[0] -= ndx*0.7;
      lastSafe[2] -= ndz*0.7;
    }
  }
  // If no movement possible, return clamped start (stay in place)
  const moved = Math.hypot(lastSafe[0]-startPos[0], lastSafe[2]-startPos[2]);
  if (moved < 0.7) return clampToArena([startPos[0] + ndx*0.7, startPos[1], startPos[2] + ndz*0.7]);
  return lastSafe;
}
const seg=(str,col,extra={})=>({str, style:{color:col, ...extra}});
const b=(str,col)=>seg(str,col,{fontWeight:"bold"});
const ic=(icon,col)=>({icon, style:{color:col}});

export class IceShard extends BossBase {
  get name() { return "Ice Shard"; }
  get mobType() { return "Draugr Knight"; }
  get maxHealth() { return 120000; }
  get introColor() { return "#7DD3FC"; }

  constructor(opts) {
    super(opts);
    this.phase = 1;
    this.nextDashTick = 80;
    this.nextIceballTick = 50;
    this.nextSmashTick = 110;
    this.dashCooldown = 120;
    this.iceballCooldown = 80;
    this.smashCooldown = 180;
    this.isCasting = false;
    this.castEndTick = 0;
    this.castType = null;
    this._lastTarget = null;
    this._nextMoveTick = 0;
    this._nextBarTick = 0;
    this._lastBarStr = "";
    this._lastBarPlayers = "";
    this.activeMeshIds = [];
    this._pulse = 0;
    this._dashDir = null;
    this._dashTargetId = null;
    this._iceballPos = null;
    this._iceballTargetId = null;
    this._smashPos = null;
  }

  _flying(playerIds, text, color = "#FFFFFF", lifetimeMs = 1800) {
    const ids = Array.isArray(playerIds) ? playerIds : [playerIds];
    const isArray = Array.isArray(text);
    for (const pid of ids) {
      try {
        if (typeof this.api.sendFlyingMiddleMessage === "function") {
          const parts = isArray ? text : [{ str: text, style: { color, fontWeight: "bold" } }];
          this.api.sendFlyingMiddleMessage(pid, parts, 0, lifetimeMs);
        } else if (typeof this.api.sendFlyingMessage === "function") {
          this.api.sendFlyingMessage(pid, isArray ? text.map(t=>t.str).join("") : text);
        } else {
          const parts = isArray ? text : [{ str: text, style: { color, fontWeight: "bold" } }];
          this.api.setClientOption(pid, "middleTextUpper", parts);
          scheduleTimeout(() => { try{ this.api.setClientOption(pid, "middleTextUpper", []);}catch(_){} }, Math.round(lifetimeMs/50));
        }
      } catch(_) {}
    }
  }

  _safeSetAi(state, params, opts) {
    if (!this.mobId || typeof this.api.setMobAiState !== "function") return false;
    try { this.api.setMobAiState(this.mobId, state, params, opts); return true; } catch(_) { return false; }
  }

  _ensureCombatSpeed() {
    if (!this.mobId) return;
    let walk = 6.4, run = 8.0;
    if (this.phase === 2) { walk = 6.9; run = 8.6; }
    else if (this.phase === 3) { walk = 7.4; run = 9.2; }
    try {
      if (typeof this.api.setMobSetting === "function") {
        this.api.setMobSetting(this.mobId, "baseWalkingSpeed", walk);
        this.api.setMobSetting(this.mobId, "baseRunningSpeed", run);
        try { this.api.setMobSetting(this.mobId, "stoppingRadius", 1.2); } catch(_){}
        try { this.api.setMobSetting(this.mobId, "minFollowingDistance", 2.0); } catch(_){}
        try { this.api.setMobSetting(this.mobId, "maxFollowingDistance", 64); } catch(_){}
      }
    } catch(_){}
  }

  _rootBoss() {
    try { if (typeof this.api.setMobSetting === "function") { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0); this.api.setMobSetting(this.mobId, "baseRunningSpeed", 0); } } catch(_){}
    if (!this._safeSetAi("disabled", null, { hold: true })) this._safeSetAi("idle", null, { hold: true });
  }

  _releaseBoss() {
    this._ensureCombatSpeed();
    try { if (typeof this.api.setMobAiState === "function") this._safeSetAi("idle", null, {}); } catch(_){}
    this._nextMoveTick = this.fight.fightTick + 1;
  }

  _pickClosestTarget() {
    try {
      const players = this.fight.getArenaPlayerIds();
      if (!players || players.length === 0) return null;
      let best=null, bestDist=Infinity;
      const bpos = this.getBossPos();
      for (const pid of players) {
        try { const pp=this.api.getPosition(pid); if(!pp) continue; const dx=pp[0]-bpos[0], dz=pp[2]-bpos[2]; const d=dx*dx+dz*dz; if(d<bestDist){bestDist=d; best=pid;} } catch(_){}
      }
      return best;
    } catch(_){ return null; }
  }

  _pickTopDpsTarget() {
    // For now closest = top DPS; future: track damageDealt per player
    return this._pickClosestTarget();
  }

  _faceTarget(targetPos) {
    if (!this.mobId || !targetPos) return null;
    try {
      const bpos = this.getBossPos();
      const dx = targetPos[0] - bpos[0];
      const dz = targetPos[2] - bpos[2];
      const len = Math.sqrt(dx*dx + dz*dz);
      if (len < 0.01) return [0,0,1];
      const nx = dx / len, nz = dz / len;
      let yaw = Math.atan2(dx, dz);
      if (yaw < 0) yaw += Math.PI * 2;
      try { if (typeof this.api.setEntityHeading === "function") this.api.setEntityHeading(this.mobId, yaw); } catch(_){}
      try { if (typeof this.api.setEntityRotation === "function") this.api.setEntityRotation(this.mobId, 0, yaw, 0); } catch(_){}
      try { if (typeof this.api.setMobSetting === "function") { this.api.setMobSetting(this.mobId, "yaw", yaw * 180 / Math.PI); } } catch(_){}
      return [nx, 0, nz];
    } catch(_) { return null; }
  }

  _updateMovement() {
    if (!this.mobId) return;
    if (this.isCasting) return;
    const t=this.fight.fightTick;
    if (t < this._nextMoveTick) return;
    this._nextMoveTick = t + 8;
    const target=this._pickClosestTarget();
    if (!target) {
      const center = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.bossSpawn;
      if (!this._safeSetAi("walkingToPosition", { pos: center }, {})) this._safeSetAi("idle", null, {});
      this._lastTarget=null; this._ensureCombatSpeed(); return;
    }
    if (target !== this._lastTarget || t % 16 === 0) {
      let ok=this._safeSetAi("chasing", { targetId: target }, {});
      if (!ok) ok=this._safeSetAi("following", { targetId: target }, {});
      if (!ok) { try{ const tp=this.api.getPosition(target); if(tp) ok=this._safeSetAi("runningToPosition", { pos: tp }, {});}catch(_){} }
      if (!ok) { try{ const tp=this.api.getPosition(target); if(tp) this._safeSetAi("walkingToPosition", { pos: tp }, {});}catch(_){} }
      if (ok) this._lastTarget=target; else this._lastTarget=target;
    }
    this._ensureCombatSpeed();
  }

  _applyRandomSlowness(){
    try{
      const players=this.fight.getArenaPlayerIds()||[];
      if(players.length===0) return;
      // 25% chance per call to slow 1-2 random players 6s
      if(Math.random() < 0.25){
        const count = players.length===1 ? 1 : (Math.random()<0.5?1:2);
        const shuffled=[...players].sort(()=>Math.random()-0.5);
        for(let i=0;i<count;i++){
          const pid=shuffled[i];
          try{ if(typeof this.api.applyEffect==="function") this.api.applyEffect(pid, "Slowness", 6000, {}); }catch(_){}
        }
      }
    }catch(_){}
  }

  // ── HP bar ───────────────────────────────────────────────────
  _buildBar(hpPct, hpCur, hpMax) {
    const pct=Math.max(0,Math.min(1,hpPct??1)); const barLen=20; const filled=Math.round(pct*barLen); const empty=barLen-filled; const bar="█".repeat(filled)+"░".repeat(empty); const pctStr=`${Math.round(pct*100)}%`;
    let barColor="#38BDF8"; let nameColor=this.introColor;
    if (this.phase===2) barColor="#7DD3FC"; if (this.phase===3) barColor="#0EA5E9";
    if (pct<0.35) barColor="#0284C7"; else if(pct<0.65) barColor="#38BDF8";
    const fmt=(n)=> n>=1000 ? `${(n/1000).toFixed(n>=100000?0:1)}k` : `${Math.round(n)}`;
    const hpStr= Number.isFinite(hpCur)&&Number.isFinite(hpMax) ? ` ${fmt(hpCur)}/${fmt(hpMax)}` : "";
    return { bar, pctStr, barColor, nameColor, hpStr };
  }
  forceBarRefresh(){ this._lastBarStr=""; this._lastBarPlayers=""; this._nextBarTick=0; }
  _updateHealthBar(){
    const t=this.fight.fightTick;
    let earlyPlayers=[]; let earlyPlayersKey="";
    try{ earlyPlayers=this.fight.getArenaPlayerIds()||[]; earlyPlayersKey=earlyPlayers.slice().sort().join(","); }catch(_){}
    const isNewPlayer=earlyPlayersKey!==this._lastBarPlayers;
    if (t < this._nextBarTick && !isNewPlayer) return;
    if (!isNewPlayer) this._nextBarTick=t+10;
    let hpPct=this.getHpPct(); let hpCur=null,hpMax=null;
    try{ if(this.mobId && typeof this.api.getMobSetting==="function"){ hpCur=this.api.getMobSetting(this.mobId,"health",false); hpMax=this.api.getMobSetting(this.mobId,"maxHealth",true);} }catch(_){}
    // Fix 220k/160k: prefer scaled max if mob max stale
    try{ if(this.fight && typeof this.fight.getScaledMax==="function"){ const s=this.fight.getScaledMax(); if(Number.isFinite(s) && s>0){ if(!Number.isFinite(hpMax) || hpMax < s*0.9) hpMax=s; if(Number.isFinite(hpCur) && Number.isFinite(hpMax) && hpCur>hpMax) hpMax=s; } } }catch(_){}
    if (hpPct===null && Number.isFinite(hpCur) && Number.isFinite(hpMax) && hpMax>0) hpPct=hpCur/hpMax;
    if (hpPct===null) { try{ const h=typeof this.api.getHealth==="function"?this.api.getHealth(this.mobId):null; if(Number.isFinite(h) && Number.isFinite(hpMax) && hpMax>0){hpPct=h/hpMax; hpCur=h;} else if(Number.isFinite(h)){ const fm=(()=>{ try{ if(this.fight && typeof this.fight.getScaledMax==="function"){ const v=this.fight.getScaledMax(); if(Number.isFinite(v)) return v; } }catch(_){} return this.maxHealth; })(); hpPct=h/fm; hpCur=h; hpMax=fm; } }catch(_){} }
    if (hpPct===null || !Number.isFinite(hpPct)) return;
    hpPct=Math.max(0,Math.min(1,hpPct));
    const { bar,pctStr,barColor,nameColor,hpStr }=this._buildBar(hpPct,hpCur,hpMax);
    const key=`${this.phase}-${Math.round(hpPct*100)}-${Math.round(hpCur||0)}-${bar}`;
    const players=this.fight.getArenaPlayerIds();
    if(!players||players.length===0) return;
    const playersKey=players.slice().sort().join(",");
    if(key===this._lastBarStr && playersKey===this._lastBarPlayers) return;
    this._lastBarStr=key; this._lastBarPlayers=playersKey; this._nextBarTick=t+10;
    const phaseLabel=this.phase===1?"":this.phase===2?" — Frost Enraged":" — ABSOLUTE ZERO";
    for(const pid of players){ try{ this.api.setClientOption(pid,"middleTextTop",[{str:`${this.name}${phaseLabel} `,style:{color:nameColor,fontWeight:"bold"}},{str:bar,style:{color:barColor,fontWeight:"bold"}},{str:` ${pctStr}${hpStr}`,style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){} }
  }
  clearForPlayer(playerId){ try{ this.api.setClientOption(playerId,"middleTextTop",[]);}catch(_){} try{ this.api.setClientOption(playerId,"middleTextUpper",[]);}catch(_){} try{ this.api.setClientOption(playerId,"middleTextLower",[]);}catch(_){} }
  _clearHealthBar(){ try{ const ids=typeof this.api.getPlayerIds==="function"?this.api.getPlayerIds():[]; for(const pid of ids){ try{ this.api.setClientOption(pid,"middleTextTop",[]);}catch(_){} } }catch(_){} try{ const aids=this.fight.getArenaPlayerIds(); for(const pid of aids){ try{ this.api.setClientOption(pid,"middleTextTop",[]);}catch(_){} try{ this.api.setClientOption(pid,"middleTextUpper",[]);}catch(_){} try{ this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} } }catch(_){} }

  // ── Phases ───────────────────────────────────────────────────
  _checkPhaseTransition(){
    const hpPct=this.getHpPct(); if(hpPct===null) return;
    if(this.phase===1 && hpPct < 0.60){
      this.phase=2;
      const players=this.fight.getArenaPlayerIds();
      this._flying(players, [ic("fa-solid fa-snowflake",CI.ice), seg(" ",CI.ice), b("FROST",CI.ice), seg(" ENRAGED",CI.white), seg(" — ",CI.gray), b("Faster",CI.ice2), seg(" ! ",CI.pale), ic("fa-solid fa-snowflake",CI.pale)], 2600);
      for(const pid of players){
        try{ this.api.sendMessage(pid, [ic("fa-solid fa-caret-right",CI.ice), b(" ",CI.ice), b("PHASE 2",CI.ice), seg(": ",CI.gray), b("Ice",CI.ice), seg(" hardens — ",CI.white), b("dashes",CI.ice2), seg(" & ",CI.white), b("shards",CI.pale), seg(" accelerate",CI.white), seg(" !",CI.gold), seg("  Keep ",CI.white), b("moving",CI.aqua), seg(" !",CI.gold)]); }catch(_){}
        try{ this.api.playSound(pid, "block.glass.break", 1, 1.1);}catch(_){}
        try{ this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.6);}catch(_){}
        try{ this.api.setClientOption(pid,"middleTextUpper",[ic("fa-solid fa-snowflake",CI.ice), b(" ",CI.ice), b("FROST",CI.ice), seg(" ENRAGED",CI.white)]); }catch(_){}
        try{ this.api.setClientOption(pid,"middleTextLower",[b("Faster",CI.ice2), seg(" — watch ",CI.white), b("ice",CI.pale), seg(" !",CI.gold)]); }catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 52); }catch(_){}
      }
      this._ensureCombatSpeed(); this._lastBarStr=""; this._updateHealthBar();
    } else if(this.phase===2 && hpPct < 0.30){
      this.phase=3;
      const players=this.fight.getArenaPlayerIds();
      this._flying(players, [ic("Frozen",CI.iceDeep), seg(" ",CI.iceDeep), b("ABSOLUTE ZERO",CI.iceDeep), seg(" — ",CI.gray), b("No Escape",CI.red), seg(" ! ",CI.gold), ic("Frozen",CI.gold)], 3000);
      for(const pid of players){
        try{ this.api.sendMessage(pid, [ic("Frozen",CI.iceDeep), b(" ",CI.iceDeep), b("FINAL",CI.iceDeep), seg(": ",CI.gray), b("ABSOLUTE ZERO",CI.iceDeep), seg(" — ",CI.gray), seg("all ",CI.white), b("cooldowns",CI.ice), seg(" shortened",CI.white), seg(" !",CI.gold), seg("  Dodge or ",CI.white), b("freeze",CI.pale), seg(" !",CI.gold)]); }catch(_){}
        try{ this.api.playSound(pid, "entity.wither.spawn", 1, 0.7);}catch(_){}
        try{ this.api.playSound(pid, "block.glass.break", 1, 0.8);}catch(_){}
        try{ this.api.setClientOption(pid,"middleTextUpper",[ic("Frozen",CI.iceDeep), b(" ",CI.iceDeep), b("ABSOLUTE ZERO",CI.iceDeep)]); }catch(_){}
        try{ this.api.setClientOption(pid,"middleTextLower",[b("SURVIVE",CI.red), seg(" the ",CI.white), b("BLIZZARD",CI.ice), seg(" !",CI.gold)]); }catch(_){}
        try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid,0,0.4,0);}catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 60); }catch(_){}
      }
      this._ensureCombatSpeed(); this._lastBarStr=""; this._updateHealthBar();
    }
  }

  // ── Spawn / Tick ─────────────────────────────────────────────
  onSpawn(mobId){
    super.onSpawn(mobId);
    this.nextDashTick=this.fight.fightTick + 80;
    this.nextIceballTick=this.fight.fightTick + 50;
    this.nextSmashTick=this.fight.fightTick + 110;
    this._lastTarget=null; this._nextMoveTick=this.fight.fightTick + 10;
    this.phase=1; this._nextBarTick=this.fight.fightTick + 5; this._lastBarStr=""; this.activeMeshIds=[];
    this._pulse=0; this._dashDir=null; this._dashTargetId=null; this._iceballPos=null; this._smashPos=null;
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid, [ic("fa-solid fa-snowflake",CI.ice), b(" ",CI.ice), b("Ice Shard",CI.ice), seg(" awakens",CI.white), seg(" !  ",CI.gold), seg("DODGE ",CI.white), b("ice",CI.pale), seg(" — keep ",CI.white), b("moving",CI.aqua), seg(" ! ",CI.gold), ic("fa-solid fa-snowflake",CI.gold)], 3000); }catch(_){}
      // BOSS FIGHT message retiré
      try{ this.api.setClientOption(pid,"middleTextUpper",[ic("fa-solid fa-snowflake",CI.ice), b(" ",CI.ice), b("ICE SHARD",CI.ice), seg("  FIGHT",CI.white), seg(" !",CI.gold)]); }catch(_){}
      try{ this.api.setClientOption(pid,"middleTextLower",[b("Move",CI.ice2), seg(" & ",CI.white), b("Hide",CI.pale), seg(" !",CI.gold)]); }catch(_){}
      try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 40); }catch(_){}
      try{ this.api.playSound(pid,"block.glass.place",1,0.9);}catch(_){}
      try{ this.api.playSound(pid,"entity.iron_golem.hurt",1,0.6);}catch(_){}
    }
    scheduleTimeout(()=>{ try{ this._ensureCombatSpeed(); this._nextMoveTick=this.fight.fightTick; this._updateMovement(); this._updateHealthBar(); }catch(_){} }, 15);
    try{ this._rootBoss(); scheduleTimeout(()=>{ try{ this._releaseBoss(); }catch(_){} }, 16); }catch(_){ try{ this.api.setMobSetting(mobId,"baseWalkingSpeed",0); scheduleTimeout(()=>{ try{ this._ensureCombatSpeed(); }catch(_){} }, 16); }catch(_){} }
  }

  tick(){
    super.tick();
    if(!this.mobId) return;
    const t=this.fight.fightTick;
    this._updateHealthBar();
    this._checkPhaseTransition();
    if(this.isCasting){
      this._pulse++;
      // telegraph pulse FX
      if(this.castType==="dash" && this._pulse % 6 === 0){
        try{ if(this._dashDir) iceDashTelegraphFX(this.api, this.getBossPos(), this._iceballPos || this.getBossPos()); }catch(_){}
      }
      if(this.castType==="iceball" && this._pulse % 8 === 0){
        try{ if(this._iceballPos) iceballTelegraphFX(this.api, this._iceballPos); }catch(_){}
      }
      if(this.castType==="smash" && this._pulse % 7 === 0){
        try{ iceSmashTelegraphFX(this.api, this.getBossPos()); }catch(_){}
      }
      if(t >= this.castEndTick){
        this.executeCast();
        this.isCasting=false; this.castType=null; this._pulse=0;
        this._releaseBoss();
      } else return;
    }
    this._updateMovement();
    const dashCd = this.phase===3?90 : this.phase===2?100 : this.dashCooldown;
    const ballCd = this.phase===3?60 : this.phase===2?70 : this.iceballCooldown;
    const smashCd= this.phase===3?140 : this.phase===2?160 : this.smashCooldown;
    if(t >= this.nextDashTick){ this.startDash(); this.nextDashTick = t + dashCd + (Math.random()*40|0); return; }
    if(t >= this.nextIceballTick){ this.startIceball(); this.nextIceballTick = t + ballCd + (Math.random()*30|0); return; }
    if(t >= this.nextSmashTick){ this.startSmash(); this.nextSmashTick = t + smashCd + (Math.random()*30|0); return; }
  }

  getHpPct(){
    try{
      if(!this.mobId || typeof this.api.getMobSetting!=="function") return null;
      const cur=this.api.getMobSetting(this.mobId,"health",false);
      const max=this.api.getMobSetting(this.mobId,"maxHealth",true);
      if(Number.isFinite(cur) && Number.isFinite(max) && max>0) return cur/max;
      if(typeof this.api.getHealth==="function"){ const h=this.api.getHealth(this.mobId); if(Number.isFinite(h)){ const fm=(()=>{ try{ if(this.fight && typeof this.fight.getScaledMax==="function"){ const v=this.fight.getScaledMax(); if(Number.isFinite(v)) return v; } }catch(_){} return this.maxHealth; })(); return h/fm; } }
    }catch(_){}
    return null;
  }
  getBossPos(){ try{ const p=this.api.getPosition(this.mobId); if(p && p.length>=3) return p; }catch(_){} return BOSS_CONFIG.arena.bossSpawn; }

  // ── Abilities ────────────────────────────────────────────────
  startDash(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="dash"; this.castEndTick=this.fight.fightTick + 18; this._pulse=0;
    const bossPos=this.getBossPos();
    const targetId=this._pickTopDpsTarget();
    this._dashTargetId=targetId;
    let targetPos=null;
    try{ if(targetId) targetPos=this.api.getPosition(targetId); }catch(_){}
    if(!targetPos) targetPos=[bossPos[0]+12, bossPos[1], bossPos[2]];
    // direction & face
    let dir=null;
    try{ dir=this._faceTarget(targetPos); }catch(_){}
    if(!dir){ const dx=targetPos[0]-bossPos[0], dz=targetPos[2]-bossPos[2]; const len=Math.hypot(dx,dz)||1; dir=[dx/len,0,dz/len]; }
    this._dashDir=dir;
    try { this._iceballPos = getSafeDashEnd(this.api, bossPos, dir, 18); } catch(_){ this._iceballPos = clampToArena([bossPos[0]+dir[0]*18, bossPos[1], bossPos[2]+dir[2]*18]); }
    const players=this.fight.getArenaPlayerIds();
    this._flying(players, [ic("fa-solid fa-snowflake",CI.ice2), b(" ",CI.ice2), b("ICE DASH",CI.ice2), seg(" ! ",CI.pale), ic("fa-solid fa-snowflake",CI.pale)], 1400);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [ic("fa-solid fa-triangle-exclamation",CI.ice2), b(" ",CI.ice2), b("DASH",CI.ice2), seg(": ",CI.gray), b("Blue trail",CI.blue), seg(" incoming — ",CI.white), b("sidestep",CI.aqua), seg(" !",CI.gold)]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.glass.break",0.9,1.3);}catch(_){} try{ this.api.playSound(pid,"entity.ender_dragon.growl",0.8,0.8);}catch(_){} }
    this._rootBoss();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try{ const ids=spawnIceDashTelegraph(this.api, bossPos, dir); if(ids&&ids.length) this.activeMeshIds.push(...ids); }catch(_){}
    try{ iceDashTelegraphFX(this.api, bossPos, this._iceballPos); }catch(_){}
  }

  startIceball(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="iceball"; this.castEndTick=this.fight.fightTick + 20; this._pulse=0;
    const players=this.fight.getArenaPlayerIds();
    const targetId=players[Math.floor(Math.random()*Math.max(1,players.length))] || this._pickClosestTarget();
    this._iceballTargetId=targetId;
    let targetPos=null;
    try{ if(targetId) targetPos=this.api.getPosition(targetId); }catch(_){}
    if(!targetPos) targetPos=[...this.getBossPos()];
    // floor pos for telegraph
    this._iceballPos=[targetPos[0], this.getBossPos()[1], targetPos[2]];
    // face
    try{ this._faceTarget(targetPos); }catch(_){}
    this._flying(players, [ic("Frozen",CI.ice), seg(" ",CI.ice), b("ICEBALL",CI.ice), seg(" !  Dodge or ",CI.white), b("freeze",CI.pale), seg(" ! ",CI.gold), ic("Frozen",CI.gold)], 1400);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [ic("fa-solid fa-triangle-exclamation",CI.ice), b(" ",CI.ice), b("ICEBALL",CI.ice), seg(": ",CI.gray), seg("Incoming ",CI.white), b("freeze",CI.pale), seg(" — ",CI.gray), b("dodge",CI.aqua), seg(" !",CI.gold)]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.snow.break",1,1.0);}catch(_){} try{ this.api.playSound(pid,"entity.snow_golem.shoot",1,0.9);}catch(_){} }
    this._rootBoss();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try{ const ids=spawnIceballTelegraph(this.api, this._iceballPos); if(ids&&ids.length) this.activeMeshIds.push(...ids); }catch(_){}
    try{ iceballChargeFX(this.api, this.getBossPos()); }catch(_){}
    try{ iceballTelegraphFX(this.api, this._iceballPos); }catch(_){}
  }

  startSmash(){
    if(this.isCasting) return;
    // Smash only if someone within 10 blocks, else skip to dash/iceball
    const bossPos=this.getBossPos();
    let hasClose=false;
    try{ const ids=this.fight.getArenaPlayerIds(); for(const pid of ids){ const pp=this.api.getPosition(pid); if(!pp) continue; const dx=pp[0]-bossPos[0], dz=pp[2]-bossPos[2]; if(dx*dx+dz*dz <= 100) { hasClose=true; break; } } }catch(_){}
    if(!hasClose && this.fight.fightTick < this.nextSmashTick+40) return;
    this.isCasting=true; this.castType="smash"; this.castEndTick=this.fight.fightTick + 24; this._pulse=0;
    this._smashPos=[...bossPos];
    const players=this.fight.getArenaPlayerIds();
    this._flying(players, [ic("fa-solid fa-fire",CI.pale), seg(" ",CI.pale), b("ICE SMASH",CI.pale), seg(" !  Leave ",CI.white), b("WHITE",CI.white), seg(" ring",CI.white), seg(" ! ",CI.gold), ic("fa-solid fa-fire",CI.gold)], 1500);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [ic("fa-solid fa-triangle-exclamation",CI.pale), b(" ",CI.pale), b("SMASH",CI.pale), seg(": ",CI.gray), b("White ring",CI.white), seg(" closing — ",CI.white), b("run out",CI.ice2), seg(" !",CI.gold)]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.anvil.land",0.8,1.2);}catch(_){} try{ this.api.playSound(pid,"entity.iron_golem.attack",0.8,0.7);}catch(_){} }
    this._rootBoss();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try{ const ids=spawnIceSmashTelegraph(this.api, bossPos); if(ids&&ids.length) this.activeMeshIds.push(...ids); }catch(_){}
    try{ iceSmashTelegraphFX(this.api, bossPos); }catch(_){}
  }

  executeCast(){
    const players=this.fight.getArenaPlayerIds();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    if(this.castType==="dash"){
      const bossPos=this.getBossPos();
      const dir=this._dashDir || [0,0,1];
      let endPos = this._iceballPos;
      try {
        if (endPos) {
          // re-validate: dash start may have moved, and ray may be blocked now
          const stillDir = dir;
          // if stored pos is outside arena or behind wall, recompute safe end from current bossPos
          const c = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.bossSpawn;
          const r = (BOSS_CONFIG.arena.radius ?? 50) - ARENA_MARGIN;
          const adx=endPos[0]-c[0], adz=endPos[2]-c[2];
          const outOfArena = adx*adx+adz*adz > r*r;
          const blockedEnd = isBlockedAt(this.api, endPos[0], endPos[1], endPos[2]);
          if (outOfArena || blockedEnd) endPos = getSafeDashEnd(this.api, bossPos, stillDir, 18);
          else {
            // also ensure line to endPos is clear; if blocked mid-way shorten
            const desiredDist = Math.hypot(endPos[0]-bossPos[0], endPos[2]-bossPos[2]);
            if (desiredDist > 0.5) endPos = getSafeDashEnd(this.api, bossPos, stillDir, Math.min(desiredDist, 26));
          }
        } else {
          endPos = getSafeDashEnd(this.api, bossPos, dir, 26);
        }
      } catch(_) {
        endPos = endPos || [bossPos[0]+dir[0]*26, bossPos[1], bossPos[2]+dir[2]*26];
        try { endPos = clampToArena(endPos); } catch(_2){}
      }
      // dash trail + impact
      try{ iceDashImpactFX(this.api, endPos); }catch(_){}
      // teleport boss forward — clamped & raycast so it never exits arena / goes through walls
      try{ this.api.setPosition(this.mobId, [endPos[0], bossPos[1], endPos[2]]); }catch(_){ try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(this.mobId, dir[0]*2.0, 0.1, dir[2]*2.0); }catch(_){} }
      // damage along corridor — clamped to actual traveled length (never through wall)
      const dmg = this.phase===3?260 : this.phase===2?240 : 220;
      const dashLen = Math.hypot(endPos[0]-bossPos[0], endPos[2]-bossPos[2]);
      // pad a little for dash overshoot tolerance, but never beyond actual travel+1
      const maxDot = Math.min(28, dashLen + 1.5);
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue;
          const vx=pp[0]-bossPos[0], vz=pp[2]-bossPos[2];
          const dot=vx*dir[0]+vz*dir[2];
          if(dot < -1 || dot > maxDot) continue;
          const perpX=-dir[2], perpZ=dir[0];
          const lat=Math.abs(vx*perpX+vz*perpZ);
          if(lat > 2.8) continue;
          this.dealDamageTo(pid, dmg);
          // slow 30% 2s via speedMultiplier client option
          try{
            if(typeof this.api.setClientOption==="function"){
              this.api.setClientOption(pid, "speedMultiplier", 0.7);
              scheduleTimeout(()=>{ try{ this.api.setClientOption(pid, "speedMultiplier", 1.0); }catch(_){} }, 40);
            }
          }catch(_){}
          try{ if(typeof this.api.applyEffect==="function" && Math.random()<0.35) this.api.applyEffect(pid, "Slowness", 6000, {}); }catch(_){}
          try{ this._flying(pid, `-${dmg} SLOW`, "#38BDF8", 700); }catch(_){}
          try{ this.api.playSound(pid, "block.glass.break", 0.9, 0.9); }catch(_){}
        }catch(_){}
      }
      // trail particles along path — clamped length
      const trailLen = Math.hypot(endPos[0]-bossPos[0], endPos[2]-bossPos[2]);
      for(let t=0; t<=1.0001; t+=0.25){
        const d = trailLen * t;
        const x=bossPos[0]+dir[0]*d, z=bossPos[2]+dir[2]*d;
        try{ iceDashTrailFX(this.api, [x, bossPos[1]+0.3, z]); }catch(_){}
      }
      this._dashDir=null; this._dashTargetId=null; this._iceballPos=null;
    } else if(this.castType==="iceball"){
      const impactPos=this._iceballPos || this.getBossPos();
      try{ iceballImpactFX(this.api, impactPos); }catch(_){}
      const dmg = this.phase===3?180 : this.phase===2?160 : 140;
      for(const pid of players){
        try{ this._flying(pid, `-${dmg} FREEZE`, "#7DD3FC", 700); }catch(_){}
      }
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue;
          const dx=pp[0]-impactPos[0], dz=pp[2]-impactPos[2];
          if(dx*dx+dz*dz > 4.0*4.0) continue;
          this.dealDamageTo(pid, dmg);
          // freeze 5s: heavy slow + flying message
          try{
            if(typeof this.api.setClientOption==="function"){
              this.api.setClientOption(pid, "speedMultiplier", 0.45);
              this.api.setClientOption(pid, "middleTextLower", [{str:"FROZEN!", style:{color:"#7DD3FC", fontWeight:"bold"}}]);
              scheduleTimeout(()=>{ try{ this.api.setClientOption(pid, "speedMultiplier", 1.0); this.api.setClientOption(pid, "middleTextLower", []);}catch(_){} }, 100);
            }
          }catch(_){}
          try{ if(typeof this.api.applyEffect==="function" && Math.random()<0.4) this.api.applyEffect(pid, "Slowness", 6000, {}); }catch(_){}
          try{ this.api.playSound(pid, "block.glass.break", 1, 0.7); }catch(_){}
        }catch(_){}
      }
      // also freeze anyone still standing in circle gets extra frost particles
      try{ iceSmashTelegraphFX(this.api, impactPos); }catch(_){}
      this._iceballPos=null; this._iceballTargetId=null;
    } else if(this.castType==="smash"){
      const center=this._smashPos || this.getBossPos();
      try{ iceSmashImpactFX(this.api, center); }catch(_){}
      for(const pid of players) try{ this.api.playSound(pid, "block.glass.break", 0.8, 1.0);}catch(_){}
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue;
          const dx=pp[0]-center[0], dz=pp[2]-center[2];
          const dist=Math.hypot(dx,dz);
          if(dist > 9) continue;
          const dmg = dist <= 4.5 ? (this.phase===3?300 : this.phase===2?270 : 250) : (this.phase===3?150 : this.phase===2?135 : 120);
          this.dealDamageTo(pid, dmg);
          try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid, dx*0.08, 0.45, dz*0.08); }catch(_){}
          try{ this._flying(pid, `-${dmg}`, "#E0F2FE", 700); }catch(_){}
          // frozen ground visual lingering 4s via extra particles
          if(dist <= 6){
            try{ iceSmashTelegraphFX(this.api, [pp[0], this.getBossPos()[1]+0.1, pp[2]]); }catch(_){}
          }
        }catch(_){}
      }
      // lingering frozen ground pulse every 20 ticks for 4s
      let ticksLeft=80;
      const frozenPulse = () => {
        if(ticksLeft<=0) return;
        ticksLeft-=20;
        try{ iceSmashTelegraphFX(this.api, center); }catch(_){}
        try{ scheduleTimeout(frozenPulse, 20); }catch(_){}
      };
      try{ scheduleTimeout(frozenPulse, 20); }catch(_){}
      this._smashPos=null;
    } else {
      for(const pid of players){ try{ this.api.playSound(pid,"block.glass.break",0.6,0.9);}catch(_){} }
    }
  }

  getBossDirection(){
    try{
      if(typeof this.api.getMobSetting==="function"){
        const yaw=this.api.getMobSetting(this.mobId,"yaw",false);
        if(Number.isFinite(yaw)){ const rad=yaw*Math.PI/180; return [Math.sin(rad),0,Math.cos(rad)]; }
      }
      const players=this.fight.getArenaPlayerIds(); let closest=null,bestDist=Infinity; const bpos=this.getBossPos();
      for(const pid of players){ try{ const pp=this.api.getPosition(pid); if(!pp) continue; const dx=pp[0]-bpos[0],dz=pp[2]-bpos[2]; const d=dx*dx+dz*dz; if(d<bestDist){bestDist=d; closest=pp;}}catch(_){} }
      if(closest){ const dx=closest[0]-bpos[0],dz=closest[2]-bpos[2]; const len=Math.sqrt(dx*dx+dz*dz)||1; return [dx/len,0,dz/len]; }
    }catch(_){}
    return [0,0,1];
  }

  dealDamageTo(playerId, amount){
    const scaled = this.scaledDamage ? this.scaledDamage(amount) : amount;
    try { if (typeof globalThis.markBossDamage === "function") globalThis.markBossDamage(playerId); } catch(_){}
    try { if (globalThis.__BOSS_SERVICE__ && typeof globalThis.__BOSS_SERVICE__.markBossDamage === "function") globalThis.__BOSS_SERVICE__.markBossDamage(playerId); } catch(_){}
    try{
      if(typeof this.api.applyHealthChange==="function") this.api.applyHealthChange(playerId, -scaled, this.mobId, true);
      else if(typeof this.api.setHealth==="function" && typeof this.api.getHealth==="function"){ const cur=this.api.getHealth(playerId); if(Number.isFinite(cur)) this.api.setHealth(playerId, Math.max(0, cur-scaled)); }
      else if(typeof this.api.applyDamage==="function") this.api.applyDamage(playerId, scaled);
    }catch(_){}
  }

  onDeath(killerId){
    this._clearHealthBar();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid,"Ice Shard shattered!", "#7DD3FC", 2000); }catch(_){}
      try{ this.api.playSound(pid,"block.glass.break",1,1.2);}catch(_){}
      try{ this.api.playSound(pid,"entity.wither.death",1,0.9);}catch(_){}
    }
    try{ iceSmashImpactFX(this.api, this.getBossPos()); }catch(_){}
  }
  onDespawn(){ this._clearHealthBar(); try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){} try{ this._safeSetAi("idle",null,{});}catch(_){} }
}
