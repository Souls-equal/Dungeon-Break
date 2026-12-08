/**
 * Golem Guardian — First Boss
 * Stone/rune theme, easy to read but punishing if ignored.
 *
 * MCP-enhanced visuals (bloxd-mcp v5.1.0):
 * - Mesh telegraphs: floor decals (51-box stomp ring + 44-box slam corridor)
 *   generated via Mesh Studio & exported as Box entities with emissive glow.
 * - Particle FX: 7 custom PRESETS in particles/config.js (golemStompCharge etc.)
 *   authored from Particle Studio shapes (circle, dashed-circle, ring-of-stars...).
 *
 * Mechanics:
 * 1. Seismic Stomp — circular AoE radius 8, 2s telegraph
 * 2. Frontal Slam — corridor 12x4, 1s telegraph, aimed at closest player / facing
 * Enrage <50% HP: faster cooldowns.
 *
 * No chat messages. English only. Visual communication via:
 *   meshes + particles + flyingMiddleMessage + sounds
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
          // fallback: middleText (still not chat)
          this.api.setClientOption(pid, "middleTextUpper", [{ str: text, style: { color, fontWeight: "bold" } }]);
          scheduleTimeout(() => { try{ this.api.setClientOption(pid, "middleTextUpper","");}catch(_){} }, Math.round(lifetimeMs/50));
        }
      } catch(_) {}
    }
  }

  onSpawn(mobId) {
    super.onSpawn(mobId);
    this.nextStompTick = this.fight.fightTick + 120;
    this.nextSlamTick = this.fight.fightTick + 80;

    const players = this.fight.getArenaPlayerIds();
    // Intro flying message (English only)
    for (const pid of players) {
      try { this._flying(pid, "Golem Guardian awakens!", "#8B7355", 1800); } catch(_){}
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 1, 0.6); } catch(_){}
      try { this.api.playSound(pid, "block.stone.place", 1, 0.7); } catch(_){}
    }
    // Intro stone burst at spawn
    try { stompChargeFX(this.api, this.getBossPos()); } catch(_){}
    try { stompWarningFX(this.api, this.getBossPos()); } catch(_){}

    // Brief root for intro
    try {
      this.api.setMobSetting(mobId, "baseWalkingSpeed", 0);
      scheduleTimeout(() => {
        try { this.api.setMobSetting(mobId, "baseWalkingSpeed", 0.32 * 0.9); } catch(_) {}
        try { this.api.setMobSetting(mobId, "baseRunningSpeed", 0.35 * 0.9); } catch(_) {}
      }, 30);
    } catch(_) {}
  }

  tick() {
    super.tick();
    if (!this.mobId) return;
    const t = this.fight.fightTick;

    // Pulse visuals during cast (so player sees it animate)
    if (this.isCasting) {
      this._pulse++;
      if (this.castType === "stomp" && this._pulse % 10 === 0) {
        try { stompChargeFX(this.api, this.getBossPos()); } catch(_){}
        if (this._pulse % 20 === 0) try { stompWarningFX(this.api, this.getBossPos()); } catch(_){}
      }
      if (this.castType === "slam" && this._pulse % 7 === 0) {
        try { if(this.slamDir) slamTelegraphFX(this.api, this.getBossPos(), this.slamDir); } catch(_){}
      }
      if (t < this.castEndTick) return;
      if (t >= this.castEndTick) {
        this.executeCast();
        this.isCasting = false;
        this.castType = null;
        this._pulse = 0;
      }
    }

    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;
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

    // Flying warning (English only)
    this._flying(players, "SEISMIC STOMP!", "#FF1A1A", 1500);

    // Sounds
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.55); } catch(_){}
      try { this.api.playSound(pid, "block.anvil.land", 1, 0.7); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 0.8, 0.6); } catch(_){}
    }

    // Mesh telegraph: MCP ring (51 boxes) at boss feet
    try {
      // Clear any previous
      clearTelegraphMeshes(this.api, this.activeMeshIds);
      this.activeMeshIds = spawnStompTelegraph(this.api, pos);
    } catch(e){ try{ this.api.log(`[Golem] stomp mesh fail: ${e && e.message?e.message:e}`);}catch(_){} }

    // Particle telegraph: outer ring + charge core
    try { stompChargeFX(this.api, pos); } catch(_){}
    try { stompWarningFX(this.api, pos); } catch(_){}

    // Root boss during windup
    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0); } catch(_){}
  }

  executeStomp() {
    const pos = this.getBossPos();
    const radius = 8;
    const damage = 14;

    // Clear telegraph
    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}

    // Restore speed
    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0.32 * 0.9); } catch(_){}
    try { this.api.setMobSetting(this.mobId, "baseRunningSpeed", 0.35 * 0.9); } catch(_){}

    // Impact FX: MCP particles + sound
    try { stompImpactFX(this.api, pos); } catch(_){}
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.generic.explode", 1, 0.65); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.5); } catch(_){}
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 0.7, 0.8); } catch(_){}
    }

    // Damage: all in radius receive knockback away from center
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
            if (typeof this.api.applyImpulse === "function") this.api.applyImpulse(pid, nx * 1.25, 0.55, nz * 1.25);
            else if (typeof this.api.setVelocity === "function") this.api.setVelocity(pid, nx * 1.25, 0.55, nz * 1.25);
          } catch(_){}
          // Small hit blink via flying number (optional) — keep minimal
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

    // Mesh telegraph: MCP corridor 12x4 with chevrons, rotated to dir
    try {
      clearTelegraphMeshes(this.api, this.activeMeshIds);
      this.activeMeshIds = spawnSlamTelegraph(this.api, pos, dir);
    } catch(e){ try{ this.api.log(`[Golem] slam mesh fail: ${e && e.message?e.message:e}`);}catch(_){} }

    try { slamTelegraphFX(this.api, pos, dir); } catch(_){}

    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0); } catch(_){}
  }

  executeSlam() {
    const pos = this.getBossPos();
    const damage = 10;
    const range = 12;
    const width = 2; // half-width = 2 => total 4

    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}
    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0.32 * 0.9); } catch(_){}
    try { this.api.setMobSetting(this.mobId, "baseRunningSpeed", 0.35 * 0.9); } catch(_){}

    let dir = this.slamDir || this.getBossDirection();
    if (!dir) dir = [0,0,1];

    // Impact FX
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
        try { if (typeof this.api.applyImpulse === "function") this.api.applyImpulse(pid, dir[0]*1.0, 0.45, dir[2]*1.0); } catch(_){}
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
    // Cleanup
    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}
    // Death burst
    try { stompImpactFX(this.api, this.getBossPos()); } catch(_){}
  }

  // Ensure meshes cleaned if despawned externally
  onDespawn(){
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
  }
}
