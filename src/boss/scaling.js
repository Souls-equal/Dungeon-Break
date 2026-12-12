/**
 * Boss scaling — 1/3 vie de base + buff par joueur selon puissance (health/damage)
 * Aggressive: 1 joueur fort -> cap, 1 joueur faible -> min
 * Power = weighted health(0.35) + damage(0.35) + aura(0.2) + equip(0.1)
 */

import { BOSS_CONFIG } from "./config.js";

export const SCALING_DEFAULTS = {
  baseFraction: 1 / 3,
  health: { minMult: 2, maxMult: 14 }, // perPlayerHealth * mult
  damage: { baseAdd: 0.015, powerAdd: 0.015 }, // per player: 1.5% + power*1.5% -> weak 1.5% strong 3%
};

// ── Power helpers ───────────────────────────────────────────────

function getAuraLevel(api, playerId) {
  try {
    if (typeof api.getAuraInfo === "function") {
      const info = api.getAuraInfo(playerId);
      if (info && Number.isFinite(info.level)) return info.level;
    }
  } catch (_) {}
  return 1;
}

function getMaxHealth(api, playerId) {
  try {
    if (typeof api.getMaxHealth === "function") {
      const v = api.getMaxHealth(playerId);
      if (Number.isFinite(v) && v > 0) return v;
    }
  } catch (_) {}
  // fallback: try blessing cache via global if worldCode exposed
  try {
    if (typeof globalThis.__BLESSING_MAX_HEALTH === "function") {
      const v = globalThis.__BLESSING_MAX_HEALTH(playerId);
      if (Number.isFinite(v)) return v;
    }
  } catch (_) {}
  // try reading from api.getPlayerStat if exists
  try {
    if (typeof api.getPlayerStat === "function") {
      const v = api.getPlayerStat(playerId, "maxHealth");
      if (Number.isFinite(v)) return v;
    }
  } catch (_) {}
  return 100; // baseline
}

function getDamageMultiplier(api, playerId) {
  // Try blessing cache via global
  try {
    if (typeof globalThis.__BLESSING_DAMAGE_MULT === "function") {
      const v = globalThis.__BLESSING_DAMAGE_MULT(playerId);
      if (Number.isFinite(v)) return v;
    }
  } catch (_) {}
  try {
    if (typeof api.getDealingDamageMultiplier === "function") {
      const v = api.getDealingDamageMultiplier(playerId);
      if (Number.isFinite(v)) return v;
    }
  } catch (_) {}
  try {
    if (typeof api.getPlayerStat === "function") {
      const v = api.getPlayerStat(playerId, "dealingDamageMultiplier");
      if (Number.isFinite(v)) return v;
    }
  } catch (_) {}
  // try reading from blessingDamageCache global exposed
  try {
    const m = globalThis.__BLESSING_CACHE?.get?.(String(playerId))?.dealing;
    if (Number.isFinite(m)) return m;
  } catch (_) {}
  return 1;
}

function tierOfItem(name) {
  const low = String(name);
  const tiers = [
    { keys: ["Wood", "Leather"], tier: 0 },
    { keys: ["Stone", "Iron", "Chain"], tier: 1 },
    { keys: ["Amethite", "Magmasteel", "Rubellite", "Serpentite"], tier: 1 },
    { keys: ["Cursemetal", "Kingly"], tier: 2 },
    { keys: ["Sanguine", "Spectral", "Geo"], tier: 3 },
    { keys: ["Astral", "Voltplate"], tier: 4 },
    { keys: ["Moonstone"], tier: 5 },
    { keys: ["Nova"], tier: 6 },
  ];
  for (let i = tiers.length - 1; i >= 0; i--) {
    for (const k of tiers[i].keys) if (low.includes(k)) return tiers[i].tier;
  }
  if (low.includes("Diamond") || low.includes("Gold")) return 2;
  return 0;
}

function getEquipmentTier(api, playerId) {
  try {
    if (typeof api.getItemSlot === "function") {
      let best = 0;
      for (let i = 0; i < 60; i++) {
        try {
          const it = api.getItemSlot(playerId, i);
          if (!it || !it.name || it.name === "Air") continue;
          const t = tierOfItem(String(it.name));
          if (t > best) best = t;
        } catch (_) {}
      }
      return best;
    }
  } catch (_) {}
  return 0;
}

/**
 * Compute player power 0..1 based on health/damage
 * health 0.35, damage 0.35, aura 0.2, equip 0.1
 */
