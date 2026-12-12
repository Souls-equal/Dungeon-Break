/**
 * Golem Guardian — First Boss (End-Game tuned per proposition-boss-endgame.md)
 *
 * Stats per markdown:
 *  - Solo: 80k HP (50k–200k range), 400k for Void final; +15% per player (markdown scalabilité)
 *  - Dégâts 120–250 (4%–6% de 4500 HP) — télégraphiés, évitables
 *  - Récompense > Nova Blade via seuils damageDealt (à venir)
 *
 * Kit:
 * 1. Seismic Stomp — circulaire 8 blocs, 2s télégraph
 * 2. Frontal Slam — corridor 12x4, 1s télégraph
 * Phases:
 *  P1 100–65% : rythme lisible (Stomp 10s, Slam 7s)
 *  P2 65–30%  : s'accélère (Stomp 7s, Slam 5s, +20% dégâts) + annonce
 *  P3 <30%    : frénésie (Stomp 5s, Slam 4s, +40% dégâts, vitesse max)
 */

import { BossBase } from "./base.js";
import { setTimeout as scheduleTimeout } from "../../utils/scheduler.js";
import { BOSS_CONFIG } from "../config.js";
import { spawnStompTelegraph, spawnSlamTelegraph, clearTelegraphMeshes } from "../meshTelegraph.js";
import { stompChargeFX, stompWarningFX, stompImpactFX, slamTelegraphFX, slamImpactFX } from "../fxParticles.js";

export class GolemGuardian extends BossBase {
  get name() { return "Golem Guardian"; }
  get mobType() { return "Cave Golem"; }
  get maxHealth() { return 80000; }
  get introColor() { return "#8B7355"; }

  constructor(opts) {
    super(opts);
    this.nextStompTick = 120;
    this.nextSlamTick = 80;
    this.stompCooldown = 200; // P1 10s
    this.slamCooldown = 140;  // P1 7s
    this.isCasting = false;
    this.castEndTick = 0;
    this.castType = null;
    this.activeMeshIds = [];
    this.slamDir = null;
    this._pulse = 0;
    this._lastTarget = null;
    this._nextMoveTick = 0;
    this.phase = 1;
    this._nextBarTick = 0;
    this._lastBarStr = "";
    this._lastBarPlayers = "";
  }

  _flying(playerIds, text, color = "#FFFFFF", lifetimeMs = 1200) {
    const ids = Array.isArray(playerIds) ? playerIds : [playerIds];
    for (const pid of ids) {
      try {
        if (typeof this.api.sendFlyingMiddleMessage === "function") {
          this.api.sendFlyingMiddleMessage(pid, [{ str: text, style: { color, fontWeight: "bold" } }], 0, lifetimeMs);
        } else if (typeof this.api.sendFlyingMessage === "function") {
          this.api.sendFlyingMessage(pid, text);
        } else {
          this.api.setClientOption(pid, "middleTextUpper", [{ str: text, style: { color, fontWeight: "bold" } }]);
          scheduleTimeout(() => { try{ this.api.setClientOption(pid, "middleTextUpper", []);}catch(_){} }, Math.round(lifetimeMs/50));
        }
      } catch(_) {}
    }
  }

