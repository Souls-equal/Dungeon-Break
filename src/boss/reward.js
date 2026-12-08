/**
 * Boss — rewards / roulette pool
 *
 * Spec: roulement montre "toutes les armes spéciales du boss mais aussi des armes
 * normales mais moddées. On ne peut avoir qu'une arme donc c'est pas grave."
 * middleTextUpper: icône arme en très grand (pas forcément texte)
 * middleTextLower: tier + rareté
 *
 * On définit ici:
 * - BOSS_RARITIES : 5 niveaux avec couleur + poids (pour tirage final)
 * - BOSS_SPECIALS : armes exclusives boss (noms qui existent dans item-names.txt ou fallback)
 * - Modded normals : variantes des armes de base avec bonus
 * - Pool builder + pick pondéré + helpers pour roulette
 */

import { WEAPON_BASE_DAMAGE, WEAPON_SET_TIER, weaponMeta } from "../weapons/config.js";
import { WEAPON_SET_COLOR } from "../particles/config.js";
import { CRATE_COLOR } from "../particles/config.js";

// ── Raretés — alignées crates pour cohérence visuelle ───────────────────
export const BOSS_RARITIES = [
  { id: "Common",    label: "Common",    color: CRATE_COLOR.Common,    weight: 40, dmgMult: 1.0,  icon: "Stone Key" },
  { id: "Uncommon",  label: "Uncommon",  color: CRATE_COLOR.Uncommon,  weight: 28, dmgMult: 1.08, icon: "Iron Key" },
  { id: "Rare",      label: "Rare",      color: CRATE_COLOR.Rare,      weight: 18, dmgMult: 1.18, icon: "Iron Key" },
  { id: "Epic",      label: "Epic",      color: CRATE_COLOR.Epic,      weight: 10, dmgMult: 1.30, icon: "Gold Key" },
  { id: "Legendary", label: "Legendary", color: CRATE_COLOR.Legendary, weight: 4,  dmgMult: 1.45, icon: "Diamond Key" },
];

const RARITY_BY_ID = Object.fromEntries(BOSS_RARITIES.map((r) => [r.id, r]));

// ── Boss specials — noms qui existent dans le jeu comme overrides
// On utilise des combinaisons set+type qui n'ont pas d'entrée itemStats mais
// qui sont des items valides (le craft existe ou l'item est spawnable).
// Pour V1 basique: on prend 10 specials avec un DMG boosté et une couleur or.
export const BOSS_SPECIALS = [
  { name: "Cursemetal Sword",    setName: "Cursemetal",    type: "Sword",    tier: 2, baseDamage: 42, color: "#5D4037" },
  { name: "Cursemetal Bow",      setName: "Cursemetal",    type: "Bow",      tier: 2, baseDamage: 34, color: "#5D4037" },
  { name: "Kingly Diamond Sword",setName: "Kingly Diamond",type: "Sword",    tier: 2, baseDamage: 44, color: "#BDC3C7" },
  { name: "Kingly Diamond Bow",  setName: "Kingly Diamond",type: "Bow",      tier: 2, baseDamage: 36, color: "#BDC3C7" },
  { name: "Kingly Amethite Sword",setName: "Kingly Amethite",type: "Sword",  tier: 2, baseDamage: 43, color: "#FFD700" },
  { name: "Voltplate Sword",     setName: "Voltplate",     type: "Sword",    tier: 4, baseDamage: 50, color: "#00E5FF" },
  { name: "Voltplate Crossbow",  setName: "Voltplate",     type: "Crossbow", tier: 4, baseDamage: 48, color: "#00E5FF" },
  { name: "Nova Blade",          setName: "Nova",          type: "Blade",    tier: 6, baseDamage: 68, color: "#00FFFF" },
  { name: "Sanguine Staff",      setName: "Sanguine",      type: "Staff",    tier: 3, baseDamage: 38, color: "#8B0000" },
  { name: "Spectral Staff",      setName: "Spectral",      type: "Staff",    tier: 3, baseDamage: 40, color: "#00D4C8" },
  { name: "Geo Staff",           setName: "Geo",           type: "Staff",    tier: 3, baseDamage: 41, color: "#D4A574" },
  { name: "Astral Staff",        setName: "Astral",        type: "Staff",    tier: 4, baseDamage: 45, color: "#8A2BE2" },
];

