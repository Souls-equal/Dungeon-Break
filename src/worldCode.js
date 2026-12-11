/*
 * Dungeon Break — lobby, pads and dungeon entry.
 *
 * The world code is deliberately thin. It owns three things and nothing else:
 *
 *   - the lobby countdown, which is unchanged from the previous version because
 *     it worked: step on a pad, wait ten seconds, step off to cancel;
 *   - the pads, both in the lobby and inside a dungeon, which all go through the
 *     same block-to-difficulty table;
 *   - the **Utilities** shop category, which holds the only way back to spawn now
 *     that the game's own spawn is off, and which ends the dungeon as it teleports;
 *   - the `/dbg` commands, which are how a bug gets reported with numbers.
 *
 * Everything about rooms lives in `src/dungeon/`: one chunk copied per tick, no
 * generated geometry, no block-by-block construction. Player-facing messages are
 * in English, like the rest of the game.
 */

import {
  setInterval as scheduleInterval,
  setTimeout as scheduleTimeout,
  step as stepScheduler,
} from "./utils/scheduler.js";
import { track } from "./utils/analytics.js";
import { DIFFICULTIES, DUNGEON_CONFIG, difficultyForPadBlock, priceForDifficulty, formatGold, UNLOCK_CURRENCY, UNLOCK_DB_KEY, DUNGEON_PRICES, mobAuraFor } from "./dungeon/config.js";
import { LOBBY_POSITION, createDungeonService } from "./dungeon/service.js";
import { isChestBlock } from "./dungeon/loot.js";
import { AURA_PER_LEVEL, MAX_AURA_LEVEL, categoryOf, rerollGoldCost, REROLL_BASE_GOLD, REROLL_GOLD_PER_BLESSING } from "./blessing/config.js";
import { createBlessingService } from "./blessing/service.js";
import * as effects from "./blessing/effects.js";
import {
  announcementOf,
  cardFor,
  choiceTile,
  offerLine,
  oddsOfTable,
  rollMessage,
} from "./blessing/presentation.js";
import { CRATE_KEYS, AIR_CHANCE, LOOT_TABLE } from "./crate/config.js";
import {
  getWeightedRandomItem as crateGetWeightedRandomItem,
  hasKey as crateHasKey,
  consumeKey as crateConsumeKey,
  generateChest as crateGenerateChest,
  isChestOwnedByOther as crateIsOwnedByOther,
  tickCrateLocks as crateTick,
  tickChestClearQueue as crateTickClear,
  clearChestInventory as crateClearChest,
  clearChestInventoryChunked as crateClearChunked,
} from "./crate/service.js";
import { RANKS, NONE_RANK_ID, getRank } from "./ranks/config.js";
import { createRanksService, NONE_ID } from "./ranks/service.js";
import { DIFFICULTY_COLOR, CRATE_COLOR, PRESETS } from "./particles/config.js";
import { spawn as spawnParticles } from "./particles/service.js";
import { CRAFTS, ARMOR_SETS, WEAPON_SETS, SHARD_TO_MATERIAL } from "./crafting/config.js";
import { rollMobLoot } from "./dungeon/mobLoot.js";
import { registerCraftingRecipes } from "./crafting/service.js";
import { applyItemStats } from "./crafting/itemStats.js";
import { tickCombatFx, onWeaponHit, onArmorHit, tickArmorShimmer, forgetPlayer as forgetCombatFx } from "./combatFx/service.js";
import { refreshWeaponStats, tickWeapons, onMobKilled, forgetPlayer as forgetWeaponAbility, markEntityDeleted, onThrowableUsed, onCollision as onWeaponCollision, onCrouchChange as onNovaCrouchChange, tryNovaLaser, isNovaCrouching, tryNovaCrescent } from "./weapons/service.js";
import { parseWeaponInfo } from "./combatFx/service.js";
import { initQuestSystem, onQuestPlayerJoin, onQuestTick, onQuestMobKilled, onQuestCrateOpened, onQuestDamageDealt, onQuestDamageTaken, onQuestDungeonEntered, onQuestRoomDiscovered, onQuestMobDespawned, onQuestEntityDeleted, onQuestPlayerLeave, onQuestInteract, onQuestClickNear, needsQuestArrow } from "./quest/service.js";
import { QUEST_NPC_POS } from "./quest/config.js";
import { onDamaged as onArmorDamaged, onDealingDamage as onArmorDealingDamage, onMobKilled as onArmorMobKilled, tick as tickArmors, forgetPlayer as forgetArmorAbility, getTemporaryDefense as armorTempDefense, refreshArmorDescriptions, getArmorLevel as getArmorLevelForHeat } from "./armor/service.js";
import { shouldRunTutorial, onTutorialJoin, onTutorialCrateOpened, onTutorialDungeonEntered, tickTutorialHighlight } from "./tutorial/service.js";
import { refreshPassShop, initPassForPlayer, onPassBought, forgetPass } from "./pass/service.js";
import { ROOM_EVENTS, tickRoomEvents } from "./dungeon/events.js";
import { BOSS_CONFIG, isOnBossPlatform } from "./boss/config.js";
import { createBossService } from "./boss/service.js";
const OWNER_NAME = "K4miNoK4mi";
function getOwnerId() {
  if (typeof api.getPlayerId === "function") {
    const id = api.getPlayerId(OWNER_NAME);
    if (id) return id;
  }
  if (typeof api.getPlayerIds === "function") {
    const ids = api.getPlayerIds();
    for (const id of ids) {
      if (String(id) === OWNER_NAME) return id;
      if (typeof api.getEntityName === "function") {
        try { const n = api.getEntityName(id); if (n === OWNER_NAME) return id; } catch(_) {}
      }
    }
  }
  return null;
}
function reportErrorToOwner(e) {
  const ownerId = getOwnerId();
  if (!ownerId) return;
  const msg = e && e.message ? e.message : String(e);
  api.sendMessage(ownerId, `[Error] ${msg}`);
}

// expose presets for service helpers (avoid circular)
globalThis.__PARTICLE_PRESETS = { PRESETS };

function safeSendMessage(playerId, message) {
  // Central helper so silent try/catch can be removed — errors surface via throw
  return api.sendMessage(playerId, message);
}

// Discord header & periodic save - inline str/icon, no helpers (used once)
let $t = 0;
function applyDiscordHeader(playerId){ try{ api.setClientOptions(playerId, { ambientLightColourOverride: "#083783", canRecordReplays: true, droppedItemScale: 1.6, headerChips: [ { content: [{ str: "Discord:", style: { color: "#5865F2", fontWeight: "bold" } }, { str: " discord.gg/7WGjmPHZrS ", style: { color: "#CBD5E1" } }, { icon: "fa-solid fa-brands fa-discord", style: { color: "#7DD3FC" } }, { str: " Join Now!", style: { color: "#FFD700", fontWeight: "bold" } }], showBackground: true } ], hideCoordinates: false, lightingOverride: true }); }catch(_){} }
let doPeriodicSave = () => { $t++; if($t % 2 == 0){ const msgs = [{ icon: "fa-solid fa-brands fa-discord", style: { color: "#7DD3FC" } }, { str: " Found a bug or a glitch? Tell us on the Discord: ", style: { color: "#FFD700" } }, { str: "discord.gg/7WGjmPHZrS", style: { color: "#7DD3FC", fontWeight: "bold" } }, { str: ".", style: { color: "#FFD700" } }]; try{ api.broadcastMessage(msgs); }catch(_){ try{ const ids = typeof api.getPlayerIds==="function"?api.getPlayerIds():[]; for(const pid of ids) try{ api.sendMessage(pid, msgs); }catch(_){} }catch(_){} } } };

const LOBBY_CONFIG = {
  countdownSeconds: 8,
  ticksPerSecond: 20,
  // Bloxd starts the new block callback before stopping the old one, so a player
  // crossing two pads of the same colour would otherwise restart the countdown.
  padSwitchGraceTicks: 2,
};

// Lobby limits: 10 via Quick Play, 16 via friend join
function applyLobbyLimits(){ try{ if(typeof api.setMaxPlayers==="function") api.setMaxPlayers(10,16); }catch{} }
try{ applyLobbyLimits(); }catch{}

// Gold unlock for dungeons (cstm_smp_gold via Market Place plugin)
function getGoldAmount(playerId) {
  if (typeof api.getCurrencyAmount === "function") {
    const v = api.getCurrencyAmount(playerId, UNLOCK_CURRENCY);
    if (v === null || v === undefined) return 0;
    return Number(v) || 0;
  }
  return null; // no currency system -> treat as free (for tests)
}
function spendGold(playerId, amount) {
  if (amount <= 0) return true;
  if (typeof api.giveCurrencyAmount === "function") {
    api.giveCurrencyAmount(playerId, UNLOCK_CURRENCY, -amount);
    return true;
  }
  if (typeof api.setCurrencyAmount === "function") {
    const current = getGoldAmount(playerId);
    if (current !== null) {
      api.setCurrencyAmount(playerId, UNLOCK_CURRENCY, Math.max(0, current - amount));
      return true;
    }
  }
  return false;
}
function loadUnlocks(playerId) {
  const raw = api.getPlayerDbValue(playerId, UNLOCK_DB_KEY);
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  if (typeof raw === "string") {
    const j = JSON.parse(raw); return j && typeof j === "object" ? j : {};
  }
  return {};
}
function saveUnlocks(playerId, data) {
  const str = JSON.stringify(data);
  api.setPlayerDbValue(playerId, UNLOCK_DB_KEY, str);
}
function isUnlocked(playerId, difficulty) {
  const d = difficulty && difficulty.id ? difficulty : null;
  if (!d) return false;
  const price = priceForDifficulty(d);
  if (price <= 0) return true;
  const unlocks = loadUnlocks(playerId);
  if (unlocks[d.id]) return true;
  return false;
}
const MSG_COLORS = { gold:"#ffd700", green:"#55ff55", red:"#ff5555", gray:"#aaaaaa", white:"#ffffff", aqua:"#55ffff" };
function cStr(text, color) { return { str: text, style:{color} }; }

function giveGold(playerId, amount) {
  if (!amount || amount <= 0) return true;
  try {
    if (typeof api.giveCurrencyAmount === "function") {
      api.giveCurrencyAmount(playerId, UNLOCK_CURRENCY, amount);
      return true;
    }
    if (typeof api.setCurrencyAmount === "function" && typeof api.getCurrencyAmount === "function") {
      const cur = Number(api.getCurrencyAmount(playerId, UNLOCK_CURRENCY) || 0);
      api.setCurrencyAmount(playerId, UNLOCK_CURRENCY, cur + amount);
      return true;
    }
  } catch(e){ reportErrorToOwner(e); }
  return false;
}
function ensureUnlockedOrPay(playerId, difficulty) {
  const d = typeof difficulty === "object" && difficulty.id ? difficulty : null;
  if (!d) return false;
  const price = priceForDifficulty(d);
  if (price <= 0) return true;
  const unlocks = loadUnlocks(playerId);
  if (unlocks[d.id]) return true;
  const gold = getGoldAmount(playerId);
  if (gold === null) return true; // no currency system, allow (tests)
  if (Number.isFinite(gold) && gold >= price) {
    if (spendGold(playerId, price)) {
      unlocks[d.id] = true;
      saveUnlocks(playerId, unlocks);
      api.sendMessage(playerId, [cStr("Unlocked ", MSG_COLORS.green), cStr(d.label, DIFFICULTY_COLOR[d.id]||MSG_COLORS.gold)])
      return true;
    }
    // if spend failed but had enough, still allow and mark unlocked
    unlocks[d.id] = true;
    saveUnlocks(playerId, unlocks);
    return true;
  }
  api.sendMessage(playerId, [cStr("Need ", MSG_COLORS.red), cStr(formatGold(price), MSG_COLORS.gold), cStr(` for ${d.label}`, MSG_COLORS.red)]);
  return false;
}

// Spawn handling: always survivalAdventure — no mobs/PvP at spawn, gamemode only when needed
const SPAWN_GAMEMODE = "survivaladventure";
const DUNGEON_GAMEMODE = "survivaladventure";
function ensureSurvivalGamemode(playerId){
  const desired = DUNGEON_GAMEMODE;
  try{
    if (typeof api.getPlayerGamemode === "function"){
      const cur = api.getPlayerGamemode(playerId);
      if (cur != null){
        const norm = String(cur).toLowerCase();
        if (norm === desired || norm === "survivaladventure" || norm.includes("survival") || cur === 0 || cur === "0") return;
      }
    }
    if (typeof api.setPlayerGamemode === "function") api.setPlayerGamemode(playerId, desired);
  }catch(e){ reportErrorToOwner(e); }
}
const SPAWN_CENTER = LOBBY_POSITION;
const SPAWN_RADIUS = 80;
const spawnMode = new Map(); // playerId -> boolean true=spawn
function isAtSpawn(playerId){ return spawnMode.get(String(playerId)) === true; }

function isInSpawnPosition(playerId) {
  const pos = api.getPosition(playerId);
  if (!pos || !Array.isArray(pos) || pos.length < 3) return false;
  const dx = pos[0] - SPAWN_CENTER[0];
  const dy = pos[1] - SPAWN_CENTER[1];
  const dz = pos[2] - SPAWN_CENTER[2];
  return Math.sqrt(dx*dx+dy*dy+dz*dz) <= SPAWN_RADIUS;
}
function isPlayerInBossArenaByPos(playerId) {
  try {
    const pos = api.getPosition(playerId);
    if (!pos || !Array.isArray(pos) || pos.length < 3) return false;
    const c = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.insidePos;
    const r = BOSS_CONFIG.arena.radius ?? 50;
    const dx = pos[0] - c[0], dy = pos[1] - c[1], dz = pos[2] - c[2];
    return dx*dx + dy*dy + dz*dz <= r*r + 25;
  } catch(_){ return false; }
}
function isInBossArena(playerId) {
  try { if (isPlayerInBossArenaByPos(playerId)) return true; } catch(_){}
  try { if (bossService && typeof bossService.isPlayerInBossArena === "function" && bossService.isPlayerInBossArena(playerId)) return true; } catch(_){}
  return false;
}
function shouldBeInSpawn(playerId) {
  // Boss arena = dungeon-like (vitesse/dégâts), pas spawn
  try { if (isPlayerInBossArenaByPos(playerId)) return false; } catch(_){}
  try { if (bossService && typeof bossService.isPlayerInBossArena === "function" && bossService.isPlayerInBossArena(playerId)) return false; } catch(_){}
  if (!service().inDungeon(playerId)) return true;
  return isInSpawnPosition(playerId);
}
function syncPlayerSpawnState(playerId) {
  const wasInBossArena = isInBossArena(playerId);
  const shouldSpawn = shouldBeInSpawn(playerId);
  const wasSpawn = spawnMode.get(String(playerId));
  const willBeInBossArena = (() => {
    // Après le changement, on sera en arène si on y est déjà (le TP a déjà eu lieu)
    // ou si shouldSpawn false et on est en position boss (anticipation 1 tick)
    try { if (isPlayerInBossArenaByPos(playerId)) return true; } catch(_){}
    try { if (bossService && bossService.isPlayerInBossArena && bossService.isPlayerInBossArena(playerId)) return true; } catch(_){}
    return false;
  })();
  const bossArenaChanged = wasInBossArena !== willBeInBossArena;
  if (wasSpawn === shouldSpawn && !bossArenaChanged) return;
  spawnMode.set(String(playerId), shouldSpawn);
  try { applyMusic(playerId); } catch (_) {}
  if (shouldSpawn) {
    applyBlessingOptions(playerId, baseClientOptions());
    const k = accountKeyOf(playerId);
    for (const e of effects.runEffects(blessings().runOf(k))) api.removeEffect(playerId, e.effectName);
    for (const ent of blessings().timedOf(k)) {
      const ef = effects.timedEffectOf(ent.blessing);
      if (ef) api.removeEffect(playerId, ef.effectName);
    }
  } else {
    // gamemode stays survivalAdventure — dungeon re-enables run blessings
    applyBlessingOptions(playerId, baseClientOptions());
    const k = accountKeyOf(playerId);
    for (const ef of effects.runEffects(blessings().runOf(k))) applyRunEffect(playerId, ef);
    for (const ent of blessings().timedOf(k)) {
      const ef = effects.timedEffectOf(ent.blessing);
      if (!ef) continue;
      const remainingTicks = ent.endsAtTick - tickNow();
      if (remainingTicks <= 0) continue;
      const remainingMs = remainingTicks * 50;
      const shouldTrack = !hadEffectBefore(playerId, ef.effectName);
      api.applyEffect(playerId, ef.effectName, remainingMs, { inbuiltLevel: ef.level });
      if (shouldTrack) rememberSessionEffect(playerId, ef.effectName);
    }
  }
  // Refresh blessing shop visibility (spawn vs donjon vs boss arena)
  try { refreshBlessingTiles(playerId); } catch(_){}
}
function tickSpawnCheck() {
  for (const pid of [...spawnMode.keys()]) syncPlayerSpawnState(pid);
}

// Lobby quest arrow — yellow arrow to Quest NPC when no quest or quest finished, only at spawn, never overrides tutorial
function refreshLobbyQuestArrow(playerId) {
  try {
    // En arène boss: ne pas laisser voir groundArrowPath / directionArrow quête
    try {
      if (isPlayerInBossArenaByPos(playerId)) {
        try { if (typeof api.setClientOption === "function") api.setClientOption(playerId, "groundArrowPath", null); } catch(_){}
        try { if (typeof api.clearDirectionArrow === "function") api.clearDirectionArrow(playerId, "quest-npc"); } catch(_){}
        return;
      }
      if (bossService && typeof bossService.isPlayerInBossArena === "function" && bossService.isPlayerInBossArena(playerId)) {
        try { if (typeof api.setClientOption === "function") api.setClientOption(playerId, "groundArrowPath", null); } catch(_){}
        try { if (typeof api.clearDirectionArrow === "function") api.clearDirectionArrow(playerId, "quest-npc"); } catch(_){}
        return;
      }
    } catch(_){}
    if (!isAtSpawn(playerId)) {
      // left spawn (entered dungeon) → clear quest arrow
      try { if (typeof api.setClientOption === "function") api.setClientOption(playerId, "groundArrowPath", null); } catch(_){}
      try { if (typeof api.clearDirectionArrow === "function") api.clearDirectionArrow(playerId, "quest-npc"); } catch(_){}
      return;
    }
    // Tutorial has priority — it already manages groundArrowPath (red/green)
    try { if (shouldRunTutorial(api, playerId)) return; } catch(_){}
    let need = false;
    try { need = needsQuestArrow(api, playerId); } catch(_){}
    if (need) {
      // yellow arrow to Quest NPC — stays until quest taken or claimed and new quest not needed
      try {
        if (typeof api.setClientOption === "function") {
          api.setClientOption(playerId, "groundArrowPath", { colour: "yellow", target: QUEST_NPC_POS });
        }
      } catch(_){}
      // also set direction arrow for clients that support it (more visible)
      try {
        if (typeof api.setDirectionArrow === "function") {
          api.setDirectionArrow(playerId, "quest-npc", QUEST_NPC_POS, [{ str: "Quest NPC", style:{color:"#ffff55"}}], true, { color: "#ffff00" });
        }
      } catch(_){}
    } else {
      // quest active and not completed → clear quest arrow only if it was ours
      try {
        if (typeof api.setClientOption === "function") {
          api.setClientOption(playerId, "groundArrowPath", null);
        }
      } catch(_){}
      try { if (typeof api.clearDirectionArrow === "function") api.clearDirectionArrow(playerId, "quest-npc"); } catch(_){}
    }
  } catch(_){}
}
function tickLobbyQuestArrows() {
  try {
    const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
    for (const pid of ids) {
      try { refreshLobbyQuestArrow(pid); } catch(_){}
    }
  } catch(_){}
}
function clearLobbyQuestArrow(playerId) {
  try { if (typeof api.setClientOption === "function") api.setClientOption(playerId, "groundArrowPath", null); } catch(_){}
  try { if (typeof api.clearDirectionArrow === "function") api.clearDirectionArrow(playerId, "quest-npc"); } catch(_){}
}

// One service for the whole world: two players in the same level see the same
// rooms, because there is one level, not one per player.
let dungeonService = null;

function service() {
  if (!dungeonService) {
    dungeonService = createDungeonService({
      api,
      log: (message) => {
        try {
          api.log(`[Dungeon] ${message}`);
        } catch (_) {
          // A logging failure must never break a build.
        }
      },
      onRoomDiscovered: (playerId, chunkX, chunkZ, difficulty, roomData) => {
        try { onQuestRoomDiscovered(api, playerId); } catch(e) { reportErrorToOwner(e); }

        try {
          const newly = ranks().recordRoom(playerId);
          if (newly && newly.length) handleRankUnlocks(playerId, newly);
        } catch(e) { reportErrorToOwner(e); }
        // Exemple d'event : roomData.eventId === "lavaTrap" vient du coin [0,0,0] de la salle
        // (posé soit dans templates.js, soit directement sur le chunk template via setBlockData).
        // On n'affiche des particules QUE pour les salles qui le demandent — plus de particule générique trompeuse.
        try {
          if (roomData && roomData.eventId) {
            const cfg = ROOM_EVENTS[roomData.eventId];
            if (cfg) {
              const cx = chunkX * 32 + 16, cz = chunkZ * 32 + 16;
              let y = 0; try { const p = api.getPosition(playerId); if(p) y = p[1]; } catch(_){}
              const col = cfg.particleColor || DIFFICULTY_COLOR[difficulty.id] || "#FF4400";
              // burst d'entrée : anneau au centre, bien visible même avec murs bas
              if (cfg.eventId === "lavaTrap" || cfg.label.includes("Lava")) {
                // réutilise un preset existant (magma) pour l'exemple — remplace par ton preset si tu veux
                spawnParticles(api, [cx, y+0.5, cz], PRESETS.magmaBurn(), { radius: 1.0, height: 1.0 });
              } else {
                spawnParticles(api, [cx, y+0.5, cz], PRESETS.roomClear(col), { radius: 1.0, height: 1.0 });
              }
              if (cfg.message) api.sendMessage(playerId, [{str: cfg.message, style:{color: cfg.messageColor || "#ff5500"}}]);
            }
          }
        } catch(e) { reportErrorToOwner(e); }
      },
    });
  }
  return dungeonService;
}

// -------------------------------------------------------------- boss --
let bossService = null;
function boss() {
  if (!bossService) {
    bossService = createBossService({
      api,
      isInDungeon: (pid) => { try { return service().inDungeon(pid); } catch(_) { return false; } },
      teleportToSpawn: (pid) => {
        try { service().teleportToSpawn(pid); } catch(_) { try { api.setPosition(pid, LOBBY_POSITION); } catch(_){} }
        try { spawnMode.set(String(pid), true); } catch(_){}
        try { ensureSurvivalGamemode(pid); } catch(_){}
        try { applyBlessingOptions(pid, baseClientOptions()); } catch(_){}
        try { applyMusic(pid); } catch(_){}
      },
      getSpawnPosition: () => LOBBY_POSITION,
    });
  }
  return bossService;
}

// -------------------------------------------------------------- music --

const MUSIC_DUNGEON = "Wild Infernos";
const MUSIC_LOBBY = "ramblinglibrarian-I-Have-Often-T";

