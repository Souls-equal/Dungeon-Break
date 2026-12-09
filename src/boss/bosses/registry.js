/**
 * Registre des bosses — ajoute ici tes nouveaux bosses
 * Chaque entrée: { id, name, BossClass, config }
 */

import { GolemGuardian } from "./golemGuardian.js";

export const BOSS_REGISTRY = {
  // Premier boss — solo, toujours la même salle
  golemGuardian: {
    id: "golemGuardian",
    name: "Gardien Golem",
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
    description: "Ancien gardien de pierre, lent mais dévastateur. Apprends à esquiver ses écrasements.",
    color: "#8B7355",
    icon: "🗿",
    difficulty: 1, // 1-5
  },

  // Placeholders pour la suite
  iceShard: {
    id: "iceShard",
    name: "Éclat Glacial",
    BossClass: null, // TODO
    config: { mobType: "Draugr Knight", baseMaxHealth: 1800, perPlayerHealth: 600 },
    description: "TODO",
    color: "#7DD3FC",
    icon: "❄️",
    disabled: true,
  },
  voidTitan: {
    id: "voidTitan",
    name: "Titan du Vide",
    BossClass: null,
    config: { mobType: "Draugr Knight", baseMaxHealth: 2200, perPlayerHealth: 700 },
    description: "TODO",
    color: "#7C3AED",
    icon: "🌌",
    disabled: true,
  },
  forestWarden: {
    id: "forestWarden",
    name: "Gardien Sylvestre",
    BossClass: null,
    config: { mobType: "Scorpion", baseMaxHealth: 1600, perPlayerHealth: 550 },
    description: "TODO",
    color: "#22C55E",
    icon: "🌳",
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
