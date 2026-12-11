/**
 * Éclat Glacial — Second Boss (Ice, per proposition-boss-endgame.md §3)
 *
 * Fantasy: golem de glace qui punit l'immobilité. Traverse l'arène.
 * Stats base solo:
 *  - HP: 120 000 (50-200k range)
 *  - Dégâts contact: 180 (4% de 4500 HP)
 *  - Vitesse: 1.0 (rattrapable en sprint)
 *
 * Kit prévu (base only — impl détaillée à venir):
 * 1. Ice Dash — 12s — fonce 20 blocs vers top DPS, 220 dmg + slow 30% 2s
 * 2. Iceball — 8s — projectile 10 blocs/s, freeze 5s (attaques toujours possibles)
 * 3. Ice Smash — 18s si <6 blocs — saut AoE 4 blocs, 250 centre / 120 bordure, sol gelé 4s
 *
 * Cette base implémente lifecycle + déplacements + annonces visibles,
 * sans les dégâts finaux. Les telegraphs réutilisent les FX existants.
 */

import { BossBase } from "./base.js";
import { setTimeout as scheduleTimeout } from "../../utils/scheduler.js";
import { BOSS_CONFIG } from "../config.js";
import { spawnIceDashTelegraph, spawnIceballTelegraph, spawnIceSmashTelegraph, clearTelegraphMeshes } from "../meshTelegraph.js";
import { iceDashTelegraphFX, iceDashImpactFX, iceDashTrailFX, iceballChargeFX, iceballTelegraphFX, iceballImpactFX, iceSmashTelegraphFX, iceSmashImpactFX } from "../fxParticles.js";

export class IceShard extends BossBase {
  get name() { return "Eclat Glacial"; }
  get mobType() { return "Draugr Knight"; }
  get maxHealth() { return 120000; }
  get introColor() { return "#7DD3FC"; }

  constructor(opts) {
    super(opts);
    this.phase = 1;
    this.nextDashTick = 160;   // 8s initial, puis 12s
    this.nextIceballTick = 100; // 5s initial, puis 8s
    this.nextSmashTick = 220;  // 11s initial, puis 18s
    this.dashCooldown = 240;    // 12s
    this.iceballCooldown = 160; // 8s
    this.smashCooldown = 360;   // 18s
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
    this.dashDir = null;
    this.dashFrom = null;
    this.dashTo = null;
    this.iceballPos = null;
    this.smashCenter = null;
  }

