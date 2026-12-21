/**
 * Pass S2 - service
 * 100 tiers, 500 XP per tier, DB key separate, shop category Pass S2
 * Handles: gold, items, blessing points, xpBoost (until leave), weapon Apex Shears x1.5
 */

import { PASS_S2_CATEGORY, PASS_S2_DB_KEY, PASS_S2_MAX_TIER, PASS_S2_XP_PER_TIER, PASS_S2_TIERS, tierRequirementS2 } from "./s2config.js";
import { BOSS_CONFIG } from "../boss/config.js";
import { track } from "../utils/analytics.js";

const cacheS2 = new Map(); // pid -> {xp, claimed:[]}
const xpBoostUntilLeave = new Map(); // pid -> true

function isInBossArena(api, playerId) {
  try {
    if (typeof globalThis !== "undefined" && globalThis.__isInBossFight && typeof globalThis.__isInBossFight === "function") {
      try { if (globalThis.__isInBossFight(playerId)) return true; } catch(_){}
    }
  } catch(_){}
  try {
    const p = api && typeof api.getPosition === "function" ? api.getPosition(playerId) : null;
    if (p && p.length >= 3) {
      const c = BOSS_CONFIG.arena.center || BOSS_CONFIG.arena.insidePos;
      const dx = p[0]-c[0], dy=p[1]-c[1], dz=p[2]-c[2];
      const r = BOSS_CONFIG.arena.radius ?? 50;
      if (dx*dx+dy*dy+dz*dz <= r*r + 25) return true;
    }
  } catch(_){}
  return false;
}
function hidePassS2ForBoss(api, playerId) {
  for (let t=1; t<=PASS_S2_MAX_TIER; t++) {
    try { if (typeof api.resetShopItemForPlayer === "function") api.resetShopItemForPlayer(playerId, PASS_S2_CATEGORY, `S2 T${t} Reward`); } catch(_){}
    try { if (typeof api.resetShopItemForPlayer === "function") api.resetShopItemForPlayer(playerId, PASS_S2_CATEGORY, `S2 T${t} Info`); } catch(_){}
  }
  try { if (typeof api.configureShopCategoryForPlayer === "function") api.configureShopCategoryForPlayer(playerId, PASS_S2_CATEGORY, { customTitle: "Pass S2", redDot: false }); } catch(_){}
}
function pidKey(pid) { return String(pid); }
function emptyState() { return { xp: 0, claimed: [] }; }
function cloneState(s) { return { xp: s.xp|0, claimed: Array.isArray(s.claimed) ? [...s.claimed] : [] }; }

export function loadPassS2State(api, playerId) {
  const k = pidKey(playerId);
  if (cacheS2.has(k)) return cloneState(cacheS2.get(k));
  let state = emptyState();
  try {
    if (api && typeof api.getPlayerDbValue === "function") {
      const raw = api.getPlayerDbValue(playerId, PASS_S2_DB_KEY);
      if (raw) {
        let parsed = raw;
        if (typeof raw === "string") { try { parsed = JSON.parse(raw); } catch(_){ parsed=null; } }
        if (parsed && typeof parsed === "object") {
          state.xp = Number(parsed.xp) || 0;
          state.claimed = Array.isArray(parsed.claimed) ? parsed.claimed.filter(n=>Number.isFinite(n)) : [];
        }
      }
    }
  } catch(_){}
  cacheS2.set(k, cloneState(state));
  return cloneState(state);
}
export function savePassS2State(api, playerId, state) {
  const k = pidKey(playerId);
  cacheS2.set(k, cloneState(state));
  try { if (api && typeof api.setPlayerDbValue === "function") api.setPlayerDbValue(playerId, PASS_S2_DB_KEY, JSON.stringify({xp:state.xp|0, claimed:state.claimed})); } catch(_){}
}
export function hasS2XpBoost(playerId) { return xpBoostUntilLeave.has(String(playerId)); }
export function giveS2XpBoost(playerId) { xpBoostUntilLeave.set(String(playerId), true); }
export function clearS2XpBoost(playerId) { xpBoostUntilLeave.delete(String(playerId)); }
export function isHoldingS2Weapon(api, playerId) {
  try {
    if (typeof api.getHeldItem === "function") {
      const held = api.getHeldItem(playerId);
      if (held && held.name === "Artisan Shears") return true;
    }
    if (typeof api.getSelectedInventorySlotI === "function" && typeof api.getItemSlot === "function") {
      const slot = api.getSelectedInventorySlotI(playerId);
      if (Number.isFinite(slot)) {
        const it = api.getItemSlot(playerId, slot);
        if (it && it.name === "Artisan Shears") return true;
      }
    }
  } catch(_){}
  return false;
}
function totalMaxXp() { return PASS_S2_MAX_TIER * PASS_S2_XP_PER_TIER; }

