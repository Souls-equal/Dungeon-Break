/**
 * Boss — service multi-joueur (timer + arène + fight + roulette)
 *
 * Responsabilités :
 *  - timer fixe 10 min après le premier join (demande 2026-12-11)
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

  const log = (..._args) => {};
  function logToOwner(err, where) {
    const raw = err && err.stack ? err.stack : (err && err.message ? err.message : String(err ?? "unknown"));
    const line = `[BossError][${where}] ${raw}`;
    
    try {
      let ownerId = null;
      if (typeof api.getPlayerId === "function") { try { ownerId = api.getPlayerId("K4miNoK4mi"); } catch(_){} }
      if (!ownerId && typeof api.getPlayerIds === "function") {
        try {
          for (const pid of api.getPlayerIds()) {
            if (String(pid) === "K4miNoK4mi") { ownerId = pid; break; }
            try { if (typeof api.getEntityName === "function" && api.getEntityName(pid) === "K4miNoK4mi") { ownerId = pid; break; } } catch(_){}
          }
        } catch(_){}
      }
      if (ownerId) try { api.sendMessage(ownerId, line.slice(0,800)); } catch(_){}
    } catch(_){}
  }
  let forcedBossId = null;

  const BOSS_TYPES_PLACEHOLDER = ["ice", "forest", "void", "generic"];

  function randomDelayTicks() {
    const min = BOSS_CONFIG.spawnMinTicks;
    const max = BOSS_CONFIG.spawnMaxTicks;
    return min + Math.floor(Math.random() * (max - min + 1));
  }
  // Anti-quit warnings — 5 min et 2 min
  let warned5Min = false;
  let warned2Min = false;

  function scheduleNextBoss(fromTick = currentTick) {
    const delay = randomDelayTicks();
    nextBossTick = fromTick + delay;
    bossActive = false;
    bossSpawnTick = null;
    bossType = null;
    arenaCloseTick = null;
    fightWon = false;
    arenaEntered.clear();
    // Reset warnings — si délai court (<5 min) on considère le warning déjà passé
    warned5Min = delay < (BOSS_CONFIG.warnings?.fiveMinTicks ?? 6000);
    warned2Min = delay < (BOSS_CONFIG.warnings?.twoMinTicks ?? 2400);
    log(`next boss in ${Math.round(delay / 20 / 60)} min (tick ${nextBossTick})`);
  }
  function ensureScheduled() {
    if (nextBossTick === null) scheduleNextBoss(currentTick);
  }
  function pickRandomBossType() {
    const idx = Math.floor(Math.random() * BOSS_TYPES_PLACEHOLDER.length);
    return BOSS_TYPES_PLACEHOLDER[idx] || "generic";
  }
  // Eligibility gate: hide boss info for <10k aura (prevents one-shot incentive). Entrance via platform still allowed.
  function getPlayerAuraForBossInfo(playerId) {
    try {
      if (typeof api.getAuraInfo === "function") {
        const info = api.getAuraInfo(playerId);
        if (info && Number.isFinite(info.totalAura)) return info.totalAura;
        if (info && Number.isFinite(info.aura)) return info.aura;
        if (info && Number.isFinite(info.level)) return info.level * 50; // AURA_PER_LEVEL fallback
      }
    } catch(e){ logToOwner(e, "getAuraForBossInfo"); }
    return null;
  }
  function isEligibleForBossInfo(playerId) {
    const aura = getPlayerAuraForBossInfo(playerId);
    if (aura === null) return true; // tests / no API -> show (fail-open)
    return aura >= 10000;
  }

  function broadcastAnnouncement() {
    const msg = BOSS_CONFIG.messages.spawnAnnouncement;
    const iconColor = BOSS_CONFIG.arrow.color;
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        if (!isEligibleForBossInfo(pid)) continue; // hide for <10k
        try { api.sendMessage(pid, [{ str: msg, style: { color: iconColor, fontWeight: "bold" } }]); } catch(e){ logToOwner(e, "broadcast pid "+String(pid)); }
      }
    } catch(e){ logToOwner(e, "broadcastAnnouncement"); }
  }
  function broadcastBossSpawn(entry) {
    const bossName = entry && entry.name ? entry.name : (bossType || "Boss");
    const announce = `⚔ BOSS SPAWNED: ${bossName}! Go to the Boss Platform!`;
    const announce2 = `BOSS SPAWNED: ${bossName} — Platform at [10,18,-128]!`;
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try { api.sendMessage(pid, [{ str: announce, style: { color: "#FF3B30", fontWeight: "bold" } }]); } catch(e){ logToOwner(e, "broadcastBossSpawn msg "+String(pid)); }
        try { if (typeof api.queueMiddleTextUpper === "function") api.queueMiddleTextUpper(pid, [{ str: announce2, style: { color: "#FF3B30" } }], 5000); } catch(_){ }
        try { if (typeof api.setClientOption === "function") api.setClientOption(pid, "middleTextTop", [{ str: announce2, style: { color: "#FF3B30" } }]); } catch(_){ }
        try { scheduleTimeout(() => { try { api.setClientOption(pid, "middleTextTop", []); } catch(_){} }, 100); } catch(_){ }
        // also try broadcast api if exists
        try { if (typeof api.broadcast === "function") api.broadcast(announce); } catch(_){ }
      }
    } catch(e){ logToOwner(e, "broadcastBossSpawn"); }
  }

  function broadcastBossWarning(kind) {
    const is5Min = kind === "5min";
    const msgKey = is5Min ? "bossWarning5Min" : "bossWarning2Min";
    const subKey = is5Min ? "bossWarning5MinSub" : "bossWarning2MinSub";
    const msg = BOSS_CONFIG.messages[msgKey] || (is5Min ? "Boss in 5 minutes!" : "Boss in 2 minutes!");
    const sub = BOSS_CONFIG.messages[subKey] || msg;
    const color = is5Min ? "#FFA500" : "#FF3B30"; // orange for 5min, red for 2min
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        if (!isEligibleForBossInfo(pid)) continue;
        try { api.sendMessage(pid, [{ str: msg, style: { color, fontWeight: "bold" } }]); } catch(e){ logToOwner(e, "broadcastWarning msg "+String(pid)); }
        // Middle text — grand bandeau 4s
        try { if (typeof api.queueMiddleTextUpper === "function") api.queueMiddleTextUpper(pid, [{ str: sub, style: { color } }], 4000); } catch(_){}
        try {
          if (typeof api.setClientOption === "function") {
            api.setClientOption(pid, "middleTextTop", [{ str: sub, style: { color, fontWeight: "bold" } }]);
            scheduleTimeout(() => { try { api.setClientOption(pid, "middleTextTop", []); } catch(_){} }, 80);
          }
        } catch(_){}
        // Son d'alerte
        try { if (typeof api.playSound === "function") api.playSound(pid, is5Min ? "block.note_block.pling" : "block.note_block.bell", 1, is5Min ? 1.0 : 1.2); } catch(_){}
        try { if (typeof api.playSound === "function" && !is5Min) api.playSound(pid, "entity.ender_dragon.growl", 0.7, 0.8); } catch(_){}
      }
    } catch(e){ logToOwner(e, "broadcastBossWarning"); }
  }
  function setBossArrow(playerId, opts = {}) {
    const force = opts && opts.force === true;
    if (!force && !isEligibleForBossInfo(playerId)) return; // hide for <10k sauf bouton forcé
    const target = BOSS_CONFIG.platform.center;
    const arrowId = BOSS_CONFIG.arrow.id;
    const color = BOSS_CONFIG.arrow.color;
    const title = BOSS_CONFIG.arrow.title;
    try { if (typeof api.setDirectionArrow === "function") api.setDirectionArrow(playerId, arrowId, target, [{ str: title, style: { color } }], true, { color }); } catch(e){ logToOwner(e, "setDirectionArrow"); }
    // groundArrowPath removed: was toggling visible/hidden causing flicker. DirectionArrow is stable.
    playerArrow.add(String(playerId));
  }
  function clearBossArrow(playerId) {
    const arrowId = BOSS_CONFIG.arrow.id;
    try { if (typeof api.clearDirectionArrow === "function") { try { api.clearDirectionArrow(playerId, arrowId); } catch(e){ logToOwner(e, "clear arrow"); } try { api.clearDirectionArrow(playerId, "boss-platform"); } catch(e){ logToOwner(e, "clear boss-platform"); } } } catch(e){ logToOwner(e, "clearBossArrow outer"); }
    // No groundArrowPath to clear
    playerArrow.delete(String(playerId));
  }
  function sendPopupForPlayer(playerId) {
    if (!isEligibleForBossInfo(playerId)) return null; // hide for <10k
    const pidStr = String(playerId);
    const inDungeon = (() => { try { return !!isInDungeon(playerId); } catch(e){ logToOwner(e, "isInDungeon "+pidStr); return false; } })();
    const text = inDungeon ? BOSS_CONFIG.messages.dungeonPopup : BOSS_CONFIG.messages.spawnPopup;
    // Nouveau: bouton popup même au spawn (demande utilisateur: TP spawn + guidage plaque)
    try {
      if (typeof api.addUiRequestPopup === "function") {
        const reqId = api.addUiRequestPopup(playerId, text);
        if (reqId !== null && reqId !== undefined) {
          pendingRequests.set(pidStr, reqId);
          try { setBossArrow(playerId); } catch(_){}
          return reqId;
        }
        log(`popup rate-limited for ${pidStr}`);
      }
    } catch (e) {
      
    }
    // Fallback message + flèche
    try { api.sendMessage(playerId, [{ str: text, style: { color: BOSS_CONFIG.arrow.color } }]); } catch(e){ logToOwner(e, "sendPopup non-dungeon "+pidStr); }
    try { setBossArrow(playerId); } catch(_){}
    return null;
  }

  // ── Helpers mort en arène — guidage plaque + nettoyage top bar ──
  function isPlayerInBossArena(playerId) {
    const pidStr = String(playerId);
    if (arenaEntered.has(pidStr)) return true;
    try {
      if (fight && typeof fight.isInArena === "function" && fight.isInArena(api, playerId)) return true;
      if (!fight) {
        const p = typeof api.getPosition === "function" ? api.getPosition(playerId) : null;
        if (p && p.length >= 3) {
          const c = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.insidePos;
          const dx = p[0]-c[0], dy = p[1]-c[1], dz = p[2]-c[2];
          const r = BOSS_CONFIG.arena.radius ?? 50;
          if (dx*dx+dy*dy+dz*dz <= r*r + 25) return true;
        }
      }
    } catch(_){}
    return false;
  }

  function handleBossDeath(playerId) {
    const pidStr = String(playerId);
    // Nettoyage Top/Upper/Lower immédiat pour ce joueur (bar fantôme après mort)
    try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
    try { if (fight && typeof fight.clearTopFor === "function") try{ fight.clearTopFor(playerId); }catch(_){} } catch(_){}
    try {
      if (pendingRequests.has(pidStr)) {
        const old = pendingRequests.get(pidStr);
        try { if (typeof api.deleteUiRequest === "function") api.deleteUiRequest(playerId, old); } catch(_){}
        pendingRequests.delete(pidStr);
      }
    } catch(_){}
    // Retire de l'arène pour ne plus être re-considéré comme dedans après TP spawn
    try { arenaEntered.delete(pidStr); } catch(_){}
  }

  function sendDeathPopup(playerId) {
    if (!isEligibleForBossInfo(playerId)) { try { setBossArrow(playerId); } catch(_){} return null; }
    const pidStr = String(playerId);
    const text = BOSS_CONFIG.messages.deathPopup || "You died in the boss arena! Teleport to spawn and be guided to the boss platform?";
    try {
      if (typeof api.addUiRequestPopup === "function") {
        const reqId = api.addUiRequestPopup(playerId, text);
        if (reqId !== null && reqId !== undefined) {
          pendingRequests.set(pidStr, reqId);
          try { setBossArrow(playerId); } catch(_){}
          return reqId;
        }
      }
    } catch(e){  }
    try { api.sendMessage(playerId, [{ str: text, style:{color: BOSS_CONFIG.arrow.color}}]); } catch(_){}
    try { setBossArrow(playerId); } catch(_){}
    return null;
  }

  function sendGoToBossPopup(playerId, opts = {}) {
    const force = opts && opts.force === true;
    if (!force && !isEligibleForBossInfo(playerId)) return null;
    if (!bossActive) { try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.noBossActive, style:{color:"#aaaaaa"}}]); } catch(_){} return null; }
    const pidStr = String(playerId);
    const text = BOSS_CONFIG.messages.goToBossPopup || BOSS_CONFIG.messages.dungeonPopup;
    try {
      if (typeof api.addUiRequestPopup === "function") {
        const reqId = api.addUiRequestPopup(playerId, text);
        if (reqId !== null && reqId !== undefined) {
          pendingRequests.set(pidStr, reqId);
          // aussi guider immédiatement même si popup affiché (évite impression de non-réponse)
          try { setBossArrow(playerId, { force }); } catch(_){}
          return reqId;
        }
      }
    } catch(e){  }
    try { api.sendMessage(playerId, [{ str: text, style:{color: BOSS_CONFIG.arrow.color}}]); } catch(_){}
    try { setBossArrow(playerId, { force }); } catch(_){}
    return null;
  }

  // Version forcée pour bouton shop — bypass eligibility et garantit flèche + guidage
  function handleGoToBossRequest(playerId) {
    if (!bossActive) { try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.noBossActive, style:{color:"#aaaaaa"}}]); } catch(_){} return false; }
    // Si le joueur est en donjon, on le téléporte d'abord au spawn (comme accept popup)
    let wasInDungeon = false;
    try { wasInDungeon = !!isInDungeon(playerId); } catch(_){}
    if (wasInDungeon) {
      try { if (typeof teleportToSpawn === "function") teleportToSpawn(playerId); else if (getSpawnPosition) { const pos = getSpawnPosition(); api.setPosition(playerId, pos); } } catch(_){}
      try { scheduleTimeout(() => { try { setBossArrow(playerId, { force: true }); } catch(_){} }, 2); } catch(_){ try { setBossArrow(playerId, { force: true }); } catch(_){} }
      try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.teleportAccept || "Teleporting to spawn for boss...", style:{color:"#55ff55"}}]); } catch(_){}
    } else {
      try { setBossArrow(playerId, { force: true }); } catch(_){}
      try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.alreadyAtSpawn || "Boss platform is marked — follow the arrow!", style:{color:"#55ff55"}}]); } catch(_){}
    }
    return true;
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

  function spawnBoss(entryOverride = null) {
    try {
      // Forced boss from /spawnboss takes priority, then explicit entry, then random pool
      let entry = entryOverride || null;
      if (!entry && forcedBossId) {
        try { entry = getBossEntry(forcedBossId) || null; } catch(e){ logToOwner(e, "spawnBoss forced lookup"); }
        forcedBossId = null;
      }
      if (!entry) {
        try {
          const enabled = getEnabledBosses();
          if (enabled.length > 0) entry = enabled[Math.floor(Math.random() * enabled.length)];
          else entry = getFirstBoss();
        } catch(e){ logToOwner(e, "spawnBoss random pick"); entry = getFirstBoss(); }
      }
      bossActive = true;
      bossSpawnTick = currentTick;
      bossType = entry ? entry.id : pickRandomBossType();
      try { clearBossDamage(); } catch(_){}
      arenaCloseTick = currentTick + BOSS_CONFIG.arenaOpenTicks;
      fightWon = false;
      log(`boss spawned: ${bossType} at tick ${currentTick}, closes at ${arenaCloseTick}`);
      broadcastAnnouncement();
      try { broadcastBossSpawn(entry); } catch(e){ logToOwner(e, "broadcastBossSpawn call"); }
      try {
        const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
        for (const pid of ids) {
          try { sendPopupForPlayer(pid); } catch(e){ logToOwner(e, "spawnBoss sendPopup "+String(pid)); }
        }
      } catch(e){ logToOwner(e, "spawnBoss getPlayerIds"); }
    } catch(e){ logToOwner(e, "spawnBoss"); }
  }

  function closeBossArena(reason = "timeout") {
    log(`boss closed (${reason}) type=${bossType} had ${playerArrow.size} arrows`);
    bossActive = false;
    fightWon = false;
    try { clearBossDamage(); } catch(_){}
    for (const pid of [...playerArrow]) try { clearBossArrow(pid); } catch (_) {}
    for (const [pid, reqId] of [...pendingRequests.entries()]) {
      try { if (typeof api.deleteUiRequest === "function") api.deleteUiRequest(pid, reqId); } catch (_) {}
      pendingRequests.delete(pid);
    }
    // despawn fight mob s'il reste
    try { if (fight) fight.despawnBoss(reason); } catch (_) {}
    try { cancelAllRoulettes(api); } catch (_) {}
    arenaEntered.clear();
    // Nettoie la Top bar pour tous (évite fantôme si boss despawn sans mort)
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try { api.setClientOption(pid, "middleTextTop", []); } catch(_){}
        try { api.setClientOption(pid, "middleTextUpper", []); } catch(_){}
        try { api.setClientOption(pid, "middleTextLower", []); } catch(_){}
        try { if (fight && typeof fight.clearTopFor === "function") fight.clearTopFor(pid); } catch(_){}
      }
    } catch(_){}
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) try { api.sendMessage(pid, [{ str: BOSS_CONFIG.messages.bossEnded, style: { color: "#aaaaaa" } }]); } catch (_) {}
    } catch (_) {}
    nextBossTick = currentTick + BOSS_CONFIG.cooldownAfterCloseTicks;
    bossSpawnTick = null;
    bossType = null;
    arenaCloseTick = null;
    // Reset warnings for next cycle — cooldown 10 min => both warnings will fire (5+2 min)
    const cd = BOSS_CONFIG.cooldownAfterCloseTicks;
    warned5Min = cd < (BOSS_CONFIG.warnings?.fiveMinTicks ?? 6000);
    warned2Min = cd < (BOSS_CONFIG.warnings?.twoMinTicks ?? 2400);
  }

  // ── Boss damage tracking for flawless ──
  const bossDamaged = new Map();
  function markBossDamage(playerId) { try { bossDamaged.set(String(playerId), true); } catch(_){} }
  function clearBossDamage() { bossDamaged.clear(); }
  function didTakeBossDamage(playerId) { return bossDamaged.has(String(playerId)); }

  // ── Victoire: roulette + give + TP spawn + ranks ──────────────────────────────
  function handleVictory(winners, killerId) {
    if (fightWon) return;
    fightWon = true;
    log(`boss victory! winners=${winners.join(",")} killer=${killerId}`);
    
    if (!winners || winners.length === 0) {
      log(`no winners — closing`);
      try { clearBossDamage(); } catch(_){}
      try { closeBossArena("no winners"); } catch (_) {}
      return;
    }

    // ── Ranks boss achievements ──
    try {
      const participantCount = winners.length;
      for (const pid of winners) {
        try {
          let ranksSvc=null;
          try { if (typeof globalThis.__RANKS__ === "function") ranksSvc=globalThis.__RANKS__(); } catch(_){}
          if (!ranksSvc && typeof globalThis.ranks === "function") ranksSvc=globalThis.ranks();
          const tookDamage=didTakeBossDamage(pid);
          const opts={ bossId: bossType, participantCount, tookDamage, flawless: !tookDamage };
          if (ranksSvc && typeof ranksSvc.recordBossKill === "function") {
            const newly=ranksSvc.recordBossKill(pid, opts);
            if (newly && newly.length) {
              for (const r of newly) { try { api.sendMessage(pid, [{ str: `Rank ${r.prefix} unlocked! `, style:{color:r.color, fontWeight:"bold"} }, { str: r.description||"", style:{color:"#AAAAAA"} }]); } catch(_){} }
              try { if (typeof globalThis.__refreshRanksShop === "function") globalThis.__refreshRanksShop(pid); } catch(_){}
            }
          } else {
            try {
              const key="dungeonBreak.ranks.v1";
              const raw=api.getPlayerDbValue(pid, key);
              let data=raw ? (typeof raw==="string"? JSON.parse(raw): raw) : null;
              if (!data || typeof data!=="object") data={ stats:{}, unlocked:{} };
              if (!data.stats) data.stats={};
              data.stats.bossKills=(data.stats.bossKills||0)+1;
              if (bossType) { if (!data.stats.bossKillsByType) data.stats.bossKillsByType={}; data.stats.bossKillsByType[bossType]=(data.stats.bossKillsByType[bossType]||0)+1; }
              if (!tookDamage) data.stats.bossFlawless=(data.stats.bossFlawless||0)+1;
              if (participantCount>=5) data.stats.bossMass=(data.stats.bossMass||0)+1;
              api.setPlayerDbValue(pid, key, JSON.stringify(data));
            } catch(_){}
          }
        } catch(_){}
      }
    } catch(_){}
    try { clearBossDamage(); } catch(_){}

    // Message victoire à tous
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try {
          api.sendMessage(pid, [{ str: "Boss defeated!", style: { color: "#FFD700", fontWeight: "bold" } }]);
        } catch (_) {}
      }
    } catch (_) {}

    // Tirage + give simple : rareté + nom uniquement
    for (let playerId of winners) {
      try {
        const reward = pickBossReward(Math.random);
        const weapon = reward ? reward.name : null;
        if (!weapon) continue;
        const rarity = reward.rarity ? reward.rarity.label : "";
        const msg = rarity ? "you won " + weapon + " [" + rarity + "]" : "you won " + weapon;
        try { api.sendMessage(playerId, msg); } catch(_){}
        try { api.giveItem(playerId, weapon); } catch(e){ try{ api.giveItem(playerId, weapon, 1); }catch(_){} }
        // TP spawn 5s après récompense
        try { scheduleTimeout(() => { try { returnToSpawn(playerId); } catch(_){} }, 100); } catch(_) { try { returnToSpawn(playerId); } catch(_){} }
      } catch(_){}
    }

    // Fermeture arène 5s + hold visuel (220 ticks ~11s)
    try { scheduleTimeout(() => { try { closeBossArena("victory"); } catch(_){} }, 220); } catch(_){}
  }

  function giveRewardToPlayer(playerId, reward) {
    if (!reward || !reward.name) return;
    const name = reward.name;
    const pidStr = String(playerId);
    let gave = false;
    let lastErr = null;
    const tryGive = (label, fn) => {
      try {
        const res = fn();
        if (Number.isFinite(res)) {
          if (res > 0) gave = true;
          else gave = false; // 0 = inventaire plein
        } else {
          gave = true; // pas de retour mais pas d'exception => considéré ok
        }
        return gave;
      } catch (e) { lastErr = e; return false; }
    };
    // Essaye d'abord signature Bloxd réelle: giveItem(playerId, itemName) — 2 args (demande utilisateur)
    if (!gave && typeof api.giveItem === "function") {
      // 2 args d'abord, puis 3 args legacy si besoin
      if (!tryGive("giveItem", () => api.giveItem(playerId, name))) {
        tryGive("giveItem", () => api.giveItem(playerId, name, 1));
      }
    }
    if (!gave && typeof api.giveItemStack === "function") {
      if (!tryGive("giveItemStack", () => api.giveItemStack(playerId, name))) {
        tryGive("giveItemStack", () => api.giveItemStack(playerId, name, 1));
      }
    }
    if (!gave && typeof api.giveItemToPlayer === "function") {
      if (!tryGive("giveItemToPlayer", () => api.giveItemToPlayer(playerId, name))) {
        tryGive("giveItemToPlayer", () => api.giveItemToPlayer(playerId, name, 1));
      }
    }
    if (!gave && typeof api.addItemToInventory === "function") {
      if (!tryGive("addItemToInventory", () => api.addItemToInventory(playerId, name))) {
        tryGive("addItemToInventory", () => api.addItemToInventory(playerId, name, 1));
      }
    }
    // Fallback drop si inventaire plein ou API manquante — on drop au pied du joueur (ou spawn si pas de pos)
    if (!gave && typeof api.createItemDrop === "function") {
      try {
        const pos = typeof api.getPosition === "function" ? api.getPosition(playerId) : null;
        const p = pos || [67.5, 37, -160.5];
        try { api.createItemDrop(p[0], p[1] + 0.5, p[2], name, 1, false); gave = true; } catch (e) { lastErr = e; }
        if (!gave) { try { api.createItemDrop(p[0], p[1] + 0.5, p[2], name, 1); gave = true; } catch(_){} }
      } catch (e) { lastErr = e; }
      // dernier filet: drop au spawn si pos invalide
      if (!gave) {
        try { api.createItemDrop(10, 19, 10, name, 1, false); gave = true; } catch(_){}
      }
    }
    if (!gave) {
      try { logToOwner(lastErr || new Error(`give failed no API for ${name}`), `giveReward ${pidStr} ${name}`); } catch(_){}
      try {
        const fb = "Diamond Sword";
        if (typeof api.giveItem === "function") { try { api.giveItem(playerId, fb); gave = true; } catch(_) { try { api.giveItem(playerId, fb, 1); gave = true; } catch(_){} } }
        if (!gave && typeof api.createItemDrop === "function") {
          const pos = typeof api.getPosition === "function" ? api.getPosition(playerId) : null;
          const p = pos || [10, 19, 10];
          try { api.createItemDrop(p[0], p[1] + 0.5, p[2], fb, 1, false); gave = true; } catch(_){}
        }
      } catch(_){}
    }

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
    // clear roulette HUD + Top bar (fantôme après mort)
    try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { cancelRouletteFor(api, playerId); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextLower", []); } catch (_) {}
    try { if (typeof teleportToSpawn === "function") teleportToSpawn(playerId); else if (getSpawnPosition) { const p = getSpawnPosition(); api.setPosition(playerId, p); } else api.setPosition(playerId, [10, 18, -128]); } catch (_) { try { api.setPosition(playerId, [10, 18, -128]); } catch (_) {} }
    // clear arrows déjà fait à l'entrée, mais au cas où
    try { clearBossArrow(playerId); } catch (_) {}
    arenaEntered.delete(String(playerId));
    // dernier filet: nettoie Top après TP (schedule 1 tick pour que le client ait bien changé de dimension)
    try { scheduleTimeout(()=>{ try{ api.setClientOption(playerId, "middleTextTop", []); }catch(_){} },1); } catch(_){}
  }

  // ── Hooks ────────────────────────────────────────────────────────────
  function handlePlayerJoin(playerId) {
    if (nextBossTick === null) { scheduleNextBoss(currentTick); return; }
    if (bossActive) {
      try { scheduleTimeout(() => { try { sendPopupForPlayer(playerId); } catch (_) {} }, 1); } catch (_) { try { sendPopupForPlayer(playerId); } catch (_) {} }
      return;
    }
    // Si un boss arrive bientôt, prévient le nouvel arrivant pour le retenir
    try {
      const remaining = nextBossTick - currentTick;
      const five = BOSS_CONFIG.warnings?.fiveMinTicks ?? 6000;
      const two = BOSS_CONFIG.warnings?.twoMinTicks ?? 2400;
      if (remaining > 0 && remaining <= five) {
        const mins = Math.ceil(remaining / 1200);
        const label = mins <= 2 ? BOSS_CONFIG.messages.bossWarning2Min : BOSS_CONFIG.messages.bossWarning5Min;
        const color = mins <= 2 ? "#FF3B30" : "#FFA500";
        try { api.sendMessage(playerId, [{ str: `⏳ Boss in ~${mins} min! Stay at spawn — `, style:{color: "#AAAAAA"} }, { str: label, style:{color, fontWeight:"bold"} }]); } catch(_){}
        // Petit rappel visuel
        try {
          const sub = mins <= 2 ? BOSS_CONFIG.messages.bossWarning2MinSub : BOSS_CONFIG.messages.bossWarning5MinSub;
          api.setClientOption(playerId, "middleTextTop", [{ str: sub, style:{color, fontWeight:"bold"} }]);
          scheduleTimeout(() => { try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){} }, 80);
        } catch(_){}
      }
    } catch(_){}
  }
  function handlePlayerLeave(playerId) {
    const pidStr = String(playerId);
    try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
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
    const pidStr = String(playerId);
    // Re-entry: boss already spawned previously -> do not re-send "Boss spawned"/"Entering arena"
    if (arenaEntered.has(pidStr)) {
      try { const dest = BOSS_CONFIG.arena.playerSpawn || BOSS_CONFIG.arena.insidePos; api.setPosition(playerId, dest); } catch (e) { logToOwner(e, "arena teleport"); }
      return true;
    }
    if (!bossActive) { try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.noBossActive, style: { color: "#aaaaaa" } }]); } catch (_) {} return true; }
    try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.enteringArena, style: { color: BOSS_CONFIG.arrow.color, fontWeight: "bold" } }]); } catch (_) {}
    try { clearBossArrow(playerId); } catch (_) {}
    try { const dest = BOSS_CONFIG.arena.playerSpawn || BOSS_CONFIG.arena.insidePos; api.setPosition(playerId, dest); } catch (e) { logToOwner(e, "arena teleport");  }
    // track entered
    arenaEntered.add(pidStr);
    // Si boss mob pas encore spawn, on le spawn maintenant (lazy)
    try {
      if (bossActive && !fightWon) {
        const f = ensureFight();
        if (!f.getBossMobId()) {
          // petit délai pour que les joueurs chargent l'arène
          scheduleTimeout(() => { try { f.spawnBossMob(); } catch (_) {} }, 10);
        } else {
          // Boss déjà en cours: scaling live buff selon puissance + refresh bar
          try {
            if (typeof f.handlePlayerEnterArena === "function") {
              scheduleTimeout(() => { try { f.handlePlayerEnterArena(playerId); } catch(_){} }, 5);
            }
          } catch(_){}
          try {
            const ab = f.getActiveBoss ? f.getActiveBoss() : null;
            if (ab && typeof ab.forceBarRefresh === "function") ab.forceBarRefresh();
            scheduleTimeout(() => { try { const ab2 = f.getActiveBoss ? f.getActiveBoss() : null; if (ab2 && ab2._updateHealthBar) ab2._updateHealthBar(); } catch(_){} }, 3);
          } catch(_){}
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
    // Warnings anti-quit — 5 min puis 2 min avant spawn
    if (!bossActive && nextBossTick !== null) {
      const remaining = nextBossTick - currentTick;
      const five = BOSS_CONFIG.warnings?.fiveMinTicks ?? 6000;
      const two = BOSS_CONFIG.warnings?.twoMinTicks ?? 2400;
      if (!warned5Min && remaining <= five && remaining > two && remaining > 0) {
        warned5Min = true;
        try { broadcastBossWarning("5min"); } catch(_){}
      }
      if (!warned2Min && remaining <= two && remaining > 0) {
        warned2Min = true;
        try { broadcastBossWarning("2min"); } catch(_){}
      }
    }
    if (!bossActive && nextBossTick !== null && currentTick >= nextBossTick) spawnBoss();
    if (bossActive && arenaCloseTick !== null && currentTick >= arenaCloseTick) closeBossArena("arena timeout");
    // tick fight si actif
    if (bossActive) {
      try { const f = ensureFight(); f.tick(); } catch(e){ logToOwner(e, "tick fight"); }
    }
    if (bossActive && currentTick % 40 === 0) {
      for (const pidStr of [...playerArrow]) try { setBossArrow(pidStr); } catch (_) {}
    }
  }

  function getState() {
    const fightState = (() => { try { return fight ? fight.getStateFight() : null; } catch (_) { return null; } })();
    return { currentTick, nextBossTick, bossActive, bossSpawnTick, bossType, arenaCloseTick, fightWon, warned5Min, warned2Min, nextBossInTicks: nextBossTick !== null ? nextBossTick - currentTick : null, arenaEntered: [...arenaEntered], pendingRequests: Object.fromEntries(pendingRequests.entries()), arrows: [...playerArrow], fight: fightState };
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
    warned5Min = false; warned2Min = false;
    try { if (fight) fight.resetForTest(); } catch (_) {}
    try { cancelAllRoulettes(api); } catch (_) {}
  }
  function setTickForTest(t) { currentTick = t; }
  function setNextBossTickForTest(t) {
    nextBossTick = t;
    // Reset warnings si on force le tick de test — permet de tester les warnings
    if (t !== null) {
      const remaining = t - currentTick;
      warned5Min = remaining < (BOSS_CONFIG.warnings?.fiveMinTicks ?? 6000);
      warned2Min = remaining < (BOSS_CONFIG.warnings?.twoMinTicks ?? 2400);
      if (remaining <= 0) { warned5Min = true; warned2Min = true; }
    }
  }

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
        const raw = String(requestedName).trim();
        const low = raw.toLowerCase();
        // Numeric 1-based index: /spawnboss 1 -> first enabled, 2 -> second, etc.
        // Stable order = Object.values(BOSS_REGISTRY) filtered by enabled, as declared
        if (/^\d+$/.test(low)) {
          const idx = parseInt(low, 10);
          const enabled = getEnabledBosses();
          if (idx >= 1 && idx <= enabled.length) return enabled[idx - 1];
          // out of range: fall through to allow message listing max
          return null;
        }
        // by id (exact key)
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
      try {
        const enabled = getEnabledBosses();
        const list = enabled.map((b,i) => `${i+1}:${b.id}`).join(", ");
        api.sendMessage(playerId, [{ str: `Boss "${requestedName}" not found. `, style:{color:"#FF5555"}}, { str: `Available: ${list || getEnabledBosses().map(b=>b.id).join(", ")}  | use /spawnboss 1..${enabled.length} or name`, style:{color:"#AAAAAA"}}]);
      } catch(_) {}
      return false;
    }
    if (entry.disabled) {
      try { api.sendMessage(playerId, [{ str: `Boss ${entry.name} is disabled (WIP).`, style:{color:"#FFAA00"}}]); } catch(_) {}
      return false;
    }

    try {
      if (bossActive) {
        logToOwner(new Error(`Boss already active (${bossType}), /spawnboss will queue next`), "spawnboss already active");
        forcedBossId = entry.id;
        log(`[Owner] /spawnboss ${entry.id} queued (boss already active ${bossType}) by ${playerId}`);
        // Même quand déjà actif, on broadcast que le prochain est programmé
        try { api.sendMessage(playerId, [{ str: `Next boss ${entry.name} queued — will spawn after current arena closes.`, style:{color:"#FF3B30"}}]); } catch(_){}
        return true;
      }
      forcedBossId = entry.id;
      nextBossTick = currentTick + 100; // 5s (100 ticks) — natural tick will spawn
      warned5Min = true; warned2Min = true; // pas de warning pour spawn forcé 5s
      log(`[Owner] /spawnboss ${entry.id} forced — ticks in 5s (nextTick ${nextBossTick}) by ${playerId}`);
      // Feedback owner immédiat
      try { api.sendMessage(playerId, [{ str: `Boss ${entry.name} will spawn in 5s!`, style:{color:"#FF3B30", fontWeight:"bold"}}]); } catch(_){}
      // Broadcast à tous après 5s via le tick naturel (spawnBoss() broadcast) + annonce intermédiaire
      try {
        scheduleTimeout(() => {
          try {
            if (!bossActive) {
              // si le tick n'a pas encore spawn (rare race), on force l'annonce
              // le spawnBoss() du tick fera le vrai broadcast; celui-ci est un filet
              const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
              for (const pid of ids) {
                if (!isEligibleForBossInfo(pid)) continue;
                try { api.sendMessage(pid, [{ str: `Boss ${entry.name} incoming! Go to the boss platform!`, style:{color:"#FF3B30", fontWeight:"bold"}}]); } catch(_){}
              }
            }
          } catch(_){}
        }, 100);
      } catch(_){}
      return true;
    } catch(e){ logToOwner(e, "spawnboss"); return false; }
  }

  // expose for worldCode ranks/achievements
  try { globalThis.__BOSS_SERVICE__ = { markBossDamage, didTakeBossDamage, clearBossDamage, getBossDamaged: () => new Map(bossDamaged), getBossType: () => bossType, isBossActive: () => bossActive, getBossMobId: () => { try { const f = ensureFight(); return f ? f.getBossMobId() : null; } catch(_) { return null; } }, isPlayerInBossArena }; } catch(_){}
  try { globalThis.markBossDamage = markBossDamage; } catch(_){}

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
    isPlayerInBossArena,
    markBossDamage,
    didTakeBossDamage,
    clearBossDamage,
    getBossDamaged: () => new Map(bossDamaged),
    handleBossDeath,
    sendDeathPopup,
    sendGoToBossPopup,
    handleGoToBossRequest,
  };
}
