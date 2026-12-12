/**
 * Registre des bosses — ajoute ici tes nouveaux bosses
 * Chaque entrée: { id, name, BossClass, config }
 */

import { GolemGuardian } from "./golemGuardian.js";
import { IceShard } from "./iceShard.js";
import { VoidTitan } from "./voidTitan.js";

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

  // Second boss — Éclat Glacial (Ice, proposition §3) — base jouable, dégâts complets en V2
  iceShard: {
    id: "iceShard",
    name: "Éclat Glacial",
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
    description: "Golem de glace qui punit l'immobilité — traverse l'arène, gèle et écrase. Reste en mouvement et esquive.",
    color: "#7DD3FC",
    icon: "❄️",
    difficulty: 2,
  },
  voidTitan: {
    id: "voidTitan",
    name: "Titan du Vide",
    BossClass: VoidTitan,
    config: { mobType: "Draugr Knight", baseMaxHealth: 160000, perPlayerHealth: 24000, baseDamage: 200, baseSpeed: 1.0, minHealth: 80000, maxHealth: 240000, arenaRadius: 50 },
    description: "Titan du vide qui manipule l'espace — rifts, gravity pull et meteors. Le troisième défi.",
    color: "#7C3AED",
    icon: "🌌",
    difficulty: 3,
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
