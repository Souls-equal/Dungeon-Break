/**
 * Boss — roulette middleText (satisfaisante: bruit + couleurs + très grand icône)
 *
 * Un seul fichier responsable de l'animation. Pas de dépendance worldCode.
 * Utilise api.setClientOption("middleTextUpper"/"Lower"/"middleTextUpperIcon"?)
 * + api.playSound + particles si dispo.
 *
 * Spec: middleTextUpper = icône arme en très grand (pas forcément texte)
 *       middleTextLower = tier + rareté
 *       Une seule arme (roulette donne 1 résultat, on donne 1 item)
 *
 * Animation: 60 ticks totals (3s) + hold 60 ticks (3s) puis TP.
 * Phases:
 *  - fast (0-24 ticks): change tous les 2 ticks, pitch montant
 *  - medium (24-44): tous les 4 ticks
 *  - slow (44-60): tous les 8 ticks
 *  - final (60-62): flash + son final
 *  - hold (62-122): reste affiché, puis callback onGive
 */

import { getBossRewardPool, rewardLowerText, rewardColor } from "./reward.js";
import { setTimeout as scheduleTimeout } from "../utils/scheduler.js";

// Sons — on tente plusieurs noms Bloxd, fallback silencieux
const TICK_SOUNDS = [
  "note.pling",
  "random.click",
  "ui.click",
  "block.note_block.pling",
  "note_block.pling",
  "click",
];
const FINAL_SOUNDS = [
  "random.levelup",
  "entity.experience_orb.pickup",
  "ui.levelup",
  "note.pling",
  "firework.launch",
];

// Helpers
function tryPlaySound(api, playerId, sound, pitch = 1) {
  if (!sound) return;
  const p = (() => { try { return api.getPosition(playerId); } catch (_) { return null; } })();
  try {
    if (typeof api.playSound === "function") {
      try { api.playSound(playerId, sound, 1, pitch); return; } catch (_) {}
      try { if (p) api.playSound(sound, p, 1, pitch); else api.playSound(sound, 1, pitch); return; } catch (_) {}
      try { api.playSound(sound); return; } catch (_) {}
    }
  } catch (_) {}
  try {
    if (typeof api.playSoundAt === "function" && p) api.playSoundAt(sound, p);
    else if (typeof api.playSoundForPlayer === "function") api.playSoundForPlayer(playerId, sound);
  } catch (_) {}
}

function setMiddleText(api, playerId, upperParts, lowerStr, lowerColor) {
  try {
    if (upperParts && upperParts.length) api.setClientOption(playerId, "middleTextUpper", upperParts);
    else api.setClientOption(playerId, "middleTextUpper", "");
  } catch (_) {}
  try {
    if (lowerStr) {
      const col = lowerColor || "#FFFFFF";
      api.setClientOption(playerId, "middleTextLower", [{ str: lowerStr, style: { color: col } }]);
    } else {
      api.setClientOption(playerId, "middleTextLower", "");
    }
  } catch (_) {}
}

function clearMiddleText(api, playerId) {
  try { api.setClientOption(playerId, "middleTextUpper", ""); } catch (_) {}
  try { api.setClientOption(playerId, "middleTextLower", ""); } catch (_) {}
}

// Very big icon/text helper — on met un nom énorme + un icon.
// Si l'API supporte fontSize, on l'utilise; sinon bold + couleur + texte large suffit.
// On envoie: [{ icon: rewardIcon, style:{color} }, { str: "  NAME", style:{color, fontWeight:"bold"}}]
// Mais spec veut juste icône très grand — on fait un str énorme avec emoji arme + nom.
const TYPE_EMOJI = {
  Sword: "⚔️", Dagger: "🗡️", Spear: "🔱", Club: "🏏", Mace: "🔨", Whip: "〰️", Bow: "🏹", Crossbow: "🎯", Boomerang: "🪃", Staff: "🔮", Blade: "⚡", Helmet: "⛑️",
};
const RARITY_GLOW = {
  Common: "#AAAAAA", Uncommon: "#5DADE2", Rare: "#3498DB", Epic: "#A569BD", Legendary: "#FFD700",
};