function giveRewardItemsS2(api, playerId, tierDef) {
  let given = [];
  for (const r of (tierDef.rewards || [])) {
    try {
      if (r.type === "gold") {
        if (typeof api.giveCurrencyAmount === "function") api.giveCurrencyAmount(playerId, "cstm_smp_gold", r.amount);
        else if (typeof api.setCurrencyAmount === "function" && typeof api.getCurrencyAmount === "function") {
          const cur = Number(api.getCurrencyAmount(playerId, "cstm_smp_gold") || 0);
          api.setCurrencyAmount(playerId, "cstm_smp_gold", cur + r.amount);
        }
        given.push(`${r.amount} gold`);
      } else if (r.type === "item") {
        const name = r.name; const amt = r.amount|0;
        if (typeof api.giveItem === "function") api.giveItem(playerId, name, amt);
        else if (typeof api.giveItemStack === "function") api.giveItemStack(playerId, name, amt);
        else if (typeof api.setItemSlot === "function") {
          for (let i=0;i<60;i++) { try { const it=api.getItemSlot(playerId,i); if(!it||!it.name||it.name==="Air"){ api.setItemSlot(playerId,i,name,amt); break; } } catch(_){} }
        }
        if (r.customName) {
          try { if (typeof api.setItemStat === "function") api.setItemStat(playerId, name, "displayName", r.customName); } catch(_){}
        }
        given.push(`${amt}x ${r.customName||name}`);
      } else if (r.type === "blessing") {
        try {
          if (typeof globalThis !== "undefined" && typeof globalThis.__BLESSING_S2_GIVE_POINT === "function") {
            globalThis.__BLESSING_S2_GIVE_POINT(playerId, r.amount);
          } else if (typeof api.applyAuraChange === "function") {
            try { api.applyAuraChange(playerId, 100 * (r.amount|0)); } catch(_){}
          }
        } catch(_){}
        given.push(`+${r.amount} Blessing`);
      } else if (r.type === "xpBoost") {
        giveS2XpBoost(playerId);
        given.push("x2 XP (until leave)");
      }
    } catch(_){}
  }
  return given;
}

export function addPassS2Xp(api, playerId, amount) {
  if (!amount || amount<=0) return null;
  // Boosts are applied in quest/service giveReward (x2 until leave, x1.5 weapon). Keep direct amount here to avoid double-boost.
  const finalAmount = amount|0;
  const state = loadPassS2State(api, playerId);
  const before = state.xp|0;
  state.xp = Math.min(totalMaxXp(), (state.xp|0) + (finalAmount|0));
  savePassS2State(api, playerId, state);
  try { track(playerId, "pass_s2", "xp_gain", { numericValue: finalAmount|0 }); } catch(_){}
  const after = state.xp;
  try {
    const tierReached = Math.floor(after / PASS_S2_XP_PER_TIER);
    const prevTierReached = Math.floor(before / PASS_S2_XP_PER_TIER);
    if (tierReached > prevTierReached) {
      try { track(playerId, "pass_s2", "level", { numericValue: tierReached }); } catch(_){}
      try {
        if (typeof api.sendMessage === "function") {
          api.sendMessage(playerId, [
            { str: `Pass S2: `, style:{color:"#00FFFF", fontWeight:"bold"} },
            { str: `Tier ${tierReached} unlocked! `, style:{color:"#55FF55", fontWeight:"bold"} },
            { str: `(${after}/${PASS_S2_MAX_TIER*PASS_S2_XP_PER_TIER} XP)`, style:{color:"#AAAAAA"} },
          ]);
        }
        if (typeof api.sendFlyingMiddleMessage === "function") {
          api.sendFlyingMiddleMessage(playerId, [{ str:`Pass S2 Tier ${tierReached} unlocked!`, style:{color:"#00FFFF"} }], 400, 700);
        }
      } catch(_){}
    }
  } catch(_){}
  try { refreshPassS2Shop(api, playerId); } catch(_){}
  return state;
}