function applyMusic(playerId) {
  try {
    let inDungeonLike = false;
    try { if (service().inDungeon(playerId)) inDungeonLike = true; } catch(_){}
    try { if (!inDungeonLike && isPlayerInBossArenaByPos(playerId)) inDungeonLike = true; } catch(_){}
    try { if (!inDungeonLike && bossService && typeof bossService.isPlayerInBossArena === "function" && bossService.isPlayerInBossArena(playerId)) inDungeonLike = true; } catch(_){}
    const desired = inDungeonLike ? MUSIC_DUNGEON : MUSIC_LOBBY;
    let current = null;
    try { if (typeof api.getClientOption === "function") current = api.getClientOption(playerId, "music"); } catch (_) {}
    if (current !== desired) api.setClientOption(playerId, "music", desired);
  } catch (e) { reportErrorToOwner(e); }
}

function tickMusic() {
  try {
    const ids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
    for (const pid of ids) applyMusic(pid);
  } catch (e) { reportErrorToOwner(e); }
}

// -------------------------------------------------------------- the lobby --
// Multi-joueurs : groupe par difficulté — tous ceux sur la même plaque partent ensemble

const lobbyCountdowns = {}; // kept for backwards compat: playerId -> group countdown ref (tests read clientOptions, not this)
const lobbyGroups = {}; // difficultyId -> Set(playerId string)
const lobbyGroupTimers = {}; // difficultyId -> group countdown
const playerPadState = {}; // playerId string -> { difficulty, pads: Set(padKey), count }

function padKey(x, y, z) {
  return `${x},${y},${z}`;
}

function getPlayerName(pid) {
  try { const n = api.getEntityName ? api.getEntityName(pid) : null; if (n) return String(n); } catch(_){ }
  return String(pid);
}

function showCountdown(playerId, difficulty, secondsLeft) {
  api.setClientOption(playerId, "middleTextUpper", [
    { str: { translationKey: "greenvilleGame:spleefGameStartCounter", params: { seconds: `${secondsLeft}s` } }, style: { color: "#ffd700" } },
  ]);
}

function showLobbyParty(difficulty) {
  const members = lobbyGroups[difficulty.id];
  if (!members || members.size < 2) {
    // Solo = pas de lower (demande utilisateur)
    if (members) for (const pid of [...members]) clearLobbyPartyFor(pid);
    return;
  }
  const names = [...members].map(pid => getPlayerName(pid));
  const col = DIFFICULTY_COLOR[difficulty.id] || "#FFD700";
  const lower = [
    { str: "Party: ", style: { color: col, fontWeight: "bold" } },
    { str: names.join(", "), style: { color: "#ffffff" } },
    { str: `  (${names.length})`, style: { color: "#aaaaaa" } },
  ];
  for (const pid of members) {
    try { api.setClientOption(pid, "middleTextLower", lower); } catch(_){}
  }
}

function clearLobbyPartyFor(playerId) {
  try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
}

function clearLobbyPartyGroup(difficulty) {
  const members = lobbyGroups[difficulty.id];
  if (members) {
    for (const pid of [...members]) clearLobbyPartyFor(pid);
  } else {
    // clear for any player that had this difficulty pad state
    for (const pid of Object.keys(playerPadState)) {
      if (playerPadState[pid] && playerPadState[pid].difficulty.id === difficulty.id) clearLobbyPartyFor(pid);
    }
  }
}

function refreshLobbyParty(difficulty) {
  const members = lobbyGroups[difficulty.id];
  if (!members || members.size === 0) return;
  showLobbyParty(difficulty);
}

function stopLobbyCountdown(playerId) {
  // compat: called from old code paths, now means remove player from its group and clear his HUD
  const pidStr = String(playerId);
  const state = playerPadState[pidStr];
  const members = state ? lobbyGroups[state.difficulty.id] : null;
  // clear his upper/lower
  try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
  clearLobbyPartyFor(playerId);
  delete lobbyCountdowns[playerId];
  return !!state;
}

function cancelLobbyCountdown(playerId) {
  const pidStr = String(playerId);
  const state = playerPadState[pidStr];
  if (!state) return;
  const diff = state.difficulty;
  // Only cancel if group will become empty after removing this player AND no other members
  // For group mode, cancellation is per-group: we check group emptiness in leave logic
  // Here we just send message if this was the last removal that triggered group cancel
  // To keep simple, send cancelled to the leaving player
  try { api.sendMessage(playerId, [cStr("Countdown cancelled", MSG_COLORS.gray)]); } catch(_){}
}

function completeLobbyCountdown(playerIdOrGroup, countdownMaybe) {
  // Supports old call: completeLobbyCountdown(playerId, countdown) and new group complete
  let difficulty = null;
  let membersSnapshot = [];
  let primaryPadKey = null;
  // Detect group countdown
  if (countdownMaybe && countdownMaybe.difficulty) {
    // old per-player path but we treat as group: countdownMaybe is per-player old object
    // fallback to single-player behavior (should not happen in new code)
    difficulty = countdownMaybe.difficulty;
    membersSnapshot = [String(playerIdOrGroup)];
    primaryPadKey = countdownMaybe.activePads ? Object.keys(countdownMaybe.activePads)[0] : null;
  } else if (playerIdOrGroup && playerIdOrGroup.difficulty) {
    // group countdown directly
    difficulty = playerIdOrGroup.difficulty;
    const grp = lobbyGroups[difficulty.id];
    membersSnapshot = grp ? [...grp] : [];
    primaryPadKey = playerIdOrGroup.padKey || (playerIdOrGroup.pads && [...playerIdOrGroup.pads][0]) || null;
    // prevent re-entry
    if (lobbyGroupTimers[difficulty.id] !== playerIdOrGroup) return;
    playerIdOrGroup.completed = true;
    if (playerIdOrGroup.timer) try { playerIdOrGroup.timer.stop(); } catch(_){}
    if (playerIdOrGroup.cancelTimer) try { playerIdOrGroup.cancelTimer.stop(); } catch(_){}
    delete lobbyGroupTimers[difficulty.id];
    // keep lobbyCountdowns compat clean
    for (const pid of membersSnapshot) delete lobbyCountdowns[pid];
  } else {
    return;
  }

  // vortex at pad before teleport
  try {
    const col = DIFFICULTY_COLOR[difficulty.id] || "#FFD700";
    if (primaryPadKey) {
      const [px,py,pz] = primaryPadKey.split(",").map(Number);
      spawnParticles(api, [px+0.5, py+1, pz+0.5], PRESETS.entryVortex(col), { radius: 0.6, height: 3.5 });
    }
  } catch(e) { reportErrorToOwner(e); }

  // teleport everyone together
  for (const pid of membersSnapshot) {
    try { api.setClientOption(pid, "middleTextUpper", []); } catch(_){}
    try { api.setClientOption(pid, "middleTextLower", []); } catch(_){}
    // clear player pad state (they are leaving lobby)
    delete playerPadState[String(pid)];
  }
  // clear group set
  if (difficulty && lobbyGroups[difficulty.id]) {
    lobbyGroups[difficulty.id].clear();
  }

  // Team creation for co-op revive: all members share same origin
  let teamIdForGroup = null;
  let sharedOrigin = null;
  // Try to get origin from first member that will enter; we will capture after first entry
  for (const pid of membersSnapshot) {
    // guard: if player already in dungeon (multiple lobby timers bug or re-entry), skip second TP
    try { if (service().inDungeon(pid)) { removePlayerFromAllLobbyGroups(pid); continue; } } catch(_){}
    // clean lobby state for this player before TP (so no lingering timers)
    try { removePlayerFromAllLobbyGroups(pid); } catch(_){}
    try {
      let entered = null;
      if (!teamIdForGroup) {
        entered = service().enterDifficulty(pid, difficulty, (diff, landing)=>{
          try {
            const col = DIFFICULTY_COLOR[diff.id] || "#FFD700";
            spawnParticles(api, landing, PRESETS.entryVortex(col), { radius: 0.6, height: 3.5 });
          } catch(e) { reportErrorToOwner(e); }
        });
        if (entered) {
          try { sharedOrigin = service().getOriginForPlayer(pid, difficulty); } catch(_){}
          try { teamIdForGroup = createTeamForLobby(membersSnapshot, difficulty, sharedOrigin); } catch(_){}
        }
      } else {
        // subsequent members use same origin if available
        if (sharedOrigin && typeof service().enterDifficultyWithOrigin === "function") {
          entered = service().enterDifficultyWithOrigin(pid, difficulty, sharedOrigin, (diff, landing)=>{
            try {
              const col = DIFFICULTY_COLOR[diff.id] || "#FFD700";
              spawnParticles(api, landing, PRESETS.entryVortex(col), { radius: 0.6, height: 3.5 });
            } catch(e) { reportErrorToOwner(e); }
          });
        } else {
          entered = service().enterDifficulty(pid, difficulty, (diff, landing)=>{
            try {
              const col = DIFFICULTY_COLOR[diff.id] || "#FFD700";
              spawnParticles(api, landing, PRESETS.entryVortex(col), { radius: 0.6, height: 3.5 });
            } catch(e) { reportErrorToOwner(e); }
          });
        }
      }
      if (entered) {
        try { onQuestDungeonEntered(api, pid); } catch(e) { reportErrorToOwner(e); }

        spawnMode.set(String(pid), false);
        ensureSurvivalGamemode(pid);
        applyBlessingOptions(pid, baseClientOptions());
        const k = accountKeyOf(pid);
        for (const ef of effects.runEffects(blessings().runOf(k))) applyRunEffect(pid, ef);
        try { onTutorialDungeonEntered(api, pid); } catch(e) { reportErrorToOwner(e); }
        try { applyMusic(pid); } catch(e) { reportErrorToOwner(e); }
      }
    } catch(e) { reportErrorToOwner(e); }
  }
}

function deferLobbyCountdownCancellation(playerId, countdown) {
  if (countdown.cancelTimer) return;
  countdown.cancelTimer = scheduleTimeout(() => {
    countdown.cancelTimer = null;
    // group: check if group still empty
    const diffId = countdown.difficulty.id;
    const members = lobbyGroups[diffId];
    const hasMembers = members && members.size > 0;
    if (hasMembers) return;
    if (lobbyGroupTimers[diffId] !== countdown) return;
    if (countdown.secondsLeft <= 1) {
      completeLobbyCountdown(countdown);
      return;
    }
    // really cancel
    try { countdown.timer.stop(); } catch(_){}
    delete lobbyGroupTimers[diffId];
    clearLobbyPartyGroup(countdown.difficulty);
    // send cancelled to last leavers — we already sent in leave handler, avoid double
  }, LOBBY_CONFIG.padSwitchGraceTicks);
}

function startLobbyCountdown(playerId, x, y, z, difficulty) {
  if (!difficulty) return;
  const pidStr = String(playerId);
  // ensure unlock before joining group
  if (!ensureUnlockedOrPay(playerId, difficulty)) return;

  // particles: anneau au pad
  try {
    const col = DIFFICULTY_COLOR[difficulty.id] || "#FFD700";
    spawnParticles(api, [x+0.5, y+0.5, z+0.5], PRESETS.padRing(col), { radius: 0.9, height: 0.1 });
  } catch(e) { reportErrorToOwner(e); }

  const key = padKey(x, y, z);
  let state = playerPadState[pidStr];

  // switching difficulty -> leave old group completely (bug fix: walking over many colors without ground must not keep multiple timers)
  if (state && state.difficulty.id !== difficulty.id) {
    const oldDiff = state.difficulty;
    const oldMembers = lobbyGroups[oldDiff.id];
    if (oldMembers) {
      oldMembers.delete(pidStr);
      // update party for remaining members of old group
      if (oldMembers.size > 0) {
        refreshLobbyParty(oldDiff);
      } else {
        const oldGroup = lobbyGroupTimers[oldDiff.id];
        if (oldGroup) deferLobbyCountdownCancellation(playerId, oldGroup);
      }
    }
    delete lobbyCountdowns[pidStr];
    // clear HUD for the leaving player (old countdown)
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    clearLobbyPartyFor(playerId);
    try { api.sendMessage(playerId, [cStr("Countdown cancelled", MSG_COLORS.gray)]); } catch(_){}
    delete playerPadState[pidStr];
    state = null;
  }

  if (!state) {
    state = { difficulty, pads: new Set() };
    playerPadState[pidStr] = state;
  }

  const alreadyHadPad = state.pads.has(key);
  if (alreadyHadPad) {
    // already on this exact pad, just maybe cancel pending cancel
    const grpTimer = lobbyGroupTimers[difficulty.id];
    if (grpTimer && grpTimer.cancelTimer) {
      try { grpTimer.cancelTimer.stop(); } catch(_){}
      grpTimer.cancelTimer = null;
    }
    return;
  }
  state.pads.add(key);

  // join group
  let members = lobbyGroups[difficulty.id];
  if (!members) {
    members = new Set();
    lobbyGroups[difficulty.id] = members;
  }
  const wasAlreadyMember = members.has(pidStr);
  members.add(pidStr);

  let group = lobbyGroupTimers[difficulty.id];
  if (!group) {
    // create new group countdown
    group = {
      difficulty,
      secondsLeft: LOBBY_CONFIG.countdownSeconds,
      completed: false,
      timer: null,
      cancelTimer: null,
      padKey: key,
      pads: new Set([key]),
    };
    lobbyGroupTimers[difficulty.id] = group;
    members = lobbyGroups[difficulty.id];

    // announce to each current member (first one)
    for (const pid of members) {
      try { api.sendMessage(pid, [cStr(difficulty.label, DIFFICULTY_COLOR[difficulty.id]||MSG_COLORS.gold), cStr(` · ${LOBBY_CONFIG.countdownSeconds}s`, MSG_COLORS.white)]); } catch(_){}
      showCountdown(pid, difficulty, group.secondsLeft);
      lobbyCountdowns[pid] = group;
    }
    showLobbyParty(difficulty);

    group.timer = scheduleInterval(() => {
      if (lobbyGroupTimers[difficulty.id] !== group) {
        try { group.timer.stop(); } catch(_){}
        return;
      }
      // tick particules at origin pad
      try {
        const col = DIFFICULTY_COLOR[difficulty.id] || "#FFD700";
        // use stored padKey for particles
        const pk = group.padKey;
        if (pk) {
          const [px,py,pz] = pk.split(",").map(Number);
          spawnParticles(api, [px+0.5, py+0.5, pz+0.5], PRESETS.padTick(col), { radius: 0.5, height: 0.8 });
        }
      } catch(e) { reportErrorToOwner(e); }
      group.secondsLeft -= 1;
      if (group.secondsLeft <= 0) {
        completeLobbyCountdown(group);
        return;
      }
      const curMembers = lobbyGroups[difficulty.id];
      if (curMembers) {
        for (const pid of curMembers) showCountdown(pid, difficulty, group.secondsLeft);
      }
    }, LOBBY_CONFIG.ticksPerSecond);
  } else {
    // existing group — new joiner syncs to current time
    if (group.cancelTimer) {
      try { group.cancelTimer.stop(); } catch(_){}
      group.cancelTimer = null;
    }
    if (!wasAlreadyMember) {
      try { api.sendMessage(playerId, [cStr(difficulty.label, DIFFICULTY_COLOR[difficulty.id]||MSG_COLORS.gold), cStr(` · ${group.secondsLeft}s`, MSG_COLORS.white)]); } catch(_){}
    }
    showCountdown(playerId, difficulty, group.secondsLeft);
    lobbyCountdowns[pidStr] = group;
    showLobbyParty(difficulty);
  }
}

function handlePadLeave(playerId, difficulty, padKeyStr) {
  const pidStr = String(playerId);
  const state = playerPadState[pidStr];
  if (!state || state.difficulty.id !== difficulty.id) return;
  if (!state.pads.has(padKeyStr)) return;
  state.pads.delete(padKeyStr);
  if (state.pads.size > 0) return; // still on another pad of same colour

  // fully left this difficulty
  delete playerPadState[pidStr];
  const members = lobbyGroups[difficulty.id];
  if (!members || !members.has(pidStr)) {
    clearLobbyPartyFor(playerId);
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    delete lobbyCountdowns[pidStr];
    return;
  }
  // special final-tick case: if this was the last member and countdown is at 1s, keep them for launch
  const groupPre = lobbyGroupTimers[difficulty.id];
  const isLastAndFinal = members.size === 1 && members.has(pidStr) && groupPre && groupPre.secondsLeft <= 1;
  if (isLastAndFinal) {
    // do not remove — complete with this member included
    // keep party display, will be cleared on complete
    completeLobbyCountdown(groupPre);
    return;
  }

  members.delete(pidStr);
  clearLobbyPartyFor(playerId);
  try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
  delete lobbyCountdowns[pidStr];
  try { api.sendMessage(playerId, [cStr("Countdown cancelled", MSG_COLORS.gray)]); } catch(_){}

  if (members.size === 0) {
    const group = lobbyGroupTimers[difficulty.id];
    if (group) deferLobbyCountdownCancellation(playerId, group);
  } else {
    // update remaining members' party display
    refreshLobbyParty(difficulty);
  }
}

// ------------------------------------------------------------------ teams & revive --
// Team = lobby party that entered together; shared origin for co-op. Simple in-memory, not persisted.
let teamCounter = 0;
const teams = new Map(); // teamId -> { members: Set<string>, difficulty: object|null, origin: object|null }
const playerTeam = new Map(); // playerId string -> teamId

function createTeamForLobby(members, difficulty, origin) {
  const teamId = `team-${++teamCounter}-${Date.now()}`;
  const set = new Set(members.map(String));
  teams.set(teamId, { members: set, difficulty, origin: origin ? { ...origin } : null });
  for (const pid of set) playerTeam.set(String(pid), teamId);
  return teamId;
}
function getTeamId(playerId) { return playerTeam.get(String(playerId)) || null; }
function getTeamMembers(teamId) {
  const tm = teams.get(teamId);
  return tm ? [...tm.members] : [];
}
function removePlayerFromTeam(playerId) {
  const pidStr = String(playerId);
  const teamId = playerTeam.get(pidStr);
  if (!teamId) return;
  const tm = teams.get(teamId);
  if (tm) {
    tm.members.delete(pidStr);
    if (tm.members.size === 0) teams.delete(teamId);
  }
  playerTeam.delete(pidStr);
  // also clean any downed where this player was reviver or downed
  try { cleanupReviveForPlayer(pidStr); } catch(_){}
}
function disbandTeam(teamId) {
  const tm = teams.get(teamId);
  if (!tm) return;
  for (const pid of [...tm.members]) playerTeam.delete(String(pid));
  teams.delete(teamId);
}

// Downed / revive state
const downedPlayers = new Map(); // downedId string -> { teamId, pos:[x,y,z], progress:0, downTick: number, revivers: Set }
let reviveTickCounter = 0;
// 8s immunity after revive
const reviveImmuneUntil = new Map(); // playerId string -> tick until immune
function isReviveImmune(playerId){ const until = reviveImmuneUntil.get(String(playerId)); return until !== undefined && reviveTickCounter < until; }
function clearReviveImmune(playerId){ reviveImmuneUntil.delete(String(playerId)); }
function giveReviveImmune(playerId, seconds=8){ reviveImmuneUntil.set(String(playerId), reviveTickCounter + Math.ceil(seconds*20)); }
// helper to clear all arrows (ground + direction) for a player — fixes spawn TP keeping revive arrow
function clearAllArrows(pid){
  try{ if(typeof api.clearDirectionArrow==="function") api.clearDirectionArrow(pid, null); }catch{}
  try{ if(typeof api.setClientOption==="function") api.setClientOption(pid, "groundArrowPath", null); }catch{}
}
// safe pos helpers — avoid lava like Block does
function isLavaBlock(x,y,z){
  try{ const b = api.getBlock(x,y,z); return b && String(b).toLowerCase().includes("lava"); }catch{ return false; }
}
function isStandablePos(x,y,z){
  // need air at y and y+1, solid below, no lava
  try{
    if(isLavaBlock(x,y,z) || isLavaBlock(x,y+1,z) || isLavaBlock(x,y-1,z)) return false;
    // check solidity if available
    if(typeof api.getBlockSolidity==="function"){
      if(api.getBlockSolidity(x,y,z) || api.getBlockSolidity(x,y+1,z)) return false;
      if(!api.getBlockSolidity(x,y-1,z)) return false;
    } else {
      // fallback: block name check
      const foot = String(api.getBlock(x,y,z) ?? "Air");
      const head = String(api.getBlock(x,y+1,z) ?? "Air");
      if(foot !== "Air" && foot !== "" ) return false;
      if(head !== "Air" && head !== "" ) return false;
      const below = String(api.getBlock(x,y-1,z) ?? "Air");
      if(below === "Air" || below === "" ) return false;
    }
    return true;
  }catch{ return false; }
}
function findSafeRevivePos(pos){
  if(!pos || !Array.isArray(pos) || pos.length<3) return pos;
  const baseX = Math.floor(pos[0]), baseY = Math.floor(pos[1]), baseZ = Math.floor(pos[2]);
  if(isStandablePos(baseX, baseY, baseZ) && !isLavaBlock(baseX, baseY, baseZ) && !isLavaBlock(baseX, baseY+1, baseZ)) return [baseX+0.5, baseY, baseZ+0.5];
  // search 5x3x5
  for(let r=1;r<=5;r++){
    for(let dy=-2;dy<=2;dy++){
      for(let dx=-r;dx<=r;dx++){
        for(let dz=-r;dz<=r;dz++){
          if(Math.abs(dx)!==r && Math.abs(dz)!==r) continue;
          const x = baseX+dx, y = baseY+dy, z = baseZ+dz;
          if(isStandablePos(x,y,z)) return [x+0.5, y, z+0.5];
        }
      }
    }
  }
  return [baseX+0.5, baseY, baseZ+0.5];
}

function isDowned(playerId) { return downedPlayers.has(String(playerId)); }

