/**
 * Golem Guardian — First Boss
 * Stone/rune theme, easy to read but punishing if ignored.
 *
 * MCP-enhanced visuals (bloxd-mcp v5.1.0):
 * - Mesh telegraphs: floor decals (51-box stomp ring + 44-box slam corridor)
 * - Particle FX: 7 custom PRESETS in particles/config.js
 *
 * Mechanics:
 * 1. Seismic Stomp — circular AoE radius 8, 2s telegraph
 * 2. Frontal Slam — corridor 12x4, 1s telegraph, aimed at closest player / facing
 * Enrage <50% HP: faster cooldowns + faster movement.
 *
 * Movement AI (round arena):
 * - Uses Mob AI states: chasing / walkingToPosition / idle / disabled
 * - When free: chasing closest player in arena (live pursuit)
 * - When no target: patrols to arena center
 * - During casts: disabled+hold to root, restores speed+chase after.
 */

import { BossBase } from "./base.js";
import { setTimeout as scheduleTimeout } from "../../utils/scheduler.js";
import { BOSS_CONFIG } from "../config.js";
import { spawnStompTelegraph, spawnSlamTelegraph, clearTelegraphMeshes } from "../meshTelegraph.js";
import { stompChargeFX, stompWarningFX, stompImpactFX, slamTelegraphFX, slamImpactFX } from "../fxParticles.js";

export class GolemGuardian extends BossBase {
  get name() { return "Golem Guardian"; }
  get mobType() { return "Cave Golem"; }
  get maxHealth() { return 1400; }
  get introColor() { return "#8B7355"; }

  constructor(opts) {
    super(opts);
    this.nextStompTick = 120; // 6s
    this.nextSlamTick = 80;   // 4s
    this.stompCooldown = 200; // 10s
    this.slamCooldown = 140;  // 7s
    this.isCasting = false;
    this.castEndTick = 0;
    this.castType = null;
    this.activeMeshIds = [];
    this.slamDir = null;
    this._pulse = 0;
    // Movement
    this._lastTarget = null;
    this._nextMoveTick = 0;
  }

  // ── helper: flying text only (no chat) ──────────────────────────
  _flying(playerIds, text, color = "#FFFFFF", lifetimeMs = 1200) {
    const ids = Array.isArray(playerIds) ? playerIds : [playerIds];
    for (const pid of ids) {
      try {
        if (typeof this.api.sendFlyingMiddleMessage === "function") {
          this.api.sendFlyingMiddleMessage(pid, [{ str: text, style: { color, fontWeight: "bold" } }], 0, lifetimeMs);
        } else if (typeof this.api.sendFlyingMessage === "function") {
          this.api.sendFlyingMessage(pid, text);
        } else {
          this.api.setClientOption(pid, "middleTextUpper", [{ str: text, style: { color, fontWeight: "bold" } }]);
          scheduleTimeout(() => { try{ this.api.setClientOption(pid, "middleTextUpper","");}catch(_){} }, Math.round(lifetimeMs/50));
        }
      } catch(_) {}
    }
  }

  // ── AI helpers ──────────────────────────────────────────────────
  _logAi(where, err) {
    try { this.api.log(`[GolemAI][${where}] ${err && err.stack ? err.stack : err}`); } catch(_){}
  }

  _safeSetAi(state, params, opts) {
    if (!this.mobId || typeof this.api.setMobAiState !== "function") return false;
    try {
      this.api.setMobAiState(this.mobId, state, params, opts);
      return true;
    } catch (e) {
      this._logAi(`setAi ${state}`, e && e.message ? e.message : e);
      return false;
    }
  }

  _ensureCombatSpeed(enraged = false) {
    if (!this.mobId) return;
    const walk = enraged ? 0.58 : 0.44;
    const run = enraged ? 0.82 : 0.62;
    try { if (typeof this.api.setMobSetting === "function") {
      this.api.setMobSetting(this.mobId, "baseWalkingSpeed", walk);
      this.api.setMobSetting(this.mobId, "baseRunningSpeed", run);
      // Ensure stoppingRadius sane for walkingToPosition fallback
      try { this.api.setMobSetting(this.mobId, "stoppingRadius", 1.2); } catch(_){}
      try { this.api.setMobSetting(this.mobId, "minFollowingDistance", 2.0); } catch(_){}
      try { this.api.setMobSetting(this.mobId, "maxFollowingDistance", 32); } catch(_){}
    }} catch(e){ this._logAi("ensureSpeed", e); }
  }

