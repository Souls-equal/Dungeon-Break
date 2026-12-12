/**
 * Void Titan — Third Boss (Void)
 * Setup initial — scaffold jouable, kit à compléter
 *
 * Fantasy: void titan that manipulates space — teleports, pulls, smashes.
 * Stats base solo:
 *  - HP: 160 000
 *  - Contact damage: 200
 *  - Speed: 1.0
 *
 * Kit planned (scaffold):
 * 1. Void Rift — 10s — opens 2 rifts, explosion 5 blocks after 2s, 230 dmg
 * 2. Gravity Pull — 15s — pulls all players toward center 3s, then implosion 4 blocks 280 dmg
 * 3. Void Meteor — 20s — targeted meteor, AoE 3 blocks 250 dmg + slowness
 */

import { BossBase } from "./base.js";
import { setTimeout as scheduleTimeout } from "../../utils/scheduler.js";
import { BOSS_CONFIG } from "../config.js";
import { spawnVoidRiftTelegraph, spawnVoidPullTelegraph, spawnVoidMeteorTelegraph, clearTelegraphMeshes } from "../meshTelegraph.js";
import { voidRiftTelegraphFX, voidRiftImpactFX, voidPullTelegraphFX, voidPullVortexFX, voidPullImpactFX, voidMeteorTelegraphFX, voidMeteorImpactFX } from "../fxParticles.js";
const CV={ gold:"#FFD700", white:"#FFFFFF", gray:"#AAAAAA", dark:"#777777", red:"#FF3B30", pink:"#FF00FF", aqua:"#55FFFF", void:"#7C3AED", lilac:"#A78BFA", voidDark:"#4C1D95", purple:"#9D4EDD" };
const seg=(str,col,extra={})=>({str, style:{color:col, ...extra}});
const b=(str,col)=>seg(str,col,{fontWeight:"bold"});
const ic=(icon,col)=>({icon, style:{color:col}});

export class VoidTitan extends BossBase {
  get name() { return "Void Titan"; }
  get mobType() { return "Draugr Knight"; }
  get maxHealth() { return 160000; }
  get introColor() { return "#7C3AED"; }