function setDownedPose(playerId, downed) {
  try {
    if (downed) {
      if (typeof api.setPlayerPose === "function") api.setPlayerPose(playerId, "sleeping", [0,-0.5,0]);
      // also ensure sleeping pose sticks: try setting again after tick
      try { scheduleTimeout(()=>{ try{ if(isDowned(playerId)) api.setPlayerPose(playerId, "sleeping", [0,-0.5,0]); }catch(_){} }, 1); } catch(_){}
    } else {
      if (typeof api.setPlayerPose === "function") api.setPlayerPose(playerId, "standing");
      try { scheduleTimeout(()=>{ try{ api.setPlayerPose(playerId, "standing"); }catch(_){} }, 1); } catch(_){}
    }
  } catch(_){}
}
function setDownedSpeed(playerId, downed) {
  try {
    if (downed) {
      // freeze movement: speed 0
      api.setClientOptions(playerId, { speedMultiplier: 0, walkingSpeed: 0, runningSpeed: 0 });
    } else {
      // restore via blessings
      try { applyBlessingOptions(playerId, baseClientOptions()); } catch(_){}
    }
  } catch(_){}
}
function setReviveArrowForTeam(downedId, teamId, pos) {
  const members = getTeamMembers(teamId);
  const downName = getPlayerName(downedId);
  for (const pid of members) {
    if (String(pid) === String(downedId)) continue;
    if (isDowned(pid)) continue;
    try {
      if (typeof api.setDirectionArrow === "function") {
        api.setDirectionArrow(pid, `revive-${downedId}`, pos, [{ str: `${downName} DOWN`, style:{color:"#ff5555"}}], true, { color: "#ff0000" });
        // also set ground arrow as fallback for clients without directionArrow
        try { if (typeof api.setClientOption === "function") api.setClientOption(pid, "groundArrowPath", { colour: "red", target: pos }); } catch(_){}
      } else if (typeof api.setClientOption === "function") {
        api.setClientOption(pid, "groundArrowPath", { colour: "red", target: pos });
      }
    } catch(_){}
  }
}
function clearReviveArrowForTeam(downedId, teamId) {
  const members = getTeamMembers(teamId);
  for (const pid of members) {
    try {
      if (typeof api.clearDirectionArrow === "function") {
        try { api.clearDirectionArrow(pid, `revive-${downedId}`); } catch(_){}
        try { api.clearDirectionArrow(pid, null); } catch(_){}
      }
    } catch(_){}
    try { if (typeof api.setClientOption==="function") api.setClientOption(pid, "groundArrowPath", null); } catch(_){}
  }
  try {
    if (typeof api.clearDirectionArrow==="function") {
      try { api.clearDirectionArrow(downedId, `revive-${downedId}`); } catch(_){}
      try { api.clearDirectionArrow(downedId, null); } catch(_){}
    }
  } catch(_){}
  try { if (typeof api.setClientOption==="function") api.setClientOption(downedId, "groundArrowPath", null); } catch(_){}
}
function cleanupReviveForPlayer(playerId) {
  const pidStr = String(playerId);
  // if player was downed, clear their state and arrows for team
  if (downedPlayers.has(pidStr)) {
    const info = downedPlayers.get(pidStr);
    try { clearReviveArrowForTeam(pidStr, info.teamId); } catch(_){}
    try { setDownedPose(pidStr, false); } catch(_){}
    try { setDownedSpeed(pidStr, false); } catch(_){}
    downedPlayers.delete(pidStr);
  }
  // if player was reviver for any downed, remove from revivers sets
  for (const [downedId, info] of [...downedPlayers.entries()]) {
    if (info.revivers && info.revivers.has(pidStr)) info.revivers.delete(pidStr);
    // if downed's team is same as player's team and player left team, update teamId?
    // team changes handled separately
  }
  // clear any direction arrows that pointed to others where this player was target? already handled
  try { if (typeof api.clearDirectionArrow==="function") api.clearDirectionArrow(pidStr, null); } catch(_){}
  try { if (typeof api.setClientOption==="function") api.setClientOption(pidStr, "groundArrowPath", null); } catch(_){}
  clearReviveImmune(pidStr);
}
function revivePlayer(downedId) {
  const pidStr = String(downedId);
  const info = downedPlayers.get(pidStr);
  if (!info) return;
  const pos = info.pos;
  // restore pose/speed
  setDownedPose(pidStr, false);
  setDownedSpeed(pidStr, false);
  // heal
  try {
    if (typeof api.setHealth==="function") api.setHealth(pidStr, 20);
    else if (typeof api.applyHealthChange==="function") api.applyHealthChange(pidStr, 20, undefined, false);
    else if (typeof api.setHealth==="function") api.setHealth(pidStr, 10);
  } catch(_){}
  // particles vert (soin)
  try {
    const green = "#00ff00";
    spawnParticles(api, pos, PRESETS.crateFountain(green, "Common"), { radius: 0.6, height: 1.2 });
    // also try heal preset if exists
    if (PRESETS.rubelliteRegen) spawnParticles(api, [pos[0], pos[1]+0.5, pos[2]], PRESETS.rubelliteRegen(), { radius: 0.8, height: 1.5 });
  } catch(_){}
  // clear arrows
  clearReviveArrowForTeam(pidStr, info.teamId);
  downedPlayers.delete(pidStr);
  // 8s immunity
  try{ giveReviveImmune(pidStr, 8); }catch{}
  try{ api.sendMessage(pidStr, [cStr("Revived! +8s immunity", MSG_COLORS.green)]); }catch{}
  try{
    // visual immunity: green particles + optional effect
    spawnParticles(api, pos, PRESETS.crateFountain("#55ff55", "Common"), { radius: 0.8, height: 1.5 });
    if(typeof api.applyEffect==="function") api.applyEffect(pidStr, "Invulnerable", 8000, { inbuiltLevel: 1 });
  }catch{}
  try { api.setClientOption(pidStr, "middleTextUpper", []); } catch(_){}
  try { api.setClientOption(pidStr, "middleTextLower", []); } catch(_){}
  // notify revivers
  const members = getTeamMembers(info.teamId);
  for (const pid of members) {
    if (String(pid)===pidStr) continue;
    try { const n = getPlayerName(pidStr); api.sendMessage(pid, [cStr(`${n} has been revived!`, MSG_COLORS.green)]); } catch(_){}
    try { api.setClientOption(pid, "middleTextLower", []); } catch(_){}
    try { api.setClientOption(pid, "middleTextUpper", []); } catch(_){}
  }
}

function tryEnterDowned(playerId, lethalPosMaybe) {
  const pidStr = String(playerId);
  if (isDowned(pidStr)) return false; // already downed
  // check if in dungeon — if not in dungeon, no downed
  try { if (!service().inDungeon(pidStr)) return false; } catch(_){ return false; }
  const teamId = getTeamId(pidStr);
  if (!teamId) return false; // solo -> no revive
  const members = getTeamMembers(teamId);
  // spec: si 1 seul en équipe mort = spawn direct
  if (members.length <= 1) return false;
  let pos = lethalPosMaybe;
  if (!pos || !Array.isArray(pos) || pos.length<3) {
    try { pos = api.getPosition(pidStr); } catch(_){ pos = null; }
  }
  // fallback to dungeon stored position if void or null (y < -50)
  if (!pos || !Array.isArray(pos) || pos.length<3 || pos[1] < -10) {
    try {
      const d = service().dungeonOf ? service().dungeonOf(pidStr) : null;
      if (d && d.position) pos = [...d.position];
      else if (!pos) pos = [0,0,0];
    } catch(_){ if (!pos) pos = [0,0,0]; }
  }
  if (!pos || !Array.isArray(pos)) pos = [0,0,0];
  // safe pos — évite lave
  try{ const safe = findSafeRevivePos(pos); if(safe && Array.isArray(safe)) { pos = safe; try{ api.setPosition(pidStr, pos); }catch{} } }catch{}
  // enter downed
  const info = { teamId, pos: [...pos], progress: 0, downTick: reviveTickCounter, revivers: new Set() };
  downedPlayers.set(pidStr, info);
  try { setDownedPose(pidStr, true); } catch(_){}
  try { setDownedSpeed(pidStr, true); } catch(_){}
  // keep alive: heal to 4 hearts so not dead
  try {
    if (typeof api.setHealth === "function") api.setHealth(pidStr, 6);
    else if (typeof api.getHealth === "function" && typeof api.setHealth === "function") {
      const cur = api.getHealth(pidStr);
      if (Number.isFinite(cur) && cur <= 0) api.setHealth(pidStr, 6);
    }
  } catch(_){}
  // also apply slowness via speed 0 already
  try { setReviveArrowForTeam(pidStr, teamId, pos); } catch(_){}
  try { api.sendMessage(pidStr, [cStr("DOWNED! Stay still — teammates must stand on you for 10s to revive", MSG_COLORS.red)]); } catch(_){}
  for (const pid of members) {
    if (String(pid)===pidStr) continue;
    if (isDowned(pid)) continue;
    try { const n = getPlayerName(pidStr); api.sendMessage(pid, [cStr(`${n} is down! Stand on them to revive`, MSG_COLORS.gold)]); } catch(_){}
  }
  // particles vertes initiales
  try {
    spawnParticles(api, pos, PRESETS.crateFountain("#00ff00", "Common"), { radius: 0.6, height: 1.0 });
  } catch(_){}
  return true;
}

function tickRevive() {
  reviveTickCounter++;
  // clean expired revive immunity
  for(const [pid, until] of [...reviveImmuneUntil.entries()]){ if(reviveTickCounter >= until){ reviveImmuneUntil.delete(pid); try{ if(typeof api.removeEffect==="function") api.removeEffect(pid, "Invulnerable"); }catch{} } }
  if (downedPlayers.size===0) return;
  const processedWipeTeams = new Set();
  // every tick (20/sec), check each downed
  for (const [downedId, info] of [...downedPlayers.entries()]) {
    if (!downedPlayers.has(downedId)) continue; // already wiped via team wipe
    const teamId = info.teamId;
    const members = getTeamMembers(teamId);
    if (members.length===0) { downedPlayers.delete(downedId); continue; }
    // lock downed position: if they drift, teleport back (anti-push)
    try {
      const curPos = api.getPosition(downedId);
      if (curPos && Array.isArray(curPos) && info.pos) {
        const dx = curPos[0]-info.pos[0];
        const dz = curPos[2]-info.pos[2];
        const horiz = Math.sqrt(dx*dx+dz*dz);
        if (horiz > 1.0) {
          try { api.setPosition(downedId, [info.pos[0], info.pos[1], info.pos[2]]); } catch(_){}
          try { api.setVelocity(downedId, [0,0,0]); } catch(_){}
          try { if (typeof api.setPlayerPose==="function") api.setPlayerPose(downedId, "sleeping", [0,-0.5,0]); } catch(_){}
        }
      }
    } catch(_){}
    // keep downed alive and invulnerable: heal if damaged, clear fire
    try {
      let h = null;
      try { h = typeof api.getHealth === "function" ? api.getHealth(downedId) : null; } catch(_){}
      if (Number.isFinite(h) && h < 6) {
        try { api.setHealth(downedId, 6); } catch(_){}
      }
      // also prevent fire/lava tick from killing: extinguish
      try { if (typeof api.extinguish === "function") api.extinguish(downedId); } catch(_){}
      try { if (typeof api.setFire === "function") api.setFire(downedId, 0); } catch(_){}
    } catch(_){}

    // find alive teammates (not downed) who are close to downed
    const downPos = info.pos;
    if (!downPos || downPos.length<3) continue;
    let revivers = [];
    for (const pid of members) {
      if (String(pid)===String(downedId)) continue;
      if (isDowned(pid) || downedPlayers.has(String(pid))) continue;
      // must be in dungeon (same team, but check position exists)
      let ppos = null;
      try { ppos = api.getPosition(pid); } catch(_){}
      if (!ppos || ppos.length<3) continue;
      const dx = ppos[0]-downPos[0];
      const dy = ppos[1]-downPos[1];
      const dz = ppos[2]-downPos[2];
      const dist = Math.sqrt(dx*dx+dy*dy+dz*dz);
      // "sur" le joueur mort: within 1.5 blocks horizontally and <1.2 vertical
      const horiz = Math.sqrt(dx*dx+dz*dz);
      if (horiz <= 1.5 && Math.abs(dy) <= 1.2) {
        revivers.push(pid);
      } else if (dist <= 2.0) {
        // also count if very close
        revivers.push(pid);
      }
    }
    // update revivers set for this downed
    info.revivers = new Set(revivers.map(String));
    if (revivers.length>0) {
      // cumule: + revivers / (10*20) per tick (10 sec with 1 person)
      const perTick = revivers.length / (10 * 20);
      info.progress = Math.min(1, (info.progress||0) + perTick);
      // show progress to revivers and downed
      const pct = Math.round(info.progress*100);
      for (const pid of revivers) {
        try { api.setClientOption(pid, "middleTextLower", [{ str: `Reviving ${pct}%`, style:{color:"#55ff55"}}]); } catch(_){}
      }
      try { api.setClientOption(downedId, "middleTextUpper", [{ str: `Being revived ${pct}%`, style:{color:"#ff5555"}}]); } catch(_){}
      if (info.progress >= 1) {
        // clear progress HUD
        for (const pid of revivers) { try{ api.setClientOption(pid, "middleTextLower", []); }catch(_){} }
        try{ api.setClientOption(downedId, "middleTextUpper", []); }catch(_){}
        revivePlayer(downedId);
      }
    } else {
      // no reviver: keep progress (cumule), clear HUD hints
      for (const pid of members) {
        if (String(pid)===String(downedId)) continue;
        if (info.revivers && info.revivers.size>0) continue; // was reviving, now stopped
      }
      // clear lower for non-revivers? keep minimal
    }
    // if team has no alive members at all (all downed), then team wipe -> all go to spawn after 3 sec?
    const aliveCount = members.filter(pid => !isDowned(pid)).length;
    if (aliveCount===0) {
      if (processedWipeTeams.has(teamId)) continue;
      const teamDowned = [...downedPlayers.entries()].filter(([id, inf])=> inf.teamId===teamId);
      if (teamDowned.length === members.length) {
        processedWipeTeams.add(teamId);
        // team wipe
        for (const [did, inf] of teamDowned) {
          try { api.sendMessage(did, [cStr("Team wiped — returning to spawn", MSG_COLORS.red)]); } catch(_){}
          try { api.setClientOption(did, "middleTextUpper", []); } catch(_){}
          try { api.setClientOption(did, "middleTextLower", []); } catch(_){}
          try { clearReviveArrowForTeam(did, teamId); } catch(_){}
          try { downedPlayers.delete(did); } catch(_){}
          try { setDownedPose(did, false); } catch(_){}
          try { setDownedSpeed(did, false); } catch(_){}
          try { if (typeof api.setHealth==="function") api.setHealth(did, 20); } catch(_){}
          try { service().teleportToSpawn(did); } catch(_){ try{ api.setPosition(did, LOBBY_POSITION);}catch(_){} }
          try { endRun(did, [cStr("Team wiped", MSG_COLORS.gray)]); } catch(_){}
          try { removePlayerFromTeam(did); } catch(_){}
          try { api.setClientOption(did, "groundArrowPath", null); } catch(_){}
          try { if (typeof api.clearDirectionArrow==="function") api.clearDirectionArrow(did, null); } catch(_){}
        }
        try { disbandTeam(teamId); } catch(_){}
      }
    }
  }
}

// ------------------------------------------------------------------ pads --
// ------------------------------------------------------------------ pads --
//
// One handler for every pad, in the lobby and in a dungeon: the block names the
// difficulty, and where the player is decides what happens. Fewer paths means
// fewer places for a pad to work in one room and not in the next.

function removePlayerFromAllLobbyGroups(playerId) {
  const pidStr = String(playerId);
  for (const diffId of Object.keys(lobbyGroups)) {
    const members = lobbyGroups[diffId];
    if (!members || !members.has(pidStr)) continue;
    members.delete(pidStr);
    delete lobbyCountdowns[pidStr];
    // if was in playerPadState for this diff, clear it
    const st = playerPadState[pidStr];
    if (st && st.difficulty.id === diffId) delete playerPadState[pidStr];
    clearLobbyPartyFor(playerId);
    try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    if (members.size === 0) {
      const grp = lobbyGroupTimers[diffId];
      if (grp) {
        try { grp.timer.stop(); } catch(_){}
        delete lobbyGroupTimers[diffId];
        clearLobbyPartyGroup(grp.difficulty);
      }
    } else {
      refreshLobbyParty(lobbyGroupTimers[diffId] ? lobbyGroupTimers[diffId].difficulty : { id: diffId });
    }
  }
}

function onPadStart(playerId, x, y, z, difficulty) {
  if (!difficulty) return;
  if (service().inDungeon(playerId)) {
    const progressed = service().usePad(playerId);
    if (progressed) {
      try { onQuestDungeonEntered(api, playerId); } catch(e) { reportErrorToOwner(e); }

      spawnMode.set(String(playerId), false);
      ensureSurvivalGamemode(playerId);
      applyBlessingOptions(playerId, baseClientOptions());
      try { applyMusic(playerId); } catch(e) { reportErrorToOwner(e); }
    }
    return;
  }
  startLobbyCountdown(playerId, x, y, z, difficulty);
}

function onPadStop(playerId, x, y, z, difficulty) {
  if (!difficulty) return;
  if (service().inDungeon(playerId)) return;
  handlePadLeave(playerId, difficulty, padKey(x, y, z));
}

// Finish Block — 5s hold to confirm, then back to lobby + gold. Chunk -40,1,0 has one (and any future chunk may).
const FINISH_BLOCK_NAMES = new Set(["Finish Block", "finish block", "Finish", "finish"]);
function isFinishBlock(blockName) {
  if (!blockName || typeof blockName !== "string") return false;
  const n = blockName.trim().toLowerCase();
  return n === "finish block" || n === "finish" || n.includes("finish");
}
const FINISH_REWARDS = { veryEasy:100, easy:200, normal:400, medium:800, hard:1500, insane:3000, nightmare:6000, hell:10000, endless:5000 };
function finishRewardFor(difficulty) { return FINISH_REWARDS[difficulty?.id] ?? 250; }
const FINISH_HOLD_SECONDS = 5;
const finishCountdowns = {}; // playerId str -> { timer, secondsLeft, reward, difficulty, x,y,z, completed:false, cancelTimer?:timer }
const finishPadState = {}; // playerId str -> Set<padKey> — tous les Finish Blocks sur lesquels le joueur est (même principe que lobby)
function showFinishCountdown(playerId, secondsLeft) {
  try {
    api.setClientOption(playerId, "middleTextUpper", [
      { str: `Leaving dungeon in ${secondsLeft}s — stay on the WHITE Finish Block!`, style: { color: "#ffd700", fontWeight: "bold" } },
    ]);
    api.setClientOption(playerId, "middleTextLower", [
      { str: "Stay STILL on the block — move = cancel, rewards at spawn", style: { color: "#FFFFFF", fontWeight:"bold" } },
    ]);
  } catch(_){}
}
function clearFinishHud(playerId) {
  try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
  try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
}
function clearFinishForPlayer(playerId) {
  const pidStr = String(playerId);
  const cd = finishCountdowns[pidStr];
  if (cd) {
    try { if (cd.timer) cd.timer.stop(); } catch(_){}
    try { if (cd.cancelTimer) cd.cancelTimer.stop(); } catch(_){}
    delete finishCountdowns[pidStr];
  }
  delete finishPadState[pidStr];
  clearFinishHud(playerId);
}
function completeFinishCountdown(playerId) {
  const pidStr = String(playerId);
  const countdown = finishCountdowns[pidStr];
  if (!countdown || countdown.completed) return;
  // mort sur Finish Block → pas de récompense (évite le bug où cancelFinish donnait le gold dans la grace-window)
  try { if (typeof api.getHealth === "function") { const h = api.getHealth(playerId); if (Number.isFinite(h) && h <= 0) { delete finishCountdowns[pidStr]; delete finishPadState[pidStr]; clearFinishHud(playerId); return; } } } catch(_){}
  try { if (isDowned(pidStr)) { delete finishCountdowns[pidStr]; delete finishPadState[pidStr]; clearFinishHud(playerId); return; } } catch(_){}
  if (!service().inDungeon(playerId)) return;
  if (countdown.timer) try { countdown.timer.stop(); } catch(_){}
  if (countdown.cancelTimer) try { countdown.cancelTimer.stop(); } catch(_){}
  countdown.completed = true;
  delete finishCountdowns[pidStr];
  delete finishPadState[pidStr];
  clearFinishHud(playerId);
  // reward + single message with Gold Coin icon (no second message from endRun)
  const reward = countdown.reward;
  try { giveGold(playerId, reward); } catch(_){}
  try {
    api.sendMessage(playerId, [
      { str: `Run finished! +${reward} `, style:{ color:"#55ff55", fontWeight:"bold"} },
      { icon: "Gold Coin", style:{ color:"#ffd700"} },
    ]);
  } catch(_) { try { api.sendMessage(playerId, `Run finished! +${reward} gold`); } catch(_){} }
  try { spawnParticles(api, [countdown.x+0.5, countdown.y+1, countdown.z+0.5], PRESETS.crateFountain("#FFD700", "Legendary"), {radius:0.6, height:1.5}); } catch(_){}
  try { cleanupReviveForPlayer(pidStr); } catch(_){}
  try { removePlayerFromTeam(pidStr); } catch(_){}
  try { service().teleportToSpawn(playerId); } catch(_) { try{ api.setPosition(playerId, LOBBY_POSITION);}catch(_){} }
  try { clearAllArrows(playerId); } catch(_){}
  try { endRun(playerId, ""); } catch(_){} // no message — already sent above
  try { stopLobbyCountdown(playerId); } catch(_){}
  try { spawnMode.set(pidStr, true); } catch(_){}
  try { ensureSurvivalGamemode(playerId); } catch(_){}
  try { applyBlessingOptions(playerId, baseClientOptions()); } catch(_){}
  try { applyMusic(playerId); } catch(_){}
  try { closeShop(playerId); } catch(_){}
}
function deferFinishCancellation(playerId, countdown) {
  if (countdown.cancelTimer) return;
  countdown.cancelTimer = scheduleTimeout(() => {
    countdown.cancelTimer = null;
    if (finishCountdowns[String(playerId)] !== countdown) return;
    // si le joueur est encore sur au moins un Finish Block, on n'annule pas (changement de bloc)
    const pads = finishPadState[String(playerId)];
    if (pads && pads.size > 0) return;
    if (countdown.secondsLeft <= 1) {
      try { if (typeof api.getHealth === "function") { const h = api.getHealth(playerId); if (Number.isFinite(h) && h <= 0) { delete finishCountdowns[String(playerId)]; delete finishPadState[String(playerId)]; clearFinishHud(playerId); return; } } } catch(_){}
      try { if (isDowned(String(playerId))) { delete finishCountdowns[String(playerId)]; delete finishPadState[String(playerId)]; clearFinishHud(playerId); return; } } catch(_){}
      completeFinishCountdown(playerId); return; }
    try { countdown.timer.stop(); } catch(_){}
    delete finishCountdowns[String(playerId)];
    // pads déjà vide, mais on nettoie
    delete finishPadState[String(playerId)];
    clearFinishHud(playerId);
    try { api.sendMessage(playerId, [cStr("Countdown cancelled", MSG_COLORS.gray)]); } catch(_){}
  }, LOBBY_CONFIG.padSwitchGraceTicks);
}
function startFinishCountdown(playerId, x, y, z, blockName) {
  if (!isFinishBlock(blockName)) return false;
  if (!service().inDungeon(playerId)) return false;
  try { if (typeof api.getHealth === "function") { const h = api.getHealth(playerId); if (Number.isFinite(h) && h <= 0) return false; } } catch(_){}
  try { if (isDowned(String(playerId))) return false; } catch(_){}
  const pidStr = String(playerId);
  const key = padKey(x, y, z);
  let pads = finishPadState[pidStr];
  if (!pads) { pads = new Set(); finishPadState[pidStr] = pads; }
  const alreadyOnThisPad = pads.has(key);
  pads.add(key);

  if (finishCountdowns[pidStr]) {
    const existing = finishCountdowns[pidStr];
    if (existing.cancelTimer) { try { existing.cancelTimer.stop(); } catch(_){} existing.cancelTimer = null; }
    // ne pas reset le timer quand on passe d'un Finish à un autre
    return true; // already counting — don't restart
  }
  // nouveau countdown
  if (alreadyOnThisPad && pads.size === 1) {
    // déjà sur ce pad exact sans timer (cas rare après cancel) — on continue
  }
  const dungeon = service().dungeonOf(playerId);
  const reward = finishRewardFor(dungeon?.difficulty);
  const countdown = { secondsLeft: FINISH_HOLD_SECONDS, reward, difficulty: dungeon?.difficulty || null, x, y, z, completed:false, timer:null, cancelTimer:null, pads };
  finishCountdowns[pidStr] = countdown;
  // particles + initial HUD — message distinct du lobby
  try {
    spawnParticles(api, [x+0.5, y+0.5, z+0.5], PRESETS.padRing("#FFD700"), { radius: 0.9, height: 0.1 });
    api.sendMessage(playerId, [cStr("Leaving in ", MSG_COLORS.white), cStr(`${FINISH_HOLD_SECONDS}s`, MSG_COLORS.gold), cStr(" — stay to return to spawn", MSG_COLORS.gray)]);
  } catch(_){}
  showFinishCountdown(playerId, countdown.secondsLeft);
  countdown.timer = scheduleInterval(() => {
    if (finishCountdowns[pidStr] !== countdown) { try { countdown.timer.stop(); } catch(_){} return; }
    try {
      spawnParticles(api, [countdown.x+0.5, countdown.y+0.5, countdown.z+0.5], PRESETS.padTick("#FFD700"), { radius: 0.5, height: 0.8 });
    } catch(_){}
    countdown.secondsLeft -= 1;
    if (countdown.secondsLeft <= 0) { completeFinishCountdown(playerId); return; }
    showFinishCountdown(playerId, countdown.secondsLeft);
  }, LOBBY_CONFIG.ticksPerSecond);
  return true;
}
function cancelFinishCountdown(playerId, x, y, z, blockName) {
  // blockName may be undefined on teleport/death — only filter if provided and is finish
  if (blockName && !isFinishBlock(blockName)) return false;
  const pidStr = String(playerId);
  const countdown = finishCountdowns[pidStr];
  if (!countdown) {
    // pas de countdown mais on nettoie le pad tout de même
    const padsNoCd = finishPadState[pidStr];
    if (padsNoCd && x !== undefined) { padsNoCd.delete(padKey(x,y,z)); if (padsNoCd.size===0) delete finishPadState[pidStr]; }
    return false;
  }
  // retire ce pad précis du set
  if (x !== undefined && y !== undefined && z !== undefined) {
    const pads = finishPadState[pidStr];
    if (pads) { pads.delete(padKey(x,y,z)); if (pads.size > 0) return true; }
  } else {
    // appel sans coordonnées (mort/tp) → on vide tout
    const pads = finishPadState[pidStr];
    if (pads && pads.size > 0 && countdown.secondsLeft > 1) { /* on va cancel via defer anyway */ }
  }
  // encore sur un autre Finish Block → on n'annule pas
  const remainingPads = finishPadState[pidStr];
  if (remainingPads && remainingPads.size > 0) return true;
  // final-tick grace: if at 1s left, still complete instead of cancelling (same as lobby pads)
  if (countdown.secondsLeft <= 1) {
    try { if (typeof api.getHealth === "function") { const h = api.getHealth(playerId); if (Number.isFinite(h) && h <= 0) { delete finishCountdowns[pidStr]; delete finishPadState[pidStr]; clearFinishHud(playerId); return true; } } } catch(_){}
    try { if (isDowned(pidStr)) { delete finishCountdowns[pidStr]; delete finishPadState[pidStr]; clearFinishHud(playerId); return true; } } catch(_){}
    completeFinishCountdown(playerId); return true; }
  deferFinishCancellation(playerId, countdown);
  return true;
}
function handleFinishBlock(playerId, x, y, z, blockName) {
  // kept for backwards compat — now delegates to hold countdown
  return startFinishCountdown(playerId, x, y, z, blockName);
}