function buildUpperParts(reward) {
  if (!reward) return [{ str: "???", style: { color: "#FFFFFF" } }];
  const color = rewardColor(reward);
  const emoji = TYPE_EMOJI[reward.type] || "⚔️";
  // On veut très grand: on répète emoji ou on met string large. Bloxd scale le middleTextUpper déjà grand.
  // On ajoute une ombre via double entry si supporté.
  // Tentative: icon field pour l'emoji weapon si l'API a IngameIconName qui correspond — fallback str.
  // On envoie un str énorme + un icon optionnel pour le glow.
  const iconName = reward.rarity ? reward.rarity.icon : "Damage";
  // Deux lignes d'effet: on met l'icone rareté + le nom arme.
  // Pour "très grand", on met le nom avec un style supposé gros; Bloxd n'a pas fontSize mais a scale via length.
  // On met 3x emoji pour remplir visuellement.
  const big = `${emoji}  ${reward.name}  ${emoji}`;
  return [
    // icon en premier (si rendu) puis texte énorme
    { icon: iconName, style: { color } },
    { str: big, style: { color, fontWeight: "bold" } },
  ];
}

function buildLowerParts(reward) {
  if (!reward) return { text: "", color: "#FFFFFF" };
  const text = rewardLowerText(reward);
  const color = reward.rarity ? reward.rarity.color : "#FFFFFF";
  return { text, color };
}

// ── Roulette par joueur ────────────────────────────────────────────────
const activeRoulettes = new Map(); // playerId string -> { timerIds:[], reward }

/**
 * Lance la roulette pour un set de joueurs.
 * rewards: Map playerIdStr -> reward (déjà tiré)
 * onFinished: (playerId) => void appelé après hold
 */
export function startRoulette(api, playerIds, rewards, onFinished) {
  const pool = getBossRewardPool();
  if (!pool.length || !playerIds.length) return;

  // Init per-player state
  for (const pid of playerIds) {
    const pidStr = String(pid);
    const finalReward = rewards[pidStr] || rewards[pid] || null;
    if (!finalReward) continue;

    // clear ancienne roulette si existait
    const old = activeRoulettes.get(pidStr);
    if (old) {
      for (const t of old.timerIds) try { t.stop(); } catch (_) {}
    }

    const state = { timerIds: [], tick: 0, finalReward, pool, pid };
    activeRoulettes.set(pidStr, state);

    // On lance les ticks phasés via scheduler
    scheduleRouletteTicks(api, pid, state, onFinished);
  }
}

