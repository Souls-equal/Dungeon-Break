/**
 * Boss FX particles — disabled per requirement: no particles/effects during boss combat.
 * All exports are no-ops so boss fights remain clean (no playParticleEffect).
 */
function noop(){ return null; }
export const stompChargeFX = noop;
export const stompWarningFX = noop;
export const stompImpactFX = noop;
export const slamTelegraphFX = noop;
export const slamImpactFX = noop;
export const iceDashTelegraphFX = noop;
export const iceDashImpactFX = noop;
export const iceDashTrailFX = noop;
export const iceballChargeFX = noop;
export const iceballTelegraphFX = noop;
export const iceballImpactFX = noop;
export const iceSmashTelegraphFX = noop;
export const iceSmashImpactFX = noop;
export const voidRiftTelegraphFX = noop;
export const voidRiftImpactFX = noop;
export const voidPullVortexFX = noop;
export const voidPullImpactFX = noop;
export const voidMeteorTelegraphFX = noop;
export const voidMeteorImpactFX = noop;