onBlockStandStart = (playerId, x, y, z, blockName) => {
  try {
    const b = boss();
    if (b.handleBlockStand(playerId, x, y, z, blockName)) {
      // Entrée arène boss: simuler dungeon-like immédiatement (vitesse/dégâts + clear quêtes)
      try { spawnMode.set(String(playerId), false); } catch(_){}
      try { ensureSurvivalGamemode(playerId); } catch(_){}
      try { applyBlessingOptions(playerId, baseClientOptions()); } catch(_){}
      try { api.setClientOption(playerId, "RightInfoText", []); } catch(_){}
      try { api.setClientOption(playerId, "groundArrowPath", null); } catch(_){}
      try { if (typeof api.clearDirectionArrow === "function") api.clearDirectionArrow(playerId, "quest-npc"); } catch(_){}
      return;
    }
  } catch(e) { reportErrorToOwner(e); }
  if (startFinishCountdown(playerId, x, y, z, blockName)) return;
  onPadStart(playerId, x, y, z, difficultyForPadBlock(blockName));
};

onBlockStandStop = (playerId, x, y, z, blockName) => {
  if (cancelFinishCountdown(playerId, x, y, z, blockName)) return;
  onPadStop(playerId, x, y, z, difficultyForPadBlock(blockName));
};

// ------------------------------------------------------------------ debug --
//
// A bug report is a screenshot plus numbers. These commands are the numbers.
// They read state and write nothing, and `/dbg templates` is the one that
// answers the only question a broken room raises: "can the server read the chunk
// you pointed me at".

const DEBUG_COMMANDS = {
  info: ["debug", "dbg", "info", "here", "where"],
  templates: ["templates", "template", "rooms", "src"],
  mem: ["mem", "memory", "leak"],
  seed: ["seed", "seedonly"],
  level: ["level", "dungeon", "dgn"],
  chests: ["chests", "chest", "loot", "keys"],
  blessings: ["blessings", "blessing", "rolls"],
  crafts: ["crafts", "craft", "recipes", "recipe"],
  shards: ["shards", "shard", "materials", "mats"],
  vider: ["vider", "empty", "clear", "vidercoffre", "emptychest", "clearchest"],
  boss: ["boss", "bosses", "arenaboss"],
};

function debugSay(playerId, message) {
  try {
    api.sendMessage(playerId, message);
  } catch (_) {
    // A debug command must never break the tick that carries it.
  }
}

function debugSayAll(playerId, lines) {
  for (let index = 0; index < lines.length; index += 1) debugSay(playerId, lines[index]);
}

function runDebugCommand(playerId, verb) {
  if (verb === "templates") {
    const rows = service().templatesReport();
    if (rows.length === 0) {
      debugSay(playerId, "[dbg] no level has been loaded yet — step on a pad first");
      return;
    }
    for (const row of rows) {
      const state = row.disabled ? "DISABLED" : row.loaded ? "loaded" : "NOT LOADED";
      debugSay(
        playerId,
        `[dbg] ${row.difficulty} · #${row.index} chunk ${row.chunk.join(",")}`
          + ` → block ${row.src.join(",")} · ${state}`,
      );
    }
    return;
  }
  if (verb === "mem") {
    const rows = service().memoryReport();
    if (rows.length === 0) {
      debugSay(playerId, "[dbg] no level has been loaded yet — step on a pad first");
      return;
    }
    for (const row of rows) {
      debugSay(
        playerId,
        `[dbg] ${row.difficulty} · layer ${row.chunkY === null ? "none" : row.chunkY} · room origin`
          + ` ${row.origin ? row.origin.x + "," + row.origin.y + "," + row.origin.z : "none"}`
          + ` · templates ${row.templates} (off ${row.disabled})`,
      );
      debugSay(
        playerId,
        `[dbg]   queued ${row.queued} · planned ${row.planned} · rooms ${row.placedInView}`
          + ` (${row.inFlight} in flight) · placed ${row.placed} · loading ${row.loading}`
          + ` · failed ${row.failures}`,
      );
    }
    return;
  }
  if (verb === "blessings") {
    // The whole mechanic, in the order a player lives it: the level, the points, then the
    // three lifetimes — what is permanent (and saved), what this run holds, what is still
    // counting down. It works outside a dungeon on purpose: a level is gained anywhere.
    const level = auraLevelOf(playerId);
    const key = accountKeyOf(playerId);
    const account = blessings().accountOf(key);
    const points = blessings().pointsFor(key, level);
    const offer = account.offer.length > 0 ? ` · ${account.offer.length} on offer` : "";
    const permanent = blessings().permanentOf(key);
    const run = blessings().runOf(key);
    const timed = blessings().timedOf(key);
    debugSay(playerId, `[dbg] aura level ${level}/${MAX_AURA_LEVEL} · ${points} point(s) · ${account.spent} spent${offer}`);
    debugSay(playerId, `[dbg] permanent (saved): ${effects.debugPermanent(permanent) || "none"} · ${effects.permanentSummary(permanent)}`);
    debugSay(playerId, `[dbg] this run: ${run.length > 0 ? run.map((entry) => entry.id).join(", ") : "none"}`
      + ` · timed: ${timed.length > 0 ? timed.map((entry) => `${entry.blessing.id} (${entry.endsAtTick - tickNow()} ticks)`).join(", ") : "none"}`);
    debugSay(playerId, `[dbg] session ${key} · last ${account.history.length} picked:`
      + (account.history.length > 0 ? ` ${account.history.map((entry) => `${entry.name} (${entry.rarity})`).join(", ")}` : " none"));
    debugSay(playerId, `[dbg] reroll cost: ${formatGold(rerollGoldCost(account.spent))} (base ${formatGold(REROLL_BASE_GOLD)} + ${formatGold(REROLL_GOLD_PER_BLESSING)}/blessing, ${account.spent} taken)`);
    debugSay(playerId, `[dbg] odds ${oddsOfTable()}`);
    return;
  }
  if (verb === "crafts") {
    debugSay(playerId, `[dbg] crafts: ${CRAFTS.length} recipes registered (shards -> materials -> armors + 72 weapons)`);
    for (const set of ARMOR_SETS) {
      debugSay(playerId, `[dbg] ${set.label} — mat: ${set.material} from ${set.shard} (tier ${set.tier})`);
    }
    for (const set of WEAPON_SETS) {
      debugSay(playerId, `[dbg] ${set.label} weapons (${set.weapons} types): Sword/Dagger/Spear/Club/Mace/Whip/Bow/Crossbow/${set.label === "Sanguine" || set.label === "Spectral" || set.label === "Geo" || set.label === "Astral" ? "Staff" : "Boomerang"} — mat ${set.material} (tier ${set.tier})`);
    }
    debugSay(playerId, `[dbg] Workbench: Amethite/Magmasteel/Rubellite/Serpentite (4 frag -> 1 ingot) + armor + weapons`);
    debugSay(playerId, `[dbg] Artisan Bench: Cursemetal/Kingly/Sanguine/Spectral/Geo/Astral/Voltplate + weapons`);
    debugSay(playerId, `[dbg] Example: 4 Amethite Fragment -> 1 Amethite | 2 Amethite+1 Stick -> Amethite Sword (dmg auto-scaled + elemental ability) | 5 Amethite+2 Iron Bar -> Amethite Helmet`);
    debugSay(playerId, `[dbg] Weapons: damage auto-updated (base x dealingMultiplier) + elemental abilities per set (Amethite burst, Magmasteel burn, Sanguine lifesteal...)`);
    return;
  }
  if (verb === "boss" && args[1] === "force") { try { boss().spawnBoss(); debugSay(playerId, `[dbg] boss forced spawn`); } catch(e){ debugSay(playerId, `[dbg] boss force error: ${e && e.message ? e.message : e}`);} return; }
  if (verb === "boss" && args[1] === "spawnfight") { try { const id=boss().forceSpawnFightForTest(); debugSay(playerId, `[dbg] fight mob id=${id||'null'}`);} catch(e){ debugSay(playerId, `[dbg] spawnfight error: ${e && e.message ? e.message : e}`);} return; }
  if (verb === "boss" && args[1] === "win") { try { boss().forceVictoryForTest(); debugSay(playerId, `[dbg] boss victory forced`);} catch(e){ debugSay(playerId, `[dbg] win error: ${e && e.message ? e.message : e}`);} return; }
  if (verb === "boss") {
    try {
      const s = boss().getState();
      const fmt = (v) => v===null ? "none" : String(v);
      const minLeft = s.nextBossTick ? Math.max(0, Math.ceil((s.nextBossTick - s.currentTick)/20)) : 0;
      debugSay(playerId, `[dbg] boss active=${s.bossActive} type=${fmt(s.bossType)} tick=${s.currentTick} next=${fmt(s.nextBossTick)} (${minLeft}s left) spawn=${fmt(s.bossSpawnTick)} close=${fmt(s.arenaCloseTick)}`);
      debugSay(playerId, `[dbg] platform ${BOSS_CONFIG.platform.center.join(",")} ${BOSS_CONFIG.platform.block} arena=${BOSS_CONFIG.arena.insidePos.join(",")} pending=${Object.keys(s.pendingRequests).length} arrows=${s.arrows.length}`);
      if (s.bossActive) debugSay(playerId, `[dbg] Boss is up — step on ${BOSS_CONFIG.platform.block} at ${BOSS_CONFIG.platform.center.join(",")} to enter`);
      if (s.fight) debugSay(playerId, `[dbg] fight mob=${fmt(s.fight.bossMobId)} entered=${(s.arenaEntered||[]).join(',') || 'none'}`);
      debugSay(playerId, `[dbg] dbg boss force / spawnfight / win`);
    } catch(e){ debugSay(playerId, `[dbg] boss error: ${e && e.message ? e.message : e}`); }
    return;
  }
  if (verb === "shards") {
    debugSay(playerId, `[dbg] shards in Crates -> materials -> armors`);
    for (const [shard, mat] of Object.entries(SHARD_TO_MATERIAL)) {
      debugSay(playerId, `[dbg] ${shard} -> ${mat}`);
    }
    debugSay(playerId, `[dbg] Common crates: Amethite/Magmasteel/Rubellite | Uncommon: +Serpentite/Sanguine/Spectral`);
    debugSay(playerId, `[dbg] Rare: +Geo/Voltite | Epic: +Astral/Comet/Raw Voltite | Legendary: Astral/Geo/Sanguine/Spectral`);
    debugSay(playerId, `[dbg] Open crates with keys from dungeon chests: Wooden->Common ... Diamond->Legendary`);
    return;
  }
  const report = service().reportOf(playerId);
  if (!report) {
    debugSay(playerId, "[dbg] you are not in a dungeon — step on a pad first");
    return;
  }
  if (verb === "chests") {
    // There is nothing to scan: a room's chests are in its build, and the code only meets
    // one when a player clicks it. What this prints is the state of the rule instead.
    debugSay(playerId, "[dbg] chests are `Chest` blocks, opened by clicking them: they become Air and drop a key.");
    debugSay(playerId, "[dbg] nothing is searched, so a chest anywhere in a room works.");
    return;
  }
  if (verb === "seed") {
    debugSay(playerId, `[dbg] ${report.difficulty.label} · layer ${report.chunkY === null ? "none" : report.chunkY}`);
    return;
  }
  debugSayAll(playerId, [
    `[dbg] ${report.difficulty.label} · layer ${report.chunkY === null ? "none" : report.chunkY} · tick ${report.ticks}`,
    `[dbg] you ${report.position.map((value) => Math.round(value * 10) / 10).join(", ")}`
      + ` · chunk ${report.chunk.x},${report.chunk.z}`
      + ` · origin ${report.origin ? report.origin.x + "," + report.origin.y + "," + report.origin.z : "none"}`,
    `[dbg] rooms planned ${report.planned} · queued ${report.queued} · placed ${report.placed}`
      + ` · templates ${report.templates} (off ${report.disabled})`,
    `[dbg] room example chunk ${report.exampleChunk ? report.exampleChunk.join(",") : "none"} — /dbg templates`,
    `[dbg] entrance chunk ${report.entrance.chunkX},${report.entrance.chunkY},${report.entrance.chunkZ}`
      + ` · ${report.entrance.loaded ? "loaded" : "NOT loaded"}`
      + ` · ${report.entrance.occupied ? "a room is there" : "empty"}`
      + ` · Bedrock ${report.entrance.bottomName || "unreadable"} / ${report.entrance.topName || "unreadable"}`,
    `[dbg] mobs · ${report.mobs.mobs} alive in ${report.mobs.rooms} room(s)`
      + ` · ${report.mobs.cleared} room(s) written clear`
      + (report.mobs.types.length > 0 ? ` · refused ${report.mobs.types.join("; ")}` : ""),
    `[dbg] room #${report.entrance.templateIndex === null ? "-" : report.entrance.templateIndex}`
      + ` · ${report.entrance.templateSource || "unreadable"}`
      + ` · floor block y ${report.entrance.floorBlockY === null ? "unknown" : report.entrance.floorBlockY}`
      + ` · failed ${report.entrance.failures}`,
  ]);
}

function findNearbyChestForVider(api, playerId, radius = 6) {
  let pos = null;
  try { pos = api.getPosition(playerId); } catch(_) { return null; }
  if (!pos || pos.length < 3) return null;
  const cx = Math.floor(pos[0]), cy = Math.floor(pos[1]), cz = Math.floor(pos[2]);
  for (let dy = -2; dy <= 3; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const x = cx+dx, y = cy+dy, z = cz+dz;
        try {
          const b = api.getBlock(x,y,z);
          if (b && typeof b === "string" && b.includes("Chest")) return [x,y,z];
        } catch(e) { reportErrorToOwner(e); }
      }
    }
  }
  return null;
}

function parseDebugCommand(raw) {
  const text = String(raw === undefined || raw === null ? "" : raw).trim();
  if (text.length === 0) return null;
  const parts = text.split(/\s+/);
  let head = parts[0].toLowerCase();
  if (head.startsWith("/")) head = head.slice(1);
  if (head.startsWith("!")) head = head.slice(1);
  for (const [verb, aliases] of Object.entries(DEBUG_COMMANDS)) {
    if (aliases.includes(head)) return verb;
  }
  // `/debug templates`: the word `debug` is the namespace, the next word the verb.
  if (head === "debug" || head === "dbg") {
    const next = (parts[1] || "info").toLowerCase();
    for (const [verb, aliases] of Object.entries(DEBUG_COMMANDS)) {
      if (aliases.includes(next)) return verb;
    }
    return "info";
  }
  return null;
}

function isOwner(playerId) {
  try { if (String(playerId) === OWNER_NAME) return true; } catch(_) {}
  try { const n = api.getEntityName(playerId); if (n === OWNER_NAME) return true; } catch(_) {}
  try { const oid = getOwnerId(); if (oid && String(oid) === String(playerId)) return true; } catch(_) {}
  return false;
}

playerCommand = (playerId, command) => {
  const raw = String(command === undefined || command === null ? "" : command).trim();
  const low = raw.toLowerCase();
  // -- Owner-only: /spawnboss [name] -- aleatoire si pas de name --
  {
    const stripped = low.replace(/^[/!]/, "").trim();
    if (stripped.startsWith("spawnboss")) {
      if (!isOwner(playerId)) {
        try { api.sendMessage(playerId, [{ str: "Unknown command.", style:{color:"#FF5555"}}]); } catch(_) {}
        return true;
      }
      const parts = raw.replace(/^[/!]/, "").trim().split(/\s+/);
      const requestedName = parts.slice(1).join(" ").trim() || null;
      try { boss().handleSpawnBossCommand(playerId, requestedName); } catch(e) { try { api.sendMessage(playerId, [{str:`[spawnboss] error: ${e && e.message ? e.message : e}`, style:{color:"#FF5555"}}]); } catch(_) {} }
      return true;
    }
  }
  if (low.startsWith("!vider") || low.startsWith("/vider") || low.startsWith("!empty") || low.startsWith("/empty") || low.startsWith("!clear") || low.startsWith("/clear") || low === "vider" || low === "empty" || low === "clear") {
    try {
      const parts = raw.split(/\s+/);
      let chestPos = null;
      if (parts.length >= 4) {
        const x = Number(parts[1]), y = Number(parts[2]), z = Number(parts[3]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) chestPos = [x,y,z];
      }
      if (!chestPos) chestPos = findNearbyChestForVider(api, playerId, 6);
      if (!chestPos) {
        debugSay(playerId, "[vider] no chest nearby — stand next to it or use: /vider x y z");
        return true;
      }
      try { crateClearChunked(api, chestPos, () => {}); } catch(_) { try { crateClearChest(api, chestPos); } catch(e) { reportErrorToOwner(e); } }
      debugSay(playerId, `[vider] emptying chest ${chestPos[0]},${chestPos[1]},${chestPos[2]} — 36 slots chunked (6/tick) to avoid Argument too large`);
      return true;
    } catch (e) {
      debugSay(playerId, `[vider] failed: ${e && e.message ? e.message : e}`);
      return true;
    }
  }
  const verb = parseDebugCommand(command);
  if (!verb) return;
  try {
    if (verb === "vider") {
      const chestPos = findNearbyChestForVider(api, playerId, 6);
      if (!chestPos) { debugSay(playerId, "[vider] no chest nearby — stand next to it"); return true; }
      try { crateClearChunked(api, chestPos, () => {}); } catch(_) { try { crateClearChest(api, chestPos); } catch(e) { reportErrorToOwner(e); } }
      debugSay(playerId, `[vider] emptying chest ${chestPos[0]},${chestPos[1]},${chestPos[2]} — chunked clear started`);
      return true;
    }
    runDebugCommand(playerId, verb);
  } catch (error) {
    debugSay(playerId, `[dbg] report failed: ${error && error.message ? error.message : "unknown error"}`);
  }
  return true;
};

// ------------------------------------------------------------------ shop --
//
// The game's own spawn is switched off in this world, so spawn is a place the code
// has to provide. It is one shop item, in a category of its own, and buying it is
// both the teleport and the way out of a dungeon.
//
// **Ending the dungeon is the point.** A player teleported out of their dungeon
// without telling the dungeon would still have a record: the next tick would read the
// chunk they now stand in and keep copying rooms around the spawn. Buying this item
// moves the player and forgets the dungeon in the same call, so nothing is ever
// generated for a player who is at spawn.

const SHOP_CATEGORY = "Utilities";
const SPAWN_ITEM = "Teleport to spawn";
const BOSS_GO_ITEM = "Go to Boss";

// -------------------------------------------------------------- blessings --
//
// A blessing is bought with a **point**, and a point is what an aura level gives. The shop is
// the whole interface: one tile to roll, and up to three tiles to choose from. Nothing is
// drawn in the world and nothing is written into a chunk — a blessing is a record on a
// player, not a block.
//
// Three lifetimes, and the owner's words for them:
//
//   - **permanent** — saved in a player database value (`BLESSING_DB_KEY`), read back and
//     applied on every reconnection. The stack is a map of counts, so ten copies really are
//     ten copies; the client options it produces are absolute, computed from the counts.
//   - **run** — lasts until the run ends: **death, leave, or teleport to spawn**. The world
//     keeps the list, and `endRun` is the only thing that drops it.
//   - **timed** — a potion effect, 30 s to 2 min, and nothing else. The engine ends it on
//     time; the world only reads its own clock to say what is still running.
//
// The tile is **per player** (`createShopItemForPlayer`): a tile that says "you have 3
// points" cannot be shared, and the game's own shop would otherwise show one player's count
// to everybody.

const BLESSING_CATEGORY = "Blessings";
const ROLL_ITEM = "Roll a Blessing";
const STATS_ITEM = "Stats";
/**
 * The keys of the three choice tiles, and **the only tiles that ever come and go**.
 *
 * A shop category shows every tile it has: there is no known way to hide one from the list,
 * and the engine has no `deleteShopItemForPlayer` at all. What it does have is
 * `resetShopItemForPlayer`, which **deletes this player's override** for a key — the tile
 * then falls back to whatever the category itself holds, and disappears when nothing does.
 * That is the documented way to take a tile away, so the choice tiles are created for the
 * offer and reset once the offer is over. The roll tile never moves, which is why the
 * category is never empty: a shop with no tiles left would be the "buttons disappear" bug.
 */
const CHOICE_KEYS = ["Choice 1", "Choice 2", "Choice 3"];
const REROLL_ITEM = "Reroll";
/**
 * The **custom currency** the points are shown in.
 *
 * `setCurrency` defines it for a player and puts it on the HUD, so a point is visible
 * without opening the shop. It is explicitly **not persistent** — the points are a session
 * thing, while the blessings themselves are what is saved.
 */
const POINTS_CURRENCY = "Blessing Point";
/**
 * **Where the permanent blessings live**: one player database value, written since the
 * owner asked for the stack to survive a reconnection.
 *
 * It is a database value (per player, keyed by `getPlayerDbId` in the game's own storage) and
 * not a world variable, because a world variable is shared by everybody and would hand one
 * player's stack to the next one who joined.
 *
 * The value is written **only when it changes** — a choice of a permanent blessing, or a
 * choice that spends a point. Reading it happens once, on a join.
 */