export function tryClaimS2Tier(api, playerId, tier) {
  if (!Number.isFinite(tier) || tier<1 || tier>PASS_S2_MAX_TIER) return { ok:false, reason:"bad tier"};
  const state = loadPassS2State(api, playerId);
  if (state.claimed.includes(tier)) return { ok:false, reason:"already claimed"};
  const req = tierRequirementS2(tier);
  if (state.xp < req) return { ok:false, reason:"not enough xp", need:req, have:state.xp};
  const tierDef = PASS_S2_TIERS.find(t=>t.tier===tier);
  if (!tierDef) return { ok:false, reason:"unknown tier"};
  const given = giveRewardItemsS2(api, playerId, tierDef);
  state.claimed.push(tier);
  state.claimed.sort((a,b)=>a-b);
  savePassS2State(api, playerId, state);
  try { track(playerId, "pass_s2", "tier_claim", { gameCategoryId:String(tier), numericValue:tier}); } catch(_){}
  try {
    if (typeof api.sendMessage === "function") {
      api.sendMessage(playerId, [
        { str:`Pass S2 Tier ${tier}: `, style:{color:"#00FFFF", fontWeight:"bold"} },
        { str:`claimed `, style:{color:"#55FF55"} },
        { str:tierDef.title, style:{color:"#FFFFFF", fontWeight:"bold"} },
        { str: given.length?` (${given.join(", ")})`:"", style:{color:"#AAAAAA"} },
      ]);
    }
  } catch(_){}
  try { refreshPassS2Shop(api, playerId); } catch(_){}
  return { ok:true, tier, title:tierDef.title, given };
}

export function tierRequirementS2Fn(tier) { return tier * PASS_S2_XP_PER_TIER; }

export function refreshPassS2Shop(api, playerId) {
  if (!api || typeof api.createShopItemForPlayer !== "function") return;
  if (isInBossArena(api, playerId)) { hidePassS2ForBoss(api, playerId); return; }
  const state = loadPassS2State(api, playerId);
  const xp = state.xp|0;
  try {
    if (typeof api.configureShopCategoryForPlayer === "function") {
      const curTier = Math.min(PASS_S2_MAX_TIER, Math.floor(xp / PASS_S2_XP_PER_TIER));
      const claimedCount = state.claimed.length;
      const desc = `Tier ${curTier}/${PASS_S2_MAX_TIER} · ${xp}/${totalMaxXp()} XP · ${claimedCount} claimed`;
      api.configureShopCategoryForPlayer(playerId, PASS_S2_CATEGORY, { customTitle: "Pass S2", description: desc, redDot: state.claimed.length < curTier });
    }
  } catch(_){}
  for (let t=1; t<=PASS_S2_MAX_TIER; t++) {
    const tierDef = PASS_S2_TIERS.find(x=>x.tier===t);
    if (!tierDef) continue;
    const req = tierRequirementS2(t);
    const unlocked = xp >= req;
    const claimed = state.claimed.includes(t);
    const rewardKey = `S2 T${t} Reward`;
    const infoKey = `S2 T${t} Info`;
    try {
      const canBuy = unlocked && !claimed;
      const statusText = claimed ? "Claimed ✓" : unlocked ? "Claim now!" : `Need ${req} XP`;
      const statusColor = claimed ? "#55FF55" : unlocked ? "#00FFFF" : "#FF5555";
      const rewardDesc = [
        { str:`Tier ${t} · `, style:{color:"#AAAAAA"} },
        { str:`${req} XP`, style:{color: unlocked ? "#55FF55" : "#FF5555"} },
        { str:`\n`, style:{} },
        { str: statusText, style:{color: statusColor, fontWeight:"bold"} },
      ];
      api.createShopItemForPlayer(playerId, PASS_S2_CATEGORY, rewardKey, {
        image: tierDef.icon || "Gold Coin",
        customTitle: tierDef.title,
        description: rewardDesc,
        buyButtonText: claimed ? "Claimed" : unlocked ? "Claim" : "Locked",
        canBuy: canBuy,
        redDot: canBuy,
        sortPriority: 10000 - (t*2) + 1,
      });
    } catch(_){}
    try {
      const progress = Math.min(xp, req);
      const pct = Math.min(100, Math.round(progress/req*100));
      const barFilled = Math.round(pct/10);
      const bar = "█".repeat(barFilled) + "░".repeat(10-barFilled);
      const descLines = [];
      descLines.push({ str:`Tier ${t} - ${tierDef.title}\n`, style:{color:"#00FFFF", fontWeight:"bold"} });
      descLines.push({ str:`Requires ${req} XP`, style:{color: unlocked ? "#55FF55" : "#AAAAAA"} });
      descLines.push({ str:` · You: ${xp} XP (${pct}%)\n`, style:{color:"#FFFFFF"} });
      descLines.push({ str:`${bar}\n`, style:{color: pct>=100 ? "#55FF55" : "#555555"} });
      if (tierDef.extraDesc) descLines.push({ str: tierDef.extraDesc + "\n", style:{color:"#AAAAAA", fontStyle:"italic"} });
      const rewardText = (tierDef.rewards||[]).map(r=>{
        if(r.type==="gold") return `${r.amount} Gold`;
        if(r.type==="item") return `${r.amount}x ${r.name}`;
        if(r.type==="blessing") return `+${r.amount} Blessing`;
        if(r.type==="xpBoost") return "x2 XP Boost";
        return r.title||"";
      }).join(", ");
      descLines.push({ str:`Reward: `, style:{color:"#00FFFF", fontWeight:"bold"} });
      descLines.push({ str: rewardText + "\n", style:{color:"#FFFFFF"} });
      if (claimed) descLines.push({ str:"✓ Already claimed", style:{color:"#55FF55", fontWeight:"bold"} });
      else if (unlocked) descLines.push({ str:"→ Claim the reward tile!", style:{color:"#00FFFF", fontWeight:"bold"} });
      else descLines.push({ str:`Locked - need ${req - xp} more XP`, style:{color:"#FF5555"} });
      const item = { image:"Book", customTitle:`Tier ${t} Info`, description: descLines, canBuy:false, redDot:false, sortPriority: 10000 - (t*2) };
      api.createShopItemForPlayer(playerId, PASS_S2_CATEGORY, infoKey, item);
    } catch(_){}
  }
}