  _rootBoss() {
    // Root via both speed 0 and disabled hold (most reliable)
    try { if (typeof this.api.setMobSetting === "function") {
      this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0);
      this.api.setMobSetting(this.mobId, "baseRunningSpeed", 0);
    }} catch(_){}
    // disabled = no awareness, won't chase even if hit
    if (!this._safeSetAi("disabled", null, { hold: true })) {
      this._safeSetAi("idle", null, { hold: true });
    }
  }

  _releaseBoss(enraged = false) {
    this._ensureCombatSpeed(enraged);
    // Release hold — set to idle briefly then chase on next movement tick
    try {
      if (typeof this.api.setMobAiState === "function") {
        // Clear hold by setting a normal state
        this._safeSetAi("idle", null, null);
      }
    } catch(_){}
    this._nextMoveTick = this.fight.fightTick + 1; // re-chase immediately
  }

  _pickClosestTarget() {
    try {
      const players = this.fight.getArenaPlayerIds();
      if (!players || players.length === 0) return null;
      let best = null, bestDist = Infinity;
      const bpos = this.getBossPos();
      for (const pid of players) {
        try {
          const pp = this.api.getPosition(pid);
          if (!pp) continue;
          const dx = pp[0] - bpos[0], dz = pp[2] - bpos[2];
          const d = dx*dx + dz*dz; // ignore y for chase
          if (d < bestDist) { bestDist = d; best = pid; }
        } catch(_){}
      }
      return best;
    } catch(_){ return null; }
  }

  _updateMovement(enraged = false) {
    if (!this.mobId) return;
    if (this.isCasting) return; // don't move while casting
    const t = this.fight.fightTick;
    if (t < this._nextMoveTick) return;
    this._nextMoveTick = t + 12; // re-evaluate every 0.6s

    const target = this._pickClosestTarget();
    if (!target) {
      // Patrol to center if no players (shouldn't happen, but keeps boss moving for visuals)
      const center = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.bossSpawn;
      // walkingToPosition needs pos: [x,y,z]
      if (!this._safeSetAi("walkingToPosition", { pos: center }, null)) {
        this._safeSetAi("idle", null, null);
      }
      this._lastTarget = null;
      return;
    }
    // Chase live target — best for round arena, dodgeable
    if (target !== this._lastTarget || t % 24 === 0) {
      // Try chasing first, fallback to following / runningToPosition
      let ok = this._safeSetAi("chasing", { targetId: target }, null);
      if (!ok) ok = this._safeSetAi("following", { targetId: target }, null);
      if (!ok) {
        try {
          const tp = this.api.getPosition(target);
          if (tp) ok = this._safeSetAi("runningToPosition", { pos: tp }, null);
        } catch(_){}
      }
      if (ok) this._lastTarget = target;
    }
    // Ensure speed stays correct (in case something reset it)
    this._ensureCombatSpeed(enraged);
  }

  onSpawn(mobId) {
    super.onSpawn(mobId);
    this.nextStompTick = this.fight.fightTick + 120;
    this.nextSlamTick = this.fight.fightTick + 80;
    this._lastTarget = null;
    this._nextMoveTick = this.fight.fightTick + 10;

    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try { this._flying(pid, "Golem Guardian awakens!", "#8B7355", 1800); } catch(_){}
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 1, 0.6); } catch(_){}
      try { this.api.playSound(pid, "block.stone.place", 1, 0.7); } catch(_){}
    }
    try { stompChargeFX(this.api, this.getBossPos()); } catch(_){}
    try { stompWarningFX(this.api, this.getBossPos()); } catch(_){}

    // Init speed + AI after 1 tick (mob exists then) — ensure movement immediately
    scheduleTimeout(() => {
      try {
        this._ensureCombatSpeed(false);
        // Kickstart chase
        this._nextMoveTick = this.fight.fightTick;
        this._updateMovement(false);
      } catch(e){ this._logAi("onSpawn speed/ai", e); }
    }, 15);

    // Brief intro root (0.8s) then release
    try {
      this._rootBoss();
      scheduleTimeout(() => {
        try { this._releaseBoss(false); } catch(_){}
      }, 16);
    } catch(_){
      try {
        this.api.setMobSetting(mobId, "baseWalkingSpeed", 0);
        scheduleTimeout(() => {
          try { this._ensureCombatSpeed(false); } catch(_){}
        }, 16);
      } catch(_){}
    }
  }

  tick() {
    super.tick();
    if (!this.mobId) return;
    const t = this.fight.fightTick;

    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;

    // Pulse visuals during cast
    if (this.isCasting) {
      this._pulse++;
      if (this.castType === "stomp" && this._pulse % 10 === 0) {
        try { stompChargeFX(this.api, this.getBossPos()); } catch(_){}
        if (this._pulse % 20 === 0) try { stompWarningFX(this.api, this.getBossPos()); } catch(_){}
      }
      if (this.castType === "slam" && this._pulse % 7 === 0) {
        try { if(this.slamDir) slamTelegraphFX(this.api, this.getBossPos(), this.slamDir); } catch(_){}
      }
      if (t >= this.castEndTick) {
        this.executeCast();
        this.isCasting = false;
        this.castType = null;
        this._pulse = 0;
        this._releaseBoss(enraged);
      } else {
        return; // stay rooted
      }
    }

    // Movement heartbeat when not casting
    this._updateMovement(enraged);

    const stompCd = enraged ? 120 : this.stompCooldown;
    const slamCd = enraged ? 100 : this.slamCooldown;

    if (t >= this.nextStompTick) {
      this.startStomp();
      this.nextStompTick = t + stompCd + (Math.random() * 40 | 0);
      return;
    }
    if (t >= this.nextSlamTick) {
      this.startSlam();
      this.nextSlamTick = t + slamCd + (Math.random() * 30 | 0);
      return;
    }
  }

  getHpPct() {
    try {
      if (!this.mobId || typeof this.api.getMobSetting !== "function") return null;
      const cur = this.api.getMobSetting(this.mobId, "health", false);
      const max = this.api.getMobSetting(this.mobId, "maxHealth", true);
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0) return cur / max;
      if (typeof this.api.getHealth === "function") {
        const h = this.api.getHealth(this.mobId);
        if (Number.isFinite(h)) return h / this.maxHealth;
      }
    } catch(_) {}
    return null;
  }

  getBossPos() {
    try { const p = this.api.getPosition(this.mobId); if (p && p.length >= 3) return p; } catch(_){}
    return BOSS_CONFIG.arena.bossSpawn;
  }

  // ── STOMP ── 2s telegraph, radius 8 ─────────────────────────────
  startStomp() {
    if (this.isCasting) return;
    this.isCasting = true;
    this.castType = "stomp";
    this.castEndTick = this.fight.fightTick + 40;
    this._pulse = 0;

    const pos = this.getBossPos();
    const players = this.fight.getArenaPlayerIds();

    this._flying(players, "SEISMIC STOMP!", "#FF1A1A", 1500);

    for (const pid of players) {
      try { this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.55); } catch(_){}
      try { this.api.playSound(pid, "block.anvil.land", 1, 0.7); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 0.8, 0.6); } catch(_){}
    }

    try {
      clearTelegraphMeshes(this.api, this.activeMeshIds);
      this.activeMeshIds = spawnStompTelegraph(this.api, pos);
    } catch(e){ try{ this.api.log(`[Golem] stomp mesh fail: ${e && e.message?e.message:e}`);}catch(_){} }

    try { stompChargeFX(this.api, pos); } catch(_){}
    try { stompWarningFX(this.api, pos); } catch(_){}

    this._rootBoss();
  }

  executeStomp() {
    const pos = this.getBossPos();
    const radius = 8;
    const damage = 14;

    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}

    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;
    this._ensureCombatSpeed(enraged);

    try { stompImpactFX(this.api, pos); } catch(_){}
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.generic.explode", 1, 0.65); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.5); } catch(_){}
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 0.7, 0.8); } catch(_){}
    }

    for (const pid of players) {
      try {
        const pp = this.api.getPosition(pid);
        if (!pp) continue;
        const dx = pp[0] - pos[0], dz = pp[2] - pos[2];
        const dist = Math.sqrt(dx*dx + dz*dz);
        if (dist <= radius) {
          this.dealDamageTo(pid, damage);
          const nx = dx / (dist || 1), nz = dz / (dist || 1);
          try {
            if (typeof this.api.applyImpulse === "function") this.api.applyImpulse(pid, nx * 1.35, 0.58, nz * 1.35);
            else if (typeof this.api.setVelocity === "function") this.api.setVelocity(pid, nx * 1.35, 0.58, nz * 1.35);
          } catch(_){}
          try { this._flying(pid, `-${damage}`, "#FF3B30", 700); } catch(_){}
        }
      } catch(_){}
    }
  }

  // ── SLAM ── 1s telegraph, corridor 12x4 ─────────────────────────
  startSlam() {
    if (this.isCasting) return;
    this.isCasting = true;
    this.castType = "slam";
    this.castEndTick = this.fight.fightTick + 20;
    this._pulse = 0;

    const pos = this.getBossPos();
    const dir = this.getBossDirection() || [0,0,1];
    this.slamDir = dir;
    const players = this.fight.getArenaPlayerIds();

    this._flying(players, "FRONTAL SLAM!", "#FF6B00", 1200);
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.iron_golem.attack", 1, 0.85); } catch(_){}
      try { this.api.playSound(pid, "block.wood.break", 0.8, 1.0); } catch(_){}
    }

    try {
      clearTelegraphMeshes(this.api, this.activeMeshIds);
      this.activeMeshIds = spawnSlamTelegraph(this.api, pos, dir);
    } catch(e){ try{ this.api.log(`[Golem] slam mesh fail: ${e && e.message?e.message:e}`);}catch(_){} }

    try { slamTelegraphFX(this.api, pos, dir); } catch(_){}

    this._rootBoss();
  }

  executeSlam() {
    const pos = this.getBossPos();
    const damage = 10;
    const range = 12;
    const width = 2;

    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}
    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;
    this._ensureCombatSpeed(enraged);

    let dir = this.slamDir || this.getBossDirection();
    if (!dir) dir = [0,0,1];

    try { slamImpactFX(this.api, pos, dir); } catch(_){}

    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try {
        const pp = this.api.getPosition(pid);
        if (!pp) continue;
        const vx = pp[0] - pos[0], vz = pp[2] - pos[2];
        const dot = vx * dir[0] + vz * dir[2];
        if (dot < 0 || dot > range) continue;
        const perpX = -dir[2], perpZ = dir[0];
        const lateral = Math.abs(vx * perpX + vz * perpZ);
        if (lateral > width) continue;
        this.dealDamageTo(pid, damage);
        try { if (typeof this.api.applyImpulse === "function") this.api.applyImpulse(pid, dir[0]*1.2, 0.48, dir[2]*1.2); } catch(_){}
        try { this._flying(pid, `-${damage}`, "#FF6B00", 700); } catch(_){}
      } catch(_){}
    }
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 1, 1.0); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.9); } catch(_){}
    }
    this.slamDir = null;
  }

  executeCast() {
    if (this.castType === "stomp") this.executeStomp();
    else if (this.castType === "slam") this.executeSlam();
  }

  getBossDirection() {
    try {
      if (typeof this.api.getMobSetting === "function") {
        const yaw = this.api.getMobSetting(this.mobId, "yaw", false);
        if (Number.isFinite(yaw)) {
          const rad = yaw * Math.PI / 180;
          return [Math.sin(rad), 0, Math.cos(rad)];
        }
      }
      const players = this.fight.getArenaPlayerIds();
      let closest=null, bestDist=Infinity;
      const bpos=this.getBossPos();
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid);
          if(!pp) continue;
          const dx=pp[0]-bpos[0], dz=pp[2]-bpos[2];
          const d=dx*dx+dz*dz;
          if(d<bestDist){ bestDist=d; closest=pp; }
        }catch(_){}
      }
      if(closest){
        const dx=closest[0]-bpos[0], dz=closest[2]-bpos[2];
        const len=Math.sqrt(dx*dx+dz*dz)||1;
        return [dx/len,0,dz/len];
      }
    } catch(_){}
    return [0,0,1];
  }

  dealDamageTo(playerId, amount) {
    try {
      if (typeof this.api.applyHealthChange === "function") this.api.applyHealthChange(playerId, -amount, this.mobId, true);
      else if (typeof this.api.setHealth === "function" && typeof this.api.getHealth === "function") {
        const cur=this.api.getHealth(playerId);
        if(Number.isFinite(cur)) this.api.setHealth(playerId, Math.max(0, cur - amount));
      } else if (typeof this.api.applyDamage === "function") this.api.applyDamage(playerId, amount);
    } catch(_){}
  }

  onDeath(killerId) {
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try { this._flying(pid, "Golem Guardian defeated!", "#FFD700", 2000); } catch(_){}
      try { this.api.playSound(pid, "entity.wither.death", 1, 0.8); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.5); } catch(_){}
    }
    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}
    try { stompImpactFX(this.api, this.getBossPos()); } catch(_){}
    // Release AI cleanly
    try { this._safeSetAi("idle", null, null); } catch(_){}
  }

  onDespawn(){
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try { this._safeSetAi("idle", null, null); } catch(_){}
  }
}