  _flying(playerIds, text, color = "#FFFFFF", lifetimeMs = 1800) {
    const ids = Array.isArray(playerIds) ? playerIds : [playerIds];
    for (const pid of ids) {
      try {
        if (typeof this.api.sendFlyingMiddleMessage === "function") {
          this.api.sendFlyingMiddleMessage(pid, [{ str: text, style: { color, fontWeight: "bold" } }], 0, lifetimeMs);
        } else if (typeof this.api.sendFlyingMessage === "function") {
          this.api.sendFlyingMessage(pid, text);
        } else {
          this.api.setClientOption(pid, "middleTextUpper", [{ str: text, style: { color, fontWeight: "bold" } }]);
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
    // Ice is slightly faster than Golem — 1.0 base, P2 1.05, P3 1.12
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
    if (hpPct===null && Number.isFinite(hpCur) && Number.isFinite(hpMax) && hpMax>0) hpPct=hpCur/hpMax;
    if (hpPct===null) { try{ const h=typeof this.api.getHealth==="function"?this.api.getHealth(this.mobId):null; if(Number.isFinite(h) && Number.isFinite(hpMax) && hpMax>0){hpPct=h/hpMax; hpCur=h;} else if(Number.isFinite(h)){hpPct=h/this.maxHealth; hpCur=h; hpMax=this.maxHealth;} }catch(_){} }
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
      this._flying(players, "❄️ FROST ENRAGED — Faster! ❄️", "#7DD3FC", 2600);
      for(const pid of players){
        try{ this.api.sendMessage(pid, [{str:"▶ PHASE 2: ",style:{color:"#7DD3FC",fontWeight:"bold"}},{str:"Ice hardens — dashes & shards accelerate! Keep moving!",style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.playSound(pid, "block.glass.break", 1, 1.1);}catch(_){}
        try{ this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.6);}catch(_){}
        try{ this.api.setClientOption(pid,"middleTextUpper",[{str:"FROST ENRAGED",style:{color:"#7DD3FC",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.setClientOption(pid,"middleTextLower",[{str:"Faster — watch ice!",style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 52); }catch(_){}
      }
      this._ensureCombatSpeed(); this._lastBarStr=""; this._updateHealthBar();
    } else if(this.phase===2 && hpPct < 0.30){
      this.phase=3;
      const players=this.fight.getArenaPlayerIds();
      this._flying(players, "🧊 ABSOLUTE ZERO — No Escape! 🧊", "#0EA5E9", 3000);
      for(const pid of players){
        try{ this.api.sendMessage(pid, [{str:"🧊 FINAL: ",style:{color:"#0EA5E9",fontWeight:"bold"}},{str:"ABSOLUTE ZERO — all cooldowns shortened! Dodge or freeze!",style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.playSound(pid, "entity.wither.spawn", 1, 0.7);}catch(_){}
        try{ this.api.playSound(pid, "block.glass.break", 1, 0.8);}catch(_){}
        try{ this.api.setClientOption(pid,"middleTextUpper",[{str:"ABSOLUTE ZERO",style:{color:"#0EA5E9",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.setClientOption(pid,"middleTextLower",[{str:"SURVIVE THE BLIZZARD!",style:{color:"#FF0000",fontWeight:"bold"}}]); }catch(_){}
        try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid,0,0.4,0);}catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 60); }catch(_){}
      }
      this._ensureCombatSpeed(); this._lastBarStr=""; this._updateHealthBar();
    }
  }

  // ── Spawn / Tick ─────────────────────────────────────────────
  onSpawn(mobId){
    super.onSpawn(mobId);
    this.nextDashTick=this.fight.fightTick + 160;
    this.nextIceballTick=this.fight.fightTick + 100;
    this.nextSmashTick=this.fight.fightTick + 220;
    this._lastTarget=null; this._nextMoveTick=this.fight.fightTick + 10;
    this.phase=1; this._nextBarTick=this.fight.fightTick + 5; this._lastBarStr="";
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid, "❄️ Eclat Glacial awakens! DODGE ice — keep moving! ❄️", "#7DD3FC", 3000); }catch(_){}
      try{ this.api.sendMessage(pid, [{str:"BOSS FIGHT: ",style:{color:"#7DD3FC",fontWeight:"bold"}},{str:"Eclat Glacial hunts the strongest! Dodge DASH (blue trail) — dodge ICEBALL (freeze) — flee SMASH (white ring)!",style:{color:"#FFFFFF"}}]); }catch(_){}
      try{ this.api.setClientOption(pid,"middleTextUpper",[{str:"FROST FIGHT!",style:{color:"#7DD3FC",fontWeight:"bold"}}]); }catch(_){}
      try{ this.api.setClientOption(pid,"middleTextLower",[{str:"Move & Hide!",style:{color:"#FFFFFF"}}]); }catch(_){}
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
      if(this.castType==="dash" && this._pulse % 9 === 0){ try{ iceDashTelegraphFX(this.api, this.getBossPos(), this.dashTo || this.getBossPos()); }catch(_){} }
      if(this.castType==="iceball" && this._pulse % 8 === 0){ try{ iceballChargeFX(this.api, this.getBossPos()); }catch(_){} if(this.iceballPos) try{ iceballTelegraphFX(this.api, this.iceballPos);}catch(_){} }
      if(this.castType==="smash" && this._pulse % 8 === 0){ try{ iceSmashTelegraphFX(this.api, this.getBossPos()); }catch(_){} }
      if(t >= this.castEndTick){
        this.executeCast();
        this.isCasting=false; this.castType=null; this._pulse=0;
        this._releaseBoss();
      } else return;
    }
    this._updateMovement();
    const dashCd = this.phase===3?180 : this.phase===2?200 : this.dashCooldown;
    const ballCd = this.phase===3?120 : this.phase===2?140 : this.iceballCooldown;
    const smashCd= this.phase===3?280 : this.phase===2?320 : this.smashCooldown;
    if(t >= this.nextDashTick){ this.startDash(); this.nextDashTick = t + dashCd + (Math.random()*40|0); return; }
    if(t >= this.nextIceballTick){ this.startIceball(); this.nextIceballTick = t + ballCd + (Math.random()*30|0); return; }
    if(t >= this.nextSmashTick){
      // smash only if at least one player <6 blocs, else reschedule short
      let hasClose=false; const bp=this.getBossPos();
      try{ for(const pid of this.fight.getArenaPlayerIds()){ const pp=this.api.getPosition(pid); if(!pp) continue; const dx=pp[0]-bp[0],dz=pp[2]-bp[2]; if(dx*dx+dz*dz <= 38) {hasClose=true; break;} } }catch(_){}
      if(!hasClose){ this.nextSmashTick = t + 40 + (Math.random()*20|0); return; }
      this.startSmash(); this.nextSmashTick = t + smashCd + (Math.random()*30|0); return;
    }
  }

  getHpPct(){
    try{
      if(!this.mobId || typeof this.api.getMobSetting!=="function") return null;
      const cur=this.api.getMobSetting(this.mobId,"health",false);
      const max=this.api.getMobSetting(this.mobId,"maxHealth",true);
      if(Number.isFinite(cur) && Number.isFinite(max) && max>0) return cur/max;
      if(typeof this.api.getHealth==="function"){ const h=this.api.getHealth(this.mobId); if(Number.isFinite(h)) return h/this.maxHealth; }
    }catch(_){}
    return null;
  }
  getBossPos(){ try{ const p=this.api.getPosition(this.mobId); if(p && p.length>=3) return p; }catch(_){} return BOSS_CONFIG.arena.bossSpawn; }

  _faceTarget(targetPos){
    if(!this.mobId||!targetPos) return null;
    try{ const bpos=this.getBossPos(); const dx=targetPos[0]-bpos[0],dz=targetPos[2]-bpos[2]; const len=Math.hypot(dx,dz)||1; if(len<0.01) return [0,0,1]; const nx=dx/len,nz=dz/len; let yaw=Math.atan2(dx,dz); if(yaw<0) yaw+=Math.PI*2; try{ if(typeof this.api.setEntityHeading==="function") this.api.setEntityHeading(this.mobId,yaw);}catch(_){} try{ if(typeof this.api.setEntityRotation==="function") this.api.setEntityRotation(this.mobId,0,yaw,0);}catch(_){} try{ if(typeof this.api.setMobSetting==="function"){ this.api.setMobSetting(this.mobId,"yaw", yaw*180/Math.PI);} }catch(_){} return [nx,0,nz]; }catch(_){ return null; }
  }

  // ── Abilities ──
  startDash(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="dash"; this._pulse=0; this.castEndTick=this.fight.fightTick + 20;
    const players=this.fight.getArenaPlayerIds();
    const bpos=this.getBossPos();
    let targetPos=null; let dir=[0,0,1];
    try{
      // pick closest as top DPS proxy
      const pid=this._pickClosestTarget(); if(pid){ const tp=this.api.getPosition(pid); if(tp) targetPos=tp; }
      if(!targetPos && players.length){ try{ targetPos=this.api.getPosition(players[0]); }catch(_){} }
      if(targetPos){ dir=this._faceTarget(targetPos)||dir; } else dir=this.getBossDirection();
    }catch(_){}
    // compute dashTo 20 blocs along dir
    const len=Math.hypot(dir[0],dir[2])||1; const nd=[dir[0]/len,0,dir[2]/len];
    this.dashDir=nd; this.dashFrom=[bpos[0],bpos[1],bpos[2]]; this.dashTo=[bpos[0]+nd[0]*20, bpos[1], bpos[2]+nd[2]*20];
    this._flying(players, "❄️ ICE DASH! Sidestep blue trail! ❄️", "#38BDF8", 1400);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [{str:"⚠ DASH: ",style:{color:"#38BDF8",fontWeight:"bold"}},{str:"Blue trail incoming — sidestep!",style:{color:"#FFFFFF"}}]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.glass.break",0.9,1.3);}catch(_){} try{ this.api.playSound(pid,"entity.ender_dragon.growl",0.8,0.8);}catch(_){} }
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=spawnIceDashTelegraph(this.api, bpos, nd);}catch(_){}
    try{ iceDashTelegraphFX(this.api, bpos, this.dashTo);}catch(_){}
    this._rootBoss();
  }
  startIceball(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="iceball"; this._pulse=0; this.castEndTick=this.fight.fightTick + 22;
    const players=this.fight.getArenaPlayerIds();
    let tgt=players[Math.floor(Math.random()*Math.max(1,players.length))] || null;
    let tpos=null; try{ if(tgt) tpos=this.api.getPosition(tgt); }catch(_){}
    if(!tpos) tpos=this.getBossPos();
    // clamp y to floor
    this.iceballPos=[tpos[0], this.getBossPos()[1], tpos[2]];
    try{ if(tgt) this._faceTarget(tpos); }catch(_){}
    this._flying(players, "🧊 ICEBALL! Dodge or freeze! 🧊", "#7DD3FC", 1400);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [{str:"⚠ ICEBALL: ",style:{color:"#7DD3FC",fontWeight:"bold"}},{str:"Incoming freeze — dodge!",style:{color:"#FFFFFF"}}]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.snow.break",1,1.0);}catch(_){} try{ this.api.playSound(pid,"entity.snow_golem.shoot",1,0.9);}catch(_){} }
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=spawnIceballTelegraph(this.api, this.iceballPos);}catch(_){}
    try{ iceballChargeFX(this.api, this.getBossPos()); iceballTelegraphFX(this.api, this.iceballPos);}catch(_){}
    this._rootBoss();
  }
  startSmash(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="smash"; this._pulse=0; this.castEndTick=this.fight.fightTick + 26;
    const players=this.fight.getArenaPlayerIds();
    this.smashCenter=[...this.getBossPos()];
    this._flying(players, "💥 ICE SMASH! LEAVE WHITE RING! 💥", "#E0F2FE", 1500);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [{str:"⚠ SMASH: ",style:{color:"#E0F2FE",fontWeight:"bold"}},{str:"White ring closing — run out!",style:{color:"#FFFFFF"}}]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.anvil.land",0.8,1.2);}catch(_){} try{ this.api.playSound(pid,"entity.iron_golem.attack",0.8,0.7);}catch(_){} }
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=spawnIceSmashTelegraph(this.api, this.getBossPos());}catch(_){}
    try{ iceSmashTelegraphFX(this.api, this.getBossPos());}catch(_){}
    this._rootBoss();
  }

  _applyFreeze(playerId, durationTicks){
    // freeze movement: try status effect or speed 0 then restore
    try{
      if(typeof this.api.applyStatusEffect==="function"){ this.api.applyStatusEffect(playerId,"slowness", Math.round(durationTicks/20), 5); }
      if(typeof this.api.setMobSetting==="function"){ try{ this.api.setMobSetting(playerId,"baseWalkingSpeed",0);}catch(_){} try{ this.api.setMobSetting(playerId,"baseRunningSpeed",0);}catch(_){} }
      if(typeof this.api.setPlayerSetting==="function"){ try{ this.api.setPlayerSetting(playerId,"movementSpeed",0);}catch(_){} }
    }catch(_){}
    // restore after duration — best effort: reset to default 4.3/5.6
    scheduleTimeout(()=>{ try{ if(typeof this.api.setMobSetting==="function"){ this.api.setMobSetting(playerId,"baseWalkingSpeed",4.3); this.api.setMobSetting(playerId,"baseRunningSpeed",5.6);} if(typeof this.api.setPlayerSetting==="function") this.api.setPlayerSetting(playerId,"movementSpeed",1); }catch(_){} }, durationTicks);
  }
  _applySlow(playerId, durationTicks, factor=0.3){
    try{ if(typeof this.api.applyStatusEffect==="function") this.api.applyStatusEffect(playerId,"slowness", Math.round(durationTicks/20), 2);}catch(_){}
    scheduleTimeout(()=>{ try{ if(typeof this.api.removeStatusEffect==="function") this.api.removeStatusEffect(playerId,"slowness"); }catch(_){} }, durationTicks);
  }

  executeCast(){
    const bpos=this.getBossPos(); const players=this.fight.getArenaPlayerIds();
    if(this.castType==="dash"){
      try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[];}catch(_){}
      // dash movement: teleport boss to dashTo if dashTo valid, with trail particles
      if(this.dashTo){ try{ if(typeof this.api.setPosition==="function") this.api.setPosition(this.mobId, this.dashTo); else if(typeof this.api.teleport==="function") this.api.teleport(this.mobId, this.dashTo); }catch(_){} try{ iceDashImpactFX(this.api, this.dashTo);}catch(_){} }
      // damage along corridor 20 x 3.2
      const from=this.dashFrom||bpos, to=this.dashTo||bpos; const dir=this.dashDir||[0,0,1];
      const range=20, width=1.9; const dmg = this.phase===3?260 : this.phase===2?240 : 220;
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue;
          // project onto corridor
          const vx=pp[0]-from[0], vz=pp[2]-from[2]; const dot=vx*dir[0]+vz*dir[2]; if(dot< -1 || dot > range+1) continue;
          const perpX=-dir[2], perpZ=dir[0]; const lat=Math.abs(vx*perpX + vz*perpZ); if(lat > width) continue;
          this.dealDamageTo(pid, dmg);
          try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid, dir[0]*1.1, 0.42, dir[2]*1.1);}catch(_){}
          this._applySlow(pid, 40, 0.3);
          try{ this._flying(pid, `-${dmg} FROST`, "#60A5FA", 700);}catch(_){}
        }catch(_){}
        try{ this.api.playSound(pid,"block.glass.break",0.9,0.8);}catch(_){}
      }
      this.dashDir=null; this.dashFrom=null; this.dashTo=null;
    } else if(this.castType==="iceball"){
      try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[];}catch(_){}
      const center=this.iceballPos||bpos; try{ iceballImpactFX(this.api, center);}catch(_){}
      const radius=2.4; for(const pid of players){ try{ const pp=this.api.getPosition(pid); if(!pp) continue; const dx=pp[0]-center[0], dz=pp[2]-center[2]; if(dx*dx+dz*dz <= radius*radius){ this._applyFreeze(pid, 100); try{ this._flying(pid,"FROZEN 5s! Hit to break!", "#7DD3FC", 900);}catch(_){} } }catch(_){} try{ this.api.playSound(pid,"block.glass.break",1,0.9);}catch(_){} }
      // direct hit damage light
      for(const pid of players){ try{ const pp=this.api.getPosition(pid); if(!pp) continue; const dx=pp[0]-center[0],dz=pp[2]-center[2]; if(dx*dx+dz*dz <= (radius+0.6)*(radius+0.6)) this.dealDamageTo(pid, 140); }catch(_){} }
      this.iceballPos=null;
    } else if(this.castType==="smash"){
      try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[];}catch(_){}
      const center=this.smashCenter||bpos; try{ iceSmashImpactFX(this.api, center);}catch(_){}
      const r=4; 
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue; const dx=pp[0]-center[0],dz=pp[2]-center[2]; const d=Math.sqrt(dx*dx+dz*dz); if(d > r+0.3) continue;
          const dmg = d <= 2.2 ? 250 : 120;
          this.dealDamageTo(pid, dmg);
          try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid, (dx/(d||1))*1.15, 0.55, (dz/(d||1))*1.15);}catch(_){}
          try{ this._flying(pid, `-${dmg}`, "#E0F2FE", 700);}catch(_){}
        }catch(_){}
        try{ this.api.playSound(pid,"block.stone.break",1,0.6);}catch(_){}
        try{ this.api.playSound(pid,"entity.generic.explode",1,0.7);}catch(_){}
      }
      // frozen ground 4s visual tick
      const frozenUntil=this.fight.fightTick+80;
      const frozenCenter=[center[0],center[1],center[2]];
      const tickFrozen=()=>{
        try{
          if(!this.mobId) return;
          if(this.fight.fightTick >= frozenUntil) return;
          try{ iceSmashTelegraphFX(this.api, frozenCenter);}catch(_){}
          scheduleTimeout(tickFrozen, 14);
        }catch(_){}
      };
      scheduleTimeout(tickFrozen, 10);
      this.smashCenter=null;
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
    try { if (typeof globalThis.markBossDamage === "function") globalThis.markBossDamage(playerId); } catch(_){}
    try { if (globalThis.__BOSS_SERVICE__ && typeof globalThis.__BOSS_SERVICE__.markBossDamage === "function") globalThis.__BOSS_SERVICE__.markBossDamage(playerId); } catch(_){}
    try{
      if(typeof this.api.applyHealthChange==="function") this.api.applyHealthChange(playerId, -amount, this.mobId, true);
      else if(typeof this.api.setHealth==="function" && typeof this.api.getHealth==="function"){ const cur=this.api.getHealth(playerId); if(Number.isFinite(cur)) this.api.setHealth(playerId, Math.max(0, cur-amount)); }
      else if(typeof this.api.applyDamage==="function") this.api.applyDamage(playerId, amount);
    }catch(_){}
  }

  onDeath(killerId){
    this._clearHealthBar();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try{ iceSmashImpactFX(this.api, this.getBossPos()); }catch(_){}
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid,"Eclat Glacial shattered!", "#7DD3FC", 2000); }catch(_){}
      try{ this.api.playSound(pid,"block.glass.break",1,1.2);}catch(_){}
      try{ this.api.playSound(pid,"entity.wither.death",1,0.9);}catch(_){}
    }
  }
  onDespawn(){ this._clearHealthBar(); try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){} try{ this._safeSetAi("idle",null,{});}catch(_){} }
}
// re-merge 2026-12-09T12:53:06Z