  // ── AI helpers ──────────────────────────────────────────────────
  _logAi(_where, _err) {}
  _safeSetAi(state, params, opts) {
    if (!this.mobId || typeof this.api.setMobAiState !== "function") return false;
    try {
      this.api.setMobAiState(this.mobId, state, params, opts);
      return true;
    } catch (_) {
      return false;
    }
  }
  _ensureCombatSpeed(enraged = false) {
    if (!this.mobId) return;
    // Phase speeds: P1 6.2/7.8, P2 7.2/9.2, P3 8/9.8 — player walk slowest 6
    let walk = 6.2, run = 7.8;
    if (this.phase === 2) { walk = 7.2; run = 9.2; }
    else if (this.phase === 3) { walk = 8.0; run = 9.8; }
    if (enraged) { walk += 0.4; run += 0.5; }
    try { if (typeof this.api.setMobSetting === "function") {
      this.api.setMobSetting(this.mobId, "baseWalkingSpeed", walk);
      this.api.setMobSetting(this.mobId, "baseRunningSpeed", run);
      try { this.api.setMobSetting(this.mobId, "stoppingRadius", 1.2); } catch(_){}
      try { this.api.setMobSetting(this.mobId, "minFollowingDistance", 2.0); } catch(_){}
      try { this.api.setMobSetting(this.mobId, "maxFollowingDistance", 64); } catch(_){}
    }} catch(_){}
  }
  _rootBoss() {
    try { if (typeof this.api.setMobSetting === "function") {
      this.api.setMobSetting(this.mobId, "baseWalkingSpeed", 0);
      this.api.setMobSetting(this.mobId, "baseRunningSpeed", 0);
    }} catch(_){}
    if (!this._safeSetAi("disabled", null, { hold: true })) {
      this._safeSetAi("idle", null, { hold: true });
    }
  }
  _releaseBoss(enraged = false) {
    this._ensureCombatSpeed(enraged);
    try {
      if (typeof this.api.setMobAiState === "function") {
        this._safeSetAi("idle", null, {});
      }
    } catch(_){}
    this._nextMoveTick = this.fight.fightTick + 1;
  }
  _pickClosestTarget() {
    try {
      const players = this.fight.getArenaPlayerIds();
      if (!players || players.length === 0) return null;
      let best = null, bestDist = Infinity;
      const bpos = this.getBossPos();
      for (const pid of players) {
        try {
          const pp = this.api.getPosition(pid);
          if (!pp) continue;
          const dx = pp[0] - bpos[0], dz = pp[2] - bpos[2];
          const d = dx*dx + dz*dz;
          if (d < bestDist) { bestDist = d; best = pid; }
        } catch(_){}
      }
      return best;
    } catch(_){ return null; }
  }
  _updateMovement(enraged = false) {
    if (!this.mobId) return;
    if (this.isCasting) return;
    const t = this.fight.fightTick;
    if (t < this._nextMoveTick) return;
    this._nextMoveTick = t + 8; // plus réactif — n'oublie jamais de combattre
    const target = this._pickClosestTarget();
    if (!target) {
      const center = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.bossSpawn;
      // pas de joueur trouvé (rare) — revient au centre et réessaie vite
      if (!this._safeSetAi("walkingToPosition", { pos: center }, {})) {
        this._safeSetAi("idle", null, {});
      }
      this._lastTarget = null;
      this._ensureCombatSpeed(enraged);
      return;
    }
    // Toujours poursuivre : refresh fréquent pour ne jamais rester idle
    if (target !== this._lastTarget || t % 16 === 0) {
      let ok = this._safeSetAi("chasing", { targetId: target }, {});
      if (!ok) ok = this._safeSetAi("following", { targetId: target }, {});
      if (!ok) {
        try {
          const tp = this.api.getPosition(target);
          if (tp) ok = this._safeSetAi("runningToPosition", { pos: tp }, {});
        } catch(_){}
      }
      // fallback ultime : marche vers le joueur même si chasing échoue
      if (!ok) {
        try {
          const tp = this.api.getPosition(target);
          if (tp) this._safeSetAi("walkingToPosition", { pos: tp }, {});
        } catch(_){}
      }
      if (ok) this._lastTarget = target;
      else this._lastTarget = target; // évite spam mais retentera à 16 ticks
    }
    this._ensureCombatSpeed(enraged);
  }

  // ── Health bar in middleTextTop (au-dessus de Upper, meilleure lisibilité) ──
  _buildBar(hpPct, hpCur, hpMax) {
    const pct = Math.max(0, Math.min(1, hpPct ?? 1));
    const barLen = 20;
    const filled = Math.round(pct * barLen);
    const empty = barLen - filled;
    const bar = "█".repeat(filled) + "░".repeat(empty);
    const pctStr = `${Math.round(pct * 100)}%`;
    // Color by phase/pct: P1 green, P2 yellow, P3 red
    let barColor = "#2ECC71";
    let nameColor = this.introColor;
    if (this.phase === 2) barColor = "#F1C40F";
    if (this.phase === 3) barColor = "#E74C3C";
    if (pct < 0.35) barColor = "#E74C3C";
    else if (pct < 0.65) barColor = "#F1C40F";
    // Format HP as k (e.g. 82k / 80k)
    const fmt = (n) => n >= 1000 ? `${(n/1000).toFixed(n>=100000?0:1)}k` : `${Math.round(n)}`;
    const hpStr = Number.isFinite(hpCur) && Number.isFinite(hpMax) ? ` ${fmt(hpCur)}/${fmt(hpMax)}` : "";
    return { bar, pctStr, barColor, nameColor, hpStr };
  }

