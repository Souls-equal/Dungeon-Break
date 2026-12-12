/**
 * Boss — fight basique (spawn mob + HP + mort)
 *
 * For V1: single tanky mob at insidePos, no phases.
 * - spawn via api.attemptSpawnMob
 * - HP scaling via setMobSetting 1 tick après (queue comme dungeon loader)
 * - mort détectée via onMobKilled hook (worldCode) OU via tick poll
 * - participants: tous les joueurs dans l'arène au moment du spawn + entrants
 */

import { BOSS_CONFIG } from "./config.js";
import { computeBossScaling, applyBossHealthUpdate, computePlayerPower } from "./scaling.js";
const CC={ gold:"#FFD700", white:"#FFFFFF", gray:"#AAAAAA", dark:"#777777", red:"#FF3B30", orange:"#FF8C00", yellow:"#F1C40F", green:"#55FF55", aqua:"#55FFFF" };
const _cs=(str,col,extra={})=>({str, style:{color:col, ...extra}});
const _cb=(str,col)=>_cs(str,col,{fontWeight:"bold"});
const _ic=(icon,col)=>({icon, style:{color:col}});
function logFightToOwner(api, err, where) {
  const raw = err && err.stack ? err.stack : (err && err.message ? err.message : String(err ?? "unknown"));
  const line = `[BossFight][${where}] ${raw}`;
  
  try {
    let ownerId=null;
    if (typeof api.getPlayerId === "function") { try { ownerId = api.getPlayerId("K4miNoK4mi"); } catch(_){} }
    if (!ownerId && typeof api.getPlayerIds === "function") {
      try { for (const pid of api.getPlayerIds()) { if (String(pid)==="K4miNoK4mi") { ownerId=pid; break; } try{ if (typeof api.getEntityName==="function" && api.getEntityName(pid)==="K4miNoK4mi") { ownerId=pid; break; } }catch(_){} } } catch(_){}
    }
    if (ownerId) try{ api.sendMessage(ownerId, line.slice(0,800)); }catch(_){}
  } catch(_){}
}
import { setTimeout as scheduleTimeout } from "../utils/scheduler.js";
import { getFirstBoss, getBossEntry, createBossInstance, getEnabledBosses } from "./bosses/registry.js";

export const FIGHT_CONFIG = {
  mobType: "Cave Golem",
  // End-game stats per proposition-boss-endgame.md: 50k–200k HP solo, 400k final. Golem = ~80k base, +15% per player (markdown scalabilité)
  baseMaxHealth: 80000,
  perPlayerHealth: 12000, // 15% of base
  baseDamage: 180, // 100–300 per markdown (4% of 4500 HP → ~180)
  baseSpeed: 1.35,
  minHealth: 50000,
  maxHealth: 200000,
  arenaRadius: 50,
  despawnIfEmptyTicks: 20 * 60, // 60s sans joueur -> despawn
  // Coords fixes de la salle (unique)
  bossSpawn: [67, 35, -185],
  playerSpawn: [67.5, 36, -160.5],
};

