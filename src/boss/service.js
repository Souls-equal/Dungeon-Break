/**
 * Boss - service multi-joueur (timer + arène + fight + roulette)
 *
 * Responsabilités :
 * - timer fixe 10 min après le premier join (demande 2026-12-11)
 * - annonce + popup conditionnelle (donjon vs spawn)
 * - réponse popup (addUiRequestPopup / onUiRequestResponded)
 * - flèche vers plateforme [10,18,-128] Bowling Alley Floor
 * - entrée dans l'arène + spawn du boss (fight basique)
 * - victoire -> roulette individuelle par joueur + give 1 arme + TP spawn
 */

import { BOSS_CONFIG, isOnBossPlatform } from "./config.js";
import { setTimeout as scheduleTimeout } from "../utils/scheduler.js";
import { pickBossReward, rewardColor, rewardLowerText } from "./reward.js";
import { createBossFight } from "./fight.js";
import { startRoulette, cancelAllRoulettes, cancelRouletteFor } from "./roulette.js";
import { BOSS_REGISTRY, getBossEntry, getFirstBoss, getEnabledBosses } from "./bosses/registry.js";

// Boss arena shop hiding helpers - use worldCode globals if available, else fallback direct reset
function bossHideShopsFor(api, playerId) {
  try { if (typeof globalThis !== "undefined" && typeof globalThis.__hideBossShopsForPlayer === "function") { globalThis.__hideBossShopsForPlayer(playerId); return; } } catch(_){}
  try {
    const BLESS_CAT="Blessings", PASS_CAT="Pass S2";
    for (const k of ["Roll a Blessing","Stats","Reroll","Choice 1","Choice 2","Choice 3"]) try{ api.resetShopItemForPlayer(playerId, BLESS_CAT, k);}catch(_){}
    for (let t=1;t<=100;t++){ try{ api.resetShopItemForPlayer(playerId, PASS_CAT, `S2 T${t} Reward`);}catch(_){} try{ api.resetShopItemForPlayer(playerId, PASS_CAT, `S2 T${t} Info`);}catch(_){} }
    // legacy S1 cleanup
    try { for(let t=1;t<=20;t++){ try{ api.resetShopItemForPlayer(playerId, "Pass", `Pass T${t} Reward`);}catch(_){} try{ api.resetShopItemForPlayer(playerId, "Pass", `Pass T${t} Info`);}catch(_){} } api.configureShopCategoryForPlayer(playerId, "Pass", { customTitle:"Pass", redDot:false }); } catch(_){}
  } catch(_){}
}
function bossRestoreShopsFor(api, playerId) {
  try { if (typeof globalThis !== "undefined" && typeof globalThis.__restoreBossShopsForPlayer === "function") { globalThis.__restoreBossShopsForPlayer(playerId); return; } } catch(_){}
  // fallback: try refresh via globals - worldCode will handle
  try { if (typeof globalThis !== "undefined" && typeof globalThis.__isInBossFight === "function" && globalThis.__isInBossFight(playerId)) return; } catch(_){}
}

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
  // ── Style helpers - jamais monochrome ──
  const C = { gold:"#FFD700", white:"#FFFFFF", gray:"#AAAAAA", dark:"#777777", green:"#55FF55", red:"#FF3B30", orange:"#FF8C00", yellow:"#F1C40F", aqua:"#55FFFF", pink:"#FF7EDB", lilac:"#A78BFA", void:"#7C3AED", voidDark:"#4C1D95", ice:"#7DD3FC", iceDeep:"#0EA5E9", golem:"#8B7355", sand:"#D4A574", lime:"#7CFC00", blood:"#8B0000" };
  const seg = (str,color,extra={})=>({str, style:{color, ...extra}});
  const b = (str,color)=>seg(str,color,{fontWeight:"bold"});
  const ic = (icon,color)=>({icon, style:{color}});
  const i = (str,color)=>seg(str,color,{fontStyle:"italic"});
  function canShowMiddle(pid){
    try{ if(typeof isInDungeon==="function" && isInDungeon(pid)) return false; }catch(_){}
    return true;
  }
  function setMid(pid, key, parts, ticks=80){
    if(!canShowMiddle(pid)) return;
    try{ api.setClientOption(pid, key, parts); }catch(_){}
    try{ scheduleTimeout(()=>{ try{ api.setClientOption(pid, key, []);}catch(_){} }, ticks); }catch(_){}
  }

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
  // Anti-quit warnings - 5 min et 2 min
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
    // Reset warnings - si délai court (<5 min) on considère le warning déjà passé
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
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        if (!isEligibleForBossInfo(pid)) continue;
        try { api.sendMessage(pid, [b(pid?"▸ ":"▸ ",C.gold), b("BOSS",C.red), seg(" a ",C.white), b("spawned",C.gold), seg(" !",C.gold), seg("  → ",C.gray), b("Boss Platform",C.aqua)]); } catch(e){ logToOwner(e, "broadcast pid "+String(pid)); }
      }
    } catch(e){ logToOwner(e, "broadcastAnnouncement"); }
  }
  function broadcastBossSpawn(entry) {
    const bossName = entry && entry.name ? entry.name : (bossType || "Boss");
    const col = (entry && entry.color) || C.red;
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try { api.sendMessage(pid, [ic("Damage",C.gold), b(" ",C.gold), b("BOSS SPAWNED",C.red), seg(" : ",C.gray), b(bossName,col), seg("  → ",C.gray), b("Boss Platform",C.aqua), seg(" !",C.gold)]); } catch(e){ logToOwner(e, "broadcastBossSpawn msg "+String(pid)); }
        // middleText uniquement si PAS en donjon
        if(canShowMiddle(pid)){
          try { setMid(pid, "middleTextTop", [ic("Damage",C.gold), b(" ",C.gold), b(bossName,col), seg("  has ",C.white), b("SPAWNED",C.red), seg(" !",C.gold)], 100); } catch(_){ }
          try { if (typeof api.queueMiddleTextUpper === "function") api.queueMiddleTextUpper(pid, [b(bossName,col), seg(" spawned!",C.white)], 5000); } catch(_){ }
          try { if (typeof api.broadcast === "function") api.broadcast(`BOSS ${bossName} spawned!`); } catch(_){ }
        }
      }
    } catch(e){ logToOwner(e, "broadcastBossSpawn"); }
  }

  function broadcastBossWarning(kind) {
    const is5Min = kind === "5min";
    const color = is5Min ? C.orange : C.red;
    const accent = is5Min ? C.gold : C.yellow;
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        if (!isEligibleForBossInfo(pid)) continue;
        if(is5Min){
          try { api.sendMessage(pid, [ic("fa-solid fa-hourglass-half",C.gold), b(" ",C.gold), b("Boss",color), seg(" in ",C.white), b("5 min",accent), seg(" - ",C.gray), seg("Stay",C.white), seg(" at ",C.gray), b("spawn",C.aqua), seg(" • ",C.dark), i("rewards await",C.gray)]); } catch(e){ logToOwner(e, "broadcastWarning msg "+String(pid)); }
        } else {
          try { api.sendMessage(pid, [ic("fa-solid fa-fire",C.red), b(" ",C.red), b("Boss",color), seg(" in ",C.white), b("2 min",C.red), seg(" !",C.gold), seg("  Head to ",C.white), b("spawn",C.aqua), seg(" now",C.white), seg(" - ",C.gray), b("don't miss it",C.yellow)]); } catch(e){ logToOwner(e, "broadcastWarning msg "+String(pid)); }
        }
        if(canShowMiddle(pid)){
          const sub = is5Min ? "BOSS IN 5 MIN - Get ready!" : "BOSS IN 2 MIN - Go to Platform!";
          try { if (typeof api.queueMiddleTextUpper === "function") api.queueMiddleTextUpper(pid, [b(sub,color)], 4000); } catch(_){}
          try { setMid(pid, "middleTextTop", is5Min ? [ic("fa-solid fa-hourglass-half",C.gold), b(" ",C.gold), b("BOSS",color), seg(" in ",C.white), b("5 MIN",color)] : [ic("fa-solid fa-fire",C.red), b(" ",C.red), b("BOSS",color), seg(" in ",C.white), b("2 MIN",C.red)], 80); } catch(_){}
        }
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

  // ── Helpers mort en arène - guidage plaque + nettoyage top bar ──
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
    // Nettoyage Top/Upper/Lower immédiat pour ce joueur (bar fantôme après mort) - both "" and [] forms
    try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextTop", ""); } catch(_){}
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextUpper", ""); } catch(_){}
    try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextLower", ""); } catch(_){}
    try { if (!fight) fight = ensureFight(); } catch(_){}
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
    // Restore Blessing/Pass categories - player left boss fight (death)
    try { bossRestoreShopsFor(api, playerId); } catch(_){}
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
    if (!bossActive) { try { api.sendMessage(playerId, [ic("fa-solid fa-xmark",C.gray), b(" ",C.gray), seg("No boss",C.white), seg(" active",C.gray)]); } catch(_){} return null; }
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

  function handleGoToBossRequest(playerId) {
    if (!bossActive) { try { api.sendMessage(playerId, [ic("fa-solid fa-xmark",C.gray), b(" ",C.gray), seg("No boss",C.white), seg(" active right now",C.gray), seg(" - wait ",C.dark), b("10 min",C.gold)]); } catch(_){} return false; }
    // Si le joueur est en donjon, on le téléporte d'abord au spawn (comme accept popup)
    let wasInDungeon = false;
    try { wasInDungeon = !!isInDungeon(playerId); } catch(_){}
    // Clear boss bar if player was in arena (prevent ghost bar at spawn)
    try {
      const inArena = (()=>{ try{ return isPlayerInBossArena(playerId); }catch(_){ return false; } })();
      if (inArena || wasInDungeon) {
        try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
        try { api.setClientOption(playerId, "middleTextTop", ""); } catch(_){}
        try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
        try { api.setClientOption(playerId, "middleTextUpper", ""); } catch(_){}
        try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
        try { api.setClientOption(playerId, "middleTextLower", ""); } catch(_){}
        try { if (!fight) fight = ensureFight(); } catch(_){}
        try { if (fight && typeof fight.clearTopFor === "function") fight.clearTopFor(playerId); } catch(_){}
      }
    } catch(_){}
    if (wasInDungeon) {
      try { if (typeof teleportToSpawn === "function") teleportToSpawn(playerId); else if (getSpawnPosition) { const pos = getSpawnPosition(); api.setPosition(playerId, pos); } } catch(_){}
      try { scheduleTimeout(() => { try { setBossArrow(playerId, { force: true }); } catch(_){} }, 2); } catch(_){ try { setBossArrow(playerId, { force: true }); } catch(_){} }
      try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.teleportAccept || "Teleporting to spawn for boss...", style:{color:"#55ff55"}}]); } catch(_){}
      // delayed clear after teleport (dimension switch)
      try { scheduleTimeout(()=>{ try{ api.setClientOption(playerId, "middleTextTop", []);}catch(_){} try{ api.setClientOption(playerId, "middleTextTop", "");}catch(_){} },1); } catch(_){}
    } else {
      try { setBossArrow(playerId, { force: true }); } catch(_){}
      try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.alreadyAtSpawn || "Boss platform is marked - follow the arrow!", style:{color:"#55ff55"}}]); } catch(_){}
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
    // Nettoie la Top bar pour tous (évite fantôme si boss despawn sans mort) - both "" and [] forms + restore shops
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try { api.setClientOption(pid, "middleTextTop", []); } catch(_){}
        try { api.setClientOption(pid, "middleTextTop", ""); } catch(_){}
        try { api.setClientOption(pid, "middleTextUpper", []); } catch(_){}
        try { api.setClientOption(pid, "middleTextUpper", ""); } catch(_){}
        try { api.setClientOption(pid, "middleTextLower", []); } catch(_){}
        try { api.setClientOption(pid, "middleTextLower", ""); } catch(_){}
        try { if (fight && typeof fight.clearTopFor === "function") fight.clearTopFor(pid); } catch(_){}
        try { bossRestoreShopsFor(api, pid); } catch(_){}
      }
    } catch(_){}
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) try { api.sendMessage(pid, [ic("fa-solid fa-xmark",C.gray), b(" ",C.gray), b("Boss",C.red), seg(" has ",C.white), seg("left",C.gray), seg(" - ",C.dark), seg("next in ",C.white), b("10 min",C.gold), seg(" !",C.gray)]); } catch (_) {}
    } catch (_) {}
    nextBossTick = currentTick + BOSS_CONFIG.cooldownAfterCloseTicks;
    bossSpawnTick = null;
    bossType = null;
    arenaCloseTick = null;
    // Reset warnings for next cycle - cooldown 10 min => both warnings will fire (5+2 min)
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
      log(`no winners - closing`);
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
              for (const r of newly) { try { api.sendMessage(pid, [ic("fa-solid fa-medal",C.gold), b(" ",C.gold), b(`Rank ${r.prefix}`,r.color), seg(" unlocked",C.white), seg(" !",C.gold), seg(`  ${r.description||""}`,C.gray)]); } catch(_){} }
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

    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try { api.sendMessage(pid, [ic("fa-solid fa-trophy",C.gold), b(" ",C.gold), b("Boss defeated",C.gold), seg(" !",C.gold), seg("  Well fought",C.white), seg(" !",C.gold)]); } catch (_) {}
        if(canShowMiddle(pid)) try{ setMid(pid,"middleTextUpper",[ic("fa-solid fa-trophy",C.gold), b(" ",C.gold), b("VICTORY",C.gold), seg(" !",C.gold)], 60); }catch(_){}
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
    // Essaye d'abord signature Bloxd réelle: giveItem(playerId, itemName) - 2 args (demande utilisateur)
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
    // Fallback drop si inventaire plein ou API manquante - on drop au pied du joueur (ou spawn si pas de pos)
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
          const desc = `Boss reward - ${tag} • ${rarityLabel} • ${reward.effectiveDamage} dmg • ${rewardLowerText(reward)}`;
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

    try {
      const col = rewardColor(reward);
      const lower = rewardLowerText(reward);
      const rcol = reward.rarity ? reward.rarity.color : C.white;
      api.sendMessage(playerId, [ic("fa-solid fa-gift",C.gold), b(" ",C.gold), b("Reward",C.gold), seg(": ",C.gray), b(reward.name,col), seg("  • ",C.dark), seg(lower,rcol), seg(" !",C.gold)]);
    } catch (_) {}
  }

  function returnToSpawn(playerId) {
    // clear roulette HUD + Top bar (fantôme après mort) - both "" and [] forms + fight clear
    try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextTop", ""); } catch(_){}
    try { cancelRouletteFor(api, playerId); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextUpper", ""); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextLower", []); } catch (_) {}
    try { api.setClientOption(playerId, "middleTextLower", ""); } catch (_) {}
    try { if (!fight) fight = ensureFight(); } catch(_){}
    try { if (fight && typeof fight.clearTopFor === "function") try{ fight.clearTopFor(playerId); } catch(_){} } catch(_){}
    try { if (typeof teleportToSpawn === "function") teleportToSpawn(playerId); else if (getSpawnPosition) { const p = getSpawnPosition(); api.setPosition(playerId, p); } else api.setPosition(playerId, [10, 18, -128]); } catch (_) { try { api.setPosition(playerId, [10, 18, -128]); } catch (_) {} }
    // clear arrows déjà fait à l'entrée, mais au cas où
    try { clearBossArrow(playerId); } catch (_) {}
    arenaEntered.delete(String(playerId));
    // Restore Blessing/Pass after leaving boss arena (victory TP)
    try { bossRestoreShopsFor(api, playerId); } catch(_){}
    try { scheduleTimeout(()=>{ try{ bossRestoreShopsFor(api, playerId); }catch(_){} }, 2); }catch(_){}
    // dernier filet: nettoie Top après TP (schedule 1 tick pour que le client ait bien changé de dimension) - both forms
    try { scheduleTimeout(()=>{ try{ api.setClientOption(playerId, "middleTextTop", []); }catch(_){} try{ api.setClientOption(playerId, "middleTextTop", ""); }catch(_){} try{ api.setClientOption(playerId, "middleTextUpper", []); }catch(_){} try{ api.setClientOption(playerId, "middleTextUpper", ""); }catch(_){} try{ api.setClientOption(playerId, "middleTextLower", []); }catch(_){} try{ api.setClientOption(playerId, "middleTextLower", ""); }catch(_){} },1); } catch(_){}
    try { scheduleTimeout(()=>{ try{ api.setClientOption(playerId, "middleTextTop", []); }catch(_){} try{ api.setClientOption(playerId, "middleTextTop", ""); }catch(_){} },2); } catch(_){}
  }

  // ── Hooks ────────────────────────────────────────────────────────────
  function handlePlayerJoin(playerId) {
    if (nextBossTick === null) { scheduleNextBoss(currentTick); return; }
    if (bossActive) {
      try { scheduleTimeout(() => { try { sendPopupForPlayer(playerId); } catch (_) {} }, 1); } catch (_) { try { sendPopupForPlayer(playerId); } catch (_) {} }
      return;
    }
    try {
      const remaining = nextBossTick - currentTick;
      const five = BOSS_CONFIG.warnings?.fiveMinTicks ?? 6000;
      const two = BOSS_CONFIG.warnings?.twoMinTicks ?? 2400;
      if (remaining > 0 && remaining <= five) {
        const mins = Math.ceil(remaining / 1200);
        const col = mins <= 2 ? C.red : C.orange;
        try { api.sendMessage(playerId, [ic("fa-solid fa-hourglass-half",C.gold), b(" ",C.gold), b("Boss",col), seg(" in ",C.white), b(`~${mins} min`,C.gold), seg(" !",C.gold), seg("  Stay at ",C.gray), b("spawn",C.aqua), seg(" - ",C.dark), i("rewards incoming",C.gray)]); } catch(_){}
        if(canShowMiddle(playerId)){
          try { const sub = mins <= 2 ? "BOSS IN 2 MIN - Go to Platform!" : "BOSS IN 5 MIN - Get ready!"; setMid(playerId, "middleTextTop", [ic("fa-solid fa-hourglass-half",C.gold), b(" ",C.gold), b(sub,col)], 80); } catch(_){}
        }
      }
    } catch(_){}
  }
  function handlePlayerLeave(playerId) {
    const pidStr = String(playerId);
    try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextTop", ""); } catch(_){}
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextUpper", ""); } catch(_){}
    try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
    try { api.setClientOption(playerId, "middleTextLower", ""); } catch(_){}
    try { if (!fight) fight = ensureFight(); } catch(_){}
    try { if (fight && typeof fight.clearTopFor === "function") fight.clearTopFor(playerId); } catch(_){}
    if (pendingRequests.has(pidStr)) {
      const reqId = pendingRequests.get(pidStr);
      try { if (typeof api.deleteUiRequest === "function") api.deleteUiRequest(playerId, reqId); } catch (_) {}
      pendingRequests.delete(pidStr);
    }
    if (playerArrow.has(pidStr)) playerArrow.delete(pidStr);
    arenaEntered.delete(pidStr);
    try { cancelRouletteFor(api, playerId); } catch (_) {}
    try { bossRestoreShopsFor(api, playerId); } catch(_){}
  }
  function handleUiResponse(playerId, uiRequestId, response) {
    const pidStr = String(playerId);
    const expected = pendingRequests.get(pidStr);
    if (expected === undefined) return false;
    if (String(expected) !== String(uiRequestId)) return false;
    pendingRequests.delete(pidStr);
    const accepted = !!response && response !== "declined" && response !== "no" && response !== false;
    if (!accepted) { try { api.sendMessage(playerId, [ic("fa-solid fa-xmark",C.red), b(" ",C.red), seg("Staying",C.white), seg(" in ",C.gray), seg("dungeon",C.aqua), seg(" - ",C.dark), i("maybe next boss",C.gray)]); } catch (_) {} return true; }
    try { api.sendMessage(playerId, [ic("fa-solid fa-check",C.green), b(" ",C.green), b("Teleporting",C.green), seg(" to ",C.white), b("spawn",C.aqua), seg(" …",C.gray)]); } catch (_) {}
    const wasInDungeon = (() => { try { return !!isInDungeon(playerId); } catch (_) { return false; } })();
    if (wasInDungeon) {
      try { if (typeof teleportToSpawn === "function") teleportToSpawn(playerId); else if (getSpawnPosition) { const pos = getSpawnPosition(); api.setPosition(playerId, pos); } } catch (_) {}
      try { scheduleTimeout(() => { try { setBossArrow(playerId); } catch (_) {} }, 2); } catch (_) { try { setBossArrow(playerId); } catch (_) {} }
    } else { setBossArrow(playerId); try { api.sendMessage(playerId, [ic("fa-solid fa-arrow-right",C.gold), b(" ",C.gold), seg("Already at ",C.white), b("spawn",C.aqua), seg(" - follow ",C.white), b("red arrow",C.red), seg(" to ",C.white), b("Boss Platform",C.aqua), seg(" !",C.gold)]); } catch (_) {} }
    return true;
  }
  function handleBlockStand(playerId, x, y, z, blockName) {
    if (!isOnBossPlatform(blockName, x, y, z)) return false;
    const pidStr = String(playerId);
    if (arenaEntered.has(pidStr)) {
      try { const dest = BOSS_CONFIG.arena.playerSpawn || BOSS_CONFIG.arena.insidePos; api.setPosition(playerId, dest); } catch (e) { logToOwner(e, "arena teleport"); }
      return true;
    }
    if (!bossActive) { try { api.sendMessage(playerId, [ic("fa-solid fa-xmark",C.gray), b(" ",C.gray), seg("No boss",C.white), seg(" active ",C.gray), seg("right now",C.dark), seg(" - ",C.gray), i("wait for next spawn",C.gray)]); } catch (_) {} return true; }
    try { api.sendMessage(playerId, [ic("fa-solid fa-arrow-right",C.gold), b(" ",C.gold), seg("Entering",C.white), seg(" ",C.white), b("boss arena",C.red), seg(" …",C.gold), seg("  Good luck",C.gray), seg(" !",C.gold)]); } catch (_) {}
    try { clearBossArrow(playerId); } catch (_) {}
    try { const dest = BOSS_CONFIG.arena.playerSpawn || BOSS_CONFIG.arena.insidePos; api.setPosition(playerId, dest); } catch (e) { logToOwner(e, "arena teleport");  }
    arenaEntered.add(pidStr);
    // Hide Blessing/Pass shop categories during boss fight
    try { bossHideShopsFor(api, playerId); } catch(_){}
    try { scheduleTimeout(()=>{ try{ bossHideShopsFor(api, playerId); }catch(_){} }, 3); } catch(_){}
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
    // Warnings anti-quit - 5 min puis 2 min avant spawn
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
    // Reset warnings si on force le tick de test - permet de tester les warnings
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

  // ── Owner command: /spawnboss [name] - owner only ────────────────────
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
        api.sendMessage(playerId, [ic("fa-solid fa-xmark",C.red), b(" ",C.red), seg(`Boss "${requestedName}"`,C.white), seg(" not found. ",C.gray), seg("Available: ",C.gray), b(list || getEnabledBosses().map(b=>b.id).join(", "),C.aqua), seg(` | use /spawnboss 1..${enabled.length} or name`,C.dark)]);
      } catch(_) {}
      return false;
    }
    if (entry.disabled) {
      try { api.sendMessage(playerId, [{ str: `Boss ${entry.name} is disabled (WIP).`, style:{color:"#FFAA00"}}]); } catch(_) {}
      return false;
    }

    try {
      if (bossActive) {
        forcedBossId = entry.id;
        try { api.sendMessage(playerId, [ic("fa-solid fa-square",C.orange), b(" ",C.orange), seg("Next boss ",C.white), b(entry.name,(entry.color||C.red)), seg(" queued",C.white), seg(" - will spawn after current arena closes.",C.gray)]); } catch(_){}
        return true;
      }
      forcedBossId = entry.id;
      nextBossTick = currentTick + 100; // 5s (100 ticks) - natural tick will spawn
      warned5Min = true; warned2Min = true; // pas de warning pour spawn forcé 5s
      log(`[Owner] /spawnboss ${entry.id} forced - ticks in 5s (nextTick ${nextBossTick}) by ${playerId}`);
      // Feedback owner immédiat
      try { api.sendMessage(playerId, [ic("Damage",C.gold), b(" ",C.gold), b(entry.name,(entry.color||C.red)), seg(" will spawn in ",C.white), b("5s",C.gold), seg(" !",C.gold)]); } catch(_){}
      try {
        scheduleTimeout(() => {
          try {
            if (!bossActive) {
              const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
              for (const pid of ids) {
                if (!isEligibleForBossInfo(pid)) continue;
                try { api.sendMessage(pid, [ic("Damage",C.gold), b(" ",C.gold), b(entry.name,(entry.color||C.red)), seg(" incoming",C.white), seg(" !",C.gold), seg("  → ",C.gray), b("Boss Platform",C.aqua)]); } catch(_){}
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