export function computePlayerPower(api, playerId) {
  try {
    const aura = getAuraLevel(api, playerId);
    const maxHealth = getMaxHealth(api, playerId);
    const dmgMult = getDamageMultiplier(api, playerId);
    const equipTier = getEquipmentTier(api, playerId);

    // healthScore: 100->0, 300->1
    const healthScore = Math.max(0, Math.min(1, (maxHealth - 100) / 200));
    // damageScore: 1.0->0, 2.0->1
    const damageScore = Math.max(0, Math.min(1, (dmgMult - 1) / 1));
    // auraScore: 1->0, 51->1, cap at 100+ =>1
    const auraScore = Math.max(0, Math.min(1, (aura - 1) / 50));
    // equipScore: tier 0->0, 6->1
    const equipScore = Math.max(0, Math.min(1, equipTier / 6));

    const power = healthScore * 0.35 + damageScore * 0.35 + auraScore * 0.2 + equipScore * 0.1;

    return {
      power: Math.max(0, Math.min(1, power)),
      details: { aura, maxHealth, dmgMult, equipTier, healthScore, damageScore, auraScore, equipScore },
    };
  } catch (_) {
    return { power: 0.5, details: {} };
  }
}

/**
 * Compute boss HP & damage multiplier from list of playerIds
 * Returns { hp, damageMult, perPlayer: [{playerId, power, hpAdd, dmgAdd}] }
 */
export function computeBossScaling(bossEntry, playerIds, api) {
  const cfg = (bossEntry && bossEntry.config) || {};
  const baseMaxHealth = cfg.baseMaxHealth ?? BOSS_CONFIG.fight.baseMaxHealth ?? 80000;
  const perPlayerHealth = cfg.perPlayerHealth ?? BOSS_CONFIG.fight.perPlayerHealth ?? 12000;
  const minHealth = cfg.minHealth ?? BOSS_CONFIG.fight.minHealth ?? 50000;
  const maxHealth = cfg.maxHealth ?? BOSS_CONFIG.fight.maxHealth ?? 200000;
  const baseDamage = cfg.baseDamage ?? BOSS_CONFIG.fight.baseDamage ?? 180;

  const scaling = BOSS_CONFIG.scaling || SCALING_DEFAULTS;
  const baseFraction = scaling.baseFraction ?? 1 / 3;
  const minMult = scaling.health?.minMult ?? 2;
  const maxMult = scaling.health?.maxMult ?? 14;
  const dmgBaseAdd = scaling.damage?.baseAdd ?? 0.015;
  const dmgPowerAdd = scaling.damage?.powerAdd ?? 0.015;

  const baseThird = Math.round(baseMaxHealth * baseFraction);

  let totalHpAdd = 0;
  let totalDmgAdd = 0;
  const perPlayer = [];

  for (const pid of playerIds || []) {
    const { power, details } = computePlayerPower(api, pid);
    const mult = minMult + power * (maxMult - minMult);
    const hpAdd = Math.round(perPlayerHealth * mult);
    const dmgAdd = dmgBaseAdd + power * dmgPowerAdd;
    totalHpAdd += hpAdd;
    totalDmgAdd += dmgAdd;
    perPlayer.push({ playerId: String(pid), power, hpAdd, dmgAdd, details });
  }

  let hp = baseThird + totalHpAdd;
  // Clamp: si aucun joueur, on laisse vraiment 1/3 (pas de min) pour respecter la demande
  // Dès qu'il y a au moins 1 joueur, on clamp au min/max du boss
  if (playerIds && playerIds.length > 0) {
    hp = Math.max(minHealth, Math.min(maxHealth, hp));
  } else {
    hp = Math.min(maxHealth, hp);
  }
  const damageMult = 1 + totalDmgAdd;

  return {
    baseThird,
    baseMaxHealth,
    perPlayerHealth,
    minHealth,
    maxHealth,
    baseDamage,
    hp,
    damageMult,
    perPlayer,
    totalHpAdd,
    totalDmgAdd,
  };
}

/**
 * Apply new maxHealth to boss mob live (heal to new max)
 * Robust: tries every known setter for maxHealth + health together.
 * Returns true if maxHealth was increased.
 */
