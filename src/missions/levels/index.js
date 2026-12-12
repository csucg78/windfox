import * as jensenMistake from './jensenMistake.js';
import * as skyDrifter from './skyDrifter.js';
import * as desertIntercept from './desertIntercept.js';
import * as celloOnTheRun from './celloOnTheRun.js';
import * as nightExploration from './nightExploration.js';
import * as freeFlight from './freeFlight.js';

/**
 * Declarative Level Registry for Airwolf.
 * Adding a new mission/level only requires creating a self-contained module
 * in `src/missions/levels/` exporting `{ config, createController }` and
 * registering it in `LEVEL_MODULES` below.
 */
export const LEVEL_MODULES = [
  jensenMistake,
  skyDrifter,
  desertIntercept,
  celloOnTheRun,
  nightExploration,
  freeFlight,
];

export const MISSIONS = LEVEL_MODULES.map((mod) => mod.config);

export function getMissionModule(mode) {
  return LEVEL_MODULES.find((mod) => mod.config.mode === mode) || LEVEL_MODULES[0];
}

export function getMissionConfig(mode) {
  return getMissionModule(mode).config;
}

export function getNextPlayableMissionIndex(currentMode) {
  const cur = getMissionConfig(currentMode);
  if (!cur || !cur.nextMode) return -1;
  return MISSIONS.findIndex((m) => m.mode === cur.nextMode && m.playable);
}

export async function createMissionController(mode, ctx) {
  const mod = getMissionModule(mode);
  return mod.createController(ctx);
}
