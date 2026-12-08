/**
 * Premier Boss — Gardien Golem (Guardian)
 * Thème: pierre/runes, le plus "facile" pour débutants mais dur si on ignore les mécaniques
 * 
 * Philosophie: Tank & Spank avec 2 mécaniques lisibles:
 * 1. Stomp (Écrasement) — AoE circulaire autour du boss, télégraphié 2s
 * 2. Slam (Frappe) — ligne devant lui, knockback
 * 
 * Pas de phases complexes, juste intensification à 50% HP (plus fréquent)
 */

import { BossBase } from "./base.js";
import { setTimeout as scheduleTimeout } from "../../utils/scheduler.js";
import { BOSS_CONFIG } from "../config.js";

export class GolemGuardian extends BossBase {
  get name() { return "Gardien Golem"; }
  get mobType() { return "Cave Golem"; }
  get maxHealth() { return 1400; } // base, + per player dans fight.js
  get introColor() { return "#8B7355"; }

  constructor(opts) {
    super(opts);
    this.nextStompTick = 120; // premier stomp à 6s
    this.nextSlamTick = 80;   // premier slam à 4s
    this.stompCooldown = 200; // 10s normal, 6s en rage
    this.slamCooldown = 140;  // 7s
    this.isCasting = false;
    this.castEndTick = 0;
    this.castType = null;
  }

  onSpawn(mobId) {
    super.onSpawn(mobId);
    this.nextStompTick = this.fight.fightTick + 120;
    this.nextSlamTick = this.fight.fightTick + 80;
    
    // Annonce
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try {
        this.api.sendMessage(pid, [
          { str: `⚔️ ${this.name} — `, style: { color: "#FFD700", fontWeight: "bold" } },
          { str: "Restez mobiles !", style: { color: "#AAAAAA" } }
        ]);
        // Titre d'entrée
        this.api.setClientOption(pid, "middleTextUpper", [
          { str: this.name, style: { color: "#8B7355", fontWeight: "bold" } }
        ]);
        this.api.setClientOption(pid, "middleTextLower", [
          { str: "Le gardien s'éveille...", style: { color: "#CD853F" } }
        ]);
        scheduleTimeout(() => {
          try { this.api.setClientOption(pid, "middleTextUpper", ""); } catch(_) {}
          try { this.api.setClientOption(pid, "middleTextLower", ""); } catch(_) {}
        }, 60);
      } catch(_) {}
    }

    // Immobiliser brièvement pour l'intro (1.5s)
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
    
    // Vérifier si en cast — ne rien lancer d'autre
    if (this.isCasting && t < this.castEndTick) return;
    if (this.isCasting && t >= this.castEndTick) {
      this.executeCast();
      this.isCasting = false;
      this.castType = null;
    }

    // Déterminer si enrage (<50% HP = plus fréquent)
    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;
    const stompCd = enraged ? 120 : this.stompCooldown; // 6s enrage vs 10s
    const slamCd = enraged ? 100 : this.slamCooldown;    // 5s vs 7s

    // Stomp prioritaire
    if (t >= this.nextStompTick) {
      this.startStomp();
      this.nextStompTick = t + stompCd + (Math.random() * 40 | 0); // jitter
      return;
    }