const BLESSING_DB_KEY = "dungeonBreak.blessings.v1";

/** The bookkeeping, created once for the world. In memory only, by the owner's rule. */
let blessingService = null;

function blessings() {
  if (!blessingService) blessingService = createBlessingService({});
  return blessingService;
}

// ------------------------------- ranks ------------------------------------
let ranksService = null;
function ranks() {
  if (!ranksService) ranksService = createRanksService({ api, log: (m)=>{ try{ api.log(m);} catch(e) { reportErrorToOwner(e); } } });
  return ranksService;
}
// map hex -> closest allowed nameColour (fallback if colorInLobbyLeaderboard not supported)
function hexToNameColour(hex) {
  const table = {
    "#FF0000": "red", "#FF1A1A": "red", "#FF3B30": "red", "#C0392B": "red", "#E74C3C": "red",
    "#00FF00": "lime", "#2ECC71": "lime", "#1ABC9C": "green", "#AAAAAA": "default", "#BDC3C7": "default",
    "#FFFF00": "yellow", "#F1C40F": "yellow", "#F39C12": "orange",
    "#0000FF": "blue", "#3498DB": "blue", "#5DADE2": "aqua", "#A569BD": "purple", "#7D3C98": "purple", "#E67E22": "orange",
  };
  const up = String(hex).toUpperCase();
  if (table[up]) return table[up];
  // heuristic
  if (up.includes("FF3B") || up.includes("E74")) return "red";
  if (up.includes("2ECC") || up.includes("1ABC")) return "green";
  if (up.includes("349") || up.includes("5DA")) return "aqua";
  if (up.includes("A569") || up.includes("7D3C")) return "purple";
  if (up.includes("F39") || up.includes("F1C")) return "yellow";
  return "default";
}
function applyRankVisuals(playerId) {
  const rank = ranks().getDisplayRank(playerId);
  const color = rank ? rank.color : "";
  const nameColour = rank ? hexToNameColour(rank.color) : "default";
  try {
    // leaderboard color for everyone seeing this player
    if (typeof api.setTargetedPlayerSettingForEveryone === "function") {
      try { api.setTargetedPlayerSettingForEveryone(playerId, "colorInLobbyLeaderboard", color || "", true); } catch(e) { reportErrorToOwner(e); }
      try { api.setTargetedPlayerSettingForEveryone(playerId, "nameColour", nameColour, true); } catch(e) { reportErrorToOwner(e); }
      // nametag (optional) — show prefix as subtitle? minimal
      if (rank) {
        try { api.setTargetedPlayerSettingForEveryone(playerId, "nameTagInfo", { content: [{str: api.getEntityName(playerId) || String(playerId), style:{color:"white"}}], subtitle: [{str: rank.prefix, style:{color: rank.color}}], backgroundColor: "#00000088" }, true); } catch(e) { reportErrorToOwner(e); }
      } else {
        try { api.setTargetedPlayerSettingForEveryone(playerId, "nameTagInfo", { content: [{str: api.getEntityName(playerId) || String(playerId), style:{color:"white"}}] }, true); } catch(e) { reportErrorToOwner(e); }
      }
    }
  } catch(e) { reportErrorToOwner(e); }
}
function refreshRanksShop(playerId) {
  const avail = ranks().getAvailableRanks(playerId);
  const display = ranks().getDisplayRank(playerId);
  const currentLabel = display ? display.label : "NONE";
  // dropdown options: NONE + available labels (unique), sorted by rank sort
  const sorted = [...avail].sort((a,b)=> (a.sort||0)-(b.sort||0));
  const options = [NONE_RANK_ID, ...sorted.map(r=> r.label)];
  // keep NONE first, rest sorted; but ensure uniqueness
  const uniq = [...new Set(options)];
  try {
    // Rank now lives in Utilities (unified category)
    api.createShopItemForPlayer(playerId, SHOP_CATEGORY, "Rank", {
      image: "Crown",
      customTitle: "Ranks",
      description: `Current: ${currentLabel}`,
      buyButtonText: "Select",
      cost: 0,
      canBuy: true,
      sortPriority: 5,
      userInput: { type: "dropdown", dropdownOptions: uniq, shouldResetSelectionOnOptionsChange: false, initialValue: currentLabel },
    });
  } catch(e){ try{ api.log(`[Ranks] shop failed ${e && e.message}`);} catch(e) { reportErrorToOwner(e); } }
}
function handleRankUnlocks(playerId, newly) {
  if (!newly || newly.length===0) return;
  for (const r of newly) {
    api.sendMessage(playerId, [cStr("Rank ", MSG_COLORS.white), cStr(r.prefix, r.color)])
  }
  refreshRanksShop(playerId);
}
let rankTickCounter = 0;

/**
 * The key an account is held under **for this session**.
 *
 * The **permanent** stack is the exception: it is saved under the game's permanent player id
 * (`permanentKeyOf`), which is the only thing that survives a reconnection. Points, offers
 * and the run's blessings are keyed by the session, because they must not survive one.
 */
function accountKeyOf(playerId) {
  return String(playerId);
}

/**
 * The permanent key: the game's own id for this player, stable across sessions.
 *
 * `getPlayerDbId` is documented as "their permanent identifier that doesn't change when
 * leaving and re-entering". When the game cannot answer, the session id is used instead: the
 * save is then lost rather than shared, which is the safe way to fail.
 */
function permanentKeyOf(playerId) {
  try {
    const id = api.getPlayerDbId(playerId);
    if (id !== undefined && id !== null && String(id).length > 0) return `db:${id}`;
  } catch (_) {
    // Nothing to do: a save that cannot be named is a save that is not written.
  }
  return `session:${playerId}`;
}

/** Tracks potion effects given *during this run* — so we only clear what **we** gave, not what was already there. */
const sessionPotionEffects = new Map(); // playerId -> Set<effectName>
function getSessionEffects(playerId) {
  let set = sessionPotionEffects.get(String(playerId));
  if (!set) { set = new Set(); sessionPotionEffects.set(String(playerId), set); }
  return set;
}
function hadEffectBefore(playerId, effectName) {
  try {
    if (typeof api.getEffects === "function") {
      const list = api.getEffects(playerId);
      if (Array.isArray(list) && list.includes(effectName)) return true;
    }
    if (typeof api.hasEffect === "function" && api.hasEffect(playerId, effectName)) return true;
  } catch(e) { reportErrorToOwner(e); }
  return false;
}
function rememberSessionEffect(playerId, effectName) {
  if (!effectName) return;
  if (hadEffectBefore(playerId, effectName)) return; // was already there — not ours to clear
  getSessionEffects(playerId).add(effectName);
}

/** The aura level of a player, from the game. `1` when the game cannot say. */
function auraLevelOf(playerId) {
  try {
    const info = api.getAuraInfo(playerId);
    if (info && Number.isFinite(info.level)) return info.level;
  } catch (_) {
    // Nothing to do: a level that cannot be read is the level of a fresh player.
  }
  return 1;
}
function totalAuraOf(playerId) {
  try {
    const info = api.getAuraInfo(playerId);
    if (info && Number.isFinite(info.totalAura)) return info.totalAura;
    if (info && Number.isFinite(info.aura)) return info.aura;
  } catch(_){}
  return null;
}
// XP (aura) save — survit à la mort native Bloxd qui retire de l'XP
const savedAura = new Map(); // pidStr -> totalAura max vu
function saveXpForPlayer(playerId) {
  try {
    const cur = totalAuraOf(playerId);
    if (cur === null || !Number.isFinite(cur)) return;
    const k = String(playerId);
    const prev = savedAura.get(k);
    if (prev === undefined || cur > prev) savedAura.set(k, cur);
  } catch(_){}
}
function restoreXpIfNeeded(playerId) {
  const k = String(playerId);
  const saved = savedAura.get(k);
  if (saved === undefined) return;
  try {
    const cur = totalAuraOf(playerId);
    if (cur === null || !Number.isFinite(cur)) return;
    if (saved > cur) {
      if (typeof api.setTotalAura === "function") api.setTotalAura(playerId, saved);
      else if (typeof api.setAuraLevel === "function") api.setAuraLevel(playerId, Math.floor(saved / (AURA_PER_LEVEL || 50)));
      else if (typeof api.applyAuraChange === "function") api.applyAuraChange(playerId, saved - cur);
      // keep saved as is (max)
    } else if (cur > saved) {
      // legitimate gain after restore window — update saved
      savedAura.set(k, cur);
    }
  } catch(_){}
}

/** The game's clock, in ticks, for the timed blessings. */
function tickNow() {
  try {
    if (typeof api.now === "function") return Math.floor(api.now() / 50);
  } catch (_) {
    // Fall through to the scheduler's own count.
  }
  return 0;
}

/**
 * What a player has, as one short line: the level and the points.
 *
 * The odds **used to be here** and are gone: the owner called the tile overloaded, and a
 * player who wants them has `/dbg blessings`. Two numbers, one line, that is the tile.
 */
function blessingSummary(playerId, level) {
  const points = blessings().pointsFor(accountKeyOf(playerId), level);
  return `Aura level ${level} · ${points} point${points === 1 ? "" : "s"}`;
}

/**
 * Shows the points on the HUD as the custom currency they are.
 *
 * `setCurrency` defines it — one call — and `setCurrencyAmount` moves it. Both are wrapped:
 * a currency the game refuses is a missing HUD line, while an exception on a join is not.
 * `persistent: false` is the owner's rule written where it is enforced.
 */
function statsDescriptionOf(playerId) {
  try {
    const key = accountKeyOf(playerId);
    const cur = effects.optionsFrom(blessings().permanentOf(key), blessings().runOf(key), effects.BASE_CLIENT_OPTIONS);
    const base = effects.BASE_CLIENT_OPTIONS;
    const lines = [];
    const green = "#55FF55", red = "#FF5555", gray = "#AAAAAA", gold="#FFD700", aqua="#55FFFF";
    const pct = (v) => Math.round(v*100);
    // Damage dealt
    const deal = cur.dealingDamageMultiplier ?? base.dealingDamageMultiplier;
    const dealPct = pct(deal);
    const dealCol = deal > base.dealingDamageMultiplier ? green : deal < base.dealingDamageMultiplier ? red : gray;
    lines.push({str:`Damage Dealt: ${dealPct}%\n`, style:{color: dealCol}});
    // Damage taken (lower is better)
    const take = cur.receivingDamageMultiplier ?? base.receivingDamageMultiplier;
    const takePct = pct(take);
    const takeCol = take < base.receivingDamageMultiplier ? green : take > base.receivingDamageMultiplier ? red : gray;
    lines.push({str:`Damage Taken: ${takePct}%\n`, style:{color: takeCol}});
    // Max Health
    const hp = cur.maxHealth ?? base.maxHealth;
    const hpBase = base.maxHealth;
    const hpCol = hp > hpBase ? green : hp < hpBase ? red : gray;
    const hpDiff = hp - hpBase;
    const hpSign = hpDiff > 0 ? ` (+${hpDiff})` : hpDiff < 0 ? ` (${hpDiff})` : "";
    lines.push({str:`Max Health: ${hp}${hpSign}\n`, style:{color: hpCol}});
    // Speed
    const spd = cur.speedMultiplier ?? base.speedMultiplier;
    const spdPct = pct(spd);
    const spdCol = spd > base.speedMultiplier ? aqua : spd < base.speedMultiplier ? red : gray;
    lines.push({str:`Speed: ${spdPct}%\n`, style:{color: spdCol}});
    // Regen
    const regen = cur.healthRegenAmount ?? base.healthRegenAmount;
    const regenBase = base.healthRegenAmount;
    const regenCol = regen > regenBase ? green : regen < regenBase ? red : gray;
    lines.push({str:`Health Regen: ${regen}\n`, style:{color: regenCol}});
    // Luck — rare stat, 0-30%
    const luck = cur.luck ?? base.luck ?? 0;
    const luckBase = base.luck ?? 0;
    const luckPct = pct(luck);
    const luckCol = luck > luckBase ? gold : gray;
    lines.push({str:`Luck: ${luckPct}%\n`, style:{color: luckCol}});
    // Wall climb (bonus rare)
    if (cur.canClimbWalls) lines.push({str:`Wall Climb: ON\n`, style:{color: gold}});
    else if (base.canClimbWalls) lines.push({str:`Wall Climb: OFF\n`, style:{color: gray}});
    // If nothing changed, still show base line count
    return lines;
  } catch(_) { return [{str:"No stats\n", style:{color:"#AAAAAA"}}]; }
}

function showPoints(playerId, points) {
  api.setCurrency(playerId, POINTS_CURRENCY, {
    amount: points,
    icon: "fa-solid fa-star",
    iconColour: "orange",
    persistent: false,
  });
  api.setCurrencyAmount(playerId, POINTS_CURRENCY, points, "Blessing");
}

/**
 * Removes this player's override of a tile, which is how a tile is taken away.
 *
 * `resetShopItemForPlayer` deletes the per-player item and does **nothing** if this player
 * has none — the documented behaviour, and the reason it can be called blind on every
 * refresh.
 */
function removePlayerTile(playerId, itemKey) {
  api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, itemKey);
  return true;
}

/**
 * Draws this player's blessing tiles: the roll, and the offer when there is one.
 *
 * **The roll is the one tile that always exists**, so the category is never empty — the
 * shop bug the owner reported was a category being emptied. While an offer is live, three
 * `Choose` tiles join it; when the offer ends they are **deleted** with
 * `resetShopItemForPlayer`, not hidden.
 */
function refreshBlessingTiles(playerId) {
  const key = accountKeyOf(playerId);
  blessings().pruneTimed(key, tickNow());
  const level = auraLevelOf(playerId);
  const points = blessings().pointsFor(key, level);
  const account = blessings().accountOf(key);
  const offer = account.offer;
  showPoints(playerId, points);
  const atSpawn = spawnMode.get(String(playerId)) === true;
  const inBossArena = isInBossArena(playerId);

  // ── Boss arena: pas de blessings du tout (même pas Stats) ──
  if (inBossArena) {
    try { api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, ROLL_ITEM); } catch(_){}
    CHOICE_KEYS.forEach((k) => { try { api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, k); } catch(_){} });
    try { api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, STATS_ITEM); } catch(_){}
    try { api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, REROLL_ITEM); } catch(_){}
    try { api.configureShopCategoryForPlayer(playerId, BLESSING_CATEGORY, { customTitle: "Blessings", redDot: false }); } catch(_){}
    return points;
  }

  // ── Spawn: on garde le nom \"Blessings\" mais seul Stats reste ──
  if (atSpawn) {
    try { api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, ROLL_ITEM); } catch(_){}
    CHOICE_KEYS.forEach((k) => { try { api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, k); } catch(_){} });
    try { api.resetShopItemForPlayer(playerId, BLESSING_CATEGORY, REROLL_ITEM); } catch(_){}
    // Stats — seul bouton visible au spawn
    try {
      api.createShopItemForPlayer(playerId, BLESSING_CATEGORY, STATS_ITEM, {
        image: "Book",
        customTitle: "Stats",
        description: statsDescriptionOf(playerId),
        canBuy: false,
        redDot: false,
        sortPriority: 30,
      });
    } catch (error) { logShopFailure(STATS_ITEM, error); }
    try { api.configureShopCategoryForPlayer(playerId, BLESSING_CATEGORY, { customTitle: "Blessings", redDot: false }); } catch(_){}
    return points;
  }

  // ── Donjon: comportement normal ──
  try {
    api.createShopItemForPlayer(playerId, BLESSING_CATEGORY, ROLL_ITEM, offer.length > 0
      ? {
        image: "Beacon",
        customTitle: "Select one of the three",
        description: `${blessingSummary(playerId, level)} · the point is on the table`,
        canBuy: false,
        redDot: false,
        sortPriority: 10,
      }
      : {
        image: "Beacon",
        customTitle: "Roll a Blessing",
        description: blessingSummary(playerId, level),
        buyButtonText: "Roll",
        cost: 0,
        canBuy: points > 0,
        redDot: points > 0,
        sortPriority: 10,
        onBoughtMessage: "Rolling...",
      });
  } catch (error) { logShopFailure(ROLL_ITEM, error); }

  CHOICE_KEYS.forEach((itemKey, position) => {
    const draw = offer[position];
    if (!draw) { removePlayerTile(playerId, itemKey); return; }
    try { api.createShopItemForPlayer(playerId, BLESSING_CATEGORY, itemKey, choiceTile(draw, position)); } catch (error) { logShopFailure(itemKey, error); }
  });

  try {
    api.createShopItemForPlayer(playerId, BLESSING_CATEGORY, STATS_ITEM, {
      image: "Book",
      customTitle: "Stats",
      description: statsDescriptionOf(playerId),
      canBuy: false,
      redDot: false,
      sortPriority: 30,
    });
  } catch (error) { logShopFailure(STATS_ITEM, error); }

  try {
    const spent = account.spent | 0;
    const cost = rerollGoldCost(spent);
    const gold = getGoldAmount(playerId);
    const hasGold = gold === null ? true : (Number.isFinite(gold) && gold >= cost);
    const canReroll = offer.length > 0 && hasGold;
    api.createShopItemForPlayer(playerId, BLESSING_CATEGORY, REROLL_ITEM, {
      image: "Compass",
      customTitle: "Reroll Blessings",
      description: offer.length > 0
        ? [
            { str: `Reroll the 3 choices — ${cost} gold\n`, style: { color: hasGold ? "#FFD700" : "#FF5555", fontWeight: "bold" } },
            { str: `Price ↑ with blessings taken (${spent} taken)\n`, style: { color: "#AAAAAA" } },
            { str: hasGold ? "Click to reroll" : `Need ${cost} gold (have ${gold|0})`, style: { color: hasGold ? "#55FF55" : "#FF5555" } },
          ]
        : [
            { str: `Reroll — ${cost} gold\n`, style: { color: "#AAAAAA" } },
            { str: "Roll first, then reroll for new choices\n", style: { color: "#777777" } },
            { str: `Price ↑ with blessings taken (${spent} taken)`, style: { color: "#555555" } },
          ],
      buyButtonText: offer.length > 0 ? `Reroll (${cost} gold)` : "No offer",
      cost: 0,
      canBuy: canReroll,
      redDot: canReroll,
      sortPriority: 20,
    });
  } catch (error) { logShopFailure(REROLL_ITEM, error); }

  try {
    api.configureShopCategoryForPlayer(playerId, BLESSING_CATEGORY, {
      customTitle: offer.length > 0 ? "Select one" : "Blessings",
      redDot: offer.length > 0 || points > 0,
    });
  } catch (_) {}
  return points;
}

/** One log line per refused tile. A shop is a convenience; it is never a crash. */
function logShopFailure(itemKey, error) {
  try {
    api.log(`[Dungeon] blessing item "${itemKey}" could not be created: ${error && error.message ? error.message : error}`);
  } catch (_) {
    // Nothing left to do.
  }
}

// ------------------------------------------------------- client options --
//
// Every number a blessing changes is a **client option**: the owner asked for the effects to
// be client options, and the ones that are not (a potion effect) are the timed scope. They
// are recomputed from scratch on every change, permanent stack **plus** the run's bonuses,
// so a run ending can never leave a +0.3 speed behind.

/**
 * Applies the client options the current blessings produce.
 *
 * `base` is what this player would have with no blessing at all: the world's own options
 * (respawn, aura scale) and the engine's defaults for health, speed, damage. Each layer is
 * computed by `effects.js`, which is pure, so the sum is testable without a game.
 */
const blessingDamageCache = new Map(); // playerId -> { dealing, receiving }

function refreshDamageCache(playerId, options) {
  blessingDamageCache.set(String(playerId), {
    dealing: Number.isFinite(options.dealingDamageMultiplier) ? options.dealingDamageMultiplier : 1,
    receiving: Number.isFinite(options.receivingDamageMultiplier) ? options.receivingDamageMultiplier : 1,
  });
}

function dealingMultiplierOf(playerId) {
  const cached = blessingDamageCache.get(String(playerId));
  if (cached && Number.isFinite(cached.dealing)) return cached.dealing;
  const key = accountKeyOf(playerId);
  const opts = effects.optionsFrom(blessings().permanentOf(key), blessings().runOf(key), {});
  return Number.isFinite(opts.dealingDamageMultiplier) ? opts.dealingDamageMultiplier : 1;
}
function receivingMultiplierOf(playerId) {
  const cached = blessingDamageCache.get(String(playerId));
  if (cached && Number.isFinite(cached.receiving)) return cached.receiving;
  const key = accountKeyOf(playerId);
  const opts = effects.optionsFrom(blessings().permanentOf(key), blessings().runOf(key), {});
  return Number.isFinite(opts.receivingDamageMultiplier) ? opts.receivingDamageMultiplier : 1;
}
function armorDefenseReductionOf(playerId) {
  const v = armorTempDefense(playerId); if (Number.isFinite(v) && v>0) return v;
  return 0;
}

function applyBlessingOptions(playerId, base = {}) {
  const key = accountKeyOf(playerId);
  if (spawnMode.get(String(playerId)) === true) {
    let spawnOpts = effects.optionsFrom(blessings().permanentOf(key), [], base);
    const baseSpeed = 1;
    const clampSpeed = Math.max(baseSpeed, spawnOpts.speedMultiplier ?? baseSpeed);
    spawnOpts = { ...spawnOpts, speedMultiplier: clampSpeed, runningSpeed: Math.max(7, spawnOpts.runningSpeed ?? 7), walkingSpeed: Math.max(4, spawnOpts.walkingSpeed ?? 4) };
    const luckSpawn = spawnOpts.luck || 0;
    try { if (!api._luckCache) api._luckCache = {}; api._luckCache[String(playerId)] = luckSpawn; } catch(_){}
    const { luck: _luckSpawn, ...clientSpawnOpts } = spawnOpts;
    api.setClientOptions(playerId, clientSpawnOpts);
    refreshDamageCache(playerId, spawnOpts);
    refreshWeaponStats(api, playerId, spawnOpts.dealingDamageMultiplier ?? 1);
    return spawnOpts;
  }
  const options = effects.optionsFrom(blessings().permanentOf(key), blessings().runOf(key), base);
  const luckVal = options.luck || 0;
  try { if (!api._luckCache) api._luckCache = {}; api._luckCache[String(playerId)] = luckVal; } catch(_){}
  const { luck: _luck, ...clientOpts } = options;
  api.setClientOptions(playerId, clientOpts);
  refreshDamageCache(playerId, options);
  refreshWeaponStats(api, playerId, options.dealingDamageMultiplier ?? 1);
  return options;
}

/**
 * The world's own client options, the ones a join always sends.
 *
 * `autoRespawn` is deliberately absent: the owner removed it because of a game bug, and only
 * the delay is set now. The aura scale is here for the same reason as the respawn delay —
 * both are per player and neither survives a reconnection.
 */
function baseClientOptions() {
  return {
    secsToRespawn: 0,
    auraPerLevel: AURA_PER_LEVEL,
    maxAuraLevel: MAX_AURA_LEVEL,
  };
}

/** Puts a timed blessing on the player, through the engine's own effect timer. Uses api.applyEffect — visible icon + timer, as requested. */
function applyTimedEffect(playerId, blessing) {
  // Allow in spawn except Speed (would re-introduce slowdown navigation issue)
  const effectProbe = effects.timedEffectOf(blessing);
  if (effectProbe && effectProbe.effectName === "Speed" && spawnMode.get(String(playerId)) === true) return false;
  const effect = effects.timedEffectOf(blessing);
  if (!effect) return false;
  // Remember only if it wasn't already there — we must not clear a pre-existing effect later
  const shouldTrack = !hadEffectBefore(playerId, effect.effectName);
  api.applyEffect(playerId, effect.effectName, effect.durationMs, { inbuiltLevel: effect.level });
  if (shouldTrack) rememberSessionEffect(playerId, effect.effectName);
  return true;
}

