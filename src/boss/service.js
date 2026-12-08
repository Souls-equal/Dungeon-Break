/**
 * Boss — base multi-joueur (sans combat).
 *
 * Responsabilités :
 *  - timer aléatoire 10–30 min après le premier join dans un lobby non vide
 *  - annonce + popup conditionnelle (donjon vs spawn)
 *  - réponse popup (addUiRequestPopup / onUiRequestResponded)
 *  - flèche vers plateforme [10,18,-128] Bowling Alley Floor
 *  - entrée dans l'arène (placeholder, on y reviendra pour le vrai combat)
 *
 * Le service est pur côté état : il ne touche pas à worldCode, il expose
 * des hooks que worldCode appelle dans tick/join/leave/stand/responded.
 */

import { BOSS_CONFIG, isOnBossPlatform } from "./config.js";
import { setTimeout as scheduleTimeout } from "../utils/scheduler.js";

export function createBossService({ api, isInDungeon, teleportToSpawn, getSpawnPosition }) {
  // --- état global (un seul lobby / monde Bloxd)
  let nextBossTick = null; // tick absolu où le prochain boss doit spawner
  let bossActive = false;
  let bossSpawnTick = null;
  let bossType = null; // pour l'instant: string aléatoire, plus tard: vrai mob
  let arenaCloseTick = null;

  // par joueur
  const pendingRequests = new Map(); // playerId string -> uiRequestId
  const playerArrow = new Set(); // playerIds qui ont la flèche active

  // tick global (incrémenté à chaque tick() appel)
  let currentTick = 0;

  // Pour tests / observabilité
  const log = (...args) => {
    try { api.log(`[Boss] ${args.join(" ")}`); } catch (_) {}
  };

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
    // log discret (pas de spam joueur)
    log(`next boss in ${Math.round(delay / 20 / 60)} min (tick ${nextBossTick})`);
  }

  function ensureScheduled() {
    if (nextBossTick === null) {
      scheduleNextBoss(currentTick);
    }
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
    try {
      if (typeof api.setDirectionArrow === "function") {
        api.setDirectionArrow(playerId, arrowId, target, [{ str: title, style: { color } }], true, { color });
      }
    } catch (_) {}
    try {
      if (typeof api.setClientOption === "function") {
        api.setClientOption(playerId, "groundArrowPath", { colour: "red", target });
      }
    } catch (_) {}
    playerArrow.add(String(playerId));
  }

  function clearBossArrow(playerId) {
    const arrowId = BOSS_CONFIG.arrow.id;
    try {
      if (typeof api.clearDirectionArrow === "function") {
        try { api.clearDirectionArrow(playerId, arrowId); } catch (_) {}
        try { api.clearDirectionArrow(playerId, "boss-platform"); } catch (_) {}
      }
    } catch (_) {}
    try {
      if (typeof api.setClientOption === "function") {
        api.setClientOption(playerId, "groundArrowPath", null);
      }
    } catch (_) {}
    playerArrow.delete(String(playerId));
  }

  function sendPopupForPlayer(playerId) {
    const pidStr = String(playerId);
    const inDungeon = (() => { try { return !!isInDungeon(playerId); } catch (_) { return false; } })();
    const text = inDungeon ? BOSS_CONFIG.messages.dungeonPopup : BOSS_CONFIG.messages.spawnPopup;

    // Joueurs au spawn : pas de TP, juste message + flèche (spec: "message différent, et ils ne sont pas tp")
    if (!inDungeon) {
      try { api.sendMessage(playerId, [{ str: text, style: { color: BOSS_CONFIG.arrow.color } }]); } catch (_) {}
      // Pas de popup bloquante pour eux ? La spec dit "Les joueurs qui sont déjà au spawn ont un message différent, et ils ne sont pas tp"
      // On leur met quand même la flèche mais pas de popup bloquante (évite de bloquer le lobby).
      // Option : on leur envoie aussi une popup non-TP pour cohérence — on choisit message simple + flèche
      // pour respecter "ils ne sont pas tp".
      setBossArrow(playerId);
      return null;
    }

    // Joueurs en donjon : popup bloquante avec choix TP
    try {
      if (typeof api.addUiRequestPopup !== "function") {
        // Fallback si API manquante en test — simule accept auto
        api.sendMessage(playerId, [{ str: text, style: { color: "#FF3B30" } }]);
        return null;
      }
      const reqId = api.addUiRequestPopup(playerId, text);
      if (reqId === null || reqId === undefined) {
        // rate limited — on log et on réessaye au prochain tick via fallback message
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

  function spawnBoss() {
    bossActive = true;
    bossSpawnTick = currentTick;
    bossType = pickRandomBossType();
    arenaCloseTick = currentTick + BOSS_CONFIG.arenaOpenTicks;
    log(`boss spawned: ${bossType} at tick ${currentTick}, closes at ${arenaCloseTick}`);
    broadcastAnnouncement();

    // Popup / message pour tous les joueurs présents
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try { sendPopupForPlayer(pid); } catch (_) {}
      }
    } catch (_) {}

    // Pour les joueurs qui rejoindront pendant la fenêtre d'ouverture, on leur enverra aussi
    // le message à leur onPlayerJoin (voir handlePlayerJoinDuringBoss).
  }

  function closeBossArena(reason = "timeout") {
    log(`boss closed (${reason}) type=${bossType} had ${playerArrow.size} arrows`);
    bossActive = false;
    // clear flèches
    for (const pid of [...playerArrow]) {
      try { clearBossArrow(pid); } catch (_) {}
    }
    // clear pending popups
    for (const [pid, reqId] of [...pendingRequests.entries()]) {
      try { if (typeof api.deleteUiRequest === "function") api.deleteUiRequest(pid, reqId); } catch (_) {}
      pendingRequests.delete(pid);
    }
    try {
      const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
      for (const pid of ids) {
        try { api.sendMessage(pid, [{ str: BOSS_CONFIG.messages.bossEnded, style: { color: "#aaaaaa" } }]); } catch (_) {}
      }
    } catch (_) {}
    // cooldown puis reschedule
    nextBossTick = currentTick + BOSS_CONFIG.cooldownAfterCloseTicks + randomDelayTicks();
    bossSpawnTick = null;
    bossType = null;
    arenaCloseTick = null;
  }

  // --- Hooks appelés par worldCode ---

  function handlePlayerJoin(playerId) {
    // Si c'est le tout premier joueur (ou que le timer n'a jamais été posé), on démarre le timer
    if (nextBossTick === null) {
      scheduleNextBoss(currentTick);
      return;
    }
    // Si un boss est actif, on prévient le nouveau joueur (message différent selon où il est)
    if (bossActive) {
      // petit délai pour laisser le spawnMode / position se stabiliser
      try {
        scheduleTimeout(() => {
          try { sendPopupForPlayer(playerId); } catch (_) {}
        }, 1);
      } catch (_) {
        try { sendPopupForPlayer(playerId); } catch (_) {}
      }
    }
  }

  function handlePlayerLeave(playerId) {
    const pidStr = String(playerId);
    if (pendingRequests.has(pidStr)) {
      const reqId = pendingRequests.get(pidStr);
      try { if (typeof api.deleteUiRequest === "function") api.deleteUiRequest(playerId, reqId); } catch (_) {}
      pendingRequests.delete(pidStr);
    }
    if (playerArrow.has(pidStr)) {
      playerArrow.delete(pidStr);
    }
    // Si plus personne, on NE reset pas le timer — il continue (comme un lobby qui se vide)
    // Si on veut que le timer se fige quand 0 joueurs, décommenter :
    // try { if (api.getPlayerIds && api.getPlayerIds().length === 0) nextBossTick = null; } catch(_) {}
  }

  function handleUiResponse(playerId, uiRequestId, response) {
    const pidStr = String(playerId);
    const expected = pendingRequests.get(pidStr);
    if (expected === undefined) return false;
    if (String(expected) !== String(uiRequestId)) return false;

    pendingRequests.delete(pidStr);

    // response est truthy si Accept, falsy si Decline (selon doc Bloxd: boolean ou string)
    const accepted = !!response && response !== "declined" && response !== "no" && response !== false;

    if (!accepted) {
      try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.teleportDeclined, style: { color: "#aaaaaa" } }]); } catch (_) {}
      return true;
    }

    // Accepté
    try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.teleportAccept, style: { color: "#55ff55" } }]); } catch (_) {}

    // TP au spawn si en donjon (spec: "les joueurs dans un donjon ont une pop up qui leur demande si ils veulent être tp au spawn")
    const wasInDungeon = (() => { try { return !!isInDungeon(playerId); } catch (_) { return false; } })();
    if (wasInDungeon) {
      try {
        if (typeof teleportToSpawn === "function") {
          teleportToSpawn(playerId);
        } else if (getSpawnPosition) {
          const pos = getSpawnPosition();
          api.setPosition(playerId, pos);
        }
      } catch (_) {}
      // Après TP, on met la flèche (le joueur est maintenant au spawn)
      // petit délai pour laisser le TP s'appliquer
      try {
        scheduleTimeout(() => {
          try { setBossArrow(playerId); } catch (_) {}
        }, 2);
      } catch (_) {
        try { setBossArrow(playerId); } catch (_) {}
      }
    } else {
      // Déjà au spawn — juste flèche (spec)
      setBossArrow(playerId);
      try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.alreadyAtSpawn, style: { color: "#55ff55" } }]); } catch (_) {}
    }

    return true;
  }

  function handleBlockStand(playerId, x, y, z, blockName) {
    // Si pas de boss actif, rien à faire (mais on laisse worldCode gérer lobby/donjon normal)
    if (!isOnBossPlatform(blockName, x, y, z)) return false;

    if (!bossActive) {
      try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.noBossActive, style: { color: "#aaaaaa" } }]); } catch (_) {}
      return true; // on a consommé le stand (c'est bien la plateforme boss)
    }

    // Boss actif + joueur sur plateforme -> entrée arène (placeholder)
    try { api.sendMessage(playerId, [{ str: BOSS_CONFIG.messages.enteringArena, style: { color: BOSS_CONFIG.arrow.color, fontWeight: "bold" } }]); } catch (_) {}

    // Flèche clean (on est arrivé)
    try { clearBossArrow(playerId); } catch (_) {}

    // TP placeholder vers arène
    try {
      const dest = BOSS_CONFIG.arena.insidePos;
      api.setPosition(playerId, dest);
      // On laisse le joueur en survivalAdventure (comme donjon) — pas de gamemode change pour V1
    } catch (e) {
      try { api.log(`[Boss] arena teleport failed: ${e && e.message ? e.message : e}`); } catch (_) {}
    }

    return true;
  }

  function tick() {
    currentTick += 1;

    ensureScheduled();

    if (!bossActive && nextBossTick !== null && currentTick >= nextBossTick) {
      spawnBoss();
    }

    if (bossActive && arenaCloseTick !== null && currentTick >= arenaCloseTick) {
      closeBossArena("arena timeout");
    }

    // Ré-assert flèches tant que boss actif (sinon quest/tuto les écrasent)
    if (bossActive && currentTick % 40 === 0) {
      for (const pidStr of [...playerArrow]) {
        try { setBossArrow(pidStr); } catch (_) {}
      }
    }
  }

  function getState() {
    return {
      currentTick,
      nextBossTick,
      bossActive,
      bossSpawnTick,
      bossType,
      arenaCloseTick,
      pendingRequests: Object.fromEntries(pendingRequests.entries()),
      arrows: [...playerArrow],
    };
  }

  // Pour tests : forcer un spawn / reset
  function forceSpawnForTest(type = "generic") {
    bossActive = true;
    bossSpawnTick = currentTick;
    bossType = type;
    arenaCloseTick = currentTick + BOSS_CONFIG.arenaOpenTicks;
    return getState();
  }
  function resetForTest() {
    nextBossTick = null;
    bossActive = false;
    bossSpawnTick = null;
    bossType = null;
    arenaCloseTick = null;
    currentTick = 0;
    pendingRequests.clear();
    playerArrow.clear();
  }
  function setTickForTest(t) { currentTick = t; }
  function setNextBossTickForTest(t) { nextBossTick = t; }

  return {
    // lifecycle
    tick,
    handlePlayerJoin,
    handlePlayerLeave,
    handleUiResponse,
    handleBlockStand,
    // actions
    setBossArrow,
    clearBossArrow,
    sendPopupForPlayer,
    spawnBoss,
    closeBossArena,
    scheduleNextBoss,
    // state
    getState,
    isBossActive: () => bossActive,
    getBossType: () => bossType,
    // test helpers
    forceSpawnForTest,
    resetForTest,
    setTickForTest,
    setNextBossTickForTest,
  };
}