  constructor(opts) {
    super(opts);
    this.phase = 1;
    this.nextRiftTick = 35;
    this.nextPullTick = 55;
    this.nextMeteorTick = 300;
    this.riftCooldown = 50;
    this.pullCooldown = 75;
    this.meteorCooldown = 400;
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
    let walk = 6.8, run = 8.4;
    if (this.phase === 2) { walk = 7.4; run = 9.0; }
    else if (this.phase === 3) { walk = 8.0; run = 9.6; }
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
    if (this.isCasting && this.castType!=="rift" && this.castType!=="pull") return;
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

  _buildBar(hpPct, hpCur, hpMax) {
    const pct=Math.max(0,Math.min(1,hpPct??1)); const barLen=20; const filled=Math.round(pct*barLen); const empty=barLen-filled; const bar="█".repeat(filled)+"░".repeat(empty); const pctStr=`${Math.round(pct*100)}%`;
    let barColor="#7C3AED"; let nameColor=this.introColor;
    if (this.phase===2) barColor="#A78BFA"; if (this.phase===3) barColor="#4C1D95";
    if (pct<0.35) barColor="#4C1D95"; else if(pct<0.65) barColor="#7C3AED";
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
    const phaseLabel=this.phase===1?"":this.phase===2?" — Void Overload":" — SINGULARITY";
    for(const pid of players){ try{ this.api.setClientOption(pid,"middleTextTop",[{str:`${this.name}${phaseLabel} `,style:{color:nameColor,fontWeight:"bold"}},{str:bar,style:{color:barColor,fontWeight:"bold"}},{str:` ${pctStr}${hpStr}`,style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){} }
  }
  clearForPlayer(playerId){ try{ this.api.setClientOption(playerId,"middleTextTop",[]);}catch(_){} try{ this.api.setClientOption(playerId,"middleTextUpper",[]);}catch(_){} try{ this.api.setClientOption(playerId,"middleTextLower",[]);}catch(_){} }
  _clearHealthBar(){ try{ const ids=typeof this.api.getPlayerIds==="function"?this.api.getPlayerIds():[]; for(const pid of ids){ try{ this.api.setClientOption(pid,"middleTextTop",[]);}catch(_){} } }catch(_){} try{ const aids=this.fight.getArenaPlayerIds(); for(const pid of aids){ try{ this.api.setClientOption(pid,"middleTextTop",[]);}catch(_){} try{ this.api.setClientOption(pid,"middleTextUpper",[]);}catch(_){} try{ this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} } }catch(_){} }

  _checkPhaseTransition(){
    const hpPct=this.getHpPct(); if(hpPct===null) return;
    if(this.phase===1 && hpPct < 0.60){
      this.phase=2;
      const players=this.fight.getArenaPlayerIds();
      this._flying(players, [ic("VoidJump",CV.void), seg(" ",CV.void), b("VOID OVERLOAD",CV.void), seg(" — ",CV.gray), b("Faster",CV.lilac), seg(" ! ",CV.gold), ic("VoidJump",CV.gold)], 2600);
      for(const pid of players){
        try{ this.api.sendMessage(pid, [ic("fa-solid fa-caret-right",CV.void), b(" ",CV.void), b("PHASE 2",CV.void), seg(": ",CV.gray), b("Void",CV.void), seg(" fractures — ",CV.white), b("rifts",CV.lilac), seg(" & ",CV.white), b("gravity",CV.voidDark), seg(" accelerate",CV.white), seg(" !",CV.gold)]); }catch(_){}
        try{ this.api.playSound(pid, "entity.wither.spawn", 1, 0.7);}catch(_){}
        try{ this.api.setClientOption(pid,"middleTextUpper",[ic("VoidJump",CV.void), b(" ",CV.void), b("VOID OVERLOAD",CV.void)]); }catch(_){}
        try{ this.api.setClientOption(pid,"middleTextLower",[b("Gravity",CV.lilac), seg(" intensifies",CV.white), seg(" !",CV.gold)]); }catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 52); }catch(_){}
      }
      this._ensureCombatSpeed(); this._lastBarStr=""; this._updateHealthBar();
    } else if(this.phase===2 && hpPct < 0.30){
      this.phase=3;
      const players=this.fight.getArenaPlayerIds();
      this._flying(players, [ic("fa-solid fa-star",CV.voidDark), seg(" ",CV.voidDark), b("SINGULARITY",CV.voidDark), seg(" — ",CV.gray), b("No Escape",CV.red), seg(" ! ",CV.gold), ic("fa-solid fa-star",CV.gold)], 3000);
      for(const pid of players){
        try{ this.api.sendMessage(pid, [ic("fa-solid fa-star",CV.voidDark), b(" ",CV.voidDark), b("FINAL",CV.voidDark), seg(": ",CV.gray), b("SINGULARITY",CV.voidDark), seg(" — ",CV.gray), seg("all ",CV.white), b("cooldowns",CV.lilac), seg(" shortened",CV.white), seg(" !",CV.gold), seg("  Survive the ",CV.white), b("void",CV.void), seg(" !",CV.gold)]); }catch(_){}
        try{ this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.6);}catch(_){}
        try{ this.api.setClientOption(pid,"middleTextUpper",[ic("fa-solid fa-star",CV.voidDark), b(" ",CV.voidDark), b("SINGULARITY",CV.voidDark)]); }catch(_){}
        try{ this.api.setClientOption(pid,"middleTextLower",[b("THE VOID",CV.voidDark), seg(" CONSUMES",CV.pink), seg(" !",CV.gold)]); }catch(_){}
        try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid,0,0.4,0);}catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 60); }catch(_){}
      }
      this._ensureCombatSpeed(); this._lastBarStr=""; this._updateHealthBar();
    }
  }

  onSpawn(mobId){
    super.onSpawn(mobId);
    this.nextRiftTick=this.fight.fightTick + 35;
    this.nextPullTick=this.fight.fightTick + 55;
    this.nextMeteorTick=this.fight.fightTick + 300;
    this._lastTarget=null; this._nextMoveTick=this.fight.fightTick + 10;
    this.phase=1; this._nextBarTick=this.fight.fightTick + 5; this._lastBarStr="";
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid, [ic("VoidJump",CV.void), b(" ",CV.void), b("Void Titan",CV.void), seg(" awakens",CV.white), seg(" !  ",CV.gold), b("Void",CV.void), seg(" consumes ",CV.white), b("all",CV.lilac), seg(" ! ",CV.gold), ic("VoidJump",CV.gold)], 3000); }catch(_){}
      try{ this.api.setClientOption(pid,"middleTextUpper",[ic("VoidJump",CV.void), b(" ",CV.void), b("VOID",CV.void), seg(" FIGHT",CV.white), seg(" !",CV.gold)]); }catch(_){}
      try{ this.api.setClientOption(pid,"middleTextLower",[b("Reality",CV.lilac), seg(" bends",CV.white), seg(" !",CV.gold)]); }catch(_){}
      try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 40); }catch(_){}
      try{ this.api.playSound(pid,"block.portal.ambient",1,0.8);}catch(_){}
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
      if(this.castType==="rift" && this._pulse%8===0){
        for(const rp of (this._riftPositions||[])){ try{ voidRiftTelegraphFX(this.api, rp); }catch(_){} }
      }
      if(this.castType==="pull"){
        // Gravity Pull continu: tire chaque tick vers le centre via api.setVelocity
        try{
          const center=BOSS_CONFIG.arena.center || this.getBossPos();
          const players=this.fight.getArenaPlayerIds();
          for(const pid of players){
            try{
              const pp=this.api.getPosition(pid);
              if(!pp) continue;
              // vérif arène — on tire seulement si dans l'arène
              const dx=center[0]-pp[0], dy=center[1]-pp[1], dz=center[2]-pp[2];
              const dist=Math.sqrt(dx*dx+dy*dy+dz*dz)||1;
              // seuil: si déjà au centre (<1 bloc) on ne pousse plus
              if(dist < 1) continue;
              // vecteur normalisé * force; force augmente avec le temps (pulse)
              const strength = Math.min(14, 5 + this._pulse*0.45);
              const vx=(dx/dist)*strength, vy=(dy/dist)*strength*0.35 + 0.4, vz=(dz/dist)*strength;
              if(typeof this.api.setVelocity==="function") this.api.setVelocity(pid, vx, vy, vz);
              else if(typeof this.api.setPlayerVelocity==="function") this.api.setPlayerVelocity(pid, vx, vy, vz);
              else if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid, vx*0.18, vy*0.18, vz*0.18);
            }catch(_){}
          }
        }catch(_){}
        if(this._pulse%6===0){
          const center=BOSS_CONFIG.arena.center || this.getBossPos();
          try{ voidPullVortexFX(this.api, center); }catch(_){}
        }
      }
      if(this.castType==="meteor" && this._pulse%7===0){
        const mp=this._meteorPos||this.getBossPos();
        try{ voidMeteorTelegraphFX(this.api, mp); }catch(_){}
      }
      if(t >= this.castEndTick){
        this.executeCast();
        this.isCasting=false; this.castType=null; this._pulse=0;
        this._releaseBoss();
      } else {
        // Keep moving during rift/pull zone attacks
        if(this.castType==="rift" || this.castType==="pull"){ try{ this._updateMovement(); }catch(_){} }
        return;
      }
    }
    this._updateMovement();
    const riftCd = this.phase===3?35 : this.phase===2?42 : this.riftCooldown;
    const pullCd = this.phase===3?55 : this.phase===2?65 : this.pullCooldown;
    const meteorCd= this.phase===3?300 : this.phase===2?350 : this.meteorCooldown;
    if(t >= this.nextRiftTick){ this.startRift(); this.nextRiftTick = t + riftCd + (Math.random()*40|0); return; }
    if(t >= this.nextPullTick){ this.startPull(); this.nextPullTick = t + pullCd + (Math.random()*30|0); return; }
    if(t >= this.nextMeteorTick){ this.startMeteor(); this.nextMeteorTick = t + meteorCd + (Math.random()*30|0); return; }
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

  // ── Abilities — scaffold (télégraph + dégâts basiques, FX à enrichir) ──
  startRift(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="rift"; this.castEndTick=this.fight.fightTick + 28; this._pulse=0;
    const players=this.fight.getArenaPlayerIds();
    this._flying(players, [ic("fa-solid fa-arrows-rotate",CV.void), b(" ",CV.void), b("VOID RIFT",CV.void), seg(" !  Leave ",CV.white), b("purple",CV.lilac), seg(" circles",CV.white), seg(" ! ",CV.gold), ic("fa-solid fa-arrows-rotate",CV.gold)], 1400);
    for(const pid of players) try{ this.api.playSound(pid,"block.portal.travel",0.9,0.8);}catch(_){}
    // Zone attack: do not root — keep moving while casting
    try{ this._ensureCombatSpeed(); }catch(_){}
    // telegraph positions: 2 random near players
    this._riftPositions = [];
    for(const pid of players.slice(0,2)){
      try{ const pp=this.api.getPosition(pid); if(pp) this._riftPositions.push([pp[0], this.getBossPos()[1], pp[2]]); }catch(_){}
    }
    if(this._riftPositions.length===0) this._riftPositions.push([this.getBossPos()[0]+5, this.getBossPos()[1], this.getBossPos()[2]]);
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    for(const rp of this._riftPositions){
      try{ const ids=spawnVoidRiftTelegraph(this.api, rp); if(ids&&ids.length) this.activeMeshIds.push(...ids); }catch(_){}
      try{ voidRiftTelegraphFX(this.api, rp); }catch(_){}
    }
  }
  startPull(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="pull"; this.castEndTick=this.fight.fightTick + 32; this._pulse=0;
    const players=this.fight.getArenaPlayerIds();
    this._flying(players, [ic("fa-solid fa-cloud-bolt",CV.lilac), seg(" ",CV.lilac), b("GRAVITY PULL",CV.lilac), seg(" !  Resist the ",CV.white), b("center",CV.aqua), seg(" ! ",CV.gold), ic("fa-solid fa-cloud-bolt",CV.gold)], 1600);
    for(const pid of players) try{ this.api.playSound(pid,"entity.wither.spawn",0.7,1.1);}catch(_){}
    // Zone attack: do not root — keep moving while casting
    try{ this._ensureCombatSpeed(); }catch(_){}
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try{ const center=BOSS_CONFIG.arena.center || this.getBossPos(); const ids=spawnVoidPullTelegraph(this.api, center); if(ids&&ids.length) this.activeMeshIds.push(...ids); voidPullTelegraphFX(this.api, center); voidPullVortexFX(this.api, center); }catch(_){}
  }
  startMeteor(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="meteor"; this.castEndTick=this.fight.fightTick + 26; this._pulse=0;
    const players=this.fight.getArenaPlayerIds();
    const tgt=players[Math.floor(Math.random()*Math.max(1,players.length))] || null;
    if(tgt){ try{ const pp=this.api.getPosition(tgt); if(pp) this._meteorPos=[pp[0], this.getBossPos()[1], pp[2]]; }catch(_){} }
    if(!this._meteorPos) this._meteorPos=[...this.getBossPos()];
    this._flying(players, [ic("fa-solid fa-fire",CV.voidDark), seg(" ",CV.voidDark), b("VOID METEOR",CV.voidDark), seg(" !  Dodge the ",CV.white), b("impact",CV.red), seg(" ! ",CV.gold), ic("fa-solid fa-fire",CV.gold)], 1500);
    for(const pid of players) try{ this.api.playSound(pid,"entity.ender_dragon.flap",0.8,0.9);}catch(_){}
    this._rootBoss();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try{ const ids=spawnVoidMeteorTelegraph(this.api, this._meteorPos); if(ids&&ids.length) this.activeMeshIds.push(...ids); voidMeteorTelegraphFX(this.api, this._meteorPos); }catch(_){}
  }

  executeCast(){
    const players=this.fight.getArenaPlayerIds();
    const bpos=this.getBossPos();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    if(this.castType==="rift"){
      const dmg = this.phase===3?270 : this.phase===2?250 : 230;
      for(const rpos of (this._riftPositions||[])){
        try{ this.api.playSound(rpos, "entity.generic.explode", 1, 0.6);}catch(_){}
        try{ voidRiftImpactFX(this.api, rpos); }catch(_){}
        for(const pid of players){
          try{
            const pp=this.api.getPosition(pid); if(!pp) continue;
            const dx=pp[0]-rpos[0], dz=pp[2]-rpos[2];
            if(dx*dx+dz*dz <= 36){ // radius 6? legacy says 5 blocs ~25, use 6²=36
              this.dealDamageTo(pid, dmg);
              try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid, dx*0.1, 0.45, dz*0.1);}catch(_){}
              try{ this._flying(pid, `-${dmg}`, "#7C3AED", 700);}catch(_){}
            }
          }catch(_){}
        }
      }
      this._riftPositions=null;
    } else if(this.castType==="pull"){
      // Pull vers centre puis implosion
      const center=BOSS_CONFIG.arena.center || bpos;
      const implDmg = this.phase===3?320 : this.phase===2?300 : 280;
      try{ voidPullImpactFX(this.api, center); }catch(_){}
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue;
          // pull léger: impulse vers centre
          const dx=center[0]-pp[0], dz=center[2]-pp[2];
          const len=Math.sqrt(dx*dx+dz*dz)||1;
          try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid, dx/len*1.6, 0.15, dz/len*1.6);}catch(_){}
        }catch(_){}
      }
      // implosion après 0.3s? direct pour scaffold: check distance centre
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue;
          const dx=pp[0]-center[0], dz=pp[2]-center[2];
          if(dx*dx+dz*dz <= 25){ // radius 5 -> implosion
            this.dealDamageTo(pid, implDmg);
            try{ this._flying(pid, `-${implDmg} PULL`, "#A78BFA", 700);}catch(_){}
          }
        }catch(_){}
        try{ this.api.playSound(pid,"block.beacon.deactivate",0.9,0.7);}catch(_){}
      }
    } else if(this.castType==="meteor"){
      const center=this._meteorPos||bpos;
      const dmg = this.phase===3?290 : this.phase===2?270 : 250;
      try{ voidMeteorImpactFX(this.api, center); }catch(_){}
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid); if(!pp) continue;
          const dx=pp[0]-center[0], dz=pp[2]-center[2];
          if(dx*dx+dz*dz <= 16){ // radius 4? spec 3, use 4
            this.dealDamageTo(pid, dmg);
            try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid, dx*0.12, 0.5, dz*0.12);}catch(_){}
            try{ this.api.setClientOption(pid,"middleTextLower",[{str:"Slowed!",style:{color:"#4C1D95"}}]); scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 40);}catch(_){}
            try{ this._flying(pid, `-${dmg}`, "#4C1D95", 700);}catch(_){}
          }
        }catch(_){}
        try{ this.api.playSound(pid,"entity.generic.explode",0.8,0.8);}catch(_){}
      }
      this._meteorPos=null;
    } else {
      for(const pid of players){ try{ this.api.playSound(pid,"block.portal.ambient",0.6,1.0);}catch(_){} }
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
    try{ this.api.playSound(this.getBossPos(), "block.portal.travel", 1, 0.6);}catch(_){}
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid,"Void Titan dissipated!", "#7C3AED", 2000); }catch(_){}
      try{ this.api.playSound(pid,"entity.wither.death",1,0.7);}catch(_){}
    }
  }
  onDespawn(){ this._clearHealthBar(); try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){} try{ this._safeSetAi("idle",null,{});}catch(_){} }
}