/** Puts a run's lasting potion effect on the player (Thorns). Indefinite until we clear it. */
function applyRunEffect(playerId, effect) {
  if (effect && effect.effectName === "Speed" && spawnMode.get(String(playerId)) === true) return false;
  const shouldTrack = !hadEffectBefore(playerId, effect.effectName);
  try {
    api.applyEffect(playerId, effect.effectName, null, { inbuiltLevel: effect.level });
    if (shouldTrack) rememberSessionEffect(playerId, effect.effectName);
    return true;
  } catch (error) {
    try {
      api.log(`[Dungeon] the ${effect.effectName} effect could not be applied: ${error && error.message ? error.message : error}`);
    } catch(e) { reportErrorToOwner(e); }
    return false;
  }
}

// ----------------------------------------------------------- the save --
//
// One database value per player, holding `{"blessing_id": count}`. Read once on a join,
// written only when the stack changes. A save that cannot be read is an **empty** stack, not
// a crash: a corrupted value must cost a player their permanents, never their session.

/** Reads the permanent stack of a player from the game's database. */
function loadPermanent(playerId) {
  let raw = null;
  try {
    raw = api.getPlayerDbValue(playerId, BLESSING_DB_KEY);
  } catch (error) {
    try {
      api.log(`[Dungeon] the blessings of ${playerId} could not be read: ${error && error.message ? error.message : error}`);
    } catch (_) {
      // Nothing left to do: an empty stack is the safe answer.
    }
    return {};
  }
  return effects.readPermanentSave(raw);
}

/** Writes the permanent stack of a player. Called once per change, never per tick. */
function savePermanent(playerId, counts) {
  try {
    api.setPlayerDbValue(playerId, BLESSING_DB_KEY, effects.saveOf(counts));
    return true;
  } catch (error) {
    try {
      api.log(`[Dungeon] the blessings of ${playerId} could not be saved: ${error && error.message ? error.message : error}`);
    } catch (_) {
      // The blessing still applies for this session; only the next one loses it.
    }
    return false;
  }
}

// ------------------------------------------------------------- the run --

/**
 * **A run ends here**: every `run` blessing and every `timed` one is dropped, and every
 * client option is recomputed so only the permanent stack is left.
 *
 * Death, leave and teleport to spawn all end at this function, which is the owner's list. It
 * is safe to call when there is no run: nothing is applied, nothing is written, and the
 * permanent stack is re-applied for good measure.
 */
/**
 * Takes off every potion effect the session was holding, without touching the permanent stack.
 * ONLY clears effects *we* gave via api.applyEffect during this game — never what was already there.
 * Uses the sessionPotionEffects set populated at apply time (checked via api.getEffects/hasEffect).
 */
function dropSessionEffects(playerId) {
  const tracked = sessionPotionEffects.get(String(playerId));
  if (tracked && tracked.size > 0) {
    for (const effectName of [...tracked]) {
      try { api.removeEffect(playerId, effectName); } catch(e) { reportErrorToOwner(e); }
    }
    // keep set until forget/clearRun fully drops it — endRun will delete below
    return;
  }
  // Fallback for old saves / no tracking yet: remove what the blessing service says we hold
  const key = accountKeyOf(playerId);
  const run = blessings().runOf(key);
  for (const effect of effects.runEffects(run)) {
    try { api.removeEffect(playerId, effect.effectName); } catch(e) { reportErrorToOwner(e); }
  }
  for (const entry of blessings().timedOf(key)) {
    const effect = effects.timedEffectOf(entry.blessing);
    if (!effect) continue;
    try { api.removeEffect(playerId, effect.effectName); } catch(e) { reportErrorToOwner(e); }
  }
}
function clearSessionEffectsTracking(playerId) {
  sessionPotionEffects.delete(String(playerId));
}

function endRun(playerId, reason) {
  const key = accountKeyOf(playerId);
  dropSessionEffects(playerId);
  const dropped = blessings().clearRun(key);
  clearSessionEffectsTracking(playerId);
  const hadSomething = dropped.run.length > 0 || dropped.timed.length > 0;
  applyBlessingOptions(playerId, baseClientOptions());
  if (hadSomething && reason) {
    try {
      if (Array.isArray(reason)) api.sendMessage(playerId, reason);
      else if (typeof reason === "string" && reason.trim()) api.sendMessage(playerId, [cStr(reason, MSG_COLORS.gray)]);
      else if (reason) api.sendMessage(playerId, reason);
    } catch(e) { reportErrorToOwner(e); }
  }
  return dropped;
}

/**
 * Applies one blessing to a player, once, when it is chosen.
 *
 * The three scopes are three different things to do, and this is the only place that decides
 * which — the catalogue says what the blessing is, `effects.js` says what it adds up to, and
 * the world does the calls.
 */
function applyBlessing(playerId, blessing, rarity) {
  const key = accountKeyOf(playerId);
  const scope = effects.scopeKeyOf(blessing);
  if (scope === "permanent") {
    const counts = blessings().addPermanent(key, blessing);
    // **Saved before it is applied**: a player who leaves one tick after the choice keeps
    // what they paid for.
    savePermanent(playerId, counts);
    applyBlessingOptions(playerId, baseClientOptions());
    return { scope, counts };
  }
  if (scope === "timed") {
    const effect = effects.timedEffectOf(blessing);
    blessings().addTimed(key, blessing, tickNow() + Math.ceil((effect ? effect.durationMs : 0) / 50));
    applyTimedEffect(playerId, blessing);
    return { scope, effect };
  }
  // The run: recorded, then applied as bonuses. A potion effect with no duration is a run
  // effect (Thorns), so it is applied for the whole run and removed by `endRun`.
  blessings().addRun(key, blessing);
  applyBlessingOptions(playerId, baseClientOptions());
  for (const effect of effects.runEffects([blessing])) applyRunEffect(playerId, effect);
  return { scope };
}

/** Minimal announcement: styled line + points left, no spam. */
function announceBlessing(playerId, blessing, rarity, pointsLeft) {
  api.sendMessage(playerId, rollMessage(blessing, rarity))
  // Second line: rarity color + points left (minimal, keeps "points left" for tests)
  api.sendMessage(playerId, [
      cStr(rarity.label, rarity.textColour || rarity.colour || MSG_COLORS.gold),
      cStr(` · ${pointsLeft} point${pointsLeft===1?"":"s"} left`, MSG_COLORS.white),
    ])
  // The middle of the screen, big: the rarity is what a player reads first.
  try {
    api.queueMiddleTextUpper(playerId, [{ str: announcementOf(blessing, rarity), style: { color: rarity.textColour } }], 2500);
  } catch (_) {
    // The message and the card carry the news; a missing banner is not a lost choice.
  }
  try {
    const card = cardFor(blessing, rarity);
    api.sendTopRightHelper(playerId, card.icon, card.text, card.opts);
  } catch (_) {
    // Same: the choice happened.
  }
}

/**
 * Rolls: lays three blessings out and **reserves** the point that will pay for the pick.
 *
 * A roll with no point is refused with a message, and a roll while an offer is open re-shows
 * that offer instead of redrawing it — otherwise a player could roll, look, and roll again
 * until the three were good.
 */
function rollBlessing(playerId) {
  if (isAtSpawn(playerId)) {
    try { api.sendMessage(playerId, [cStr("Cannot roll Blessings at spawn — enter a dungeon first", MSG_COLORS.red)]); } catch(_){}
    try { refreshBlessingTiles(playerId); } catch(_){}
    return false;
  }
  const key = accountKeyOf(playerId);
  const level = auraLevelOf(playerId);
  const offer = blessings().roll(key, level);
  refreshBlessingTiles(playerId);
  if (!offer) {
    return false;
  }
  return true;
}

/**
 * Rerolls the current offer with gold — price scales with blessings already taken.
 * Does not spend a point, only gold. Replaces the 3 choices.
 */
function rerollBlessing(playerId) {
  if (isAtSpawn(playerId)) {
    try { api.sendMessage(playerId, [cStr("Cannot reroll Blessings at spawn — enter a dungeon first", MSG_COLORS.red)]); } catch(_){}
    try { refreshBlessingTiles(playerId); } catch(_){}
    return false;
  }
  const key = accountKeyOf(playerId);
  const account = blessings().accountOf(key);
  if (account.offer.length === 0) {
    try { api.sendMessage(playerId, [cStr("No Blessing offer to reroll — roll first", MSG_COLORS.gray)]); } catch(_){}
    refreshBlessingTiles(playerId);
    return false;
  }
  const spent = account.spent | 0;
  const cost = rerollGoldCost(spent);
  const gold = getGoldAmount(playerId);
  if (gold !== null && (!Number.isFinite(gold) || gold < cost)) {
    try { api.sendMessage(playerId, [cStr(`Need ${formatGold(cost)} to reroll (have ${formatGold(gold|0)})`, MSG_COLORS.red)]); } catch(_){}
    refreshBlessingTiles(playerId);
    return false;
  }
  if (gold !== null && Number.isFinite(gold)) {
    if (!spendGold(playerId, cost)) {
      try { api.sendMessage(playerId, [cStr("Not enough gold to reroll", MSG_COLORS.red)]); } catch(_){}
      refreshBlessingTiles(playerId);
      return false;
    }
  }
  const newOffer = blessings().rerollOffer(key);
  if (!newOffer) {
    refreshBlessingTiles(playerId);
    return false;
  }
  refreshBlessingTiles(playerId);
  try { api.sendMessage(playerId, [cStr(`Rerolled blessings for ${formatGold(cost)}`, MSG_COLORS.gold)]); } catch(_){}
  return true;
}

/**
 * Chooses one of the three: **this is the point being spent**, and the blessing is applied.
 *
 * The service refuses anything that is not one of the offered blessings — a stale tile, a
 * card clicked after the offer was consumed — so the shop can never be charged for a choice
 * that was not on screen. Then the tiles go **back to their normal state**, the point on the
 * HUD moves, and the shop is **closed**: the pick is final.
 */
function chooseBlessing(playerId, position) {
  if (isAtSpawn(playerId)) {
    try { api.sendMessage(playerId, [cStr("Cannot select Blessings at spawn — enter a dungeon first", MSG_COLORS.red)]); } catch(_){}
    try { refreshBlessingTiles(playerId); } catch(_){}
    return false;
  }
  const key = accountKeyOf(playerId);
  const level = auraLevelOf(playerId);
  const result = blessings().choose(key, level, position);
  if (!result) {
    refreshBlessingTiles(playerId);
    return false;
  }
  applyBlessing(playerId, result.blessing, result.rarity);
  // Shop closes first — chat is invisible while it is open, so the announcement must come
  // after the close to be seen.
  refreshBlessingTiles(playerId);
  closeShop(playerId);
  announceBlessing(playerId, result.blessing, result.rarity, result.pointsLeft);
  return true;
}

/**
 * Tracks shop open state — `openShop(playerId, true)` is a toggle, so closing
 * when closed would open it. This is the bug that made death open the shop.
 */
const shopOpen = new Set();

/**
 * Closes the shop, if the game can and the shop is actually open.
 *
 * `openShop(playerId, toggle)` is the documented door, and `toggle: true` on an open shop is
 * the only way to shut it. It is wrapped because a shop that stays open is a cosmetic
 * problem, while an exception thrown from a callback is not: the choice has already been
 * recorded by the time this runs.
 */
function closeShop(playerId) {
  if (!shopOpen.has(playerId)) return;
  try {
    api.openShop(playerId, true);
  } catch (error) {
    try {
      api.log(`[Dungeon] the shop could not be closed for ${playerId}: ${error && error.message ? error.message : error}`);
    } catch (_) {
      // Nothing left to do.
    }
  }
}

/**
 * A player's session, **from zero**: aura, points, offer, run.
 *
 * Three things that must not survive a reconnection and all happen here: the game's aura is
 * set back to nothing, the in-memory account is dropped, the points currency is shown at 0,
 * and any run the player had is over. Then the **permanent** stack is read back from the
 * database value and applied — the one thing that *does* survive, because the owner asked for
 * it to.
 */
function resetPlayerProgress(playerId) {
  // On garde l'XP (aura) meme en quittant/mourrant — plus de reset à 0
  // A session that is forgotten must not leave an effect behind: the run's lasting potions
  // (Thorns) and any timer belong to the session that is being dropped.
  // Only effects *we* gave — never what was already there before the game.
  dropSessionEffects(playerId);
  clearSessionEffectsTracking(playerId);
  blessings().forget(accountKeyOf(playerId));
  // **The permanent stack comes back from the save**, before anything is drawn: the tiles
  // show what the player owns, not what the previous session happened to leave in memory.
  blessings().setPermanent(accountKeyOf(playerId), loadPermanent(playerId));
  applyBlessingOptions(playerId, baseClientOptions());
  // XP gardé: on affiche les points actuels (auraLevel -> points), pas 0
  try {
    const lvl = auraLevelOf(playerId);
    const pts = blessings().pointsFor(accountKeyOf(playerId), lvl);
    showPoints(playerId, pts);
  } catch(_) { showPoints(playerId, 0); }
  return refreshBlessingTiles(playerId);
}

const SHOP_ITEMS = [
  {
    category: SHOP_CATEGORY,
    key: SPAWN_ITEM,
    item: {
      image: "spawnicon.png",
      customTitle: [{ translationKey: "classicGame:teleportToLobbySpawn" }],
      description: [],
      // pas de cost: sinon le shop affiche le placeholder "free" — ce n'est pas un achat
      canBuy: true,
      sortPriority: 0,
    },
  },
  {
    category: SHOP_CATEGORY,
    key: BOSS_GO_ITEM,
    item: {
      image: "Compass",
      customTitle: [{ str: "Go to Boss", style:{color:"#FF3B30", fontWeight:"bold"}}],
      description: [{ str: "When a boss is active, teleport to spawn and be guided to the boss platform", style:{color:"#aaaaaa"}}],
      canBuy: true,
      sortPriority: 1,
    },
  },
];

/**
 * Registers the shop items, once, at load.
 *
 * Called again by `onPlayerJoin` as a safety net: an item registered while no player
 * was online is not always shown to the first player who joins, and re-creating an
 * existing item simply replaces it — the documented behaviour of `createShopItem`.
 */
function registerShopItems() {
  for (const entry of SHOP_ITEMS) {
    try {
      api.createShopItem(entry.category, entry.key, { ...entry.item });
    } catch (error) {
      // A shop is a convenience: if the API is missing or refuses, the game keeps
      // running and `/dbg` still works. It is logged rather than silenced.
      try {
        api.log(`[Dungeon] shop item "${entry.key}" could not be created: ${error && error.message ? error.message : error}`);
      } catch (_) {
        // Nothing left to do.
      }
    }
  }
  // Category display: id is already "Utilities" (capitalized), no translation needed
  // (translationKey classicGame:utilities does not work on category names)
}

onPlayerBoughtShopItem = (playerId, categoryKey, itemKey, itemOrInput, userInputMaybe) => {
  // Ranks — now in Utilities (legacy Ranks still handled)
  if (itemKey === "Rank" && (categoryKey === SHOP_CATEGORY || categoryKey === "Ranks")) {
    try {
      // api may pass (playerId, cat, key, item, userInput) or (playerId, cat, key, userInput) — handle both
      let chosen = null;
      if (typeof userInputMaybe === "string") chosen = userInputMaybe;
      else if (typeof itemOrInput === "string") chosen = itemOrInput;
      else if (itemOrInput && typeof itemOrInput === "object" && typeof itemOrInput.userInput === "string") chosen = itemOrInput.userInput;
      if (!chosen) {
        // fallback: try reading item customTitle? no — just return
        return;
      }
      const label = String(chosen).trim();
      if (label === NONE_RANK_ID || label === "NONE") {
        ranks().setSelected(playerId, NONE_ID);
        applyRankVisuals(playerId);
        refreshRanksShop(playerId);
        api.sendMessage(playerId, [cStr("Rank: ", MSG_COLORS.white), cStr("NONE", MSG_COLORS.gray)])
        return;
      }
      const rank = RANKS.find(r=> r.label === label || r.id === label);
      if (!rank) {
        api.sendMessage(playerId, [cStr(`Rank ${label} ?`, MSG_COLORS.red)])
        return;
      }
      const ok = ranks().setSelected(playerId, rank.id);
      if (!ok) {
        api.sendMessage(playerId, [cStr(rank.prefix, rank.color), cStr(" locked", MSG_COLORS.red)])
        refreshRanksShop(playerId);
        return;
      }
      applyRankVisuals(playerId);
      refreshRanksShop(playerId);
      api.sendMessage(playerId, [cStr("Rank: ", MSG_COLORS.white), cStr(rank.prefix, rank.color)])
    } catch(e){ try{ api.log(`[Ranks] select failed ${e && e.message}`);} catch(e) { reportErrorToOwner(e); } }
    return;
  }
  // A blessing roll: the point is checked in the service, so a tile the game let
  // through one tick after the last roll cannot buy a second one for free.
  if (categoryKey === BLESSING_CATEGORY) {
    try {
      if (itemKey === ROLL_ITEM) rollBlessing(playerId);
      else if (itemKey === REROLL_ITEM) rerollBlessing(playerId);
      // A choice tile is one of three, and its key names its position in the offer: the
      // offer itself is what decides what the pick was worth, not the key.
      else {
        const position = CHOICE_KEYS.indexOf(itemKey);
        if (position >= 0) chooseBlessing(playerId, position);
      }
    } catch (error) {
      try {
        api.log(`[Dungeon] blessing failed: ${error && error.message ? error.message : error}`);
      } catch (_) {
        // Nothing left to do.
      }
    }
    return;
  }
  if (categoryKey === "Pass") {
    try { onPassBought(api, playerId, itemKey); } catch (e) { try { api.log(`[Pass] bought failed ${e && e.message}`); } catch(_){} }
    return;
  }
  // Boss plaque: bouton qui demande TP spawn + guidage (demande utilisateur) — doit fonctionner même si popup fail / aura <10k
  if (categoryKey === SHOP_CATEGORY && itemKey === BOSS_GO_ITEM) {
    try {
      if (!boss().isBossActive()) {
        api.sendMessage(playerId, [{ str:"No boss is active right now.", style:{color:"#aaaaaa"}}]);
        return;
      }
      // Essaie d'abord la méthode forcée (bypass aura, TP si en donjon + flèche)
      let handled = false;
      try {
        if (typeof boss().handleGoToBossRequest === "function") {
          const ok = boss().handleGoToBossRequest(playerId);
          handled = !!ok;
        }
      } catch(e){ reportErrorToOwner(e); }
      if (!handled) {
        // Fallback popup classique (pour compat, garde flèche forcée)
        try { boss().sendGoToBossPopup(playerId, { force: true }); } catch(e){ reportErrorToOwner(e); }
        // Fallback si popup non dispo: direct guidage forcé
        try {
          if (typeof api.addUiRequestPopup !== "function") {
            try { boss().setBossArrow(playerId, { force: true }); } catch(_){}
            api.sendMessage(playerId, [{ str:"Boss platform marked! Next goal: follow the RED arrow to the Bowling Alley Floor — stand on it to enter the boss arena!", style:{color:"#FF3B30", fontWeight:"bold"}}]);
          }
        } catch(_){}
      }
    } catch(e){ reportErrorToOwner(e); }
    return;
  }
  if (categoryKey !== SHOP_CATEGORY || itemKey !== SPAWN_ITEM) return;
  // Teleport and forget are one call, so the tick can never see a player at spawn
  // with a dungeon: `teleportToSpawn` moves first, then drops the record.

  try { clearFinishForPlayer(playerId); } catch(_){}
  try { cleanupReviveForPlayer(String(playerId)); } catch(_){}
  try { removePlayerFromTeam(String(playerId)); } catch(_){}
  service().teleportToSpawn(playerId);
  try{ clearAllArrows(playerId); }catch{}
  endRun(playerId, ""); // no "permanent stay" message — retired
  stopLobbyCountdown(playerId);
  try { spawnMode.set(String(playerId), true); } catch(e) { reportErrorToOwner(e); }
  try { ensureSurvivalGamemode(playerId); } catch(e) { reportErrorToOwner(e); }
  try { applyBlessingOptions(playerId, baseClientOptions()); } catch(e) { reportErrorToOwner(e); }
  try { applyMusic(playerId); } catch(e) { reportErrorToOwner(e); }
  api.setClientOption(playerId, "middleTextUpper", []);
  closeShop(playerId);
  api.sendMessage(playerId, [{ str: { translationKey: "classicGame:teleportedToSpawn" } }]);
};

// -------------------------------------------------------------- lifecycle --

tick = () => {
  stepScheduler();
  try {
    service().tick();
  } catch (error) {
    // One failed tick must not stop the scheduler: the next one may be fine.
    try {
      api.log(`[Dungeon] tick failed: ${error && error.message ? error.message : error}`);
    } catch (_) {
      // Nothing left to do.
    }
  }
  try { tickSpawnCheck(); } catch(e) { reportErrorToOwner(e); }
  try { tickCombatFx(); } catch(e) { reportErrorToOwner(e); }
  try { tickWeapons(api); } catch(e) { reportErrorToOwner(e); }
  try { tickArmors(api); } catch(e) { reportErrorToOwner(e); }
  try { tickArmorShimmer(api); } catch(e) { reportErrorToOwner(e); }
  try { tickLavaDamage(); } catch(e) { reportErrorToOwner(e); }
  try { tickRoomEvents(api, service()); } catch(e) { reportErrorToOwner(e); }
  try { tickTutorialHighlight(api); } catch(e) { reportErrorToOwner(e); }
  try { onQuestTick(api); } catch(e) { reportErrorToOwner(e); }
  // En arène boss: pas de quêtes sidebar (RightInfoText=[]), pas de flèche quête, vitesse dungeon-like
  try {
    const idsBossTick = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : [];
    for (const pid of idsBossTick) {
      let inBossArena = false;
      try { if (isPlayerInBossArenaByPos(pid)) inBossArena = true; } catch(_){}
      try { if (!inBossArena && bossService && typeof bossService.isPlayerInBossArena === "function" && bossService.isPlayerInBossArena(pid)) inBossArena = true; } catch(_){}
      if (inBossArena) {
        // 1) Sidebar quêtes masquée
        try { if (typeof api.setClientOption === "function") api.setClientOption(pid, "RightInfoText", []); } catch(_){}
        // 2) Flèches quête masquées (renforce refreshLobbyQuestArrow)
        try { if (typeof api.setClientOption === "function") api.setClientOption(pid, "groundArrowPath", null); } catch(_){}
        try { if (typeof api.clearDirectionArrow === "function") api.clearDirectionArrow(pid, "quest-npc"); } catch(_){}
        // 3) Assure sync spawnMode -> dungeon-like (vitesse/dégâts)
        try { syncPlayerSpawnState(pid); } catch(_){}
        // 4) Force gamemode survivalAdventure (comme donjon)
        try { ensureSurvivalGamemode(pid); } catch(_){}
      }
    }
  } catch(e){ reportErrorToOwner(e); }
  try { tickLobbyQuestArrows(); } catch(e) { reportErrorToOwner(e); }
  try { boss().tick(); } catch(e) { reportErrorToOwner(e); }
  // ranks time tracking
  try {
    rankTickCounter++;
    // each tick = 50ms, count time while in dungeon
    const ids = (()=>{ try{ return api.getPlayerIds ? api.getPlayerIds() : []; }catch(_){ return []; } })();
    for (const pid of ids) {
      try {
        const d = service().dungeonOf ? service().dungeonOf(pid) : null;
        if (!d || !d.difficulty) continue;
        ranks().recordTime(pid, d.difficulty.id, 1);
        // also track rooms? rooms via discoverRoom hook below — but time already
      } catch(e) { reportErrorToOwner(e); }
    }
    if (rankTickCounter % 20 === 0) {
      for (const pid of ids) {
        try {
          const newly = ranks().saveTime(pid);
          if (newly && newly.length) handleRankUnlocks(pid, newly);
        } catch(e) { reportErrorToOwner(e); }
      }
    }
    // XP save every 2s (40 ticks) — survit à la mort native qui réduit l'aura
    if (rankTickCounter % 40 === 0) {
      try {
        for (const pid of ids) { try { saveXpForPlayer(pid); } catch(_){} }
      } catch(_){}
    }
  } catch(e) { reportErrorToOwner(e); }
};

