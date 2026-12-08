/**
 * Boss — service multi-joueur (timer + arène + fight + roulette)
 *
 * Responsabilités :
 *  - timer aléatoire 10–30 min après le premier join
 *  - annonce + popup conditionnelle (donjon vs spawn)
 *  - réponse popup (addUiRequestPopup / onUiRequestResponded)
 *  - flèche vers plateforme [10,18,-128] Bowling Alley Floor
 *  - entrée dans l'arène + spawn du boss (fight basique)
 *  - victoire -> roulette individuelle par joueur + give 1 arme + TP spawn
 */

import { BOSS_CONFIG, isOnBossPlatform } from "./config.js";
import { setTimeout as scheduleTimeout } from "../utils/scheduler.js";
import { pickBossReward, rewardColor, rewardLowerText } from "./reward.js";
import { createBossFight } from "./fight.js";
import { startRoulette, cancelAllRoulettes, cancelRouletteFor } from "./roulette.js";
import { BOSS_REGISTRY, getBossEntry, getFirstBoss, getEnabledBosses } from "./bosses/registry.js";

export function createBossService({ api, isInDungeon, teleportToSpawn, getSpawnPosition }) {
  // --- état global
  let nextBossTick = null;
  let bossActive = false;
  let bossSpawnTick = null;
  let bossType = null;
  let arenaCloseTick = null;
  let currentTick = 0;
  let fightWon = false; // évite double victoire

  const pendingRequests = new Map(); // playerId string -> uiRequestId
  const playerArrow = new Set();
  // arena participants actuels (pour debug)
  const arenaEntered = new Set(); // playerId strings qui sont entrés

  const log = (...args) => { try { api.log(`[Boss] ${args.join(" ")}`); } catch (_) {} };

  const BOSS_TYPES_PLACEHOLDER = ["ice", "forest", "void", "generic"];

  function randomDelayTicks() {
    const min = BOSS_CONFIG.spawnMinTicks;
    const max = BOSS_CONFIG.spawnMaxTicks;
    return min + Math.floor(Math.random() * (max - min + 1));
  }
  function scheduleNextBoss(fromTick = currentTick) {
    const delay = randomDelayTicks();
    nextBossTick = fromTick + delay;
    bossActive = false;
    bossSpawnTick = null;
    bossType = null;
    arenaCloseTick = null;
    fightWon = false;
    arenaEntered.clear();
    log(`next boss in ${Math.round(delay / 20 / 60)} min (tick ${nextBossTick})`);
  }
  function ensureScheduled() {
    if (nextBossTick === null) scheduleNextBoss(currentTick);
  }
  function pickRandomBossType() {
    const idx = Math.floor(Math.random() * BOSS_TYPES_PLACEHOLDER.length);
    return BOSS_TYPES_PLACEHOLDER[idx] || "generic";
  }
  function broadcastAnnouncement() {
    const msg = BOSS_CONFIG.messages.spawnAnnouncement;
    const iconColor = BOSS_CONFIG.arrow.color;
    try {
      if (typeof api.broadcastMessage === "function") {
        api.broadcastMessage([{ str: msg, style: { color: iconColor, fontWeight: "bold" } }]);
      } else if (typeof api.getPlayerIds === "function") {
        for (const pid of api.getPlayerIds()) {
          try { api.sendMessage(pid, [{ str: msg, style: { color: iconColor, fontWeight: "bold" } }]); } catch (_) {}
        }
      }
    } catch (_) {}
  }
  function setBossArrow(playerId) {
    const target = BOSS_CONFIG.platform.center;
    const arrowId = BOSS_CONFIG.arrow.id;
    const color = BOSS_CONFIG.arrow.color;
    const title = BOSS_CONFIG.arrow.title;
    try { if (typeof api.setDirectionArrow === "function") api.setDirectionArrow(playerId, arrowId, target, [{ str: title, style: { color } }], true, { color }); } catch (_) {}
    try { if (typeof api.setClientOption === "function") api.setClientOption(playerId, "groundArrowPath", { colour: "red", target }); } catch (_) {}
    playerArrow.add(String(playerId));
  }
  function clearBossArrow(playerId) {
    const arrowId = BOSS_CONFIG.arrow.id;
    try { if (typeof api.clearDirectionArrow === "function") { try { api.clearDirectionArrow(playerId, arrowId); } catch (_) {} try { api.clearDirectionArrow(playerId, "boss-platform"); } catch (_) {} } } catch (_) {}
    try { if (typeof api.setClientOption === "function") api.setClientOption(playerId, "groundArrowPath", null); } catch (_) {}
    playerArrow.delete(String(playerId));
  }
  function sendPopupForPlayer(playerId) {
    const pidStr = String(playerId);
    const inDungeon = (() => { try { return !!isInDungeon(playerId); } catch (_) { return false; } })();
    const text = inDungeon ? BOSS_CONFIG.messages.dungeonPopup : BOSS_CONFIG.messages.spawnPopup;
    if (!inDungeon) {
      try { api.sendMessage(playerId, [{ str: text, style: { color: BOSS_CONFIG.arrow.color } }]); } catch (_) {}
      setBossArrow(playerId);
      return null;
    }
    try {
      if (typeof api.addUiRequestPopup !== "function") {
        api.sendMessage(playerId, [{ str: text, style: { color: "#FF3B30" } }]);
        return null;
      }
      const reqId = api.addUiRequestPopup(playerId, text);
      if (reqId === null || reqId === undefined) {
        log(`popup rate-limited for ${pidStr}`);
        try { api.sendMessage(playerId, [{ str: text, style: { color: "#FF3B30" } }]); } catch (_) {}
        return null;
      }
      pendingRequests.set(pidStr, reqId);
      return reqId;
    } catch (e) {
      try { api.log(`[Boss] popup failed for ${pidStr}: ${e && e.message ? e.message : e}`); } catch (_) {}
      return null;
    }
  }

  // ── Fight instance (lazy, a besoin de getState)
  let fight = null;
  function ensureFight() {
    if (fight) return fight;
    fight = createBossFight({
      api,
      getState: () => getState(),
      onVictory: (winners, killerId) => handleVictory(winners, killerId),
      onWipe: () => {
        // arena vide trop longtemps -> on laisse l'arène ouverte mais pas de boss
        // Le tick global fermera l'arène au timeout
      },
    });
    return fight;
  }

  function spawnBoss() {
    bossActive = true;
    bossSpawnTick = currentTick;
    bossType = pickRandomBossType();
    arenaCloseTick = currentTick + BOSS_CONFIG.arenaOpenTicks;
    fightWon = false;
    log(`boss spawned: ${bossType} at tick ${currentTick}, closes at ${arenaCloseTick}`);
    broadcastAnnouncement();
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) try { sendPopupForPlayer(pid); } catch (_) {}
    } catch (_) {}
  }

  function closeBossArena(reason = "timeout") {
    log(`boss closed (${reason}) type=${bossType} had ${playerArrow.size} arrows`);
    bossActive = false;
    fightWon = false;
    for (const pid of [...playerArrow]) try { clearBossArrow(pid); } catch (_) {}
    for (const [pid, reqId] of [...pendingRequests.entries()]) {
      try { if (typeof api.deleteUiRequest === "function") api.deleteUiRequest(pid, reqId); } catch (_) {}
      pendingRequests.delete(pid);
    }
    // despawn fight mob s'il reste
    try { if (fight) fight.despawnBoss(reason); } catch (_) {}
    try { cancelAllRoulettes(api); } catch (_) {}
    arenaEntered.clear();
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) try { api.sendMessage(pid, [{ str: BOSS_CONFIG.messages.bossEnded, style: { color: "#aaaaaa" } }]); } catch (_) {}
    } catch (_) {}
    nextBossTick = currentTick + BOSS_CONFIG.cooldownAfterCloseTicks + randomDelayTicks();
    bossSpawnTick = null;
    bossType = null;
    arenaCloseTick = null;
  }

  // ── Victoire: roulette + give + TP spawn ──────────────────────────────
  function handleVictory(winners, killerId) {
    if (fightWon) return;
    fightWon = true;
    log(`boss victory! winners=${winners.join(",")} killer=${killerId}`);
    if (!winners || winners.length === 0) {
      // Personne en arène ? On ferme quand même
      try { closeBossArena("no winners"); } catch (_) {}
      return;
    }

    // Message victoire à tous
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try {
          api.sendMessage(pid, [{ str: "Boss defeated!", style: { color: "#FFD700", fontWeight: "bold" } }]);
        } catch (_) {}
      }
    } catch (_) {}

    // Tirage par joueur
    const rewards = {};
    for (const pid of winners) {
      try {
        const r = pickBossReward(Math.random);
        if (r) rewards[String(pid)] = r;
      } catch (_) {}
    }

    // Lancement roulette par joueur
    try {
      startRoulette(api, winners, rewards, (playerId, reward) => {
        // Give item
        try { giveRewardToPlayer(playerId, reward); } catch (e) { try { api.log(`[Boss] give failed ${playerId}: ${e && e.message ? e.message : e}`); } catch (_) {} }
        // Retour spawn après un court délai supplémentaire (le hold de roulette a déjà duré)
        try {
          scheduleTimeout(() => {
            try { returnToSpawn(playerId); } catch (_) {}
          }, 20);
        } catch (_) {
          try { returnToSpawn(playerId); } catch (_) {}
        }
      });
    } catch (e) {
      try { api.log(`[Boss] roulette failed: ${e && e.message ? e.message : e}`); } catch (_) {}
      // Fallback direct give
      for (const pid of winners) {
        const r = rewards[String(pid)];
        if (r) try { giveRewardToPlayer(pid, r); } catch (_) {}
        try { returnToSpawn(pid); } catch (_) {}
      }
    }

    // Fermeture arène différée: après hold roulette + TP (environ 6s)
    try {
      scheduleTimeout(() => {
        try { closeBossArena("victory"); } catch (_) {}
      }, 220);
    } catch (_) {}
  }

  function giveRewardToPlayer(playerId, reward) {
    if (!reward || !reward.name) return;
    const pidStr = String(playerId);
    // Une seule arme: on ne retire pas les armes existantes, mais on ne donne qu'une fois
    // Si le joueur a déjà reçu pendant cette arène, on ignore (fightWon guard déjà)
    const name = reward.name;
    const amount = 1;

    // Give
    try {
      if (typeof api.giveItem === "function") api.giveItem(playerId, name, amount);
      else if (typeof api.giveItemStack === "function") api.giveItemStack(playerId, name, amount);
      else if (typeof api.giveItemStack === "function") api.giveItemStack(playerId, name, amount);
    } catch (_) {}

    // set damage si modded
    if (reward.effectiveDamage && Number.isFinite(reward.effectiveDamage)) {
      try {
        if (typeof api.setItemStat === "function") {
          api.setItemStat(playerId, name, "damage", reward.effectiveDamage);
          const rarityLabel = reward.rarity ? reward.rarity.label : "";
          const tag = reward.isSpecial ? "Boss Special" : "Modded";
          const desc = `Boss reward — ${tag} • ${rarityLabel} • ${reward.effectiveDamage} dmg • ${rewardLowerText(reward)}`;
          try { api.setItemStat(playerId, name, "description", desc); } catch (_) {}
        }
      } catch (_) {}
    }

    // Particles + son final
    try {
      const pos = typeof api.getPosition === "function" ? api.getPosition(playerId) : null;
      if (pos && reward) {
        const col = rewardColor(reward);
        // On tente de spawn via particles service si dispo via global
        try {
          const presets = globalThis.__PARTICLE_PRESETS?.PRESETS;
          if (presets && typeof api.spawnParticle === "function") {
            // utilise preset générique
          }
        } catch (_) {}
      }
    } catch (_) {}

    // Message recap (au cas où roulette msg raté)
    try {
      const col = rewardColor(reward);
      const lower = rewardLowerText(reward);
      api.sendMessage(playerId, [
        { str: `Reward: `, style: { color: "#aaaaaa" } },
        { str: reward.name, style: { color: col, fontWeight: "bold" } },
        { str: ` • ${lower}`, style: { color: reward.rarity ? reward.rarity.color : "#FFFFFF" } },
      ]);
    } catch (_) {}
  }

  function returnToSpawn(playerId) {
    // clear roulette HUD
    try { cancelRouletteFor(api, playerId); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextUpper", ""); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextLower", ""); } catch (_) {}
    try { if (typeof teleportToSpawn === "function") teleportToSpawn(playerId); else if (getSpawnPosition) { const p = getSpawnPosition(); api.setPosition(playerId, p); } else api.setPosition(playerId, [10, 18, -128]); } catch (_) { try { api.setPosition(playerId, [10, 18, -128]); } catch (_) {} }
    // clear arrows déjà fait à l'entrée, mais au cas où
    try { clearBossArrow(playerId); } catch (_) {}
    arenaEntered.delete(String(playerId));
  }

  // ── Hooks ────────────────────────────────────────────────────────────
  function handlePlayerJoin(playerId) {
    if (nextBossTick === null) { scheduleNextBoss(currentTick); return; }
    if (bossActive) {
      try { scheduleTimeout(() => { try { sendPopupForPlayer(playerId); } catch (_) {} }, 1); } catch (_) { try { sendPopupForPlayer(playerId); } catch (_) {} }
    }
  }
  function handlePlayerLeave(playerId) {
    const pidStr = String(playerId);
    if (pendingRequests.has(pidStr)) {
      const reqId = pendingRequests.get(pidStr);
      try { if (typeof api.deleteUiRequest === "function") api.deleteUiRequest(playerId, reqId); } catch (_) {}
      pendingRequests.delete(pidStr);
    }
    if (playerArrow.has(pidStr)) playerArrow.delete(pidStr);
    arenaEntered.delete(pidStr);
    try { cancelRouletteFor(api, playerId); } catch (_) {}
  }
  function handleUiResponse(playerId, uiRequestId, response) {
    const pidStr = String(playerId);
    const expected = pendingRequests.get(pidStr);
    if (expected === undefined) return false;
    if (String(expected) !== String(uiRequestId)) return false;
    pendingRequests.delete(pidStr);
    const accepted = !!response && response !== "declined" && response !== "no" && response !== false;
    if (!accepted) { try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.teleportDeclined, style: { color: "#aaaaaa" } }]); } catch (_) {} return true; }
    try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.teleportAccept, style: { color: "#55ff55" } }]); } catch (_) {}
    const wasInDungeon = (() => { try { return !!isInDungeon(playerId); } catch (_) { return false; } })();
    if (wasInDungeon) {
      try { if (typeof teleportToSpawn === "function") teleportToSpawn(playerId); else if (getSpawnPosition) { const pos = getSpawnPosition(); api.setPosition(playerId, pos); } } catch (_) {}
      try { scheduleTimeout(() => { try { setBossArrow(playerId); } catch (_) {} }, 2); } catch (_) { try { setBossArrow(playerId); } catch (_) {} }
    } else { setBossArrow(playerId); try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.alreadyAtSpawn, style: { color: "#55ff55" } }]); } catch (_) {} }
    return true;
  }
  function handleBlockStand(playerId, x, y, z, blockName) {
    if (!isOnBossPlatform(blockName, x, y, z)) return false;
    if (!bossActive) { try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.noBossActive, style: { color: "#aaaaaa" } }]); } catch (_) {} return true; }
    try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.enteringArena, style: { color: BOSS_CONFIG.arrow.color, fontWeight: "bold" } }]); } catch (_) {}
    try { clearBossArrow(playerId); } catch (_) {}
    try { const dest = BOSS_CONFIG.arena.playerSpawn || BOSS_CONFIG.arena.insidePos; api.setPosition(playerId, dest); } catch (e) { try { api.log(`[Boss] arena teleport failed: ${e && e.message ? e.message : e}`); } catch (_) {} }
    // track entered
    arenaEntered.add(String(playerId));
    // Si boss mob pas encore spawn, on le spawn maintenant (lazy)
    try {
      if (bossActive && !fightWon) {
        const f = ensureFight();
        if (!f.getBossMobId()) {
          // petit délai pour que les joueurs chargent l'arène
          scheduleTimeout(() => { try { f.spawnBossMob(); } catch (_) {} }, 10);
        }
      }
    } catch (_) {}
    return true;
  }

  // Hook pour worldCode.onPlayerKilledMob
  function handleMobKilled(playerId, mobId) {
    if (!bossActive || fightWon) return false;
    try { const f = ensureFight(); return f.handleMobKilled(playerId, mobId); } catch (_) { return false; }
  }

  function tick() {
    currentTick += 1;
    ensureScheduled();
    if (!bossActive && nextBossTick !== null && currentTick >= nextBossTick) spawnBoss();
    if (bossActive && arenaCloseTick !== null && currentTick >= arenaCloseTick) closeBossArena("arena timeout");
    // tick fight si actif
    if (bossActive) {
      try { const f = ensureFight(); f.tick(); } catch (_) {}
    }
    if (bossActive && currentTick % 40 === 0) {
      for (const pidStr of [...playerArrow]) try { setBossArrow(pidStr); } catch (_) {}
    }
  }

  function getState() {
    const fightState = (() => { try { return fight ? fight.getStateFight() : null; } catch (_) { return null; } })();
    return { currentTick, nextBossTick, bossActive, bossSpawnTick, bossType, arenaCloseTick, fightWon, arenaEntered: [...arenaEntered], pendingRequests: Object.fromEntries(pendingRequests.entries()), arrows: [...playerArrow], fight: fightState };
  }

  function forceSpawnForTest(type = "generic") {
    bossActive = true;
    bossSpawnTick = currentTick;
    bossType = type;
    arenaCloseTick = currentTick + BOSS_CONFIG.arenaOpenTicks;
    fightWon = false;
    return getState();
  }
  function resetForTest() {
    nextBossTick = null; bossActive = false; bossSpawnTick = null; bossType = null; arenaCloseTick = null; currentTick = 0; fightWon = false; pendingRequests.clear(); playerArrow.clear(); arenaEntered.clear();
    try { if (fight) fight.resetForTest(); } catch (_) {}
    try { cancelAllRoulettes(api); } catch (_) {}
  }
  function setTickForTest(t) { currentTick = t; }
  function setNextBossTickForTest(t) { nextBossTick = t; }

  // Debug helpers: spawn fight mob + trigger victory
  function forceSpawnFightForTest() {
    try { const f = ensureFight(); return f.spawnBossMob(); } catch (_) { return null; }
  }
  function forceVictoryForTest(playerIds) {
    const ids = playerIds || (() => { try { return api.getPlayerIds ? api.getPlayerIds() : []; } catch (_) { return []; } })();
    handleVictory(ids, ids[0] || null);
  }

  // ── Owner command: /spawnboss [name] — owner only ────────────────────
  function handleSpawnBossCommand(playerId, requestedName) {
    const entry = (() => {
      if (requestedName) {
        const low = String(requestedName).toLowerCase().trim();
        // by id
        if (BOSS_REGISTRY[low]) return BOSS_REGISTRY[low];
        // by id case-insensitive / name
        for (const b of Object.values(BOSS_REGISTRY)) {
          if (b.disabled) continue;
          if (b.id.toLowerCase() === low) return b;
          if (b.name.toLowerCase() === low) return b;
          if (b.name.toLowerCase().includes(low)) return b;
        }
        // fallback: try exact match without spaces
        const nospace = low.replace(/\s+/g, "");
        for (const b of Object.values(BOSS_REGISTRY)) {
          if (b.disabled) continue;
          if (b.id.toLowerCase().replace(/[^a-z0-9]/g,"") === nospace) return b;
        }
        return null;
      } else {
        // random among enabled
        const enabled = getEnabledBosses();
        if (enabled.length === 0) return getFirstBoss();
        return enabled[Math.floor(Math.random() * enabled.length)];
      }
    })();

    if (!entry) {
      try { api.sendMessage(playerId, [{ str: `Boss \"${requestedName}\" not found. `, style:{color:"#FF5555"}}, { str: `Available: ${getEnabledBosses().map(b=>b.id).join(", ")}`, style:{color:"#AAAAAA"}}]); } catch(_) {}
      return false;
    }
    if (entry.disabled) {
      try { api.sendMessage(playerId, [{ str: `Boss ${entry.name} is disabled (WIP).`, style:{color:"#FFAA00"}}]); } catch(_) {}
      return false;
    }

    // Si un boss est déjà actif, on le remplace (utile pour tests)
    if (bossActive) {
      try { api.sendMessage(playerId, [{ str: `Replacing active boss ${bossType} → ${entry.id}...`, style:{color:"#FFAA00"}}]); } catch(_) {}
      try { if (fight) fight.despawnBoss("replaced by /spawnboss"); } catch(_) {}
    }

    // Active l'arène (comme spawnBoss mais avec type choisi)
    bossActive = true;
    bossSpawnTick = currentTick;
    bossType = entry.id;
    arenaCloseTick = currentTick + BOSS_CONFIG.arenaOpenTicks;
    fightWon = false;
    log(`[Owner] /spawnboss ${entry.id} by ${playerId}`);

    // TP owner dans l'arène s'il n'y est pas déjà (confort)
    try {
      const pos = api.getPosition(playerId);
      const center = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.playerSpawn;
      if (pos && center) {
        const dx = pos[0]-center[0], dy = pos[1]-center[1], dz = pos[2]-center[2];
        const dist2 = dx*dx+dy*dy+dz*dz;
        const inArena = dist2 <= (BOSS_CONFIG.arena.radius * BOSS_CONFIG.arena.radius + 100);
        if (!inArena) {
          try {
            const dest = BOSS_CONFIG.arena.playerSpawn || BOSS_CONFIG.arena.insidePos;
            api.setPosition(playerId, dest);
            try { api.sendMessage(playerId, [{ str: `Teleported to boss arena.`, style:{color:"#55FF55"}}]); } catch(_) {}
          } catch(_) {}
        }
      }
    } catch(_) {}

    // Annonce courte (owner only pour pas spam, mais on broadcast si tu veux)
    try { api.sendMessage(playerId, [{ str: `Spawning boss: `, style:{color:"#AAAAAA"}}, { str: entry.name, style:{color: entry.color || "#FF3B30", fontWeight:"bold"}}, { str: ` (${entry.id})`, style:{color:"#888888"}}]); } catch(_) {}

    // Spawn le mob après un petit délai pour laisser le TP charger
    try {
      scheduleTimeout(() => {
        try {
          const f = ensureFight();
          const mid = f.spawnBossMob(entry.id);
          if (!mid) {
            try { api.sendMessage(playerId, [{ str: `Spawn failed for ${entry.id}`, style:{color:"#FF5555"}}]); } catch(_) {}
          }
        } catch(e) { try { api.sendMessage(playerId, [{str:`Spawn error: ${e && e.message ? e.message : e}`, style:{color:"#FF5555"}}]); } catch(_) {} }
      }, 5);
    } catch(_) {
      try { const f = ensureFight(); f.spawnBossMob(entry.id); } catch(_) {}
    }

    return true;
  }

  return {
    tick,
    handlePlayerJoin,
    handlePlayerLeave,
    handleUiResponse,
    handleBlockStand,
    handleMobKilled,
    handleSpawnBossCommand,
    setBossArrow,
    clearBossArrow,
    sendPopupForPlayer,
    spawnBoss,
    closeBossArena,
    scheduleNextBoss,
    getState,
    isBossActive: () => bossActive,
    getBossType: () => bossType,
    getFight: () => ensureFight(),
    giveRewardToPlayer,
    returnToSpawn,
    forceSpawnForTest,
    resetForTest,
    setTickForTest,
    setNextBossTickForTest,
    forceSpawnFightForTest,
    forceVictoryForTest,
  };
}
