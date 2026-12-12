/**
 * Ranks — config
 * Each rank has a unique color (chat prefix + leaderboard).
 * Restricted ones (OWNER/TESTER) are only available to named players.
 * Others are unlocked via achievements: crates, kills, rooms/time.
 */

export const RANK_COLORS = {
  owner: "#FF3B30",
  tester: "#2ECC71",
};

export const RANKS = [
  // Restricted / default
  {
    id: "owner",
    label: "OWNER",
    prefix: "[OWNER]",
    color: "#FF3B30",
    sort: 100,
    restrictedTo: ["K4miNoK4mi"],
    unlock: null,
  },
  {
    id: "tester",
    label: "TESTER",
    prefix: "[TESTER]",
    color: "#2ECC71",
    sort: 90,
    restrictedTo: ["TheSageOfDeath", "Xarvath"],
    unlock: null,
  },
  // Free / early
  {
    id: "member",
    label: "MEMBER",
    prefix: "[MEMBER]",
    color: "#AAAAAA",
    sort: 10,
    unlock: null, // free for all
  },
  // Crates — palier 1,2 + rarity
  {
    id: "hunter",
    label: "HUNTER",
    prefix: "[HUNTER]",
    color: "#A569BD",
    sort: 20,
    unlock: { type: "crates", count: 10 },
  },
  {
    id: "hunter2",
    label: "HUNTER+",
    prefix: "[HUNTER+]",
    color: "#7D3C98",
    sort: 21,
    unlock: { type: "crates", count: 50 },
  },
  {
    id: "rare_hunter",
    label: "RARE HUNTER",
    prefix: "[RARE HUNTER]",
    color: "#F39C12",
    sort: 22,
    unlock: { type: "cratesRare", count: 10 }, // Rare+ (Rare/Epic/Legendary)
  },
  // Kills — paliers
  {
    id: "slayer",
    label: "SLAYER",
    prefix: "[SLAYER]",
    color: "#E74C3C",
    sort: 30,
    unlock: { type: "kills", count: 50 },
  },
  {
    id: "slayer2",
    label: "SLAYER+",
    prefix: "[SLAYER+]",
    color: "#C0392B",
    sort: 31,
    unlock: { type: "kills", count: 250 },
  },
  // Exploration / rooms
  {
    id: "explorer",
    label: "EXPLORER",
    prefix: "[EXPLORER]",
    color: "#3498DB",
    sort: 40,
    unlock: { type: "rooms", count: 25 },
  },
  // Time in dungeon — paliers
  {
    id: "veteran",
    label: "VETERAN",
    prefix: "[VETERAN]",
    color: "#1ABC9C",
    sort: 50,
    unlock: { type: "time", countTicks: 20 * 60 * 30 }, // 30 min
  },
  {
    id: "champion",
    label: "CHAMPION",
    prefix: "[CHAMPION]",
    color: "#F1C40F",
    sort: 51,
    unlock: { type: "timeHard", countTicks: 20 * 60 * 60 }, // 60 min in Hard+
  },
  {
    id: "legend",
    label: "LEGEND",
    prefix: "[LEGEND]",
    color: "#E67E22",
    sort: 60,
    unlock: { type: "timeHell", countTicks: 20 * 60 * 60 }, // 60 min in Hell
  },

  // ── Boss — progression ────────────────────────────────────────────
  // Battre des boss (total)
  {
    id: "boss_slayer",
    label: "BOSS SLAYER",
    prefix: "[BOSS SLAYER]",
    color: "#FF6B00",
    sort: 70,
    unlock: { type: "bossKills", count: 1 },
    description: "Vaincre 1 boss",
  },
  {
    id: "boss_hunter",
    label: "BOSS HUNTER",
    prefix: "[BOSS HUNTER]",
    color: "#E74C3C",
    sort: 71,
    unlock: { type: "bossKills", count: 5 },
    description: "Vaincre 5 boss",
  },
  {
    id: "titan_slayer",
    label: "TITAN SLAYER",
    prefix: "[TITAN SLAYER]",
    color: "#9B59B6",
    sort: 72,
    unlock: { type: "bossKills", count: 10 },
    description: "Vaincre 10 boss",
  },
  {
    id: "god_slayer",
    label: "GOD SLAYER",
    prefix: "[GOD SLAYER]",
    color: "#FFD700",
    sort: 73,
    unlock: { type: "bossKills", count: 25 },
    description: "Vaincre 25 boss",
  },

  // Sans prendre de dégâts (flawless)
  {
    id: "flawless",
    label: "FLAWLESS",
    prefix: "[FLAWLESS]",
    color: "#FFFFFF",
    sort: 80,
    unlock: { type: "bossFlawless", count: 1 },
    description: "Vaincre un boss sans prendre de dégâts",
  },
  {
    id: "untouchable",
    label: "UNTOUCHABLE",
    prefix: "[UNTOUCHABLE]",
    color: "#00FFFF",
    sort: 81,
    unlock: { type: "bossFlawless", count: 5 },
    description: "Vaincre 5 boss sans prendre de dégâts",
  },
  {
    id: "perfect_dodger",
    label: "PERFECT",
    prefix: "[PERFECT]",
    color: "#7DD3FC",
    sort: 82,
    unlock: { type: "bossFlawless", count: 10 },
    description: "Vaincre 10 boss sans prendre de dégâts",
  },

  // Raid 5+ joueurs
  {
    id: "raid_leader",
    label: "RAID LEADER",
    prefix: "[RAID LEADER]",
    color: "#2ECC71",
    sort: 83,
    unlock: { type: "bossMass", count: 1 },
    description: "Vaincre un boss à 5+ joueurs en même temps",
  },
  {
    id: "legion",
    label: "LEGION",
    prefix: "[LEGION]",
    color: "#00FF88",
    sort: 84,
    unlock: { type: "bossMass", count: 5 },
    description: "Vaincre 5 boss à 5+ joueurs",
  },

  // Par type de boss
  {
    id: "golem_bane",
    label: "GOLEM BANE",
    prefix: "[GOLEM BANE]",
    color: "#8B7355",
    sort: 85,
    unlock: { type: "bossTypeKills", bossId: "golemGuardian", count: 5 },
    description: "Vaincre le Gardien Golem 5 fois",
  },
  {
    id: "frost_bane",
    label: "FROST BANE",
    prefix: "[FROST BANE]",
    color: "#7DD3FC",
    sort: 86,
    unlock: { type: "bossTypeKills", bossId: "iceShard", count: 5 },
    description: "Vaincre l'Éclat Glacial 5 fois",
  },

  // Collection — tous les types
  {
    id: "collector",
    label: "COLLECTOR",
    prefix: "[COLLECTOR]",
    color: "#FF00FF",
    sort: 87,
    unlock: { type: "bossAllTypes", count: 2 },
    description: "Vaincre tous les types de boss (2+)",
  },
];

export const NONE_RANK_ID = "NONE";

const BY_ID = {};
for (const r of RANKS) BY_ID[r.id] = r;

export function getRank(id) {
  if (!id) return null;
  return BY_ID[id] || null;
}
export function isRestricted(rank) {
  return Array.isArray(rank.restrictedTo) && rank.restrictedTo.length > 0;
}
export function isAvailableForPlayer(rank, playerName) {
  if (!rank) return false;
  if (!isRestricted(rank)) return true;
  return rank.restrictedTo.includes(playerName);
}
// unlock helpers — rarity groups
export const RARE_RARITIES = ["Rare", "Epic", "Legendary"];
export function isRareRarity(rarity) {
  return RARE_RARITIES.includes(rarity);
}