function scheduleRouletteTicks(api, playerId, state, onFinished) {
  const pidStr = String(playerId);
  let displayTick = 0;
  const finalReward = state.finalReward;
  const pool = state.pool;

  // Durée totale animation: environ 70 ticks (3.5s)
  const totalAnimTicks = 70;
  // Hold après: 80 ticks (4s) avant clear+give
  const holdTicks = 80;

  // Phases: intervals
  function intervalFor(t) {
    if (t < 22) return 2;   // ultra fast
    if (t < 40) return 4;
    if (t < 56) return 6;
    if (t < 68) return 8;
    return 10;
  }

  // Génère séquence d'indices à afficher (aléatoire, mais finit sur finalReward)
  // On ne pré-génère pas tout, on tire à chaque step pour effet aléatoire.
  let currentIdx = Math.floor(Math.random() * pool.length);
  let stepCount = 0;

  function doStep() {
    const curState = activeRoulettes.get(pidStr);
    if (!curState) return; // cancelled
    stepCount += 1;
    const animTick = stepCount * 2; // approx mapping, mais on utilise vrai temps via timeout chain

    // Choix reward à afficher
    let displayReward;
    if (stepCount * 2 >= totalAnimTicks - 2) {
      // derniers steps: final
      displayReward = finalReward;
    } else {
      // aléatoire pool (évite de tomber sur final trop tôt pour garder suspense, sauf hasard)
      let tries = 0;
      do {
        currentIdx = Math.floor(Math.random() * pool.length);
        tries++;
      } while (String(pool[currentIdx].name) === String(finalReward.name) && tries < 5 && Math.random() < 0.85);
      // on fabrique un pseudo-reward avec rareté aléatoire pour variété visuelle
      const fakeBase = pool[currentIdx];
      // rareté fake aléatoire parmi BOSS_RARITIES pour couleur variée
      const fakeRarity = fakeBase ? { label: ["Common","Uncommon","Rare","Epic","Legendary"][Math.floor(Math.random()*5)] , color: [RARITY_GLOW.Common, RARITY_GLOW.Uncommon, RARITY_GLOW.Rare, RARITY_GLOW.Epic, RARITY_GLOW.Legendary][Math.floor(Math.random()*5)] || "#FFFFFF", icon: "Damage" } : null;
      // Mais on veut le vrai color du set; lower est fakeRarity
      displayReward = { ...fakeBase, rarity: fakeRarity ? fakeRarity : finalReward.rarity };
    }

    // Affiche
    const upper = buildUpperParts(displayReward);
    const lower = buildLowerParts(displayReward);
    setMiddleText(api, playerId, upper, lower.text, lower.color);

    // Son tick — pitch qui monte légèrement avec le temps puis retombe
    const progress = Math.min(1, (stepCount * 2) / totalAnimTicks);
    const pitch = 0.7 + progress * 0.9 + (Math.random() * 0.08 - 0.04);
    const tickSound = TICK_SOUNDS[0];
    tryPlaySound(api, playerId, tickSound, Math.max(0.5, Math.min(2, pitch)));

    // Particules optionnelles sur dernier tiers
    if (progress > 0.6) {
      try {
        const pos = api.getPosition ? api.getPosition(playerId) : null;
        if (pos && displayReward && typeof api.spawnParticle === "function") {
          // tiny spark
        }
      } catch (_) {}
    }

    // Next
    if (stepCount * 2 < totalAnimTicks) {
      const iv = intervalFor(stepCount * 2);
      const timer = scheduleTimeout(doStep, iv);
      state.timerIds.push(timer);
    } else {
      // Animation finie — flash final + son final + hold
      // On force affichage final exact
      const finalUpper = buildUpperParts(finalReward);
      const finalLower = buildLowerParts(finalReward);
      setMiddleText(api, playerId, finalUpper, finalLower.text, finalLower.color);

      // Final sounds: 3 plings ascendants
      for (let i = 0; i < 3; i++) {
        const t = scheduleTimeout(() => tryPlaySound(api, playerId, FINAL_SOUNDS[i % FINAL_SOUNDS.length], 1.0 + i * 0.25), i + 1);
        state.timerIds.push(t);
      }

      // Effet particules final si dispo
      try {
        const p = api.getPosition ? api.getPosition(playerId) : null;
        if (p && typeof api.spawnParticle === "function") {
          // spawn preset? fallback
        }
      } catch (_) {}

      // Message chat
      try {
        api.sendMessage(playerId, [
          { str: "Boss defeated! You won: ", style: { color: "#55ff55", fontWeight: "bold" } },
          { str: finalReward.name, style: { color: rewardColor(finalReward), fontWeight: "bold" } },
          { str: ` [${finalLower.text}]`, style: { color: finalLower.color } },
        ]);
      } catch (_) {}

      // Hold puis give + TP
      const holdTimer = scheduleTimeout(() => {
        activeRoulettes.delete(pidStr);
        try { onFinished(playerId, finalReward); } catch (_) {}
      }, holdTicks);
      state.timerIds.push(holdTimer);
    }
  }

  // Démarre première step après 1 tick
  const first = scheduleTimeout(doStep, 2);
  state.timerIds.push(first);
}

/** Annule toutes les roulettes (change d'arène, leave) */
export function cancelAllRoulettes(api) {
  for (const [pidStr, st] of activeRoulettes.entries()) {
    for (const t of st.timerIds) try { t.stop(); } catch (_) {}
    try { clearMiddleText(api, pidStr); } catch (_) {}
  }
  activeRoulettes.clear();
}
export function cancelRouletteFor(api, playerId) {
  const pidStr = String(playerId);
  const st = activeRoulettes.get(pidStr);
  if (!st) return;
  for (const t of st.timerIds) try { t.stop(); } catch (_) {}
  activeRoulettes.delete(pidStr);
  try { clearMiddleText(api, playerId); } catch (_) {}
}
export function isRouletteActiveFor(playerId) {
  return activeRoulettes.has(String(playerId));
}
export function _activeCount() { return activeRoulettes.size; }
export function _resetForTest() {
  for (const [, st] of activeRoulettes) for (const t of st.timerIds) try { t.stop(); } catch (_) {}
  activeRoulettes.clear();
}
