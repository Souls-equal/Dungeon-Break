/**
 * Boss base class — lifecycle commun pour tous les bosses
 * Chaque boss implémente: name, mobType, abilities, tick(), onDamage(), onDeath()
 */

export class BossBase {
  constructor({ api, service, fight, config }) {
    this.api = api;
    this.service = service;
    this.fight = fight;
    this.config = config;
    this.mobId = null;
    this.startTick = 0;
    this.tickCount = 0;
  }

  get name() { return "Unknown Boss"; }
  get mobType() { return "Cave Golem"; }
  get maxHealth() { return 800; }
  get arenaCenter() { return [67.25, 35.5, -172.75]; }
  get arenaRadius() { return 50; }

  /** Appelé au spawn — peut placer des blocks, annoncer, etc. */
  onSpawn(mobId) {
    this.mobId = mobId;
    this.startTick = this.fight ? this.fight.fightTick : 0;
    this.tickCount = 0;
  }

  /** Tick 20/s — abilities, checks, particules */
  tick() {
    this.tickCount++;
  }

  /** Dégâts reçus par le boss (peut mitiger) */
  onDamage(playerId, damage) {
    return damage;
  }

  /** Mort du boss */
  onDeath(killerId) {}

  /** Scaling: dégâts du boss scalés selon puissance des joueurs (live buff) */
  getDamageMultiplier() {
    try {
      if (this.fight && typeof this.fight.getDamageMultiplier === "function") return this.fight.getDamageMultiplier();
    } catch (_) {}
    return 1;
  }
  scaledDamage(amount) {
    const m = this.getDamageMultiplier();
    if (!Number.isFinite(amount) || !Number.isFinite(m) || m === 1) return amount;
    return Math.max(1, Math.round(amount * m));
  }

  /** Message d'entrée */
  getIntroMessage() {
    return `The ${this.name} awakens!`;
  }

  getIntroColor() { return "#FF3B30"; }
}