export function onPassS2Bought(api, playerId, itemKey) {
  if (isInBossArena(api, playerId)) {
    try { hidePassS2ForBoss(api, playerId); } catch(_){}
    try { if (typeof api.sendMessage==="function") api.sendMessage(playerId, [{ str:"Pass S2 disabled during boss fight", style:{color:"#FF5555"}}]); } catch(_){}
    return true;
  }
  const m = String(itemKey||"").match(/^S2 T(\d+) Reward$/);
  if (!m) return false;
  const tier = Number(m[1]);
  const res = tryClaimS2Tier(api, playerId, tier);
  if (!res.ok) {
    try {
      if (typeof api.sendMessage==="function") {
        if (res.reason==="not enough xp") api.sendMessage(playerId, [{ str:`Pass S2 Tier ${tier} locked - `, style:{color:"#FF5555"} }, { str:`${res.have}/${res.need} XP`, style:{color:"#AAAAAA"}}]);
        else if (res.reason==="already claimed") api.sendMessage(playerId, [{ str:`Pass S2 Tier ${tier} already claimed`, style:{color:"#AAAAAA"}}]);
      }
    } catch(_){}
    try { refreshPassS2Shop(api, playerId); } catch(_){}
    return true;
  }
  return true;
}

export function initPassS2ForPlayer(api, playerId) {
  try { loadPassS2State(api, playerId); } catch(_){}
  try { refreshPassS2Shop(api, playerId); } catch(_){}
  // sync blessing bonus from already claimed S2 blessing tiers (recovery after restart)
  try {
    if (typeof globalThis !== "undefined" && typeof globalThis.__SYNC_S2_BLESSING_BONUS === "function") {
      globalThis.__SYNC_S2_BLESSING_BONUS(playerId);
    }
  } catch(_){}
}
export function forgetPassS2(playerId) {
  cacheS2.delete(pidKey(playerId));
  clearS2XpBoost(playerId);
}
export function _resetForTests() { cacheS2.clear(); xpBoostUntilLeave.clear(); }
export function _getCacheS2() { return cacheS2; }
export function _getXpBoostMap() { return xpBoostUntilLeave; }