onPlayerJoin = (playerId) => {
  try { if(typeof api.registerAnalyticsEvent==="function") api.registerAnalyticsEvent(playerId, "joined", null, null, Date.now()); } catch(_){}
  try { track(playerId, "session", "joined"); } catch(_){}
  // Crafts custom: shards -> materials -> armors (12 sets, 72 recipes) + renames/descriptions
  try { registerCraftingRecipes(api, playerId); } catch(e) { reportErrorToOwner(e); }
  try { applyItemStats(api, playerId); } catch(e) { reportErrorToOwner(e); }
  try { refreshArmorDescriptions(api, playerId); } catch(e) { reportErrorToOwner(e); }
  // The owner's respawn rule and the aura scale travel together: they are the same call.
  // The shop is re-registered per join: an item created while nobody was online is
  // not always offered to the first player who arrives, and replacing it is free.
  registerShopItems();
  try { applyDiscordHeader(playerId); } catch(e) { reportErrorToOwner(e); }
  // ranks load + visuals
  try { ranks().load(playerId); } catch(e) { reportErrorToOwner(e); }
  try { ranks().checkUnlocks(playerId); } catch(e) { reportErrorToOwner(e); }
  // **A join is a new run**: aura back to 0, points back to 0, no offer, no history.
  // Nothing is read from a database, because nothing was ever written to one.
  resetPlayerProgress(playerId);
  api.setPosition(playerId, LOBBY_POSITION);
  // Fix re-join while dead: Bloxd keeps health 0 after leave, which triggers Bad return value onRespawnRequest if we returned false. Heal and clear downed.
  try {
    let h = null;
    try { h = typeof api.getHealth === "function" ? api.getHealth(playerId) : null; } catch(_){}
    if (Number.isFinite(h) && h <= 0) {
      try { if (typeof api.setHealth === "function") api.setHealth(playerId, 20); else if (typeof api.applyHealthChange === "function") api.applyHealthChange(playerId, 20, undefined, false); } catch(_){}
    }
    try { cleanupReviveForPlayer(String(playerId)); } catch(_){}
    try { removePlayerFromTeam(String(playerId)); } catch(_){}
  } catch(_){}
  try { spawnMode.set(String(playerId), true); } catch(e) { reportErrorToOwner(e); }
  try { ensureSurvivalGamemode(playerId); } catch(e) { reportErrorToOwner(e); }
  // In spawn, keep blessings but fix speed for navigation (no slowdown)
  try { applyBlessingOptions(playerId, baseClientOptions()); } catch(e) { reportErrorToOwner(e); }
  try { applyMusic(playerId); } catch(e) { reportErrorToOwner(e); }
  try { applyRankVisuals(playerId); } catch(e) { reportErrorToOwner(e); }
  try { refreshRanksShop(playerId); } catch(e) { reportErrorToOwner(e); }
  try { initPassForPlayer(api, playerId); } catch(e) { reportErrorToOwner(e); }
  try { onQuestPlayerJoin(api, playerId); } catch(e) { reportErrorToOwner(e); }
  try { boss().handlePlayerJoin(playerId); } catch(e) { reportErrorToOwner(e); }
  try { refreshLobbyQuestArrow(playerId); } catch(e) { reportErrorToOwner(e); }
  try { saveXpForPlayer(playerId); } catch(e) { reportErrorToOwner(e); }
  // Tutoriel: premier join → clé + flèche rouge crate, remplace welcome
  try {
    if (shouldRunTutorial(api, playerId) && onTutorialJoin(api, playerId)) {
      // tuto a pris le relais — pas de welcome normal
    } else {
      api.sendMessage(playerId, [cStr("Welcome to Dungeon Break!", MSG_COLORS.gold)]);
      // if no quest or quest finished, show yellow arrow to NPC (not during tutorial)
      try { refreshLobbyQuestArrow(playerId); } catch(_){}
    }
  } catch(e) { reportErrorToOwner(e); }
  // Give Wood Sword only if player has no weapon at all (Sword/Dagger/Spear/Club/Mace/Whip/Bow/Crossbow/Boomerang/Staff/Blade)
  const _weaponKeywords = ["Sword","Dagger","Spear","Club","Mace","Whip","Bow","Crossbow","Boomerang","Staff","Blade"];
  const _isWeaponName = (n) => { const s = String(n||""); return _weaponKeywords.some(k => s.includes(k)); };
  try {
    let hasSword = false;
    if (typeof api.getItemSlot === "function") {
      for (let i = 0; i < 60; i++) {
        try { const it = api.getItemSlot(playerId, i); if (it && it.name && _isWeaponName(it.name)) { hasSword = true; break; } } catch(_){}
      }
    }
    if (!hasSword && typeof api.getHeldItem === "function") {
      try { const h = api.getHeldItem(playerId); if (h && h.name && _isWeaponName(h.name)) hasSword = true; } catch(_){}
    }
    if (!hasSword) {
      if (typeof api.giveItem === "function") api.giveItem(playerId, "Wood Sword", 1);
      else if (typeof api.giveItemStack === "function") api.giveItemStack(playerId, "Wood Sword", 1);
      else if (typeof api.setItemSlot === "function") {
        for (let i = 0; i < 10; i++) { try { const it = api.getItemSlot(playerId, i); if (!it || !it.name || it.name === "Air") { api.setItemSlot(playerId, i, "Wood Sword", 1); break; } } catch(_){} }
      }
    }
  } catch(e) { reportErrorToOwner(e); }
};

/**
 * A player opened the shop: the tiles are redrawn, because the count on them is theirs.
 *
 * A point is derived from the aura level, and a level can be gained while the shop is
 * closed — even outside a dungeon. Redrawing on open is what makes the tile true without a
 * tick spent watching every player's XP.
 *
 * Only the opening matters; a close has nothing to redraw.
 */
onPlayerToggledShopMenu = (playerId, isOpen) => {
  if (isOpen) shopOpen.add(playerId);
  else shopOpen.delete(playerId);
  if (!isOpen) return;
  try {
    refreshBlessingTiles(playerId);
  } catch (error) {
    try {
      api.log(`[Dungeon] blessing tiles could not be refreshed: ${error && error.message ? error.message : error}`);
    } catch (_) {
      // Nothing left to do.
    }
  }
  try { refreshRanksShop(playerId); } catch(e) { reportErrorToOwner(e); }
  try { refreshPassShop(api, playerId); } catch(e) { reportErrorToOwner(e); }
};

onPlayerLeave = (playerId) => {
  try { boss().handlePlayerLeave(playerId); } catch(e) { reportErrorToOwner(e); }
  try { clearLobbyQuestArrow(playerId); } catch(_){}
  try { clearFinishForPlayer(playerId); } catch(_){}
  try { cleanupReviveForPlayer(String(playerId)); } catch(_){}
  try { removePlayerFromTeam(String(playerId)); } catch(_){}
  try {
    const st = playerPadState[String(playerId)];
    if (st) handlePadLeave(playerId, st.difficulty, [...(st.pads||[])][0] || "");
    // brute force remove from any group if still present
    for (const diffId of Object.keys(lobbyGroups)) {
      const set = lobbyGroups[diffId];
      if (set && set.has(String(playerId))) {
        set.delete(String(playerId));
        const grp = lobbyGroupTimers[diffId];
        if (grp) {
          if (set.size === 0) deferLobbyCountdownCancellation(playerId, grp);
          else refreshLobbyParty(grp.difficulty);
        }
      }
    }
  } catch(_){}

  stopLobbyCountdown(playerId);
  try {
    api.setClientOption(playerId, "middleTextUpper", []);
  } catch(e) { reportErrorToOwner(e); }
  shopOpen.delete(playerId);
  try { savedAura.delete(String(playerId)); } catch(_){}
  try { spawnMode.delete(String(playerId)); } catch(e) { reportErrorToOwner(e); }
  try {
    closeShop(playerId);
  } catch(e) { reportErrorToOwner(e); }
  service().leave(playerId);
  // **Leaving ends the run** — the owner's third end — and the session's account goes with
  // it. The permanent stack was already saved when it changed, so nothing is lost that was
  // meant to be kept.
  endRun(playerId, "");
  // The **session** goes with the player, and only the session: the permanent stack was saved
  // when it changed, so a leave cannot lose it, and the next join reads it back.
  // endRun already cleared tracked potion effects; this is legacy fallback + tracking cleanup
  try { dropSessionEffects(playerId); } catch(e) { reportErrorToOwner(e); }
  clearSessionEffectsTracking(playerId);
  blessings().forget(accountKeyOf(playerId));
  try { blessingDamageCache.delete(String(playerId)); } catch(e) { reportErrorToOwner(e); }
  try { forgetCombatFx(playerId); } catch(e) { reportErrorToOwner(e); }
  try { forgetWeaponAbility(playerId); } catch(e) { reportErrorToOwner(e); }
  try { forgetArmorAbility(playerId); } catch(e) { reportErrorToOwner(e); }
  try { forgetPass(playerId); } catch(e) { reportErrorToOwner(e); }
  // Clear per-player shop overrides so no tiles linger for a disconnected player.
  for (const key of CHOICE_KEYS) {
    try {
      removePlayerTile(playerId, key);
    } catch(e) { reportErrorToOwner(e); }
  }
  // HUD: back to 0 even while offline — next join starts from a clean slate.
  try {
    showPoints(playerId, 0);
  } catch(e) { reportErrorToOwner(e); }
  try { ranks().forget(playerId); } catch(e) { reportErrorToOwner(e); }
  try { onQuestPlayerLeave(api, playerId); } catch(e) { reportErrorToOwner(e); }
};

onUiRequestResponded = (playerId, uiRequestId, response) => {
  try { if (boss().handleUiResponse(playerId, uiRequestId, response)) return; } catch(e) { reportErrorToOwner(e); }
};

// ---- chat ranks ----
onPlayerChat = (playerId, chatMessage, channelName) => {
  try {
    const rank = ranks().getDisplayRank(playerId);
    if (!rank) return true; // no prefix
    const name = (()=>{ try{ const n = api.getEntityName(playerId); if(n) return String(n);} catch(e) { reportErrorToOwner(e); } return String(playerId); })();
    const prefixStyled = [{ str: rank.prefix + " ", style: { color: rank.color } }];
    const nameStyled = [{ str: name + ": ", style: { color: "white" } }];
    const msgStyled = [{ str: String(chatMessage), style: { color: "white" } }];
    const full = [...prefixStyled, ...nameStyled, ...msgStyled];
    api.broadcastMessage(full);
    return false;
  } catch(_){ return true; }
};

/**
 * A player clicked a block. In a dungeon, a click on a chest pays a key out once.
 *
 * The documented signature is `(playerId, wasAltClick, x, y, z, block, targetEId)`, and the
 * coordinates are the block that was clicked — the only position used here. Asking
 * `getPosition` would answer where the player stands *now*, a different block and sometimes
 * a different room.
 *
 * A click outside a dungeon, or on anything that is not a chest of it, is left to the game.
 * Clicks on entities are ignored: a chest is a block, and an armour stand that happens to
 * be in front of one must not pay twice.
 */
onPlayerClick = (playerId, wasAltClick, x, y, z, block, targetEId) => {
  // Quest NPC interaction — double-click (block-pirate style), crouch+double reroll
  try { if (targetEId && onQuestInteract(api, playerId, targetEId)) { try { refreshLobbyQuestArrow(playerId); } catch(_){} return; } } catch(_) {}
  // Mobile fallback: tap near NPC without entity aim (block-pirate npcNearPoint, radius 3)
  try { if (!targetEId && onQuestClickNear(api, playerId, x, y, z)) { try { refreshLobbyQuestArrow(playerId); } catch(_){} return; } } catch(_) {}
  // Nova Blade: every click = crescent projectile, crouch+click = laser
  try {
    let heldName = null;
    try { const h = api.getHeldItem ? api.getHeldItem(playerId) : null; if (h && h.name) heldName = h.name; } catch(_) {}
    if (!heldName) {
      try {
        if (typeof api.getSelectedInventorySlotI === "function" && typeof api.getItemSlot === "function") {
          const idx = api.getSelectedInventorySlotI(playerId);
          if (Number.isFinite(idx) && idx >=0 && idx <10) { const it = api.getItemSlot(playerId, idx); if (it && it.name) heldName = it.name; }
        }
      } catch(_) {}
    }
    if (heldName && String(heldName).split("|")[0].trim() === "Nova Blade") {
      if (isNovaCrouching(api, playerId)) {
        try { tryNovaLaser(api, playerId); } catch(_) {}
      } else {
        try { tryNovaCrescent(api, playerId); } catch(_) {}
      }
    }
  } catch(_) {}
  // Only a `Chest` — that is the block the builds hold, and the caller does not have to
  // know what a chest gives to know what a chest is.
  if (targetEId) return;
  if (!isChestBlock(block)) return;

  try {
    service().clickPosition(playerId, [x, y, z]);
  } catch (error) {
    try {
      api.log(`[Dungeon] chest failed: ${error && error.message ? error.message : error}`);
    } catch (_) {
      // Nothing left to do.
    }
  }
};

/**
 * A mob of a dungeon died.
 *
 * The count is the dungeon's, not the room's: `mobKilled` knows which room the mob was
 * tracked in, and clears it only when it was the last one. A mob killed outside a
 * dungeon — there are none, but a stale id could drift in — is ignored.
 */
onPlayerKilledMob = (playerId, mobId) => {
  // Boss d'abord — si c'est le boss, on déclenche la victoire et on évite les rewards donjon classiques
  try { if (boss().handleMobKilled(playerId, mobId)) { try { track(playerId, "boss", "kill"); } catch(_){} return; } } catch(e) { reportErrorToOwner(e); }
  try { track(playerId, "combat", "kill"); } catch(_){}
  try { onQuestMobKilled(api, playerId); } catch(e) { reportErrorToOwner(e); }
  try {
    service().mobKilled(playerId, mobId);
  } catch (error) {
    try {
      api.log(`[Dungeon] mob kill failed: ${error && error.message ? error.message : error}`);
    } catch(e) { reportErrorToOwner(e); }
  }
  // XP mob : plus la difficulté est haute, plus le mob donne d'XP (3..12, +2%/salle en Endless)
  try {
    const d = service().dungeonOf(playerId);
    if (d && d.difficulty) {
      let endlessDepth = 0;
      try {
        const lvl = service().levelStateOf(playerId);
        if (lvl && lvl.discovered) endlessDepth = Math.max(0, lvl.discovered.size - 1);
        if (lvl && Number.isFinite(lvl.endlessDepth)) endlessDepth = lvl.endlessDepth;
      } catch(_) {}
      const mobAura = mobAuraFor(d.difficulty, endlessDepth);
      try { api.applyAuraChange(playerId, mobAura); } catch(_) {}
      try { api.sendFlyingMiddleMessage(playerId, [{ str: `+${mobAura} XP` }, { icon: "Aura XP Orb" }], 50, 500); } catch(_) {}
    }
  } catch(e) { reportErrorToOwner(e); }
  // Weapon abilities on kill (PvE) — Rubellite stack, Spectral vacuum, Geo mines, Astral glowing
  try { onMobKilled(api, playerId, mobId); } catch(e) { reportErrorToOwner(e); }
  try { onArmorMobKilled(api, playerId, mobId); } catch(e) { reportErrorToOwner(e); }
  // Loot léger des mobs — max 2 items différents (comme crates mais léger)
  try {
    const d = service().dungeonOf(playerId);
    if (d && d.difficulty) {
      const loot = rollMobLoot(d.difficulty, Math.random);
      if (loot && loot.length) {
        let pos = null;
        try { pos = api.getPosition(mobId); } catch(_) {}
        if (!pos || !Array.isArray(pos)) try { pos = api.getPosition(playerId); } catch(_) {}
        if (pos && Array.isArray(pos)) {
          const cx = pos[0], cy = pos[1], cz = pos[2];
          for (const it of loot) {
            try {
              if (typeof api.createItemDrop === "function") api.createItemDrop(cx, cy, cz, it.name, it.amount, false);
              else if (typeof api.giveItem === "function") api.giveItem(playerId, it.name, it.amount);
              else if (typeof api.giveItemStack === "function") api.giveItemStack(playerId, it.name, it.amount);
            } catch(_) {}
          }
        }
      }
    }
  } catch(e) { reportErrorToOwner(e); }
  try {
    const newly = ranks().recordKill(playerId);
    if (newly && newly.length) handleRankUnlocks(playerId, newly);
  } catch(e) { reportErrorToOwner(e); }
};

/**
 * A mob the game removed by itself — too far from any player, or too many for the lobby.
 *
 * Forgotten, and **not** counted as a kill: a room is only clear when the player cleared
 * it, otherwise a mob wandering off would hand out the reward for free.
 */
onMobDespawned = (mobId) => {
  try { markEntityDeleted(mobId); } catch(e) { reportErrorToOwner(e); }
  try { onQuestMobDespawned(api, mobId); } catch(e) { reportErrorToOwner(e); }
  try {
    service().mobGone(mobId);
  } catch (_) {
    // Nothing to report and nothing to fix.
  }
};
// Ne plus utiliser isAlive (pas fiable) — on track les deletes avec onEntityDeleted (ajout 28 Aug 2026)
onPlayerCrafted = (playerId, recipeName, amount) => {

};
onEntityDeleted = (entityId) => {
  try { markEntityDeleted(entityId); } catch(e) { reportErrorToOwner(e); }
  try { onQuestEntityDeleted(api, entityId); } catch(e) { reportErrorToOwner(e); }
};
onPlayerUsedThrowable = (playerId, throwableName, thrownEntityId) => {
  try { onThrowableUsed(api, playerId, throwableName, thrownEntityId); } catch(e) { reportErrorToOwner(e); }
};
onEntityCollision = (eId, otherEId) => {
  try { onWeaponCollision(api, eId, otherEId); } catch(e) { reportErrorToOwner(e); }
};
// Nova Blade: crouch+attack = laser, Speed when held, charges
onPlayerCrouchingChange = (playerId, isCrouching) => {
  try { onNovaCrouchChange(api, playerId, isCrouching); } catch(e) { reportErrorToOwner(e); }
};
onPlayerStartedCrouching = (playerId) => {
  try { onNovaCrouchChange(api, playerId, true); } catch(e) { reportErrorToOwner(e); }
};
onPlayerStoppedCrouching = (playerId) => {
  try { onNovaCrouchChange(api, playerId, false); } catch(e) { reportErrorToOwner(e); }
};
onPlayerCrouch = (playerId, isCrouching) => {
  try { onNovaCrouchChange(api, playerId, isCrouching); } catch(e) { reportErrorToOwner(e); }
};

// Prevent all PvP in the game — explicitly requested
onPlayerDamagingOtherPlayer = (attackingPlayer, damagedPlayer, damageDealt, withItem, bodyPartHit, damagerDbId, damageInfo) => {
  try{ if(isReviveImmune(damagedPlayer) || isDowned(damagedPlayer) || isDowned(attackingPlayer)) return "preventDamage"; }catch{}
  return "preventDamage";
};

// Damage must be affected by damage multiplier (blessings)
// For custom weapons, effective damage is already in `damage` stat (refreshWeaponStats),
// so we don't apply 2x multiplier. Only add elemental procs.
onPlayerDamagingMob = (playerId, mobId, damageDealt, ...rest) => {
  try { if (isReviveImmune(playerId) || isDowned(playerId)) return "preventDamage"; } catch(_){}
  try {
    if (api.getEntityName && api.getEntityName(mobId) === "Quest") {
      try { onQuestInteract(api, playerId, mobId); } catch(_){}
      return "preventDamage";
    }
  } catch(_){}
  try { if (Number.isFinite(Number(damageDealt)) && Number(damageDealt)>0) onQuestDamageDealt(api, playerId, Number(damageDealt)); } catch(e){ reportErrorToOwner(e); }

  let baseDmg = Number(damageDealt);
  const hasBase = Number.isFinite(baseDmg);
  // Custom weapon detection: if player holds one of our sets, damage stat is already effective
  let isCustomWeapon = false;
  try {
    let heldName = null;
    try { const h = api.getHeldItem ? api.getHeldItem(playerId) : null; if (h && h.name) heldName = h.name; } catch(e) { reportErrorToOwner(e); }
    if (!heldName) {
      try {
        if (typeof api.getSelectedInventorySlotI === "function" && typeof api.getItemSlot === "function") {
          const idx = api.getSelectedInventorySlotI(playerId);
          if (Number.isFinite(idx) && idx >= 0 && idx < 10) {
            const it = api.getItemSlot(playerId, idx);
            if (it && it.name) heldName = it.name;
          }
        }
      } catch(e) { reportErrorToOwner(e); }
    }
    if (heldName && parseWeaponInfo(heldName)) isCustomWeapon = true;
  } catch(e) { reportErrorToOwner(e); }
  let scaled;
  if (hasBase && !isCustomWeapon) {
    try {
      const mult = dealingMultiplierOf(playerId);
      if (Number.isFinite(mult) && mult !== 1) scaled = baseDmg * mult;
    } catch(e) { reportErrorToOwner(e); }
  } else if (hasBase) {
    scaled = baseDmg; // already effective via setItemStat, keep as is
  }
  // Armor dealing damage hooks (Sanguine lifesteal, Nova charge, Astral extra, Cursemetal, Kingly Amethite)
  let armorScaled = scaled;
  try {
    const armorModified = onArmorDealingDamage(api, playerId, mobId, hasBase ? (Number.isFinite(scaled) ? scaled : baseDmg) : 0);
    if (Number.isFinite(armorModified) && hasBase) {
      armorScaled = armorModified;
    }
  } catch(e) { reportErrorToOwner(e); }

  // Visual effect + elemental ability (PVE only) — returns proc extraDamage
  let extra = 0;
  let visualResult = null;
  try {
    visualResult = onWeaponHit(api, playerId, { baseDamage: baseDmg, scaledDamage: armorScaled ?? scaled ?? baseDmg, mobId });
    if (visualResult && visualResult.ability && visualResult.ability.extraDamage) {
      extra = visualResult.ability.extraDamage;
    }
  } catch(e) { reportErrorToOwner(e); }

  if (extra && Number.isFinite(extra) && extra !== 0) {
    const finalBase = Number.isFinite(armorScaled) ? armorScaled : (Number.isFinite(scaled) ? scaled : (hasBase ? baseDmg : 0));
    return finalBase + extra;
  }
  if (armorScaled !== undefined) return armorScaled;
  if (scaled !== undefined) return scaled;
};