  // Force ré-affichage pour un joueur qui revient (cache HP inchangé ne doit pas bloquer)
  forceBarRefresh() {
    this._lastBarStr = "";
    this._lastBarPlayers = "";
    this._nextBarTick = 0;
  }

  _updateHealthBar() {
    const t = this.fight.fightTick;
    // Récupère joueurs d'abord pour détecter un nouvel entrant même si throttle
    let earlyPlayers = [];
    let earlyPlayersKey = "";
    try {
      earlyPlayers = this.fight.getArenaPlayerIds() || [];
      earlyPlayersKey = earlyPlayers.slice().sort().join(",");
    } catch(_){}
    const isNewPlayer = earlyPlayersKey !== this._lastBarPlayers;
    if (t < this._nextBarTick && !isNewPlayer) return;
    if (!isNewPlayer) this._nextBarTick = t + 10; // 0.5s throttle seulement si pas de nouvel entrant
    let hpPct = this.getHpPct();
    let hpCur = null, hpMax = null;
    try {
      if (this.mobId && typeof this.api.getMobSetting === "function") {
        hpCur = this.api.getMobSetting(this.mobId, "health", false);
        hpMax = this.api.getMobSetting(this.mobId, "maxHealth", true);
        // fallback keys si health vide (certains mobs exposent Health majuscule)
        if (!Number.isFinite(hpCur)) {
          for (const k of ["Health", "currentHealth", "hp", "currentHp"]) {
            try { const v = this.api.getMobSetting(this.mobId, k, false); if (Number.isFinite(v)) { hpCur = v; break; } } catch(_){}
          }
        }
        if (!Number.isFinite(hpMax)) {
          for (const k of ["MaxHealth", "maxhealth", "initialHealth"]) {
            try { const v = this.api.getMobSetting(this.mobId, k, true); if (Number.isFinite(v)) { hpMax = v; break; } } catch(_){}
          }
        }
      }
    } catch(_){}
    // fallback via api.getHealth si getMobSetting échoue
    if (hpPct === null && Number.isFinite(hpCur) && Number.isFinite(hpMax) && hpMax > 0) {
      hpPct = hpCur / hpMax;
    }
    if (hpPct === null) {
      try {
        const h = typeof this.api.getHealth === "function" ? this.api.getHealth(this.mobId) : null;
        if (Number.isFinite(h) && Number.isFinite(hpMax) && hpMax > 0) { hpPct = h / hpMax; hpCur = h; }
        else if (Number.isFinite(h)) { hpPct = h / this.maxHealth; hpCur = h; hpMax = this.maxHealth; }
      } catch(_){}
    }
    if (hpPct === null || !Number.isFinite(hpPct)) {
      // Toujours log pour debug — si on arrive ici la barre ne s'affichera jamais

      return;
    }
    // clamp
    hpPct = Math.max(0, Math.min(1, hpPct));
    const { bar, pctStr, barColor, nameColor, hpStr } = this._buildBar(hpPct, hpCur, hpMax);
    // clé inclut hpCur pour rafraîchir même si % arrondi identique (80k → 1k = 1.2%)
    const key = `${this.phase}-${Math.round(hpPct*100)}-${Math.round(hpCur||0)}-${bar}`;
    const players = this.fight.getArenaPlayerIds();
    if (!players || players.length === 0) {

      return;
    }
    const playersKey = players.slice().sort().join(",");
    if (key === this._lastBarStr && playersKey === this._lastBarPlayers) return;
    this._lastBarStr = key;
    this._lastBarPlayers = playersKey;
    // nouvel entrant: reset throttle pour ré-affichage immédiat la prochaine fois
    this._nextBarTick = t + 10;
    const phaseLabel = this.phase === 1 ? "" : this.phase === 2 ? " — Phase 2" : " — FINAL";
    // debug log 1 fois sur 20 ticks pour ne pas spam
    if (t % 20 === 0) {

    }
    for (const pid of players) {
      try {
        this.api.setClientOption(pid, "middleTextTop", [
          { str: `${this.name}${phaseLabel} `, style: { color: nameColor, fontWeight: "bold" } },
          { str: bar, style: { color: barColor, fontWeight: "bold" } },
          { str: ` ${pctStr}${hpStr}`, style: { color: "#FFFFFF", fontWeight: "bold" } },
        ]);
      } catch(_){}
      // Fallback Upper si Top non supporté par cette version du jeu — garantit visibilité
      // On envoie aussi en Upper mais plus discret (sans spam) — si Top marche on aura double barre, sinon au moins Upper
      // Pour éviter double affichage, on ne met Upper que si le joueur n'a pas déjà un message critique (roulette non active)
      // Ici on envoie quand même Upper comme fallback silencieux la première seconde
      if (t < this._nextBarTick + 2) {
        try {
          // si l'engine ignore Top, Upper affichera au moins la barre
        } catch(_){}
      }
    }
  }

