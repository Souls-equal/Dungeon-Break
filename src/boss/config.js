/**
 * Boss — configuration de la base (sans combat).
 * Tout ce qui est chiffré ici est en ticks (20 ticks = 1s).
 * Les textes joueurs sont en anglais (comme le reste du jeu).
 */

export const BOSS_CONFIG = {
  // Plateforme de join au spawn — milieu exact, bloc visible par le joueur.
  // [10,18,-128] est le centre du bloc, le sol est à y=18.
  platform: {
    center: [10, 18, -128],
    block: "Bowling Alley Floor",
    // tolérance: onPlayer stand peut donner x,y,z du bloc sous les pieds.
    // On compare le bloc au centre ±0.6 et le nom du bloc.
    radius: 1.5,
  },

  // Arène — salle fixe unique pour tous les bosses (build déjà en place)
  arena: {
    // Entrée = même plateforme (on y entre depuis le spawn).
    entryPos: [10, 18, -128],
    // Spawn joueurs dans la salle du boss
    playerSpawn: [67.5, 36, -160.5],
    // Spawn boss dans la salle
    bossSpawn: [67, 35, -185],
    // Pour compat historique: insidePos = playerSpawn
    insidePos: [67.5, 36, -160.5],
    // Rayon de l'arène pour isInArena — 50 (arène réelle >30, sinon boss ne trouve pas le joueur)
    radius: 50,
    // Centre arène (milieu entre les deux spawns) pour checks
    center: [67.25, 35.5, -172.75],
  },

  // Timer aléatoire après le join du premier joueur dans un lobby non vide.
  // 10–30 min = 12000–36000 ticks.
  spawnMinTicks: 10 * 60 * 20,
  spawnMaxTicks: 30 * 60 * 20,

  // Combien de temps l'arène reste ouverte / annoncée avant de se refermer
  // (pour la base on laisse 10 min, après quoi on reschedule un nouveau boss).
  arenaOpenTicks: 10 * 60 * 20,

  // Cooldown après fermeture avant de re-tirer un boss — 10min fixe après mort (demande 2026-12-09)
  cooldownAfterCloseTicks: 10 * 60 * 20,

  // Warnings avant spawn (ticks) — anti-quit
  warnings: {
    fiveMinTicks: 5 * 60 * 20, // 5 min = 6000 ticks
    twoMinTicks: 2 * 60 * 20, // 2 min = 2400 ticks
  },

  // Messages (anglais côté joueur)
  messages: {
    spawnAnnouncement: "A boss has spawned!",
    dungeonPopup: "A boss has spawned at spawn! Teleport to spawn to join? (you will leave your dungeon)",
    spawnPopup: "A boss has spawned! Go to the boss platform to join the arena!",
    teleportAccept: "Teleporting to spawn for boss...",
    teleportDeclined: "You stay in your dungeon. Go to spawn via Utilities if you change your mind.",
    alreadyAtSpawn: "Boss platform marked! Next goal: follow the RED arrow to the Bowling Alley Floor at the north edge of spawn — stand on it to enter the boss arena!",
    needToBeAtSpawn: "Go to spawn first, then step on the boss platform.",
    enteringArena: "Entering boss arena...",
    noBossActive: "No boss is active right now.",
    bossEnded: "The boss has left. Next one in 10-30 min.",
    // Warnings — pour retenir les joueurs
    bossWarning5Min: "⚠️ Boss incoming in 5 minutes! Stay — rewards await!",
    bossWarning5MinSub: "BOSS IN 5 MIN — Get ready at spawn!",
    bossWarning2Min: "🔥 Boss in 2 minutes! Head to spawn now — don't miss it!",
    bossWarning2MinSub: "BOSS IN 2 MIN — Go to Boss Platform!",
    // Mort en arène — popup de retour + guidage
    deathPopup: "You died in the boss arena! Teleport to spawn and be guided to the boss platform?",
    deathAlreadyAtSpawn: "You died in the boss arena — follow the arrow to return to the boss!",
    goToBossPopup: "A boss is active! Teleport to spawn and be guided to the boss platform?",
  },

  // Flèche vers plateforme
  arrow: {
    id: "boss-platform",
    title: "Boss Platform",
    color: "#FF3B30",
  },

  // Combat — stats end-game per proposition-boss-endgame.md
  fight: {
    mobType: "Cave Golem",
    baseMaxHealth: 80000,
    perPlayerHealth: 12000,
    baseDamage: 180,
    baseSpeed: 0.9,
  },

  // Scaling dynamique: 1/3 vie de base + buff par joueur selon puissance (health/damage)
  // Aggressive: 1 joueur fort -> cap, 1 faible -> min
  scaling: {
    baseFraction: 1 / 3, // tous les bosses commencent à 1/3
    health: { minMult: 2, maxMult: 14 }, // perPlayerHealth * mult (2x faible -> 14x très fort)
    damage: { baseAdd: 0.015, powerAdd: 0.015 }, // par joueur: +1.5% + power*1.5% (faible 1.5%, fort 3%)
  },

  // Roulette — timings ticks (20/s)
  roulette: {
    animTicks: 70,
    holdTicks: 80,
  },
};

export function isOnBossPlatform(blockName, x, y, z) {
  if (!blockName) return false;
  const wanted = BOSS_CONFIG.platform.block.toLowerCase();
  const got = String(blockName).toLowerCase();
  if (got !== wanted && !got.includes(wanted)) return false;
  const c = BOSS_CONFIG.platform.center;
  const dx = x - c[0];
  const dy = y - c[1];
  const dz = z - c[2];
  const r = BOSS_CONFIG.platform.radius;
  return Math.abs(dx) <= r && Math.abs(dy) <= 1.5 && Math.abs(dz) <= r;
}

export function isPlayerAtBossPlatform(api, playerId) {
  try {
    const p = api.getPosition(playerId);
    if (!p || p.length < 3) return false;
    const c = BOSS_CONFIG.platform.center;
    const dx = p[0] - c[0];
    const dy = p[1] - c[1];
    const dz = p[2] - c[2];
    const horiz = Math.sqrt(dx * dx + dz * dz);
    return horiz <= 6 && Math.abs(dy) <= 4;
  } catch (_) {
    return false;
  }
}
