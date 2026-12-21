/**
 * Pass S2 - Season 2
 * 100 Tiers, 500 XP per tier = 50 000 XP total
 * Rewards: 50 000 gold total, 10 Blessing points (1 per 10 tiers), matériaux, x2 XP boost (jusqu'au leave), arme finale Artisan Shears x1.5 XP
 */

export const PASS_S2_CATEGORY = "Pass S2";
export const PASS_S2_DB_KEY = "dungeonBreak.pass.s2.v1";
export const PASS_S2_XP_PER_TIER = 500;
export const PASS_S2_MAX_TIER = 100;

// Matériaux pool — uniquement des noms vérifiés dans src/data/item-names.txt (images valides)
const MATS_S2 = [
  "Amethite Fragment", "Magmasteel Fragment", "Rubellite Fragment", "Sanguine Shard",
  "Spectral Shard", "Geo Shard", "Astral Shard", "Iron Bar", "Diamond", "Nova Shard",
  "Comet Shard", "Frost Shard", "Moonstone", "Voltite Dust", "Gold Bar"
];

export const PASS_S2_TIERS = (() => {
  const tiers = [];
  for (let tier = 1; tier <= 100; tier++) {
    const rewards = [];
    let title = "";
    let icon = "Gold Coin";
    let extraDesc = "";

    // Base gold 500 per tier = 50 000 total
    const gold = 500;

    const isBlessingTier = tier % 10 === 0; // 10,20,...,100 => 10 points
    const isXpBoostTier = [15, 35, 55, 75, 85].includes(tier);
    const isMatTier = tier % 3 === 0 && !isBlessingTier && !isXpBoostTier && tier !== 100;

    if (tier === 100) {
      // Palier final: arme + blessing + gold
      title = "Apex Shears";
      icon = "Artisan Shears";
      rewards.push({ type: "item", name: "Artisan Shears", amount: 1, customName: "Apex Shears" });
      rewards.push({ type: "blessing", amount: 1 });
      rewards.push({ type: "gold", amount: 500 });
      extraDesc = "Arme S2: x1.5 XP en tuant/traversant avec en main. +1 Blessing.";
    } else if (isBlessingTier) {
      title = `Blessing Point + ${gold} Gold`;
      icon = "Beacon";
      rewards.push({ type: "blessing", amount: 1 });
      rewards.push({ type: "gold", amount: gold });
      extraDesc = "1 Point de Blessing pour tes builds.";
    } else if (isXpBoostTier) {
      title = `x2 XP Boost + ${gold} Gold`;
      icon = "Aura XP Orb";
      rewards.push({ type: "xpBoost", duration: "untilLeave" });
      rewards.push({ type: "gold", amount: gold });
      extraDesc = "x2 XP quêtes jusqu'à quitter le serveur.";
    } else if (isMatTier) {
      const mat = MATS_S2[(tier * 13) % MATS_S2.length];
      const amt = 4 + (tier % 5);
      title = `${mat} x${amt}`;
      icon = mat;
      rewards.push({ type: "item", name: mat, amount: amt });
      rewards.push({ type: "gold", amount: gold });
      extraDesc = "Matériau S2.";
    } else {
      title = `${gold} Gold`;
      icon = "Gold Coin";
      rewards.push({ type: "gold", amount: gold });
      extraDesc = tier <= 25 ? "Début S2." : tier <= 60 ? "Mi-parcours S2." : "Fin S2 proche.";
    }

    tiers.push({ tier, title, icon, rewards, extraDesc });
  }
  return tiers;
})();

export function tierRequirementS2(tier) {
  return tier * PASS_S2_XP_PER_TIER;
}
export function totalRequirementS2() {
  return PASS_S2_MAX_TIER * PASS_S2_XP_PER_TIER;
}
export function getS2Tier(xp) {
  return Math.min(PASS_S2_MAX_TIER, Math.floor((xp|0) / PASS_S2_XP_PER_TIER) + 1);
}

/**
 * Pass XP for a quest - random in [x-100, x+100] where x is based on difficulty.
 * Gardé ici après suppression S1, utilisé par quest/service.
 */
export function rollQuestPassXp(template, power) {
  const base = (template && Number.isFinite(template.passXpBase)) ? template.passXpBase : 250;
  const p = Number.isFinite(power) ? Math.max(0, Math.min(8, power|0)) : 0;
  const x = base + p * 20;
  const min = Math.max(50, x - 100);
  const max = x + 100;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
export function questPassXpRange(template, power) {
  const base = (template && Number.isFinite(template.passXpBase)) ? template.passXpBase : 250;
  const p = Number.isFinite(power) ? Math.max(0, Math.min(8, power|0)) : 0;
  const x = base + p * 20;
  return { x, min: Math.max(50, x - 100), max: x + 100 };
}