export function createBossFight({ api, getState, onVictory, onWipe }) {
  let bossMobId = null;
  let bossMobType = null;
  let bossSpawnTick = null;
  let pendingTuning = null; // { mobId, health }
  let emptyTicks = 0;
  let fightTick = 0;

  // suivi HP pour stats (plus de punition — l'arène est déjà murée)
  let bossConfiguredMaxHp = null;

  // ── Scaling dynamique (1/3 + buff par joueur selon puissance) ────────
  let scalingBossEntry = null;
  let scalingCounted = new Set(); // playerId string -> counted
  let scalingContribs = new Map(); // playerId -> { power, hpAdd, dmgAdd }
  let scalingCurrentHp = null;
  let scalingCurrentDmgMult = 1;

  function computeHealth() {
    // Legacy fallback — now scaling handles it, but keep for tests
    const n = Math.max(1, countPlayersInArena() || 1);
    const raw = FIGHT_CONFIG.baseMaxHealth + (n - 1) * FIGHT_CONFIG.perPlayerHealth;
    return Math.max(FIGHT_CONFIG.minHealth, Math.min(FIGHT_CONFIG.maxHealth, raw));
  }

  function getDamageMultiplier() { return scalingCurrentDmgMult || 1; }

  function recomputeScaling() {
    if (!scalingBossEntry) return null;
    const ids = [...scalingCounted];
    const res = computeBossScaling(scalingBossEntry, ids, api);
    return res;
  }

  function ensureScalingForArenaPlayers() {
    if (!bossMobId || !scalingBossEntry) return;
    const currentArena = getArenaPlayerIds();
    let hasNew = false;
    for (const pid of currentArena) {
      const key = String(pid);
      if (!scalingCounted.has(key)) {
        hasNew = true;
        scalingCounted.add(key);
      }
    }
    // Solo must adapt max equally even without new entrant: power may have changed (blessings), or initial 1/3 was low.
    // Always recompute; hasNew only decides if we added, but buff must still apply if hp increased.
    if (scalingCounted.size === 0 && currentArena.length === 0) return;
    const oldHp = scalingCurrentHp;
    const oldDmg = scalingCurrentDmgMult;
    const res = recomputeScaling();
    if (!res) return;
    const newHp = res.hp;
    const newDmg = res.damageMult;
    scalingCurrentHp = newHp;
    scalingCurrentDmgMult = newDmg;
    for (const pp of res.perPlayer) { try { scalingContribs.set(String(pp.playerId), { power: pp.power, hpAdd: pp.hpAdd, dmgAdd: pp.dmgAdd }); } catch(_){} }
    if (oldHp !== null && newHp > oldHp) {
      const diff = newHp - oldHp;
      try {
        const bossName = scalingBossEntry.name || bossMobType || "Boss";
        const ids = getArenaPlayerIds();
        for (const pid of ids) {
          try { api.sendMessage(pid, [_ic("fa-solid fa-bolt",CC.gold), _cb(" ",CC.gold), _cb(bossName,CC.red), _cs(" scales",CC.white), _cs(" !",CC.gold), _cs(`  +${Math.round(diff).toLocaleString()} HP`,CC.yellow), _cs("  → ",CC.gray), _cb(`${Math.round(newHp).toLocaleString()} HP`,CC.gold), _cs("  (power buff)",CC.gray)]); } catch(_){}
          try { api.playSound(pid, "entity.ender_dragon.growl", 0.6, 0.9); } catch(_){}
        }
      } catch(_){}
      // Max+Health together — ensure max adapts equally (fix 220k/160k solo)
      try { applyBossHealthUpdate(api, bossMobId, newHp); } catch(_){}
      // Robust fallback: even if apply partially failed, force max+health directly
      try { const t=Math.round(newHp); try{ api.setMobSetting(bossMobId,"maxHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"initialHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"MaxHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"health",t);}catch(_){} try{ api.setMobSetting(bossMobId,"Health",t);}catch(_){} try{ if(typeof api.setHealth==="function") api.setHealth(bossMobId,t);}catch(_){} } catch(_){}
      try { bossConfiguredMaxHp = newHp; } catch(_){}
      // Refresh bar immediately with correct max
      try { if (activeBoss && typeof activeBoss.forceBarRefresh === "function") activeBoss.forceBarRefresh(); } catch(_){}
    } else if (oldHp !== null && newDmg > oldDmg) {
      try {
        const bossName = scalingBossEntry.name || bossMobType || "Boss";
        const ids = getArenaPlayerIds();
        for (const pid of ids) {
          try { api.sendMessage(pid, [_ic("fa-solid fa-bolt",CC.gold), _cb(" ",CC.gold), _cb(bossName,CC.red), _cs(" damage",CC.white), _cs(" scales",CC.gray), _cs(" !",CC.gold), _cs(`  x${newDmg.toFixed(2)}`,CC.red), _cs("  (power buff)",CC.gray)]); } catch(_){}
        }
      } catch(_){}
    } else if (oldHp === null) {
      try { applyBossHealthUpdate(api, bossMobId, newHp); } catch(_){}
      try { const t=Math.round(newHp); try{ api.setMobSetting(bossMobId,"maxHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"health",t);}catch(_){} try{ if(typeof api.setHealth==="function") api.setHealth(bossMobId,t);}catch(_){} } catch(_){}
      try { bossConfiguredMaxHp = newHp; } catch(_){}
      try { if (activeBoss && typeof activeBoss.forceBarRefresh === "function") activeBoss.forceBarRefresh(); } catch(_){}
    }
  }

  function registerPlayerForScaling(playerId) {
    const key = String(playerId);
    if (scalingCounted.has(key)) return;
    scalingCounted.add(key);
    const res = recomputeScaling();
    if (!res) return;
    const oldHp = scalingCurrentHp;
    const newHp = res.hp;
    const newDmg = res.damageMult;
    const oldDmg = scalingCurrentDmgMult;
    scalingCurrentHp = newHp;
    scalingCurrentDmgMult = newDmg;
    if (oldHp !== null && newHp > oldHp) {
      try {
        const bossName = scalingBossEntry?.name || bossMobType || "Boss";
        const diff = newHp - oldHp;
        const { power } = computePlayerPower(api, playerId);
        const powerPct = Math.round(power * 100);
        const ids = getArenaPlayerIds();
        for (const pid of ids) {
          try {
            api.sendMessage(pid, [_ic("fa-solid fa-plus",CC.green), _cb(" ",CC.green), _cs("Player entered",CC.white), _cs(" : ",CC.gray), _cb(bossName,CC.red), _cs(`  +${Math.round(diff).toLocaleString()} HP`,CC.yellow), _cs(`  (power ${powerPct}%)`,CC.aqua), _cs("  → ",CC.gray), _cb(`${Math.round(newHp).toLocaleString()} HP`,CC.gold)]);
          } catch(_){}
          if (newDmg > oldDmg) {
            try { api.sendMessage(pid, [_cs("  Damage ",CC.white), _cb(`x${newDmg.toFixed(2)}`,CC.red), _cs("  (buff)",CC.gray)]); } catch(_){}
          }
        }
      } catch(_){}
      // Max+Health together — ensure max adapts equally (fix 220k/160k solo)
      try { applyBossHealthUpdate(api, bossMobId, newHp); } catch(_){}
      try { const t=Math.round(newHp); try{ api.setMobSetting(bossMobId,"maxHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"MaxHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"initialHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"health",t);}catch(_){} try{ api.setMobSetting(bossMobId,"Health",t);}catch(_){} try{ if(typeof api.setHealth==="function") api.setHealth(bossMobId,t);}catch(_){} } catch(_){}
      try { bossConfiguredMaxHp = newHp; } catch(_){}
      try { if (activeBoss && typeof activeBoss.forceBarRefresh === "function") activeBoss.forceBarRefresh(); } catch(_){}
    } else if (oldHp !== null && newDmg > oldDmg) {
      try {
        const bossName = scalingBossEntry?.name || bossMobType || "Boss";
        const ids = getArenaPlayerIds();
        for (const pid of ids) {
          try { api.sendMessage(pid, [_ic("fa-solid fa-bolt",CC.gold), _cb(" ",CC.gold), _cb(bossName,CC.red), _cs(" damage",CC.white), _cs(" scales",CC.gray), _cs(" !",CC.gold), _cs(`  x${newDmg.toFixed(2)}`,CC.red), _cs("  (power buff)",CC.gray)]); } catch(_){}
        }
      } catch(_){}
    } else if (oldHp === null) {
      try { applyBossHealthUpdate(api, bossMobId, newHp); } catch(_){}
      try { const t=Math.round(newHp); try{ api.setMobSetting(bossMobId,"maxHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"MaxHealth",t);}catch(_){} try{ api.setMobSetting(bossMobId,"health",t);}catch(_){} try{ if(typeof api.setHealth==="function") api.setHealth(bossMobId,t);}catch(_){} } catch(_){}
      try { bossConfiguredMaxHp = newHp; } catch(_){}
      try { if (activeBoss && typeof activeBoss.forceBarRefresh === "function") activeBoss.forceBarRefresh(); } catch(_){}
    }
    for (const pp of res.perPlayer) { try { scalingContribs.set(String(pp.playerId), { power: pp.power, hpAdd: pp.hpAdd, dmgAdd: pp.dmgAdd }); } catch(_){} }
  }

  function isInArena(api, playerId) {
    try {
      const p = api.getPosition(playerId);
      if (!p || p.length < 3) return false;
      const c = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.insidePos;
      const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
      const r = BOSS_CONFIG.arena.radius ?? FIGHT_CONFIG.arenaRadius;
      return dx * dx + dy * dy + dz * dz <= r * r + 25; // tolérance verticale
    } catch (_) { return false; }
  }

  function countPlayersInArena() {
    try {
      const ids = api.getPlayerIds ? api.getPlayerIds() : [];
      let n = 0;
      for (const pid of ids) if (isInArena(api, pid)) n++;
      return n;
    } catch (_) { return 0; }
  }

  function getArenaPlayerIds() {
    try {
      const ids = api.getPlayerIds ? api.getPlayerIds() : [];
      return ids.filter((pid) => isInArena(api, pid));
    } catch (_) { return []; }
  }

  // ── Boss instance (premier boss: Golem Guardian)
  let activeBoss = null; // instance de BossBase
  let activeBossId = "golemGuardian";

  function getActiveBossEntry() {
    try {
      const st = (typeof getState === "function" ? getState() : null);
      if (st && st.bossType) {
        const forced = getBossEntry(st.bossType);
        if (forced) return forced;
      }
    } catch(_){}
    const entry = getFirstBoss();
    if (!entry) return null;
    return entry;
  }

  function spawnBossMob(bossId = null) {
    if (bossMobId) return bossMobId;
    // Détermine quel boss spawner
    let entry = null;
    if (bossId) {
      entry = getBossEntry(bossId);
      if (!entry) {
        // try by name case-insensitive
        const low = String(bossId).toLowerCase();
        const all = getEnabledBosses();
        entry = all.find(b => b.id.toLowerCase() === low || b.name.toLowerCase() === low) || null;
      }
    }
    if (!entry) entry = getActiveBossEntry();
    const bossEntry = entry || getFirstBoss();
    const pos = BOSS_CONFIG.arena.bossSpawn || BOSS_CONFIG.arena.insidePos;
    const x = pos[0], y = pos[1], z = pos[2];
    const mobType = (bossEntry && bossEntry.config && bossEntry.config.mobType) || FIGHT_CONFIG.mobType;
    let mobId = null;
    try {
      if (typeof api.attemptSpawnMob !== "function") {
        
        return null;
      }
      mobId = api.attemptSpawnMob(mobType, x, y, z, {});
    } catch (e) {
      
      return null;
    }
    if (!mobId) {
      
      return null;
    }
    bossMobId = String(mobId);
    bossMobType = mobType;
    bossSpawnTick = fightTick;
    emptyTicks = 0;
    activeBossId = bossEntry ? bossEntry.id : "golemGuardian";

    // Enlarge boss x2 minimum — visible threat
    try {
      const scale = 2.5;
      if (typeof api.setLifeformScale === "function") api.setLifeformScale(bossMobId, scale);
      else if (typeof api.setMobSetting === "function") { try{ api.setMobSetting(bossMobId, "scale", scale); }catch(_){} try{ api.setMobSetting(bossMobId, "size", scale); }catch(_){} }
    } catch(_){}

    // Health depuis config boss — SCALING 1/3 + buff par joueur selon puissance
    const cfg = bossEntry ? bossEntry.config : FIGHT_CONFIG;
    scalingBossEntry = bossEntry || scalingBossEntry;
    scalingCounted = new Set();
    scalingContribs = new Map();
    scalingCurrentDmgMult = 1;
    const initialPlayers = getArenaPlayerIds();
    const resScaled = computeBossScaling(scalingBossEntry, initialPlayers, api);
    let health = resScaled.hp;
    pendingTuning = { mobId: bossMobId, health };
    bossConfiguredMaxHp = health;
    scalingCurrentHp = health;
    scalingCurrentDmgMult = resScaled.damageMult;
    scalingCounted = new Set(initialPlayers.map(String));
    for (const pp of resScaled.perPlayer) {
      try { scalingContribs.set(String(pp.playerId), { power: pp.power, hpAdd: pp.hpAdd, dmgAdd: pp.dmgAdd }); } catch(_){}
    }

    // Crée instance boss pour ticks abilities
    try {
      activeBoss = createBossInstance(activeBossId, { api, service: getState, fight: { getArenaPlayerIds, getBossPos: () => pos, fightTick, getHpPct: () => 1, getDamageMultiplier, countPlayersInArena, getScaledMax }, config: cfg });
      if (activeBoss) {
        activeBoss.fight = { getArenaPlayerIds, getBossPos: () => { try { const p = api.getPosition(bossMobId); return p || pos; } catch(_) { return pos; } }, getHpPct: () => getBossHpPct(), getDamageMultiplier, fightTick, countPlayersInArena, getScaledMax };
      }
    } catch(_) { activeBoss = null; }

    if (!activeBoss) {
      try {
        const entry2 = getFirstBoss();
        if (entry2 && entry2.BossClass) {
          activeBoss = new entry2.BossClass({ api, service: getState, fight: { getArenaPlayerIds, getBossPos: () => pos, fightTick, getHpPct: () => getBossHpPct(), countPlayersInArena, getDamageMultiplier, getScaledMax }, config: cfg });
          activeBoss.fight = { fightTick, getArenaPlayerIds, getBossPos: () => { try { const p = api.getPosition(bossMobId); return p||pos; } catch(_) { return pos; } }, getHpPct: () => getBossHpPct(), getDamageMultiplier, countPlayersInArena, getScaledMax };
          activeBoss._fightObj = { getArenaPlayerIds, getBossPos: () => { try { const p = api.getPosition(bossMobId); return p||pos; } catch(_) { return pos; } }, getHpPct: () => getBossHpPct(), getDamageMultiplier, getScaledMax };
        }
      } catch(_) {}
    }

    // Applique tuning après 1 tick (mob doit exister)
    try {
      scheduleTimeout(() => applyTuning(), 1);
    } catch (_) { applyTuning(); }

    

    // Hook boss onSpawn
    try { if (activeBoss && typeof activeBoss.onSpawn === "function") activeBoss.onSpawn(bossMobId); } catch(e) {  }

    try {
      // Annonce dans l'arène
      const ids = getArenaPlayerIds();
      const displayName = (bossEntry && bossEntry.name) || bossMobType;
      const col = (bossEntry && bossEntry.color) || "#FF3B30";
      for (const pid of ids) {
        try {
          api.sendMessage(pid, [_ic("Damage",CC.gold), _cb(" ",CC.gold), _cb(displayName,col), _cs(" has ",CC.white), _cb("spawned",CC.gold), _cs(" !",CC.gold), _cs(`  HP `,CC.gray), _cb(`${Math.round(health).toLocaleString()}`,CC.yellow), _cs("  — good luck",CC.gray)]);
          api.setClientOption(pid, "middleTextUpper", [_ic("Damage",CC.gold), _cb(" ",CC.gold), _cb(displayName,col), _cs("  SPAWNED",CC.white)]);
          api.setClientOption(pid, "middleTextLower", [_cs("HP ",CC.gray), _cb(`${Math.round(health).toLocaleString()}`,CC.yellow), _cs("  • ",CC.dark), _cs("Fight!",CC.white)]);
          scheduleTimeout(() => {
            try { api.setClientOption(pid, "middleTextUpper", []); } catch (_) {}
            try { api.setClientOption(pid, "middleTextLower", []); } catch (_) {}
          }, 40);
        } catch (_) {}
      }
    } catch (_) {}

    return bossMobId;
  }

  function getBossHpPct() {
    try {
      if (!bossMobId || typeof api.getMobSetting !== "function") return null;
      const cur = api.getMobSetting(bossMobId, "health", false);
      const max = api.getMobSetting(bossMobId, "maxHealth", true);
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0) return cur / max;
      // Fallback: health via getHealth, max via scalingCurrentHp (fix 220k/160k where maxHealth not exposed)
      try {
        const h = typeof api.getHealth === "function" ? api.getHealth(bossMobId) : null;
        if (Number.isFinite(h)) {
          const fallbackMax = Number.isFinite(scalingCurrentHp) && scalingCurrentHp > 0 ? scalingCurrentHp : bossConfiguredMaxHp;
          if (Number.isFinite(fallbackMax) && fallbackMax > 0) return Math.max(0, Math.min(1, h / fallbackMax));
        }
      } catch(_){}
    } catch(_) {}
    return null;
  }
  // Helper exposed to bosses: current scaled max for display fallback (fix 220k/160k)
  function getScaledMax() { return Number.isFinite(scalingCurrentHp) ? scalingCurrentHp : bossConfiguredMaxHp; }

  function applyTuning() {
    if (!pendingTuning) return;
    const { mobId, health } = pendingTuning;
    pendingTuning = null;
    try {
      const curMax = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "maxHealth", true) : null;
      const doSet = (k, v) => { try { api.setMobSetting(mobId, k, v); } catch (_) {} };
      if (Number.isFinite(curMax) && curMax > 0) {
        const target = Math.round(health);
        // Max must adapt equally — try all known keys (fix 220k/160k)
        doSet("maxHealth", target);
        doSet("MaxHealth", target);
        doSet("maxhealth", target);
        doSet("initialHealth", target);
        doSet("InitialHealth", target);
        try { if (typeof api.setMaxHealth === "function") api.setMaxHealth(mobId, target); } catch(_){}
        try { if (typeof api.setMobMaxHealth === "function") api.setMobMaxHealth(mobId, target); } catch(_){}
        // maxHealth seul ne heal pas — il faut soigner explicitement le mob
        // On tente toutes les APIs dispo : setHealth, setMobSetting health/Health, applyHealthChange
        let curHp = null;
        try { curHp = api.getMobSetting(mobId, "health", false); } catch(_){}
        if (!Number.isFinite(curHp)) try { curHp = api.getMobSetting(mobId, "Health", false); } catch(_){}
        if (!Number.isFinite(curHp)) try { curHp = typeof api.getHealth === "function" ? api.getHealth(mobId) : null; } catch(_){}
        const needHeal = Number.isFinite(curHp) ? target - curHp : target;
        if (Number.isFinite(needHeal) && needHeal > 0) {
          try { doSet("health", target); } catch(_){}
          try { doSet("Health", target); } catch(_){}
          try { if (typeof api.setHealth === "function") api.setHealth(mobId, target); } catch(_){}
          try { if (typeof api.setMobSetting === "function") api.setMobSetting(mobId, "health", target); } catch(_){}
          try { if (typeof api.setMobSetting === "function") api.setMobSetting(mobId, "Health", target); } catch(_){}
          // Le plus fiable pour les mobs : applyHealthChange positif
          try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, needHeal, undefined, false); } catch(_){}
          try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, needHeal, mobId, false); } catch(_){}
          // fallback ultime : heal par paliers si cap
          try {
            if (typeof api.applyHealthChange === "function") {
              let remaining = needHeal;
              let tries = 0;
              while (remaining > 0 && tries < 5) {
                const chunk = Math.min(remaining, 20000);
                api.applyHealthChange(mobId, chunk, undefined, false);
                remaining -= chunk;
                tries++;
              }
            }
          } catch(_){}
        } else {
          try { doSet("health", target); doSet("Health", target); } catch(_){}
          try { if (typeof api.setHealth === "function") api.setHealth(mobId, target); } catch(_){}
          try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, target, undefined, false); } catch(_){}
        }
        // Re-heal différé : maxHealth peut mettre 1 tick à s'appliquer, on re-vérifie à +2 ticks
        try {
          scheduleTimeout(() => {
            try {
              let cur2 = null;
              try { cur2 = api.getMobSetting(mobId, "health", false); } catch(_){}
              if (!Number.isFinite(cur2)) try { cur2 = api.getHealth(mobId); } catch(_){}
              if (Number.isFinite(cur2) && cur2 < target * 0.95) {
                const more = target - cur2;
                
                try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, more, undefined, false); } catch(_){}
                try { if (typeof api.setHealth === "function") api.setHealth(mobId, target); } catch(_){}
                try { api.setMobSetting(mobId, "health", target); api.setMobSetting(mobId, "Health", target); } catch(_){}
              }
            } catch(_){}
          }, 2);
        } catch(_){}
        // damage & speed tuning — toujours
        try {
          const curDmg = api.getMobSetting(mobId, "attackDamage", true);
          if (Number.isFinite(curDmg)) doSet("attackDamage", Math.round(curDmg * 1.2 * 100) / 100);
        } catch (_) {}
        try {
          const curSpd = api.getMobSetting(mobId, "baseWalkingSpeed", true);
          if (Number.isFinite(curSpd)) {
            const walk = Math.max(6, curSpd * 6);
            const run = Math.max(7.5, (api.getMobSetting(mobId, "baseRunningSpeed", true) || curSpd * 1.2) * 6);
            doSet("baseWalkingSpeed", Math.round(walk * 100) / 100);
            doSet("baseRunningSpeed", Math.round(run * 100) / 100);
            try { api.setMobSetting(mobId, "stoppingRadius", 1.2); } catch(_){}
            try { api.setMobSetting(mobId, "minFollowingDistance", 2.0); } catch(_){}
            try { api.setMobSetting(mobId, "maxFollowingDistance", 64); } catch(_){}
          } else {
            doSet("baseWalkingSpeed", 6.2);
            doSet("baseRunningSpeed", 7.8);
          }
        } catch (_) {}
      } else {
        const target = Math.round(health);
        // Max must adapt equally — try all known keys
        doSet("maxHealth", target);
        doSet("MaxHealth", target);
        doSet("maxhealth", target);
        doSet("initialHealth", target);
        doSet("InitialHealth", target);
        try { if (typeof api.setMaxHealth === "function") api.setMaxHealth(mobId, target); } catch(_){}
        try { doSet("health", target); doSet("Health", target); } catch(_){}
        try { if (typeof api.setHealth === "function") api.setHealth(mobId, target); } catch(_){}
        try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(mobId, target, undefined, false); } catch(_){}
        try { if (typeof api.getHealth === "function" && typeof api.setHealth === "function") {
          const cur = api.getHealth(mobId);
          if (Number.isFinite(cur) && cur < target) api.applyHealthChange(mobId, target - cur, undefined, false);
        }} catch(_){}
        try {
          scheduleTimeout(() => {
            try {
              let cur2 = null;
              try { cur2 = api.getMobSetting(mobId, "health", false); } catch(_){}
              if (!Number.isFinite(cur2)) try { cur2 = api.getHealth(mobId); } catch(_){}
              if (Number.isFinite(cur2) && cur2 < target * 0.95) {
                
                try { api.applyHealthChange(mobId, target - cur2, undefined, false); } catch(_){}
                try { api.setHealth(mobId, target); } catch(_){}
              }
            } catch(_){}
          }, 2);
        } catch(_){}
      }
      
      // log actual health after tuning for debug
      try {
        const afterMax = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "maxHealth", true) : null;
        const afterHp = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "health", false) : (typeof api.getHealth === "function" ? api.getHealth(mobId) : null);
        
      } catch(_){}
    } catch (e) {
      
    }
  }

  function despawnBoss(reason = "manual") {
    if (!bossMobId && !activeBoss) return;
    const id = bossMobId;
    bossMobId = null;
    bossMobType = null;
    bossSpawnTick = null;
    activeBoss = null;
    pendingTuning = null;
    bossConfiguredMaxHp = null;
    scalingBossEntry = null;
    scalingCounted = new Set();
    scalingContribs = new Map();
    scalingCurrentHp = null;
    scalingCurrentDmgMult = 1;
    try { if (typeof api.despawnMob === "function") api.despawnMob(id); } catch (_) {}
    
  }

  function handleMobKilled(playerId, mobId) {
    if (!bossMobId) return false;
    if (String(mobId) !== String(bossMobId)) return false;
    // Victoire
    const id = bossMobId;
    const deadBoss = activeBoss;
    bossMobId = null;
    bossMobType = null;
    bossSpawnTick = null;
    pendingTuning = null;
    bossConfiguredMaxHp = null;
    scalingBossEntry = null;
    scalingCounted = new Set();
    scalingContribs = new Map();
    scalingCurrentHp = null;
    scalingCurrentDmgMult = 1;
    
    try { if (deadBoss && typeof deadBoss.onDeath === "function") deadBoss.onDeath(playerId); } catch(_) {}
    activeBoss = null;
    // Participants = joueurs en arène au moment de la mort
    const winners = getArenaPlayerIds();
    // Si le killer n'est plus en arène mais a tué (ex: projectile), on l'inclut s'il est encore online
    try {
      const pidStr = String(playerId);
      if (playerId && !winners.map(String).includes(pidStr)) {
        const ids = api.getPlayerIds ? api.getPlayerIds() : [];
        if (ids.map(String).includes(pidStr)) winners.push(playerId);
      }
    } catch (_) {}
    try { if (typeof onVictory === "function") onVictory(winners, String(playerId)); } catch (_) {}
    return true;
  }

  function isBossAlive() {
    if (!bossMobId) return false;
    try {
      if (typeof api.getMobIds === "function") {
        const ids = api.getMobIds() || [];
        return ids.map(String).includes(String(bossMobId));
      }
    } catch (_) {}
    // fallback: on considère vivant si on a un id
    return true;
  }

  function handlePlayerEnterArena(playerId) {
    if (!bossMobId || !scalingBossEntry) return;
    const key = String(playerId);
    if (scalingCounted.has(key)) return;
    try { registerPlayerForScaling(playerId); } catch(e){ logFightToOwner(api, e, "handlePlayerEnterArena"); }
  }

  function tick() {
    fightTick++;
    // flush pending if needed (rare double)
    if (pendingTuning && fightTick % 5 === 0) applyTuning();

    // Live scaling check every 20 ticks (1s) — buff live si nouveau joueur en arène
    if (bossMobId && scalingBossEntry && fightTick % 20 === 0) {
      try { ensureScalingForArenaPlayers(); } catch(_){}
    }

    // tick boss abilities même si mobId null? non
    if (activeBoss) {
      try { activeBoss.fight.fightTick = fightTick; } catch(_) {}
      try { activeBoss.tick(); } catch(e) { logFightToOwner(api, e, "activeBoss.tick");  }
    }

    if (!bossMobId) return;

    // Vérifie si boss encore présent
    if (!isBossAlive()) {
      // Mort non détectée via onMobKilled (ex: despawn natif, ou kill sans hook)
      // On considère victoire si despawn par mort (pas par timeout vide)
      // On évite faux positif: si emptyTicks a déclenché despawn, on ne trigger pas victoire
      // Ici c'est un poll — on check empty vs kill
      // Simple: si plus de mob mais on n'a pas clear via empty, c'est une victoire
      const wasEmptyDespawn = emptyTicks >= FIGHT_CONFIG.despawnIfEmptyTicks;
      if (!wasEmptyDespawn) {
        const id = bossMobId;
        bossMobId = null;
        bossMobType = null;
        pendingTuning = null;
        
        const winners = getArenaPlayerIds();
        try { if (typeof onVictory === "function") onVictory(winners, null); } catch (_) {}
      } else {
        bossMobId = null;
        bossMobType = null;
      }
      return;
    }

    // Empty arena check — disabled: boss must not despawn when arena empty (persist until killed).
    // Keep emptyTicks at 0 so wasEmptyDespawn guard never triggers false victory.
    emptyTicks = 0;
  }

  function getStateFight() {
    return { bossMobId, bossMobType, bossSpawnTick, fightTick, emptyTicks, pendingTuning: !!pendingTuning, activeBossId, activeBossName: activeBoss ? activeBoss.name : null, scaling: { counted: [...scalingCounted], hp: scalingCurrentHp, dmgMult: scalingCurrentDmgMult, contribs: Object.fromEntries(scalingContribs) } };
  }

  function resetForTest() {
    if (bossMobId) try { if (typeof api.despawnMob === "function") api.despawnMob(bossMobId); } catch (_) {}
    bossMobId = null; bossMobType = null; bossSpawnTick = null; pendingTuning = null; emptyTicks = 0; fightTick = 0;
    bossConfiguredMaxHp = null;
    scalingBossEntry = null;
    scalingCounted = new Set();
    scalingContribs = new Map();
    scalingCurrentHp = null;
    scalingCurrentDmgMult = 1;
  }

  function getScalingInfo() {
    return { counted: [...scalingCounted], hp: scalingCurrentHp, dmgMult: scalingCurrentDmgMult, contribs: new Map(scalingContribs) };
  }

  function forceBossMobIdForTest(id) { bossMobId = String(id); bossMobType = FIGHT_CONFIG.mobType; }

  function clearTopFor(playerId) {
    try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
    try { if (activeBoss && typeof activeBoss.clearForPlayer === "function") activeBoss.clearForPlayer(playerId); } catch(_){}
    try { if (activeBoss && typeof activeBoss._clearHealthBar === "function") activeBoss._clearHealthBar(); } catch(_){}
  }
  return {
    getActiveBoss: () => activeBoss,
    spawnBossMob,
    despawnBoss,
    handleMobKilled,
    isBossAlive,
    tick,
    isInArena,
    getArenaPlayerIds,
    countPlayersInArena,
    getStateFight,
    getBossMobId: () => bossMobId,
    resetForTest,
    forceBossMobIdForTest,
    clearTopFor,
    handlePlayerEnterArena,
    getDamageMultiplier,
    getScalingInfo,
    ensureScalingForArenaPlayers,
    registerPlayerForScaling,
  };
}