onMobDamagingPlayer = (mobId, playerId, damageDealt, ...rest) => {
  try {
    // Block any damage to downed or revive-immune players
    const maybeVictim1 = String(playerId);
    const maybeVictim2 = String(mobId);
    if (isReviveImmune(maybeVictim1) || isReviveImmune(maybeVictim2) || isDowned(maybeVictim1) || isDowned(maybeVictim2)) return "preventDamage";
  } catch(_){}

  try { if (Number.isFinite(Number(damageDealt)) && Number(damageDealt)>0) { const _pid = (Number.isFinite(Number(playerId)) ? playerId : mobId); onQuestDamageTaken(api, _pid, Number(damageDealt)); } } catch(e){ reportErrorToOwner(e); }
  let scaled = undefined;
  let pid = playerId;
  let dmg = damageDealt;
  try {
    if (!Number.isFinite(Number(dmg)) && Number.isFinite(Number(playerId))) {
      dmg = Number(playerId);
      pid = mobId;
    }
    if (Number.isFinite(Number(dmg))) {
      const mult = receivingMultiplierOf(pid);
      if (Number.isFinite(mult) && mult !== 1) scaled = Number(dmg) * mult;
    }
  } catch(e) { reportErrorToOwner(e); }
  try { onArmorHit(api, pid); } catch(e) { reportErrorToOwner(e); }
  // Armor onDamaged: may reduce damage further (Kingly Diamond, curse, poison debuff, Magmasteel lava)
  let armorModified;
  try {
    const baseForArmor = Number.isFinite(scaled) ? scaled : Number(dmg);
    if (Number.isFinite(baseForArmor)) {
      armorModified = onArmorDamaged(api, pid, mobId, baseForArmor);
    }
  } catch(e) { reportErrorToOwner(e); }
  // Temporary defense from Kingly Diamond low-HP ultimate
  try {
    const defRed = armorDefenseReductionOf(pid);
    if (defRed > 0) {
      const cur = Number.isFinite(armorModified) ? armorModified : (Number.isFinite(scaled) ? scaled : Number(dmg));
      if (Number.isFinite(cur)) {
        const afterDef = Math.max(1, Math.round(cur * (1 - defRed)));
        if (Number.isFinite(armorModified)) armorModified = afterDef;
        else if (Number.isFinite(scaled)) scaled = afterDef;
        else scaled = afterDef;
      }
    }
  } catch(e) { reportErrorToOwner(e); }
  if (Number.isFinite(armorModified) && Number.isFinite(Number(dmg))) return armorModified;
  if (scaled !== undefined) return scaled;
};
// Environmental damage (lava, fall) — lava always hurts, even at spawn
// Fallback tick-based lava damage is also enforced (see tickLavaDamage) because
// Bloxd's onPlayerTookDamage is not reliably fired for lava on this host.
onPlayerTookDamage = (playerId, damage, cause) => {
  try { if (isReviveImmune(playerId)) return 0; } catch(_){}
  try { if (isDowned(playerId)) return 0; } catch(_){}

  try { if (Number.isFinite(Number(damage)) && Number(damage)>0) onQuestDamageTaken(api, playerId, Number(damage)); } catch(e){ reportErrorToOwner(e); }
  try {
    let dmg = Number(damage);
    if (!Number.isFinite(dmg) || dmg <= 0) return;
    let causeStr = "";
    try {
      if (typeof cause === "string") causeStr = cause;
      else if (cause && typeof cause === "object") causeStr = [cause.cause, cause.type, cause.damageType, cause.damageCause, cause.source, cause.reason, cause.name, JSON.stringify(cause)].filter(Boolean).join(" ");
      else causeStr = String(cause || "");
    } catch(_) { causeStr = String(cause || ""); }
    causeStr = causeStr.toLowerCase();
    let isLava = causeStr.includes("lava") || causeStr.includes("fire") || causeStr.includes("burn");
    if (!isLava) {
      try {
        const p = api.getPosition(playerId);
        if (p) {
          for (const dy of [0, -0.5, 0.5]) {
            const b = api.getBlock(Math.floor(p[0]), Math.floor(p[1] + dy), Math.floor(p[2]));
            if (b && String(b).toLowerCase().includes("lava")) { isLava = true; break; }
          }
        }
      } catch(_){}
    }
    let modified = dmg;
    try {
      const am = onArmorDamaged(api, playerId, null, dmg);
      if (Number.isFinite(am)) modified = am;
    } catch(_){}
    // Magmasteel = Heat Resistance → laisse Bloxd bloquer (return undefined = immunité)
    // lethal -> downed
    try {
      let curHp2 = null;
      try { curHp2 = typeof api.getHealth === "function" ? api.getHealth(playerId) : null; } catch(_){}
      if (Number.isFinite(curHp2) && Number.isFinite(modified) && curHp2 - modified <= 0) {
        let pos2 = null; try { pos2 = api.getPosition(playerId); } catch(_){}
        if (tryEnterDowned(playerId, pos2)) return;
      }
    } catch(_){}
    if (isLava) {
      try { if (typeof getArmorLevelForHeat === "function" && getArmorLevelForHeat(api, playerId, "Magmasteel") > 0) {
        if (Number.isFinite(modified) && modified !== dmg) return modified;
        return; // immune via Heat Resistance effect (tick toutes les 1s)
      }} catch(_){}
      if (Number.isFinite(modified)) return modified;
      return dmg;
    }
    if (modified !== dmg && Number.isFinite(modified)) return modified;
  } catch(_){}
};

let _lavaTick = 0;
function tickLavaDamage() {
  _lavaTick++;
  if (_lavaTick % 10 !== 0) return; // 2×/sec (10 ticks = 0.5s)
  let pids = [];
  try { pids = typeof api.getPlayerIds === "function" ? api.getPlayerIds() : []; } catch(_){}
  for (const pid of pids) {
    try {
      if (isDowned(pid) || isReviveImmune(pid)) continue;
      // Magmasteel immune via Heat Resistance
      if (typeof getArmorLevelForHeat === "function" && getArmorLevelForHeat(api, pid, "Magmasteel") > 0) continue;
      const p = api.getPosition(pid);
      if (!p || !Array.isArray(p)) continue;
      let inLava = false;
      for (const dy of [0, -0.5, 0.3, 0.8]) {
        try {
          const b = api.getBlock(Math.floor(p[0]), Math.floor(p[1] + dy), Math.floor(p[2]));
          if (b && String(b).toLowerCase().includes("lava")) { inLava = true; break; }
        } catch(_){}
      }
      if (!inLava) continue;
      // 4 dmg ≈ 2 cœurs par tick (0.5s) → meurt en ~5 ticks (2.5s) avec 20hp, comme vanilla lava
      let dmg = 4;
      try {
        const am = onArmorDamaged(api, pid, null, dmg);
        if (Number.isFinite(am)) dmg = am;
      } catch(_){}
      if (!Number.isFinite(dmg) || dmg <= 0) continue;
      // if would kill, enter downed
      try {
        let curHpL = null;
        try { curHpL = typeof api.getHealth === "function" ? api.getHealth(pid) : null; } catch(_){}
        if (Number.isFinite(curHpL) && curHpL - dmg <= 0) {
          let posL = null; try { posL = api.getPosition(pid); } catch(_){}
          if (tryEnterDowned(pid, posL)) continue;
        }
      } catch(_){}
      if (isDowned(pid)) continue;
      try {
        if (typeof api.applyHealthChange === "function") api.applyHealthChange(pid, -Math.max(1, Math.round(dmg)), undefined, false);
        else if (typeof api.setHealth === "function" && typeof api.getHealth === "function") {
          const cur = api.getHealth(pid);
          if (Number.isFinite(cur)) api.setHealth(pid, Math.max(0, cur - dmg));
        }
      } catch(_){}
    } catch(e) { reportErrorToOwner(e); }
  }
}

/**
 * A player died. **Dying is a way out now**, and it is the same way as the shop button.
 *
 * `teleportToSpawn` is that way: it moves the player to the lobby and forgets the dungeon
 * in the same call, which is what stops the generator — the tick reads `playerDungeons`, so
 * dropping the record ends the scan, the queue and the copies for that player, and the mobs
 * of the dungeon are killed on the way out. Dying and buying "Teleport to spawn" lead to the
 * same place, through the same function, so they cannot drift apart.
 *
 * What comes back is **the position**, never `true`: `true` means "I handle the teleport
 * myself", and nothing here would move the player — they would respawn where they died.
 *
 * A player who is not in a dungeon is left to the game.
 */
onRespawnRequest = (playerId) => {
  const pidStr = String(playerId);
  // If already downed, respawn request should keep them downed at same place (prevent TP)
  try {
    if (isDowned(pidStr)) {
      const info = downedPlayers.get(pidStr);
      if (info && info.pos && Array.isArray(info.pos) && info.pos.length===3) return info.pos;
      try { const p = api.getPosition(pidStr); if (p && Array.isArray(p) && p.length===3) return p; } catch(_){}
      // fallback: keep at current pos or lobby, never return false (Bloxd requires true/undefined/[x,y,z])
      try { const p2 = api.getPosition(pidStr); if (p2) return p2; } catch(_){}
      return LOBBY_POSITION;
    }
  } catch(_){}
  // ── Boss arena death — on meurt dans la salle → respawn au spawn + flèche plaque (demande utilisateur) ──
  // On détecte AVANT le check dungeon: l'arène boss n'est pas un donjon, mais on veut quand même TP spawn + guidage plaque + retirer top bar
  try {
    const b = boss();
    let wasInBossArena = false;
    try { if (b.isPlayerInBossArena && b.isPlayerInBossArena(playerId)) wasInBossArena = true; } catch(_){}
    try { if (!wasInBossArena && b.getState) { const st=b.getState(); if (st && st.arenaEntered && st.arenaEntered.includes(pidStr)) wasInBossArena = true; } } catch(_){}
    // Fallback positionnel si arenaEntered pas encore rempli (mort très rapide après TP)
    if (!wasInBossArena) {
      try {
        const f=b.getFight ? b.getFight() : null;
        if (f && f.isInArena && f.isInArena(api, playerId)) wasInBossArena = true;
      } catch(_){}
    }
    if (wasInBossArena) {
      // Retire la top bar immédiatement
      try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
      try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
      try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
      try { if (typeof b.handleBossDeath === "function") b.handleBossDeath(playerId); } catch(_){}
      // Heal si encore mort (évite boucle respawn)
      try { if (typeof api.getHealth === "function") { const h2=api.getHealth(playerId); if (Number.isFinite(h2) && h2<=0) try{ api.setHealth(playerId,20);}catch(_){} } } catch(_){}
      try { cleanupReviveForPlayer(pidStr); } catch(_){}
      try { removePlayerFromTeam(pidStr); } catch(_){}
      try { clearFinishForPlayer(playerId); } catch(_){}
      // TP spawn + mode spawn (comme une mort donjon)
      try { service().teleportToSpawn(playerId); } catch(_) { try{ api.setPosition(playerId, LOBBY_POSITION);}catch(_){} }
      try { spawnMode.set(pidStr, true); } catch(e){ reportErrorToOwner(e); }
      try { ensureSurvivalGamemode(playerId); } catch(e){ reportErrorToOwner(e); }
      try { applyBlessingOptions(playerId, baseClientOptions()); } catch(e){ reportErrorToOwner(e); }
      try { applyMusic(playerId); } catch(e){ reportErrorToOwner(e); }
      // Nettoyage dungeon si jamais il en avait un (cas TP donjon → boss → mort)
      try { if (service().inDungeon(playerId)) service().teleportToSpawn(playerId); } catch(_){}
      // Re-guidage plaque après TP (2 ticks pour que la position soit bien spawn) + re-nettoyage Top bar fantôme
      try {
        scheduleTimeout(()=>{
          try { api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
          try { api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
          try { api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
          try { b.setBossArrow(playerId); } catch(_){}
          // Popup "tp au spawn puis guidé" — déjà au spawn, on propose le guidage + message
          try {
            if (b.isBossActive && b.isBossActive()) {
              try { b.sendDeathPopup(playerId); } catch(_){}
            } else {
              const msg = (typeof BOSS_CONFIG!=="undefined" && BOSS_CONFIG.messages.deathAlreadyAtSpawn) ? BOSS_CONFIG.messages.deathAlreadyAtSpawn : "You died in the boss arena — follow the arrow to return to the boss!";
              try { api.sendMessage(playerId, [{ str: msg, style:{color:"#FF3B30"}}]); } catch(_){}
              try { b.setBossArrow(playerId); } catch(_){}
            }
          } catch(_){}
        }, 2);
      } catch(_) { try{ b.setBossArrow(playerId);}catch(_){} }
      return LOBBY_POSITION;
    }
  } catch(_){}
  // Not in a dungeon: let the game's own respawn handle it (return undefined, not false)
  // Special case: player re-joined while dead (health 0) after leaving - ensure they go to lobby, not error
  if (!service().inDungeon(playerId)) {
    // If health is 0/dead, force to lobby to avoid "Bad return value" and stuck death screen
    try {
      let h = null;
      try { h = typeof api.getHealth === "function" ? api.getHealth(playerId) : null; } catch(_){}
      if (Number.isFinite(h) && h <= 0) {
        try { api.setHealth(playerId, 20); } catch(_){}
        // clean any lingering downed/team
        try { cleanupReviveForPlayer(pidStr); } catch(_){}
        try { removePlayerFromTeam(pidStr); } catch(_){}
        return LOBBY_POSITION;
      }
    } catch(_){}
    return;
  }
  // Team death -> try downed instead of spawn if team size >1
  try {
    const teamId = getTeamId(pidStr);
    if (teamId) {
      const members = getTeamMembers(teamId);
      if (members.length > 1) {
        let posR = null; try { posR = api.getPosition(pidStr); } catch(_){}
        // if not already downed, try to enter downed and stay in place
        if (!isDowned(pidStr) && tryEnterDowned(pidStr, posR)) {
          const inf = downedPlayers.get(pidStr);
          if (inf && inf.pos && Array.isArray(inf.pos) && inf.pos.length===3) return inf.pos;
          if (posR && Array.isArray(posR) && posR.length===3) return posR;
          return LOBBY_POSITION;
        }
      }
    }
  } catch(_){}
  // Normal death -> cleanup revive state and team
  try { clearFinishForPlayer(playerId); } catch(_){}
  try { cleanupReviveForPlayer(pidStr); } catch(_){}
  try { removePlayerFromTeam(pidStr); } catch(_){}
  stopLobbyCountdown(playerId);
  service().teleportToSpawn(playerId);
  try{ clearAllArrows(pidStr); }catch{}
  try { spawnMode.set(String(playerId), true); } catch(e) { reportErrorToOwner(e); }
  try { ensureSurvivalGamemode(playerId); } catch(e) { reportErrorToOwner(e); }
  try { applyBlessingOptions(playerId, baseClientOptions()); } catch(e) { reportErrorToOwner(e); }
  try { applyMusic(playerId); } catch(e) { reportErrorToOwner(e); }
  api.setClientOption(playerId, "middleTextUpper", []);
  // "permanent stay" et "but XP kept" retirés — endRun silencieux, puis message minimal non conditionné par hadSomething
  endRun(playerId, "");
  try { api.sendMessage(playerId, [cStr("You died", MSG_COLORS.gray)]); } catch(_){}
  // XP: restaure si Bloxd l'a réduit à la mort (sauvegarde périodique via tick)
  try { restoreXpIfNeeded(playerId); } catch(_){}
  try { cleanupReviveForPlayer(String(playerId)); } catch(_){}
  try { removePlayerFromTeam(String(playerId)); } catch(_){}
  blessings().forget(accountKeyOf(playerId));
  blessings().setPermanent(accountKeyOf(playerId), loadPermanent(playerId));
  try { applyBlessingOptions(playerId, baseClientOptions()); } catch(e) { reportErrorToOwner(e); }
  try { forgetCombatFx(playerId); } catch(e) { reportErrorToOwner(e); }
  try { forgetWeaponAbility(playerId); } catch(e) { reportErrorToOwner(e); }
  try { forgetArmorAbility(playerId); } catch(e) { reportErrorToOwner(e); }
  try { forgetPass(playerId); } catch(e) { reportErrorToOwner(e); }
  try {
    const lvl = auraLevelOf(playerId);
    const pts = blessings().pointsFor(accountKeyOf(playerId), lvl);
    showPoints(playerId, pts);
  } catch(_) { showPoints(playerId, 0); }
  refreshBlessingTiles(playerId);
  closeShop(playerId);
  // sauvegarde l'XP restaurée pour le prochain cycle
  try { saveXpForPlayer(playerId); } catch(_){}
  return LOBBY_POSITION;
};

// Trapdoor grief protection
onPlayerChangeBlock = (playerId, x, y, z, fromBlock, toBlock) => {
  try {
    const b1 = String(fromBlock ?? "");
    const b2 = String(toBlock ?? "");
    if (b1.includes("Trapdoor") || b2.includes("Trapdoor")) return "preventChange";
    // fallback: check world block in case args are different shape
    try {
      const cur = api.getBlock(x, y, z);
      if (cur && String(cur).includes("Trapdoor")) return "preventChange";
    } catch {}
  } catch {}
};

 // ----------------------------------------------------------- crate lock — prevent stealing (only roller can open, no exceptions) --
onPlayerAttemptOpenChest = (playerId, x, y, z, isMoonstoneChest, isIronChest) => {
  if (isMoonstoneChest) return;
  try {
    if (crateIsOwnedByOther(api, [x, y, z], playerId)) {
      let data = null;
      try { data = api.getBlockData(x, y, z); } catch(e) { reportErrorToOwner(e); }
      let ownerDisplay = (data && (data.crateOwnerName || data.crateOwnerId)) ? (data.crateOwnerName || data.crateOwnerId) : "another player";
      try { const n = (data && data.crateOwnerId && typeof api.getEntityName === "function") ? api.getEntityName(data.crateOwnerId) : null; if (n) ownerDisplay = n; } catch(_) {}
      api.sendMessage(playerId, [cStr(`This crate belongs to ${ownerDisplay}`, MSG_COLORS.red)]);
      return "preventOpen";
    }
  } catch(e) { reportErrorToOwner(e); }
};

// ----------------------------------------------------------- crate — global arrow API for code blocks --
// Exposed as arrow functions so a Bloxd code block can call them: `a=()=>{}` pattern required.
// `generateChest` is the entry point a code block calls: `generateChest(playerId, chestPos, rarity)`
//
var CRATE_KEYS_GLOBAL = CRATE_KEYS;
var AIR_CHANCE_GLOBAL = AIR_CHANCE;
var LOOT_TABLE_GLOBAL = LOOT_TABLE;

// keep raw data also on globalThis for inspection / code-block access if needed
globalThis.CRATE_KEYS = CRATE_KEYS;
globalThis.AIR_CHANCE = AIR_CHANCE;
globalThis.LOOT_TABLE = LOOT_TABLE;

getWeightedRandomItem = (rarity) => crateGetWeightedRandomItem(rarity);
hasKey = (playerId, rarity) => crateHasKey(api, playerId, rarity);
consumeKey = (playerId, rarity) => crateConsumeKey(api, playerId, rarity);
// Safe chest empty — works even on overfilled chest (36 slots, chunked 6/tick avoids Argument too large)
emptyChest = (...args) => {
  try {
    let chestPos = null;
    if (args.length === 1) chestPos = args[0];
    else if (args.length === 2 && Array.isArray(args[1])) chestPos = args[1];
    else if (args.length === 3 && Number.isFinite(args[0])) chestPos = [args[0], args[1], args[2]];
    else chestPos = args[0];
    if (!chestPos) return false;
    try { return crateClearChunked(api, chestPos, () => {}); } catch(e) { reportErrorToOwner(e); }
    try { crateClearChest(api, chestPos); return true; } catch (_) { return false; }
  } catch (_) { return false; }
};
clearChest = emptyChest;
viderCoffre = emptyChest;
// main entry: must be arrow for code-block reachability — lowers chest by 1 on open (more space, no misclick roll vs reopen)
generateChest = (playerId, chestPos, rarity) => {
  const result = crateGenerateChest(api, playerId, chestPos, rarity);
  if (result) {
    try { onQuestCrateOpened(api, playerId, rarity); } catch(e) { reportErrorToOwner(e); }
    try { onTutorialCrateOpened(api, playerId); } catch(e) { reportErrorToOwner(e); }
    try {
      const newly = ranks().recordCrate(playerId, rarity);
      if (newly && newly.length) handleRankUnlocks(playerId, newly);
    } catch(e) { reportErrorToOwner(e); }
    try {
      const col = CRATE_COLOR[rarity] || "#FFFFFF";
      const eff = (Array.isArray(result) && result.length >= 3) ? result : chestPos;
      const p = Array.isArray(eff) ? eff : [eff.x, eff.y, eff.z];
      const pos = [Math.floor(p[0])+0.5, Math.floor(p[1])+1, Math.floor(p[2])+0.5];
      spawnParticles(api, pos, PRESETS.crateFountain(col, rarity), { radius: 0.4, height: 1.5 });
    } catch(e) { reportErrorToOwner(e); }
  }
  return !!result;
};
// alias often used in examples
openCrate = generateChest;

// Kept for the reports: the level table is a public part of the world code.
// The ladder, for the game side to read. No layer: a dungeon's height is drawn per
// entry, so the only place that knows it is the dungeon itself.
globalThis.DUNGEON_LEVELS = DIFFICULTIES.map((entry) => ({ id: entry.id, label: entry.label }));

// Crate 16s protection: test every second if owner is >6 blocks away, then clear
scheduleInterval(() => {
  try { crateTick(api); } catch(e) { reportErrorToOwner(e); }
}, 20);

// Spawn state check (blessings) — gamemode stays survivalAdventure, only on transition
scheduleInterval(() => {
  try { tickSpawnCheck(); } catch(e) { reportErrorToOwner(e); }
}, 20);

// Chest clear queue (Argument too large guard): 6 slots per tick for extremely full chests
scheduleInterval(() => {
  try { crateTickClear(api); } catch(e) { reportErrorToOwner(e); }
}, 1);

// Music loop — enforce correct track in dungeon vs lobby (loop)
scheduleInterval(() => {
  try { tickMusic(); } catch(e) { reportErrorToOwner(e); }
}, 100);

scheduleInterval(() => {
  try { tickRevive(); } catch(e) { reportErrorToOwner(e); }
}, 1);

// Discord periodic reminder (from block-pirate)
scheduleInterval(() => {
  try { doPeriodicSave(); } catch(e) { reportErrorToOwner(e); }
}, 6000); // every 5 min (6000 ticks @20tps), shout every 2nd call = 10 min

scheduleInterval(() => {
  try { tickReviveParticles(); } catch(e) { reportErrorToOwner(e); }
}, 20);

function tickReviveParticles() {
  if (downedPlayers.size === 0) return;
  for (const [downedId, info] of [...downedPlayers.entries()]) {
    if (!info.pos) continue;
    // periodic green particles around downed
    try {
      // only every second call (we run every 20 ticks = 1s)
      spawnParticles(api, info.pos, PRESETS.crateFountain("#00ff00", "Common"), { radius: 0.5, height: 0.8 });
      // if being revived, extra
      if (info.revivers && info.revivers.size > 0) {
        spawnParticles(api, [info.pos[0], info.pos[1]+0.5, info.pos[2]], PRESETS.crateFountain("#55ff55", "Common"), { radius: 0.4, height: 1.0 });
      }
    } catch(_){}
  }
}


// The shop is registered once at load; `onPlayerJoin` repeats it for the first player.
registerShopItems();

// Daily Quests — NPC [5.5,21,4.5] direct spawn, never despawn, look 5s, sidebar
try { initQuestSystem(api); } catch(e) { reportErrorToOwner(e); }