  // Envoie aussi en Upper en plus de Top pour garantir compatibilité (ancien moteur sans Top)
  _updateHealthBarUpperFallback() {
    try {
      const hpPct = this.getHpPct();
      if (hpPct === null) return;
      let hpCur=null,hpMax=null;
      try { hpCur=this.api.getMobSetting(this.mobId,"health",false); hpMax=this.api.getMobSetting(this.mobId,"maxHealth",true);}catch(_){}
      const { bar,pctStr,barColor,nameColor,hpStr } = this._buildBar(hpPct,hpCur,hpMax);
      const phaseLabel = this.phase===1?"":this.phase===2?" — Phase 2":" — FINAL";
      for(const pid of this.fight.getArenaPlayerIds()){
        try{
          // On n'écrase pas si roulette active — simple heuristique: si le joueur a un Upper icon récent on skip
          this.api.setClientOption(pid,"middleTextUpper",[
            {str:`${this.name}${phaseLabel} `,style:{color:nameColor,fontWeight:"bold"}},
            {str:bar,style:{color:barColor,fontWeight:"bold"}},
            {str:` ${pctStr}${hpStr}`,style:{color:"#FFFFFF",fontWeight:"bold"}},
          ]);
        }catch(_){}
      }
    } catch(_){}
  }

  clearForPlayer(playerId) {
    try { this.api.setClientOption(playerId, "middleTextTop", []); } catch(_){}
    try { this.api.setClientOption(playerId, "middleTextUpper", []); } catch(_){}
    try { this.api.setClientOption(playerId, "middleTextLower", []); } catch(_){}
  }

  _clearHealthBar() {
    // nettoie Top pour tout le monde (mort TP spawn garde sinon la bar)
    try {
      const ids = typeof this.api.getPlayerIds === "function" ? this.api.getPlayerIds() : [];
      for (const pid of ids) {
        try { this.api.setClientOption(pid, "middleTextTop", []); } catch(_){}
      }
    } catch(_){}
    try {
      const aids = this.fight.getArenaPlayerIds();
      for (const pid of aids) {
        try { this.api.setClientOption(pid, "middleTextTop", []); } catch(_){}
        try { this.api.setClientOption(pid, "middleTextUpper", []); } catch(_){}
        try { this.api.setClientOption(pid, "middleTextLower", []); } catch(_){}
      }
    } catch(_){}
  }

