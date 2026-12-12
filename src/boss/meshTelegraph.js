/**
 * Mesh telegraphs — disabled per requirement: no particles/effects during boss combat.
 * All spawn helpers return empty arrays and clear is a no-op.
 */
export const STOMP_NODES = [];
export const SLAM_NODES_LOCAL = [];
export const ICE_DASH_CORRIDOR_LOCAL = [];
export const ICEBALL_CIRCLE_NODES = [];
export const ICE_SMASH_RING_NODES = [];
export const __STOMP_NODES = STOMP_NODES;
export const __SLAM_NODES = SLAM_NODES_LOCAL;
export function spawnTelegraphMeshes(){ return []; }
export function clearTelegraphMeshes(){}
export function spawnStompTelegraph(){ return []; }
export function spawnSlamTelegraph(){ return []; }
export function spawnIceDashTelegraph(){ return []; }
export function spawnIceballTelegraph(){ return []; }
export function spawnIceSmashTelegraph(){ return []; }