export function applyBossHealthUpdate(api, mobId, newMaxHealth) {
  if (!mobId || !Number.isFinite(newMaxHealth) || newMaxHealth <= 0) return false;
  try {
    const target = Math.round(newMaxHealth);
    // Read current max via multiple keys (engine may expose under different casing)
    const curMax = (() => {
      try { const v = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "maxHealth", true) : null; if (Number.isFinite(v)) return v; } catch(_){}
      try { const v = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "MaxHealth", true) : null; if (Number.isFinite(v)) return v; } catch(_){}
      try { const v = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "initialHealth", true) : null; if (Number.isFinite(v)) return v; } catch(_){}
      try { const v = typeof api.getMaxHealth === "function" ? api.getMaxHealth(mobId) : null; if (Number.isFinite(v)) return v; } catch(_){}
      return null;
    })();
    const curHp = (() => {
      try { const v = api.getMobSetting(mobId, "health", false); if (Number.isFinite(v)) return v; } catch(_){}
      try { const v = api.getMobSetting(mobId, "Health", false); if (Number.isFinite(v)) return v; } catch(_){}
      try { const v = api.getHealth(mobId); if (Number.isFinite(v)) return v; } catch(_){}
      return null;
    })();
    if (Number.isFinite(curMax) && curMax === target) return false;
    // Only buff — never nerf live boss (aggressive scaling). But if we have no curMax, we must set it.
    if (Number.isFinite(curMax) && target <= curMax) return false;

    // ── 1) Max must adapt equally — try every known key ──
    let maxSetOk = false;
    const trySetMax = (k, v) => { try { if (typeof api.setMobSetting === "function") { api.setMobSetting(mobId, k, v); maxSetOk = true; } } catch(_){} };
    trySetMax("maxHealth", target);
    trySetMax("MaxHealth", target);
    trySetMax("maxhealth", target);
    trySetMax("initialHealth", target);
    trySetMax("InitialHealth", target);
    try { if (typeof api.setMaxHealth === "function") { api.setMaxHealth(mobId, target); maxSetOk = true; } } catch(_){}
    try { if (typeof api.setMobMaxHealth === "function") { api.setMobMaxHealth(mobId, target); maxSetOk = true; } } catch(_){}
    try { if (typeof api.setEntityMaxHealth === "function") { api.setEntityMaxHealth(mobId, target); maxSetOk = true; } } catch(_){}
    // Also try generic entity setting
    try { if (typeof api.setEntitySetting === "function") { api.setEntitySetting(mobId, "maxHealth", target); maxSetOk = true; } } catch(_){}

    // ── 2) Health to new max (heal) — must happen together with max ──
    const needHeal = Number.isFinite(curHp) ? target - curHp : target;
    // Direct set health to target (most reliable after max)
    try { api.setMobSetting(mobId, "health", target); } catch(_){}
    try { api.setMobSetting(mobId, "Health", target); } catch(_){}
    try { if (typeof api.setHealth === "function") api.setHealth(mobId, target); } catch(_){}
    if (Number.isFinite(needHeal) && needHeal > 0) {
      try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, needHeal, undefined, false); } catch(_){}
      try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, needHeal, mobId, false); } catch(_){}
      // fallback chunked heal for caps
      try {
        if (typeof api.applyHealthChange === "function") {
          let remaining = needHeal;
          let tries = 0;
          while (remaining > 0 && tries < 8) {
            const chunk = Math.min(remaining, 20000);
            try { api.applyHealthChange(mobId, chunk, undefined, false); } catch(_){}
            remaining -= chunk;
            tries++;
          }
        }
      } catch(_){}
    } else if (!Number.isFinite(curHp)) {
      // No cur reading — force heal anyway
      try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, target, undefined, false); } catch(_){}
    }
    // Verify: ensure health not still capped at old max (engine may clamp health to old max before maxSet propagates)
    // Schedule a re-check 2 ticks later is handled by fight.js applyTuning; here we do immediate second pass
    try {
      const afterHp = (()=>{ try{ const v=api.getMobSetting(mobId,"health",false); if(Number.isFinite(v)) return v; }catch(_){} try{ const v=api.getHealth(mobId); if(Number.isFinite(v)) return v; }catch(_){} return null; })();
      if (Number.isFinite(afterHp) && afterHp < target * 0.98) {
        try { api.setMobSetting(mobId, "health", target); } catch(_){}
        try { if (typeof api.setHealth === "function") api.setHealth(mobId, target); } catch(_){}
      }
    } catch(_){}
    return true;
  } catch (_) {
    return false;
  }
}