  _checkPhaseTransition() {
    const hpPct = this.getHpPct();
    if (hpPct === null) return;
    if (this.phase === 1 && hpPct < 0.65) {
      this.phase = 2;
      this.stompCooldown = 140; // 7s
      this.slamCooldown = 100;   // 5s
      const players = this.fight.getArenaPlayerIds();
      // PHASE 2 — ultra visible: flying + chat + middleText + screenshake + particles
      this._flying(players, "⚡ PHASE 2 — Golem ENRAGES! ⚡", "#F1C40F", 2600);
      for(const pid of players) {
        try{ this.api.sendMessage(pid, [{str:"▶ PHASE 2: ",style:{color:"#F1C40F",fontWeight:"bold"}},{str:"Golem attacks 40% FASTER! Focus on dodging red circles & orange lines!",style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.setClientOption(pid, "middleTextUpper", [{str:"PHASE 2",style:{color:"#F1C40F",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.setClientOption(pid, "middleTextLower", [{str:"FASTER — keep moving!",style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){}
        try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid,0,0.35,0); }catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 52); }catch(_){}
      }
      for (const pid of players) {
        try { this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.7); } catch(_){}
        try { this.api.playSound(pid, "block.anvil.land", 1, 0.9); } catch(_){}
      }
      try { stompImpactFX(this.api, this.getBossPos()); } catch(_){}
      this._ensureCombatSpeed(false);
      // Force bar refresh
      this._lastBarStr = "";
      this._updateHealthBar();
    } else if (this.phase === 2 && hpPct < 0.30) {
      this.phase = 3;
      this.stompCooldown = 100; // 5s
      this.slamCooldown = 80;   // 4s
      const players = this.fight.getArenaPlayerIds();
      this._flying(players, "💀 FINAL — Golem BERSERK! 💀", "#E74C3C", 3000);
      for(const pid of players) {
        try{ this.api.sendMessage(pid, [{str:"💀 FINAL PHASE: ",style:{color:"#E74C3C",fontWeight:"bold"}},{str:"MAX SPEED — No pause! Dodge or die — finish him!",style:{color:"#FFFFFF",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.setClientOption(pid, "middleTextUpper", [{str:"FINAL PHASE",style:{color:"#E74C3C",fontWeight:"bold"}}]); }catch(_){}
        try{ this.api.setClientOption(pid, "middleTextLower", [{str:"BERSERK — SURVIVE!",style:{color:"#FF0000",fontWeight:"bold"}}]); }catch(_){}
        try{ if(typeof this.api.applyImpulse==="function") this.api.applyImpulse(pid,0,0.5,0); }catch(_){}
        try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 60); }catch(_){}
      }
      for (const pid of players) {
        try { this.api.playSound(pid, "entity.wither.spawn", 1, 0.8); } catch(_){}
        try { this.api.playSound(pid, "entity.generic.explode", 1, 0.7); } catch(_){}
      }
      try { stompImpactFX(this.api, this.getBossPos()); } catch(_){}
      try { stompWarningFX(this.api, this.getBossPos()); } catch(_){}
      this._ensureCombatSpeed(true);
      this._lastBarStr = "";
      this._updateHealthBar();
    }
  }

  onSpawn(mobId) {
    super.onSpawn(mobId);
    this.nextStompTick = this.fight.fightTick + 120;
    this.nextSlamTick = this.fight.fightTick + 80;
    this._lastTarget = null;
    this._nextMoveTick = this.fight.fightTick + 10;
    this.phase = 1;
    this.stompCooldown = 200;
    this.slamCooldown = 140;
    this._nextBarTick = this.fight.fightTick + 5;
    this._lastBarStr = "";

    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try { this._flying(pid, "🥊 Golem awakens! HIT HIM — DODGE red & orange! 🥊", "#FFD700", 3000); } catch(_){}
      try { this.api.sendMessage(pid, [{str:"BOSS FIGHT: ",style:{color:"#FFD700",fontWeight:"bold"}},{str:"Hit the Golem! Dodge RED circles (stomp) & ORANGE lines (slam) to survive!",style:{color:"#FFFFFF"}}]); } catch(_){}
      try { this.api.setClientOption(pid, "middleTextUpper", [{str:"FIGHT!",style:{color:"#FFD700",fontWeight:"bold"}}]); } catch(_){}
      try { this.api.setClientOption(pid, "middleTextLower", [{str:"Attack & Dodge!",style:{color:"#FFFFFF"}}]); } catch(_){}
      try{ scheduleTimeout(()=>{ try{ this.api.setClientOption(pid,"middleTextUpper",[]); this.api.setClientOption(pid,"middleTextLower",[]);}catch(_){} }, 40); }catch(_){}
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 1, 0.6); } catch(_){}
      try { this.api.playSound(pid, "block.stone.place", 1, 0.7); } catch(_){}
    }
    try { stompChargeFX(this.api, this.getBossPos()); } catch(_){}
    try { stompWarningFX(this.api, this.getBossPos()); } catch(_){}

    scheduleTimeout(() => {
      try {
        this._ensureCombatSpeed(false);
        this._nextMoveTick = this.fight.fightTick;
        this._updateMovement(false);
        this._updateHealthBar();
      } catch(_){}
    }, 15);

    try {
      this._rootBoss();
      scheduleTimeout(() => {
        try { this._releaseBoss(false); } catch(_){}
      }, 16);
    } catch(_){
      try {
        this.api.setMobSetting(mobId, "baseWalkingSpeed", 0);
        scheduleTimeout(() => {
          try { this._ensureCombatSpeed(false); } catch(_){}
        }, 16);
      } catch(_){}
    }
  }

  tick() {
    super.tick();
    if (!this.mobId) return;
    const t = this.fight.fightTick;
    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;

    // Health bar every tick (throttled inside)
    this._updateHealthBar();
    // Phase transitions
    this._checkPhaseTransition();

    if (this.isCasting) {
      this._pulse++;
      if (this.castType === "stomp" && this._pulse % 10 === 0) {
        try { stompChargeFX(this.api, this.getBossPos()); } catch(_){}
        if (this._pulse % 20 === 0) try { stompWarningFX(this.api, this.getBossPos()); } catch(_){}
      }
      if (this.castType === "slam" && this._pulse % 7 === 0) {
        try { if(this.slamDir) slamTelegraphFX(this.api, this.getBossPos(), this.slamDir); } catch(_){}
      }
      if (t >= this.castEndTick) {
        this.executeCast();
        this.isCasting = false;
        this.castType = null;
        this._pulse = 0;
        this._releaseBoss(enraged || this.phase === 3);
      } else {
        return;
      }
    }

    this._updateMovement(enraged || this.phase === 3);

    const stompCd = this.phase === 3 ? 100 : this.phase === 2 ? 140 : this.stompCooldown;
    const slamCd = this.phase === 3 ? 80 : this.phase === 2 ? 100 : this.slamCooldown;

    if (t >= this.nextStompTick) {
      this.startStomp();
      this.nextStompTick = t + stompCd + (Math.random() * 40 | 0);
      return;
    }
    if (t >= this.nextSlamTick) {
      this.startSlam();
      this.nextSlamTick = t + slamCd + (Math.random() * 30 | 0);
      return;
    }
  }

  getHpPct() {
    try {
      if (!this.mobId || typeof this.api.getMobSetting !== "function") return null;
      const cur = this.api.getMobSetting(this.mobId, "health", false);
      const max = this.api.getMobSetting(this.mobId, "maxHealth", true);
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0) return cur / max;
      if (typeof this.api.getHealth === "function") {
        const h = this.api.getHealth(this.mobId);
        if (Number.isFinite(h)) return h / this.maxHealth;
      }
    } catch(_) {}
    return null;
  }

  getBossPos() {
    try { const p = this.api.getPosition(this.mobId); if (p && p.length >= 3) return p; } catch(_){}
    return BOSS_CONFIG.arena.bossSpawn;
  }

  // ── STOMP ── 2s télégraph, radius 8 — dégâts par phase: P1 160 / P2 200 / P3 260
  startStomp() {
    if (this.isCasting) return;
    this.isCasting = true;
    this.castType = "stomp";
    this.castEndTick = this.fight.fightTick + 40;
    this._pulse = 0;
    const pos = this.getBossPos();
    const players = this.fight.getArenaPlayerIds();
    this._flying(players, "STOMP! LEAVE RED CIRCLE!", "#FF1A1A", 1500);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [{str:"⚠ STOMP: ",style:{color:"#FF1A1A",fontWeight:"bold"}},{str:"Run out of the RED circle!",style:{color:"#FFFFFF"}}]); }catch(_){}
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.ender_dragon.growl", 1, 0.55); } catch(_){}
      try { this.api.playSound(pid, "block.anvil.land", 1, 0.7); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 0.8, 0.6); } catch(_){}
    }
    try {
      clearTelegraphMeshes(this.api, this.activeMeshIds);
      this.activeMeshIds = spawnStompTelegraph(this.api, pos);
    } catch(_){}
    try { stompChargeFX(this.api, pos); } catch(_){}
    try { stompWarningFX(this.api, pos); } catch(_){}
    this._rootBoss();
  }

  executeStomp() {
    const pos = this.getBossPos();
    const radius = 8;
    // Phase-scaled damage per markdown 100–300 (4%–6% of 4500 HP)
    let damage = 160;
    if (this.phase === 2) damage = 200;
    if (this.phase === 3) damage = 260;
    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}
    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;
    this._ensureCombatSpeed(enraged || this.phase === 3);
    try { stompImpactFX(this.api, pos); } catch(_){}
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.generic.explode", 1, 0.65); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.5); } catch(_){}
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 0.7, 0.8); } catch(_){}
    }
    for (const pid of players) {
      try {
        const pp = this.api.getPosition(pid);
        if (!pp) continue;
        const dx = pp[0] - pos[0], dz = pp[2] - pos[2];
        const dist = Math.sqrt(dx*dx + dz*dz);
        if (dist <= radius) {
          this.dealDamageTo(pid, damage);
          const nx = dx / (dist || 1), nz = dz / (dist || 1);
          try {
            if (typeof this.api.applyImpulse === "function") this.api.applyImpulse(pid, nx * 1.35, 0.58, nz * 1.35);
            else if (typeof this.api.setVelocity === "function") this.api.setVelocity(pid, nx * 1.35, 0.58, nz * 1.35);
          } catch(_){}
          try { this._flying(pid, `-${damage}`, "#FF3B30", 700); } catch(_){}
        }
      } catch(_){}
    }
    // P3: extra outer pulse
    if (this.phase === 3) {
      scheduleTimeout(() => {
        try { stompImpactFX(this.api, pos); } catch(_){}
        for (const pid of players) {
          try {
            const pp = this.api.getPosition(pid);
            if (!pp) continue;
            const dx = pp[0]-pos[0], dz=pp[2]-pos[2];
            if (Math.sqrt(dx*dx+dz*dz) <= radius && Math.sqrt(dx*dx+dz*dz) > 5) {
              this.dealDamageTo(pid, Math.round(damage*0.6));
            }
          } catch(_){}
        }
      }, 8);
    }
  }

  // ── Tourne le boss face à une cible (yaw) — visuel + hitbox
  _faceTarget(targetPos) {
    if (!this.mobId || !targetPos) return null;
    try {
      const bpos = this.getBossPos();
      const dx = targetPos[0] - bpos[0];
      const dz = targetPos[2] - bpos[2];
      const len = Math.sqrt(dx*dx + dz*dz);
      if (len < 0.01) return [0,0,1];
      const nx = dx / len, nz = dz / len;
      let yaw = Math.atan2(dx, dz); // 0 = +Z
      if (yaw < 0) yaw += Math.PI * 2;
      // API Bloxd: plusieurs noms possibles — on tente tout
      try { if (typeof this.api.setEntityHeading === "function") this.api.setEntityHeading(this.mobId, yaw); } catch(_){}
      try { if (typeof this.api.setEntityRotation === "function") this.api.setEntityRotation(this.mobId, 0, yaw, 0); } catch(_){}
      try { if (typeof this.api.setMobSetting === "function") { this.api.setMobSetting(this.mobId, "yaw", yaw * 180 / Math.PI); this.api.setMobSetting(this.mobId, "heading", yaw); this.api.setMobSetting(this.mobId, "rotation", yaw); } } catch(_){}
      return [nx, 0, nz];
    } catch(_) { return null; }
  }

  // ── SLAM ── 1s télégraph, corridor 12x4 — dégâts P1 140 / P2 175 / P3 220
  startSlam() {
    if (this.isCasting) return;
    this.isCasting = true;
    this.castType = "slam";
    this.castEndTick = this.fight.fightTick + 20;
    this._pulse = 0;
    const pos = this.getBossPos();
    // 1) immobiliser
    this._rootBoss();
    // 2) choisir cible et tourner face à elle
    const targetId = this._pickClosestTarget();
    let dir = null;
    if (targetId) {
      try {
        const tp = this.api.getPosition(targetId);
        if (tp) dir = this._faceTarget(tp);
      } catch(_){}
    }
    if (!dir) dir = this.getBossDirection() || [0,0,1];
    this.slamDir = dir;
    this.slamTargetId = targetId || null;
    const players = this.fight.getArenaPlayerIds();
    this._flying(players, "SLAM! SIDESTEP ORANGE LINE!", "#FF6B00", 1400);
    for(const _pid of players) try{ this.api.sendMessage(_pid, [{str:"⚠ SLAM: ",style:{color:"#FF6B00",fontWeight:"bold"}},{str:"Sidestep the ORANGE line!",style:{color:"#FFFFFF"}}]); }catch(_){}
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.iron_golem.attack", 1, 0.85); } catch(_){}
      try { this.api.playSound(pid, "block.wood.break", 0.8, 1.0); } catch(_){}
    }
    try {
      clearTelegraphMeshes(this.api, this.activeMeshIds);
      this.activeMeshIds = spawnSlamTelegraph(this.api, pos, dir);
    } catch(_){}
    try { slamTelegraphFX(this.api, pos, dir); } catch(_){}
  }

  executeSlam() {
    const pos = this.getBossPos();
    let damage = 140;
    if (this.phase === 2) damage = 175;
    if (this.phase === 3) damage = 220;
    const range = 12;
    const width = 2;
    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}
    const hpPct = this.getHpPct();
    const enraged = hpPct !== null && hpPct < 0.5;
    this._ensureCombatSpeed(enraged || this.phase === 3);
    let dir = this.slamDir || this.getBossDirection();
    if (!dir) dir = [0,0,1];
    try { slamImpactFX(this.api, pos, dir); } catch(_){}
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try {
        const pp = this.api.getPosition(pid);
        if (!pp) continue;
        const vx = pp[0] - pos[0], vz = pp[2] - pos[2];
        const dot = vx * dir[0] + vz * dir[2];
        if (dot < 0 || dot > range) continue;
        const perpX = -dir[2], perpZ = dir[0];
        const lateral = Math.abs(vx * perpX + vz * perpZ);
        if (lateral > width) continue;
        this.dealDamageTo(pid, damage);
        try { if (typeof this.api.applyImpulse === "function") this.api.applyImpulse(pid, dir[0]*1.2, 0.48, dir[2]*1.2); } catch(_){}
        try { this._flying(pid, `-${damage}`, "#FF6B00", 700); } catch(_){}
      } catch(_){}
    }
    for (const pid of players) {
      try { this.api.playSound(pid, "entity.iron_golem.hurt", 1, 1.0); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.9); } catch(_){}
    }
    this.slamDir = null;
  }

  executeCast() {
    if (this.castType === "stomp") this.executeStomp();
    else if (this.castType === "slam") this.executeSlam();
  }

  getBossDirection() {
    try {
      if (typeof this.api.getMobSetting === "function") {
        const yaw = this.api.getMobSetting(this.mobId, "yaw", false);
        if (Number.isFinite(yaw)) {
          const rad = yaw * Math.PI / 180;
          return [Math.sin(rad), 0, Math.cos(rad)];
        }
      }
      const players = this.fight.getArenaPlayerIds();
      let closest=null, bestDist=Infinity;
      const bpos=this.getBossPos();
      for(const pid of players){
        try{
          const pp=this.api.getPosition(pid);
          if(!pp) continue;
          const dx=pp[0]-bpos[0], dz=pp[2]-bpos[2];
          const d=dx*dx+dz*dz;
          if(d<bestDist){ bestDist=d; closest=pp; }
        }catch(_){}
      }
      if(closest){
        const dx=closest[0]-bpos[0], dz=closest[2]-bpos[2];
        const len=Math.sqrt(dx*dx+dz*dz)||1;
        return [dx/len,0,dz/len];
      }
    } catch(_){}
    return [0,0,1];
  }

  dealDamageTo(playerId, amount) {
    const scaled = this.scaledDamage ? this.scaledDamage(amount) : amount;
    try { if (typeof globalThis.markBossDamage === "function") globalThis.markBossDamage(playerId); } catch(_){}
    try { if (globalThis.__BOSS_SERVICE__ && typeof globalThis.__BOSS_SERVICE__.markBossDamage === "function") globalThis.__BOSS_SERVICE__.markBossDamage(playerId); } catch(_){}
    try {
      if (typeof this.api.applyHealthChange === "function") this.api.applyHealthChange(playerId, -scaled, this.mobId, true);
      else if (typeof this.api.setHealth === "function" && typeof this.api.getHealth === "function") {
        const cur=this.api.getHealth(playerId);
        if(Number.isFinite(cur)) this.api.setHealth(playerId, Math.max(0, cur - scaled));
      } else if (typeof this.api.applyDamage === "function") this.api.applyDamage(playerId, scaled);
    } catch(_){}
  }

  onDeath(killerId) {
    this._clearHealthBar();
    const players = this.fight.getArenaPlayerIds();
    for (const pid of players) {
      try { this._flying(pid, "Golem Guardian defeated!", "#FFD700", 2000); } catch(_){}
      try { this.api.playSound(pid, "entity.wither.death", 1, 0.8); } catch(_){}
      try { this.api.playSound(pid, "block.stone.break", 1, 0.5); } catch(_){}
    }
    try { clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; } catch(_){}
    try { stompImpactFX(this.api, this.getBossPos()); } catch(_){}
    try { this._safeSetAi("idle", null, {}); } catch(_){}
  }

  onDespawn(){
    this._clearHealthBar();
    try{ clearTelegraphMeshes(this.api, this.activeMeshIds); this.activeMeshIds=[]; }catch(_){}
    try { this._safeSetAi("idle", null, {}); } catch(_){}
  }
}
// re-merge 2026-12-09T12:53:06Z