const BOSS_SPECIAL_NAMES = new Set(BOSS_SPECIALS.map((s) => s.name));

// Pool cache
let cachedPool = null;

/**
 * Construit le pool complet: boss specials + toutes les armes normales (moddées)
 * Chaque entrée: { name, setName, type, tier, baseDamage, color, isSpecial }
 */
export function getBossRewardPool() {
  if (cachedPool) return cachedPool;
  const pool = [];

  // 1. Boss specials
  for (const s of BOSS_SPECIALS) {
    pool.push({ ...s, isSpecial: true, isModded: false });
  }

  // 2. Normales — depuis WEAPON_BASE_DAMAGE (74 entrées)
  for (const [name, baseDamage] of Object.entries(WEAPON_BASE_DAMAGE)) {
    // Évite doublon si déjà dans specials
    if (BOSS_SPECIAL_NAMES.has(name)) continue;
    const meta = weaponMeta(name);
    if (!meta) continue;
    const color = WEAPON_SET_COLOR[meta.setName] || "#FFFFFF";
    pool.push({
      name,
      setName: meta.setName,
      type: meta.type,
      tier: meta.tier,
      baseDamage,
      color,
      isSpecial: false,
      isModded: true, // toutes les normales sont "moddées" (bonus via rareté)
    });
  }

  // 3. Moonstone / Nova Blade déjà dans WEAPON_BASE_DAMAGE mais on s'assure fallback
  cachedPool = pool;
  return pool;
}

/** Tire une rareté pondérée */
export function rollRarity(rng = Math.random) {
  const total = BOSS_RARITIES.reduce((s, r) => s + r.weight, 0);
  let roll = rng() * total;
  for (const r of BOSS_RARITIES) {
    roll -= r.weight;
    if (roll < 0) return r;
  }
  return BOSS_RARITIES[0];
}

/**
 * Tire une arme aléatoire du pool + rareté
 * Retourne: { name, setName, type, tier, baseDamage, color, isSpecial, rarity, effectiveDamage, moddedName? }
 */
export function pickBossReward(rng = Math.random) {
  const pool = getBossRewardPool();
  if (pool.length === 0) return null;
  const entry = pool[Math.floor(rng() * pool.length)];
  const rarity = rollRarity(rng);
  const dmgMult = rarity.dmgMult || 1;
  const effectiveDamage = entry.baseDamage ? Math.round(entry.baseDamage * dmgMult) : null;
  return { ...entry, rarity, effectiveDamage };
}

/** Helper pour UI: texte lower "Tier X • Rarity — Set Type" */
export function rewardLowerText(reward) {
  if (!reward) return "";
  const tierStr = `Tier ${reward.tier ?? "?"}`;
  const rarityStr = reward.rarity ? reward.rarity.label : "";
  const tag = reward.isSpecial ? "★ Boss Special" : "Modded";
  return `${tierStr}  •  ${rarityStr}  ${tag ? "• " + tag : ""}`;
}

/** Couleur principale pour upper (set color) */
export function rewardColor(reward) {
  if (!reward) return "#FFFFFF";
  return reward.color || WEAPON_SET_COLOR[reward.setName] || "#FFFFFF";
}

/** Reset cache (tests) */
export function _resetPoolCache() { cachedPool = null; }

/** Expose pour roulette: liste de noms pour pré-charger couleurs */
export function allRewardNames() {
  return getBossRewardPool().map((e) => e.name);
}
