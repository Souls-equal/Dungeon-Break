/**
 * Registre des bosses — ajoute ici tes nouveaux bosses
 * Each entry: { id, name, BossClass, config }
 */

import { GolemGuardian } from "./golemGuardian.js";
import { IceShard } from "./iceShard.js";
import { VoidTitan } from "./voidTitan.js";

export const BOSS_REGISTRY = {
  // Premier boss — solo, toujours la même salle
  golemGuardian: {
    id: "golemGuardian",
    name: "Golem Guardian",
    BossClass: GolemGuardian,
    config: {
      mobType: "Cave Golem",
      baseMaxHealth: 80000,
      perPlayerHealth: 12000,
      baseDamage: 180,
      baseSpeed: 0.9,
      minHealth: 50000,
      maxHealth: 200000,
      arenaRadius: 50,
    },
    // Lore / description pour futur UI
    description: "Ancient stone guardian, slow but devastating. Learn to dodge its slams.",
    color: "#8B7355",
    icon: "Magma Golem Head",
    difficulty: 1, // 1-5
  },

  // Second boss — Ice Shard (Ice) — playable base, full damage in V2
  iceShard: {
    id: "iceShard",
    name: "Ice Shard",
    BossClass: IceShard,
    config: {
      mobType: "Draugr Knight",
      baseMaxHealth: 120000,
      perPlayerHealth: 18000, // +15% per player
      baseDamage: 180,
      baseSpeed: 1.0,
      minHealth: 50000,
      maxHealth: 200000,
      arenaRadius: 50,
    },
    description: "Ice golem that punishes standing still — dashes across the arena, freezes and smashes. Keep moving and dodge.",
    color: "#7DD3FC",
    icon: "Frozen",
    difficulty: 2,
  },
  voidTitan: {
    id: "voidTitan",
    name: "Void Titan",
    BossClass: VoidTitan,
    config: { mobType: "Draugr Knight", baseMaxHealth: 160000, perPlayerHealth: 24000, baseDamage: 200, baseSpeed: 1.0, minHealth: 80000, maxHealth: 240000, arenaRadius: 50 },
    description: "Void titan that manipulates space — rifts, gravity pull and meteors. The third challenge.",
    color: "#7C3AED",
    icon: "VoidJump",
    difficulty: 3,
  },
  forestWarden: {
    id: "forestWarden",
    name: "Forest Warden",
    BossClass: null,
    config: { mobType: "Scorpion", baseMaxHealth: 1600, perPlayerHealth: 550 },
    description: "TODO",
    color: "#22C55E",
    icon: "Thorns",
    disabled: true,
  },
};

export const FIRST_BOSS_ID = "golemGuardian";

export function getBossEntry(id) {
  return BOSS_REGISTRY[id] || null;
}

export function getFirstBoss() {
  return BOSS_REGISTRY[FIRST_BOSS_ID];
}

export function getEnabledBosses() {
  return Object.values(BOSS_REGISTRY).filter(b => !b.disabled && b.BossClass);
}

export function createBossInstance(id, opts) {
  const entry = getBossEntry(id);
  if (!entry || !entry.BossClass) return null;
  return new entry.BossClass(opts);
}
