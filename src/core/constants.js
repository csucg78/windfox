/**
 * Single source of truth for Airwolf flight envelope, world scale,
 * terrain grid metrics, Lair geometry, and asset URLs.
 */

// --- Airwolf Flight Envelope (AGENTS.md: 89,000 ft pressurized service ceiling) ---
export const ALT_CEILING_FEET = 89000;
export const FEET_PER_WORLD_UNIT = 12;
export const MAX_ALTITUDE_WORLD = ALT_CEILING_FEET / FEET_PER_WORLD_UNIT; // 7416.667 world units
export const THIN_AIR_START_WORLD = 60000 / FEET_PER_WORLD_UNIT; // 5000 world units (~60,000 ft)
export const THIN_AIR_END_WORLD = 82000 / FEET_PER_WORLD_UNIT; // ~6833.33 world units (~82,000 ft)

export const MPH_PER_MPS = 2.236936;
export const TURBO_SPEED_MPS = 761 / MPH_PER_MPS; // ~340.198 m/s (761 mph · Mach 1)
export const CRUISE_MAX_SPEED_MPS = 190 / MPH_PER_MPS; // ~84.938 m/s (190 mph)
export const NOMINAL_ROTOR_RPM = 348;
export const TURBO_BURN_RATE = 0.1; // 10s total boost reserve
export const TURBO_RESTOCK_RATE = 0.6; // ~1.7s refill when landed
export const GRAVITY = 16.5; // m/s² stylized world gravity

// --- World & Terrain Grid ---
export const CHUNK_SIZE = 320;
export const CHUNK_SEGMENTS = 48;
export const CELL_SIZE = CHUNK_SIZE / CHUNK_SEGMENTS;
export const VIEW_RADIUS = 4; // 9x9 grid = 2880m x 2880m around player
export const MAX_CHUNKS_PER_FRAME = 2;

// Upper bound covering Monument Valley formations (~155m) and San Jacinto alpine peaks (~305m)
export const MAX_TERRAIN_OBSTACLE_Y = 320;

// --- Airwolf Lair ---
export const LAIR_SCALE = 1.35;
export const LAIR_RIM_Y = 36 * LAIR_SCALE; // 48.6m chimney rim height
export const LAIR_OUTER_RADIUS = 74;
export const LAIR_EXCLUSION_RADIUS = LAIR_OUTER_RADIUS + 8; // 82m prop clearance

// --- Road / Convoy Lane Offsets ---
export const LANE_OFFSET_LEFT = -7.0;
export const LANE_OFFSET_RIGHT = 7.2;

// --- Asset URLs (binary paths kept stable for Blender export scripts) ---
export const ASSETS = {
  AIRWOLF_MODEL: './models/windfox.glb',
  LAIR_MODEL: './models/airwolf_lair.glb',
  LANDROVER_MODEL: './models/landrover_101fc.glb',
  AIRWOLF_LOGO: './images/airwolf_logo.png',
  AIRWOLF_THEME: './audio/airwolf_theme.m4a',
};
