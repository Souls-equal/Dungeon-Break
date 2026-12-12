/**
 * Ice Shard — Second Boss (Ice, per proposition-boss-endgame.md §3)
 *
 * Fantasy: ice golem that punishes standing still. Crosses the arena.
 * Stats base solo:
 *  - HP: 120 000 (50-200k range)
 *  - Contact damage: 180 (4% of 4500 HP)
 *  - Speed: 1.0 (catchable by sprinting)
 *
 * Kit prévu (base only — impl détaillée à venir):
 * 1. Ice Dash — 12s — charges 20 blocks toward top DPS, 220 dmg + slow 30% 2s
 * 2. Iceball — 8s — projectile 10 blocks/s, freeze 5s (attacks still possible)
 * 3. Ice Smash — 18s if <6 blocks — jump AoE 4 blocks, 250 center / 120 edge, frozen ground 4s
 *
 * Cette base implémente lifecycle + déplacements + annonces visibles,
 * sans les dégâts finaux. Les telegraphs réutilisent les FX existants.
 */

import { BossBase } from "./base.js";
import { setTimeout as scheduleTimeout } from "../../utils/scheduler.js";
import { BOSS_CONFIG } from "../config.js";
const CI={ gold:"#FFD700", white:"#FFFFFF", gray:"#AAAAAA", dark:"#777777", red:"#FF3B30", aqua:"#55FFFF", ice:"#7DD3FC", ice2:"#38BDF8", iceDeep:"#0EA5E9", pale:"#E0F2FE", blue:"#3B82F6" };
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
    this.nextDashTick=this.fight.fightTick + 160;
    this.nextIceballTick=this.fight.fightTick + 100;
    this.nextSmashTick=this.fight.fightTick + 220;
    this._lastTarget=null; this._nextMoveTick=this.fight.fightTick + 10;
    this.phase=1; this._nextBarTick=this.fight.fightTick + 5; this._lastBarStr="";
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid, [ic("fa-solid fa-snowflake",CI.ice), b(" ",CI.ice), b("Ice Shard",CI.ice), seg(" awakens",CI.white), seg(" !  ",CI.gold), seg("DODGE ",CI.white), b("ice",CI.pale), seg(" — keep ",CI.white), b("moving",CI.aqua), seg(" ! ",CI.gold), ic("fa-solid fa-snowflake",CI.gold)], 3000); }catch(_){}
      try{ this.api.sendMessage(pid, [ic("Damage",CI.gold), b(" ",CI.gold), b("BOSS FIGHT",CI.gold), seg(": ",CI.gray), b("Ice Shard",CI.ice), seg(" hunts the ",CI.white), b("strongest",CI.ice2), seg(" !  Dodge ",CI.white), b("DASH",CI.ice2), seg(" (",CI.gray), b("blue trail",CI.blue), seg(") — dodge ",CI.white), b("ICEBALL",CI.pale), seg(" (",CI.gray), b("freeze",CI.ice), seg(") — flee ",CI.white), b("SMASH",CI.white), seg(" (",CI.gray), b("white ring",CI.pale), seg(") !",CI.gold)]); }catch(_){}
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
      if(t >= this.castEndTick){
        this.executeCast();
        this.isCasting=false; this.castType=null;
        this._releaseBoss();
      } else return;
    }
    this._updateMovement();
    // Base only — attaques placeholder (messages +sons), dégâts réels en V2
    const dashCd = this.phase===3?180 : this.phase===2?200 : this.dashCooldown;
    const ballCd = this.phase===3?120 : this.phase===2?140 : this.iceballCooldown;
    const smashCd= this.phase===3?280 : this.phase===2?320 : this.smashCooldown;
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

  // ── Abilities (base — annonces + telegraphs légers) ──
  startDash(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="dash"; this.castEndTick=this.fight.fightTick + 18; // 0.9s telegraph
    const players=this.fight.getArenaPlayerIds();
    this._flying(players, [ic("fa-solid fa-snowflake",CI.ice2), b(" ",CI.ice2), b("ICE DASH",CI.ice2), seg(" ! ",CI.pale), ic("fa-solid fa-snowflake",CI.pale)], 1400);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [ic("fa-solid fa-triangle-exclamation",CI.ice2), b(" ",CI.ice2), b("DASH",CI.ice2), seg(": ",CI.gray), b("Blue trail",CI.blue), seg(" incoming — ",CI.white), b("sidestep",CI.aqua), seg(" !",CI.gold)]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.glass.break",0.9,1.3);}catch(_){} try{ this.api.playSound(pid,"entity.ender_dragon.growl",0.8,0.8);}catch(_){} }
    this._rootBoss();
    // TODO V2: dash vers top DPS (20 blocs), 220 dmg + slow. Pour l'instant: telegraph visuel seul.
  }
  startIceball(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="iceball"; this.castEndTick=this.fight.fightTick + 20; // 1s
    const players=this.fight.getArenaPlayerIds();
    this._flying(players, [ic("Frozen",CI.ice), seg(" ",CI.ice), b("ICEBALL",CI.ice), seg(" !  Dodge or ",CI.white), b("freeze",CI.pale), seg(" ! ",CI.gold), ic("Frozen",CI.gold)], 1400);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [ic("fa-solid fa-triangle-exclamation",CI.ice), b(" ",CI.ice), b("ICEBALL",CI.ice), seg(": ",CI.gray), seg("Incoming ",CI.white), b("freeze",CI.pale), seg(" — ",CI.gray), b("dodge",CI.aqua), seg(" !",CI.gold)]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.snow.break",1,1.0);}catch(_){} try{ this.api.playSound(pid,"entity.snow_golem.shoot",1,0.9);}catch(_){} }
    this._rootBoss();
  }
  startSmash(){
    if(this.isCasting) return;
    this.isCasting=true; this.castType="smash"; this.castEndTick=this.fight.fightTick + 24; // 1.2s (shadow)
    const players=this.fight.getArenaPlayerIds();
    this._flying(players, [ic("fa-solid fa-fire",CI.pale), seg(" ",CI.pale), b("ICE SMASH",CI.pale), seg(" !  Leave ",CI.white), b("WHITE",CI.white), seg(" ring",CI.white), seg(" ! ",CI.gold), ic("fa-solid fa-fire",CI.gold)], 1500);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [ic("fa-solid fa-triangle-exclamation",CI.pale), b(" ",CI.pale), b("SMASH",CI.pale), seg(": ",CI.gray), b("White ring",CI.white), seg(" closing — ",CI.white), b("run out",CI.ice2), seg(" !",CI.gold)]); }catch(_){}
    for(const pid of players){ try{ this.api.playSound(pid,"block.anvil.land",0.8,1.2);}catch(_){} try{ this.api.playSound(pid,"entity.iron_golem.attack",0.8,0.7);}catch(_){} }
    this._rootBoss();
  }

  executeCast(){
    // Base: pas de dégâts — V2 appliquera dégâts + FX
    // On libère juste le boss et on joue un son d'impact
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){ try{ this.api.playSound(pid,"block.glass.break",0.6,0.9);}catch(_){} }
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
    const players=this.fight.getArenaPlayerIds();
    for(const pid of players){
      try{ this._flying(pid,"Ice Shard shattered!", "#7DD3FC", 2000); }catch(_){}
      try{ this.api.playSound(pid,"block.glass.break",1,1.2);}catch(_){}
      try{ this.api.playSound(pid,"entity.wither.death",1,0.9);}catch(_){}
    }
  }
  onDespawn(){ this._clearHealthBar(); try{ this._safeSetAi("idle",null,{});}catch(_){} }
}
// re-merge 2026-12-09T12:53:06Z