    // Slam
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
      // fallback: getHealth API
      if (typeof this.api.getHealth === "function") {
        const h = this.api.getHealth(this.mobId);
        if (Number.isFinite(h)) return h / this.maxHealth;
      }
    } catch(_) {}
    return null;
  }

  getBossPos() {
    try {
      const p = this.api.getPosition(this.mobId);
      if (p && p.length >= 3) return p;
    } catch(_) {}
    return BOSS_CONFIG.arena.bossSpawn;
  }

  // ── STOMP ── télégraphié 2s, AoE 8 blocks
  startStomp() {
    if (this.isCasting) return;
    this.isCasting = true;
    this.castType = "stomp";
    this.castEndTick = this.fight.fightTick + 40; // 2s cast

    const pos = this.getBossPos();
    const players = this.fight.getArenaPlayerIds();

    // Avertissement
    for (const pid of players) {
      try {
        this.api.sendMessage(pid, [
          { str: "⚠️ Le Gardien charge un Écrasement ! ", style: { color: "#FF5555", fontWeight: "bold" } },
          { str: "Éloignez-vous !", style: { color: "#FFAA00" } }
        ]);
        this.api.setClientOption(pid, "middleTextUpper", [
          { str: "ÉCRASEMENT !", style: { color: "#FF3333", fontWeight: "bold" } }
        ]);
        this.api.setClientOption(pid, "middleTextLower", [
          { str: "Sortez du cercle rouge", style: { color: "#FFFFFF" } }
        ]);
      } catch(_) {}
      // Son + particules (si disponibles)
      try { this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.6); } catch(_) {}
      try { this.api.playSound(pid, "block.anvil.land", 1, 0.8); } catch(_) {}
    }

    // Effet visuel: particules d'avertissement au sol (anneau)
    this.spawnWarningRing(pos, 8, "#FF0000");

    // Ralentir le boss pendant le cast
    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0); } catch(_) {}
  }

  executeStomp() {
    const pos = this.getBossPos();
    const radius = 8;
    const damage = 14; // peut tuer si 2x

    // Restaurer vitesse
    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0.32 * 0.9); } catch(_) {}
    try { this.api.setMobSetting(this.mobId, "baseRunningSpeed", 0.35 * 0.9); } catch(_) {}

    // Effet
    try { this.spawnStompEffect(pos, radius); } catch(_) {}

    // Dégâts: tous les joueurs dans le rayon
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try {
        const pp = this.api.getPosition(pid);
        if (!pp) continue;
        const dx = pp[0] - pos[0], dz = pp[2] - pos[2];
        const dist = Math.sqrt(dx*dx + dz*dz);
        if (dist <= radius) {
          // Dégâts + knockback
          this.dealDamageTo(pid, damage);
          // Knockback hors du centre
          const nx = dx / (dist || 1), nz = dz / (dist || 1);
          try {
            if (typeof this.api.applyImpulse === "function") {
              this.api.applyImpulse(pid, nx * 1.1, 0.5, nz * 1.1);
            } else if (typeof this.api.setVelocity === "function") {
              this.api.setVelocity(pid, nx * 1.1, 0.5, nz * 1.1);
            }
          } catch(_) {}
          try { this.api.sendMessage(pid, [{ str: `Vous prenez ${damage} dégâts !`, style: { color: "#FF5555" } }]); } catch(_) {}
        } else {
          try { this.api.sendMessage(pid, [{ str: "Esquivé !", style: { color: "#55FF55" } }]); } catch(_) {}
        }
        // Clear middleText
        try { this.api.setClientOption(pid, "middleTextUpper", ""); } catch(_) {}
        try { this.api.setClientOption(pid, "middleTextLower", ""); } catch(_) {}
      } catch(_) {}
    }

    // Son d'impact
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.generic.explode", 1, 0.7); } catch(_) {}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.5); } catch(_) {}
    }
  }

  // ── SLAM ── ligne droite, plus rapide
  startSlam() {
    if (this.isCasting) return;
    this.isCasting = true;
    this.castType = "slam";
    this.castEndTick = this.fight.fightTick + 20; // 1s cast

    const pos = this.getBossPos();
    const players = this.fight.getArenaPlayerIds();

    for (const pid of players) {
      try {
        this.api.sendMessage(pid, [{ str: "Le Gardien arme sa Frappe !", style: { color: "#FFAA00" } }]);
      } catch(_) {}
      try { this.api.playSound(pid, "entity.iron_golem.attack", 1, 0.8); } catch(_) {}
    }

    // Telegraphe: ligne devant le boss (on utilise yaw si dispo)
    this.spawnWarningLine(pos);
    
    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0); } catch(_) {}
  }

  executeSlam() {
    const pos = this.getBossPos();
    const damage = 10;
    const range = 12;
    const width = 4;

    try { this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0.32 * 0.9); } catch(_) {}
    try { this.api.setMobSetting(this.mobId, "baseRunningSpeed", 0.35 * 0.9); } catch(_) {}

    // Direction du boss (yaw) ou vers joueur le plus proche
    let dir = this.getBossDirection();
    if (!dir) dir = [0, 0, 1];

    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try {
        const pp = this.api.getPosition(pid);
        if (!pp) continue;
        const vx = pp[0] - pos[0], vz = pp[2] - pos[2];
        // Projection sur la direction du slam
        const dot = vx * dir[0] + vz * dir[2];
        if (dot < 0 || dot > range) continue; // derrière ou trop loin
        // Distance latérale
        const perpX = -dir[2], perpZ = dir[0];
        const lateral = Math.abs(vx * perpX + vz * perpZ);
        if (lateral > width) continue;

        this.dealDamageTo(pid, damage);
        try {
          if (typeof this.api.applyImpulse === "function") {
            this.api.applyImpulse(pid, dir[0] * 0.9, 0.4, dir[2] * 0.9);
          }
        } catch(_) {}
        try { this.api.sendMessage(pid, [{ str: "Frappé par le Gardien !", style: { color: "#FF5555" } }]); } catch(_) {}
      } catch(_) {}
    }

    // Effet
    this.spawnSlamEffect(pos, dir, range);
    
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 1, 1.0); } catch(_) {}
    }
  }

  executeCast() {
    if (this.castType === "stomp") this.executeStomp();
    else if (this.castType === "slam") this.executeSlam();
  }

  // ── Helpers visuels ──
  spawnWarningRing(pos, radius, color) {
    try {
      const presets = globalThis.__PARTICLE_PRESETS?.PRESETS;
      if (!presets) return;
      // On spam un cercle via plusieurs spawns si possible
      if (typeof this.api.spawnParticle === "function") {
        for (let i = 0; i < 8; i++) {
          const angle = (i / 8) * Math.PI * 2;
          const x = pos[0] + Math.cos(angle) * radius;
          const z = pos[2] + Math.sin(angle) * radius;
          try { this.api.spawnParticle([x, pos[1]+0.2, z], presets.sanguineWave ? presets.sanguineWave() : { color }); } catch(_) {}
        }
      }
    } catch(_) {}
    // Fallback: block highlight via placeholder
  }

  spawnStompEffect(pos, radius) {
    try {
      if (typeof this.api.spawnParticle === "function") {
        // Explosion + ring
        const presets = globalThis.__PARTICLE_PRESETS?.PRESETS;
        // Use available preset
      }
    } catch(_) {}
  }

  spawnWarningLine(pos) {}
  spawnSlamEffect(pos, dir, range) {}

  getBossDirection() {
    try {
      if (typeof this.api.getMobSetting === "function") {
        const yaw = this.api.getMobSetting(this.mobId, "yaw", false);
        if (Number.isFinite(yaw)) {
          const rad = yaw * Math.PI / 180;
          return [Math.sin(rad), 0, Math.cos(rad)];
        }
      }
      // Fallback: vers joueur le plus proche
      const players = this.fight.getArenaPlayerIds();
      let closest = null, bestDist = Infinity;
      const bpos = this.getBossPos();
      for (const pid of players) {
        try {
          const pp = this.api.getPosition(pid);
          if (!pp) continue;
          const dx = pp[0]-bpos[0], dz = pp[2]-bpos[2];
          const d = dx*dx+dz*dz;
          if (d < bestDist) { bestDist = d; closest = pp; }
        } catch(_) {}
      }
      if (closest) {
        const dx = closest[0]-bpos[0], dz = closest[2]-bpos[2];
        const len = Math.sqrt(dx*dx+dz*dz) || 1;
        return [dx/len, 0, dz/len];
      }
    } catch(_) {}
    return [0,0,1];
  }

  dealDamageTo(playerId, amount) {
    try {
      if (typeof this.api.applyHealthChange === "function") {
        this.api.applyHealthChange(playerId, -amount, this.mobId, true);
      } else if (typeof this.api.setHealth === "function" && typeof this.api.getHealth === "function") {
        const cur = this.api.getHealth(playerId);
        if (Number.isFinite(cur)) this.api.setHealth(playerId, Math.max(0, cur - amount));
      } else if (typeof this.api.applyDamage === "function") {
        this.api.applyDamage(playerId, amount);
      }
    } catch(_) {}
    // Trigger armor damage hook si dispo
    try {
      // Laisser onMobDamagingPlayer gérer la réduction
    } catch(_) {}
  }

  onDeath(killerId) {
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try {
        this.api.sendMessage(pid, [
          { str: "💀 Le Gardien s'effondre !", style: { color: "#FFD700", fontWeight: "bold" } }
        ]);
        try { this.api.playSound(pid, "entity.wither.death", 1, 0.8); } catch(_) {}
      } catch(_) {}
    }
  }
}
