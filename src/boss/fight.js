/**
 * Boss — fight basique (spawn mob + HP + mort)
 *
 * Pour V1: un seul mob tanky à insidePos, pas de phases.
 * - spawn via api.attemptSpawnMob
 * - HP scaling via setMobSetting 1 tick après (queue comme dungeon loader)
 * - mort détectée via onMobKilled hook (worldCode) OU via tick poll
 * - participants: tous les joueurs dans l'arène au moment du spawn + entrants
 */

import { BOSS_CONFIG } from "./config.js";
function logFightToOwner(api, err, where) {
  const raw = err && err.stack ? err.stack : (err && err.message ? err.message : String(err ?? "unknown"));
  const line = `[BossFight][${where}] ${raw}`;
  try { api.log(line); } catch(_){}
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
  arenaRadius: 30,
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

  // ── Anti-rest: pas de regen en arène (30 rayon) ──
  // Si le joueur s'éloigne et se regen, on bloque + boss se heal
  let bossConfiguredMaxHp = null; // cible HP au spawn (80k)
  let lastBossHp = null;
  let lastBossHitTick = 0;
  const playerLastHealth = new Map(); // pidStr -> last hp (pour bloquer heal)
  const playerIdleWarnCd = new Map(); // pidStr -> tick dernier warn heal bloqué
  let bossRegenMsgCd = 0;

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

  function computeHealth() {
    const n = Math.max(1, countPlayersInArena() || 1);
    // Si joueurs rejoignent après, on prend au moins 1; scaling max
    const raw = FIGHT_CONFIG.baseMaxHealth + (n - 1) * FIGHT_CONFIG.perPlayerHealth;
    return Math.max(FIGHT_CONFIG.minHealth, Math.min(FIGHT_CONFIG.maxHealth, raw));
  }

  // ── Boss instance (premier boss: Golem Gardien)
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
        api.log("[BossFight] attemptSpawnMob not available");
        return null;
      }
      mobId = api.attemptSpawnMob(mobType, x, y, z, {});
    } catch (e) {
      api.log(`[BossFight] spawn failed: ${e && e.message ? e.message : e}`);
      return null;
    }
    if (!mobId) {
      api.log(`[BossFight] spawn returned null for ${mobType}`);
      return null;
    }
    bossMobId = String(mobId);
    bossMobType = mobType;
    bossSpawnTick = fightTick;
    emptyTicks = 0;
    activeBossId = bossEntry ? bossEntry.id : "golemGuardian";

    // Health depuis config boss
    const cfg = bossEntry ? bossEntry.config : FIGHT_CONFIG;
    const baseHp = cfg.baseMaxHealth ?? FIGHT_CONFIG.baseMaxHealth;
    const perPlayer = cfg.perPlayerHealth ?? FIGHT_CONFIG.perPlayerHealth;
    const minH = cfg.minHealth ?? FIGHT_CONFIG.minHealth;
    const maxH = cfg.maxHealth ?? FIGHT_CONFIG.maxHealth;
    const n = Math.max(1, countPlayersInArena() || 1);
    const raw = baseHp + (n - 1) * perPlayer;
    const health = Math.max(minH, Math.min(maxH, raw));
    pendingTuning = { mobId: bossMobId, health };
    // anti-rest init
    bossConfiguredMaxHp = health;
    lastBossHp = null;
    lastBossHitTick = fightTick;
    playerLastHealth.clear();
    playerIdleWarnCd.clear();
    bossRegenMsgCd = 0;

    // Crée instance boss pour ticks abilities
    try {
      activeBoss = createBossInstance(activeBossId, { api, service: getState, fight: { getArenaPlayerIds, getBossPos: () => pos, fightTick, getHpPct: () => 1 }, config: cfg });
      if (activeBoss) {
        activeBoss.fight = { getArenaPlayerIds, getBossPos: () => { try { const p = api.getPosition(bossMobId); return p || pos; } catch(_) { return pos; } }, getHpPct: () => getBossHpPct(), fightTick, getArenaPlayerIds, countPlayersInArena };
      }
    } catch(_) { activeBoss = null; }

    if (!activeBoss) {
      try {
        const entry2 = getFirstBoss();
        if (entry2 && entry2.BossClass) {
          activeBoss = new entry2.BossClass({ api, service: getState, fight: { getArenaPlayerIds, getBossPos: () => pos, fightTick, getHpPct: () => getBossHpPct(), getArenaPlayerIds, countPlayersInArena }, config: cfg });
          activeBoss.fight = { fightTick, getArenaPlayerIds, getBossPos: () => { try { const p = api.getPosition(bossMobId); return p||pos; } catch(_) { return pos; } }, getHpPct: () => getBossHpPct(), countPlayersInArena, getArenaPlayerIds };
          activeBoss._fightObj = { getArenaPlayerIds, getBossPos: () => { try { const p = api.getPosition(bossMobId); return p||pos; } catch(_) { return pos; } }, getHpPct: () => getBossHpPct() };
        }
      } catch(_) {}
    }

    // Applique tuning après 1 tick (mob doit exister)
    try {
      scheduleTimeout(() => applyTuning(), 1);
    } catch (_) { applyTuning(); }

    try { api.log(`[BossFight] spawned ${bossMobType} id=${bossMobId} hp=${health} at ${x},${y},${z} boss=${activeBossId}`); } catch (_) {}

    // Hook boss onSpawn
    try { if (activeBoss && typeof activeBoss.onSpawn === "function") activeBoss.onSpawn(bossMobId); } catch(e) { try { api.log(`[Boss] onSpawn error: ${e && e.message ? e.message : e}`); } catch(_) {} }

    try {
      // Annonce dans l'arène
      const ids = getArenaPlayerIds();
      const displayName = (bossEntry && bossEntry.name) || bossMobType;
      const col = (bossEntry && bossEntry.color) || "#FF3B30";
      for (const pid of ids) {
        try {
          api.sendMessage(pid, [{ str: `Boss spawned: ${displayName}!`, style: { color: col, fontWeight: "bold" } }]);
          api.setClientOption(pid, "middleTextUpper", [{ str: displayName, style: { color: col, fontWeight: "bold" } }]);
          api.setClientOption(pid, "middleTextLower", [{ str: `HP ${health}`, style: { color: "#FFD700" } }]);
          scheduleTimeout(() => {
            try { api.setClientOption(pid, "middleTextUpper", ""); } catch (_) {}
            try { api.setClientOption(pid, "middleTextLower", ""); } catch (_) {}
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
    } catch(_) {}
    return null;
  }

  function applyTuning() {
    if (!pendingTuning) return;
    const { mobId, health } = pendingTuning;
    pendingTuning = null;
    try {
      const curMax = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "maxHealth", true) : null;
      const doSet = (k, v) => { try { api.setMobSetting(mobId, k, v); } catch (_) {} };
      if (Number.isFinite(curMax) && curMax > 0) {
        const target = Math.round(health);
        doSet("maxHealth", target);
        doSet("initialHealth", target);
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
                try { api.log(`[BossFight] re-heal ${cur2} -> ${target} need ${more} for ${mobId}`); } catch(_){}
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
            try { api.setMobSetting(mobId, "maxFollowingDistance", 32); } catch(_){}
          } else {
            doSet("baseWalkingSpeed", 6.2);
            doSet("baseRunningSpeed", 7.8);
          }
        } catch (_) {}
      } else {
        const target = Math.round(health);
        doSet("maxHealth", target);
        doSet("initialHealth", target);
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
                try { api.log(`[BossFight] re-heal fallback ${cur2} -> ${target}`); } catch(_){}
                try { api.applyHealthChange(mobId, target - cur2, undefined, false); } catch(_){}
                try { api.setHealth(mobId, target); } catch(_){}
              }
            } catch(_){}
          }, 2);
        } catch(_){}
      }
      try { api.log(`[BossFight] tuning applied hp=${health} curMax=${curMax} for ${mobId}`); } catch(_){}
      // log actual health after tuning for debug
      try {
        const afterMax = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "maxHealth", true) : null;
        const afterHp = typeof api.getMobSetting === "function" ? api.getMobSetting(mobId, "health", false) : (typeof api.getHealth === "function" ? api.getHealth(mobId) : null);
        api.log(`[BossFight] after tuning max=${afterMax} hp=${afterHp} for ${mobId}`);
      } catch(_){}
    } catch (e) {
      try { api.log(`[BossFight] tuning failed: ${e && e.message ? e.message : e}`); } catch (_) {}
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
    lastBossHp = null;
    playerLastHealth.clear();
    playerIdleWarnCd.clear();
    try { if (typeof api.despawnMob === "function") api.despawnMob(id); } catch (_) {}
    try { api.log(`[BossFight] despawned ${id} (${reason})`); } catch (_) {}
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
    lastBossHp = null;
    playerLastHealth.clear();
    try { api.log(`[BossFight] boss killed by ${playerId} id=${id}`); } catch (_) {}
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

  function getBossCurrentHp() {
    try {
      let v = null;
      try { v = api.getMobSetting(bossMobId, "health", false); } catch(_){}
      if (Number.isFinite(v)) return v;
      try { v = api.getMobSetting(bossMobId, "Health", false); } catch(_){}
      if (Number.isFinite(v)) return v;
      if (typeof api.getHealth === "function") { v = api.getHealth(bossMobId); if (Number.isFinite(v)) return v; }
    } catch(_){}
    return null;
  }
  function getBossMaxHpEff() {
    try {
      let m = null;
      try { m = api.getMobSetting(bossMobId, "maxHealth", true); if (Number.isFinite(m) && m>0) return m; } catch(_){}
      try { m = api.getMobSetting(bossMobId, "MaxHealth", true); if (Number.isFinite(m) && m>0) return m; } catch(_){}
    } catch(_){}
    return bossConfiguredMaxHp || 80000;
  }
  function tickAntiRest() {
    // 1) suivi boss HP pour détecter hits
    let curHp = getBossCurrentHp();
    if (Number.isFinite(curHp) && Number.isFinite(lastBossHp) && curHp < lastBossHp - 0.5) {
      lastBossHitTick = fightTick;
    }
    if (Number.isFinite(curHp)) lastBossHp = curHp;

    const idle = fightTick - lastBossHitTick;
    const maxHp = getBossMaxHpEff();

    // 2) Boss regen si inactif 8s (160 ticks) — punit le kite
    if (idle > 160 && Number.isFinite(curHp) && Number.isFinite(maxHp) && curHp < maxHp * 0.995) {
      if (fightTick % 20 === 0) { // 1/s
        const heal = Math.max(1, Math.round(maxHp * 0.012)); // 1.2% / sec ≈ 960 à 80k
        let newHp = Math.min(maxHp, curHp + heal);
        // heal effectif
        try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(bossMobId, heal, undefined, false); } catch(_){}
        // fallback set
        try { api.setMobSetting(bossMobId, "health", newHp); } catch(_){}
        try { api.setMobSetting(bossMobId, "Health", newHp); } catch(_){}
        try { if (typeof api.setHealth === "function") api.setHealth(bossMobId, newHp); } catch(_){}
        // maj track pour éviter drift
        lastBossHp = Math.min(maxHp, (lastBossHp || curHp) + heal);
        // message toutes les 3s
        if (fightTick - bossRegenMsgCd >= 60) {
          bossRegenMsgCd = fightTick;
          const ids = getArenaPlayerIds();
          for (const pid of ids) {
            try { api.sendMessage(pid, [{ str: "The boss regenerates while ignored! Attack!", style: { color: "#FF5555", fontWeight: "bold" } }]); } catch(_){}
          }
          try { api.log(`[BossFight] boss regen + ${heal} hp= ${newHp}/${maxHp} idle=${idle}`); } catch(_){}
        }
        // maj barre forcée
        try { if (activeBoss) activeBoss._lastBarStr = ""; } catch(_){}
      }
    }

    // 3) Suppression heal joueurs en arène — pas de repos
    const arenaIds = getArenaPlayerIds();
    const bossPos = (() => { try { const p = api.getPosition(bossMobId); if (p && p.length>=3) return p; } catch(_){} return BOSS_CONFIG.arena.bossSpawn || BOSS_CONFIG.arena.center; })();
    const center = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.insidePos;
    for (const pid of arenaIds) {
      let cur = null;
      try { cur = typeof api.getHealth === "function" ? api.getHealth(pid) : null; } catch(_){}
      if (!Number.isFinite(cur)) continue;
      const key = String(pid);
      const last = playerLastHealth.get(key);
      if (Number.isFinite(last) && cur > last + 0.5) {
        const delta = cur - last;
        const recentHit = (fightTick - lastBossHitTick) <= 20; // 1s après hit boss -> autorise lifesteal
        if (!recentHit) {
          // annule le heal
          try {
            if (typeof api.applyHealthChange === "function") api.applyHealthChange(pid, -Math.round(delta), undefined, false);
            else if (typeof api.setHealth === "function") api.setHealth(pid, last);
          } catch(_){}
          // warn throttlé 3s
          const lastWarn = playerIdleWarnCd.get(key) || -9999;
          if (fightTick - lastWarn >= 60) {
            playerIdleWarnCd.set(key, fightTick);
            try { api.sendMessage(pid, [{ str: "Healing suppressed in boss arena — keep fighting!", style: { color: "#FFAA00", fontWeight: "bold" } }]); } catch(_){}
            try { api.setClientOption(pid, "middleTextLower", [{ str: "Healing blocked — attack!", style: { color: "#FF5555", fontWeight: "bold" } }]); } catch(_){}
            scheduleTimeout(() => { try { api.setClientOption(pid, "middleTextLower", ""); } catch(_){} }, 20);
            try { api.log(`[BossFight] heal blocked ${pid} +${delta.toFixed(1)} idle=${idle}`); } catch(_){}
          }
          continue; // ne pas mettre à jour lastHealth, on reste à l'ancienne valeur
        }
      }
      playerLastHealth.set(key, cur);

      // 4) Punition kite extrême: bord d'arène + idle
      // Si joueur > 24 du centre (proche mur) et idle > 3s, dégâts de zone
      if (idle > 60) {
        try {
          const pp = api.getPosition(pid);
          if (pp && pp.length>=3) {
            const dx = pp[0] - center[0], dz = pp[2] - center[2];
            const distCenter = Math.sqrt(dx*dx + dz*dz);
            const bdx = pp[0] - bossPos[0], bdz = pp[2] - bossPos[2];
            const distBoss = Math.sqrt(bdx*bdx + bdz*bdz);
            const far = distCenter > 22 || distBoss > 20;
            if (far && fightTick % 20 === 0) {
              const dmg = 12; // ~0.6 cœur
              try { if (typeof api.applyHealthChange === "function") api.applyHealthChange(pid, -dmg, bossMobId, true); else if (typeof api.setHealth === "function" && typeof api.getHealth === "function") { const ch=api.getHealth(pid); if(Number.isFinite(ch)) api.setHealth(pid, Math.max(0, ch-dmg)); } } catch(_){}
              try { api.sendMessage(pid, [{ str: "The arena punishes cowards! Come closer!", style: { color: "#FF6B00" } }]); } catch(_){}
            }
          }
        } catch(_){}
      }
    }
    // nettoyage joueurs sortis
    const aliveKeys = new Set(arenaIds.map(String));
    for (const k of [...playerLastHealth.keys()]) if (!aliveKeys.has(k)) { playerLastHealth.delete(k); playerIdleWarnCd.delete(k); }
  }

  function tick() {
    fightTick++;
    // flush pending if needed (rare double)
    if (pendingTuning && fightTick % 5 === 0) applyTuning();

    // tick boss abilities même si mobId null? non
    if (activeBoss) {
      try { activeBoss.fight.fightTick = fightTick; } catch(_) {}
      try { activeBoss.tick(); } catch(e) { logFightToOwner(api, e, "activeBoss.tick"); try { api.log(`[Boss] tick error: ${e && e.message ? e.message : e}`); } catch(_){} }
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
        try { api.log(`[BossFight] boss missing (poll) id=${id}, treating as kill`); } catch (_) {}
        const winners = getArenaPlayerIds();
        try { if (typeof onVictory === "function") onVictory(winners, null); } catch (_) {}
      } else {
        bossMobId = null;
        bossMobType = null;
      }
      return;
    }

    // Anti-rest en arène (30 rayon): bloque heal + regen boss + zone punition
    try { tickAntiRest(); } catch(e) { try { api.log(`[BossFight] antiRest err ${e && e.message ? e.message : e}`); } catch(_){} }

    // Empty arena check
    const n = countPlayersInArena();
    if (n === 0) {
      emptyTicks++;
      if (emptyTicks >= FIGHT_CONFIG.despawnIfEmptyTicks) {
        despawnBoss("empty arena");
        try { if (typeof onWipe === "function") onWipe(); } catch (_) {}
        emptyTicks = 0;
      }
    } else {
      emptyTicks = 0;
    }
  }

  function getStateFight() {
    return { bossMobId, bossMobType, bossSpawnTick, fightTick, emptyTicks, pendingTuning: !!pendingTuning, activeBossId, activeBossName: activeBoss ? activeBoss.name : null };
  }

  function resetForTest() {
    if (bossMobId) try { if (typeof api.despawnMob === "function") api.despawnMob(bossMobId); } catch (_) {}
    bossMobId = null; bossMobType = null; bossSpawnTick = null; pendingTuning = null; emptyTicks = 0; fightTick = 0;
    bossConfiguredMaxHp = null; lastBossHp = null; lastBossHitTick = 0; playerLastHealth.clear(); playerIdleWarnCd.clear();
  }

  function forceBossMobIdForTest(id) { bossMobId = String(id); bossMobType = FIGHT_CONFIG.mobType; }

  return {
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
  };
}
