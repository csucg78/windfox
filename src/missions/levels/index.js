/**
 * Declarative Level Registry for Airwolf.
 * Lightweight metadata is exported eagerly for the Mission Console UI, while
 * level controller logic is dynamically imported on demand when launching a mission.
 */
const LEVEL_ENTRIES = [
  {
    config: {
      id: 'level1',
      mode: 'level1',
      map: 'desert',
      playable: true,
      code: 'MISSION 01',
      title: "JENSEN'S MISTAKE",
      sector: 'MONUMENT CANYON · INTERCEPT CORRIDOR',
      summary:
        'A heavily guarded smuggling convoy (ALPHA) is moving deep through the northern canyon hauling 32,000 black-market H200 GPUs under heavy dual AA gun-truck escort.',
      goals: [
        'Climb out of the Airwolf Lair chimney (HOLD SPACE) & retract landing gear (G)',
        'Search the outer northern canyon to locate and destroy the 6-truck convoy (4 haulers + 2 heavy AA escorts)',
        'LMB/J: 30mm Chain Guns · RMB/K: Hydra Rocket Salvo (Free-Aim) or AGM Missile (Locked)',
      ],
      badge: 'READY',
      badgeClass: 'badge-ready',
      threat: 'HIGH',
      sub: 'NORTHERN CANYON · 1 CONVOY (6 TARGETS)',
      nextMode: 'skydrifter',
      targetLabel: 'TRUCKS',
      retryLabel: 'RELAUNCH FROM LAIR (P)',
      lairPrompt: "MISSION 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR",
      emergePrompt: 'CONVOY ALPHA DETECTED IN NORTHERN CANYON — WATCH FOR AA ESCORTS',
    },
    load: () => import('./jensenMistake.js'),
  },
  {
    config: {
      id: 'skydrifter',
      mode: 'skydrifter',
      map: 'desert',
      playable: true,
      code: 'MISSION 02',
      title: 'SKY DRIFTER',
      sector: 'STRATOSPHERE · 93,500 FT · ABOVE CEILING',
      summary:
        "A high-altitude foreign reconnaissance balloon is drifting across Monument Valley at 93,500 ft — 4,500 ft above Airwolf's 89,000 ft pressurized ceiling. Retract gear, turbo zoom-climb (HOLD F + SPACE) to the ceiling, pitch up for TADS missile lock, launch AGM missiles up past your ceiling to down it, then dive to wipe out the ground recovery convoy.",
      goals: [
        'Climb out of the Lair (HOLD SPACE), retract gear (G), and hold F + SPACE to zoom-climb to 89,000 ft',
        'Pitch up at the ceiling to lock onto the spy balloon at 93,500 ft and fire AGM Missiles (RMB/K) up into it',
        'Dive back to the northern canyon (HOLD F + SHIFT) and destroy the 4-truck recovery convoy',
      ],
      badge: 'READY',
      badgeClass: 'badge-ready',
      threat: 'HIGH',
      sub: '93,500 FT · ABOVE CEILING + RECOVERY',
      nextMode: 'level2',
      targetLabelByStage: { 1: 'BALLOON', 2: 'CONVOY' },
      retryLabel: 'RELAUNCH FROM LAIR (P)',
      lairPrompt: 'MISSION 02 // SKY DRIFTER — HOLD SPACE TO CLIMB OUT OF THE LAIR',
      emergePrompt:
        'SPY BALLOON AT 93,500 FT (ABOVE 89K CEILING) — ZOOM-CLIMB (F+SPACE) & LOCK AGM MISSILE',
    },
    load: () => import('./skyDrifter.js'),
  },
  {
    config: {
      id: 'level2',
      mode: 'level2',
      map: 'desert',
      playable: true,
      code: 'MISSION 03',
      title: 'DESERT INTERCEPT',
      sector: 'NORTHERN CANYON · RECON CORRIDOR',
      summary:
        'A lone enemy 1976 Land Rover 101 FC Radio Body (PYD 443P) is patrolling slowly along the canyon floor just north of the Airwolf Lair. Fly close to inspect the vehicle or engage at will.',
      goals: [
        'Climb out of the Airwolf Lair chimney (HOLD SPACE) & head north into the canyon',
        'Track the 101FC contact on Tactical Radar (~200m north of Lair) and fly alongside to inspect',
        'Vehicle is unarmed for close inspection — engage with Chain Guns (LMB/J) or Missiles (RMB/K) at will',
      ],
      badge: 'READY',
      badgeClass: 'badge-ready',
      threat: 'LOW',
      sub: 'NORTHERN CANYON · 101 FC RADIO BODY',
      nextMode: 'cello',
      targetLabel: 'TARGET',
      retryLabel: 'RELAUNCH FROM LAIR (P)',
      lairPrompt: 'MISSION 03 // DESERT INTERCEPT — HOLD SPACE TO CLIMB OUT OF THE LAIR',
      emergePrompt: '101 FC RADIO BODY SPOTTED NORTH OF LAIR — FLY CLOSE TO INSPECT',
    },
    load: () => import('./desertIntercept.js'),
  },
  {
    config: {
      id: 'cello',
      mode: 'cello',
      map: 'lake',
      playable: true,
      code: 'MISSION 04',
      title: 'CELLO ON THE RUN',
      sector: "LAKE HEMET · HAWKE'S CABIN",
      summary:
        "Someone has stolen Stringfellow Hawke's priceless cello from his lakeside cabin! Launch from the cabin clearing, pursue the getaway pickup along the forest shoreline road, rattle the thief with warning shots around the truck (do NOT shoot the vehicle!), then swoop low ahead of the hood to block the road and force him into the woods.",
      goals: [
        'Take off from Hawke’s lakeside cabin clearing & chase the fleeing pickup along the shore road',
        'Intimidate the thief by firing warning bursts around the truck (keep the vehicle intact!)',
        'Once panicked (75%+ FEAR), hover low in front of the truck to block the road until he flees',
      ],
      badge: 'READY',
      badgeClass: 'badge-ready',
      threat: 'LOW',
      sub: "ALPINE LAKE · RECOVER HAWKE'S CELLO",
      nextMode: null,
      targetLabel: 'PANIC',
      retryLabel: 'RETRY MISSION (P)',
      lairPrompt: 'MISSION 04 // CELLO ON THE RUN — LIFT OFF & PURSUE THE GETAWAY PICKUP',
      emergePrompt:
        "CELLO THIEF FLEEING ALONG LAKE ROAD — FIRE WARNING SHOTS AROUND TRUCK (DON'T HIT IT!), THEN BLOCK ROAD",
    },
    load: () => import('./celloOnTheRun.js'),
  },
  {
    config: {
      id: 'night_exploration',
      mode: 'night_exploration',
      map: 'desert_night',
      playable: true,
      code: 'MISSION 05',
      title: 'NIGHTTIME EXPLORATION',
      sector: 'MONUMENT CANYON · 0200 HRS',
      summary:
        'Night reconnaissance sortie from the Airwolf Lair through the blacked-out Monument Canyon corridors under moonlight and starlight. Engage SLAS (Starlight Amplification System) Night Mode (N) — only operational during night sorties — to amplify ambient starlight a millionfold into 1984 green-phosphor night vision.',
      goals: [
        'Climb out of the Airwolf Lair chimney (HOLD SPACE) into the moonlit night canyon',
        'Navigate between dark sandstone buttes and spires using cockpit CRT avionics & tactical attitude ladder',
        'Press [N] to toggle Airwolf SLAS Night Mode ("turns night into day") — available only on night missions',
        'Toggle External / Cockpit view (TAB) or press ESC to return to Mission Console',
      ],
      badge: 'NIGHT OPS',
      badgeClass: 'badge-ready',
      threat: 'LOW',
      sub: 'MOONLIT CANYON · SLAS NIGHT MODE',
      nextMode: null,
      targetLabel: 'OPTICS',
      retryLabel: 'RELAUNCH FROM LAIR (P)',
      lairPrompt:
        'MISSION 05 // NIGHTTIME EXPLORATION — CLIMB OUT OF THE LAIR INTO THE NIGHT CANYON',
      emergePrompt: 'NIGHT CANYON AIRSPACE — PRESS [N] TO ENGAGE SLAS STARLIGHT NIGHT MODE',
    },
    load: () => import('./nightExploration.js'),
  },
  {
    config: {
      id: 'freeflight',
      mode: 'freeflight',
      map: 'desert',
      playable: true,
      code: 'FREE FLIGHT',
      title: 'CANYON RECON',
      sector: 'MONUMENT CANYON · OPEN AIRSPACE',
      summary:
        'Unrestricted tactical flight sortie from the Airwolf Lair. Test Mach-1 761 MPH turbojet runs, 360° loop-the-loops (Hold F + S), barrel rolls (Hold F + Q/E), Mouse-Cyclic (B), or full ACRO mode (H) with no enemy convoys.',
      goals: [
        'Climb out of the Airwolf Lair chimney (HOLD SPACE) & retract landing gear (G)',
        'Hold F for 761 MPH level Turbo, F + S for a 360° loop-the-loop, or F + Q/E to barrel roll',
        'Press H for full ACRO mode, or B to toggle Mouse-Cyclic virtual flight stick',
        'Toggle External / Cockpit view (TAB) & press ESC to return to Mission Console',
      ],
      badge: 'SANDBOX',
      badgeClass: 'badge-sandbox',
      threat: 'NONE',
      sub: 'OPEN FLIGHT · LAIR & CANYONS',
      nextMode: null,
      targetLabel: 'MODE',
      retryLabel: 'RELAUNCH FROM LAIR (P)',
      initialToastDuration: 6.5,
      lairPrompt: 'FREE FLIGHT // CANYON RECON — CLIMB OUT OF THE LAIR (HOLD SPACE)',
      emergePrompt: 'FREE FLIGHT // CANYON RECON — WEAPONS HOT · PRESS ESC FOR MENU',
    },
    load: () => import('./freeFlight.js'),
  },
];

export const MISSIONS = LEVEL_ENTRIES.map((entry) => entry.config);

function getLevelEntry(mode) {
  return LEVEL_ENTRIES.find((entry) => entry.config.mode === mode) || LEVEL_ENTRIES[0];
}

export function getMissionConfig(mode) {
  return getLevelEntry(mode).config;
}

export function getNextPlayableMissionIndex(currentMode) {
  const cur = getMissionConfig(currentMode);
  if (!cur || !cur.nextMode) return -1;
  return MISSIONS.findIndex((m) => m.mode === cur.nextMode && m.playable);
}

export async function createMissionController(mode, ctx) {
  const entry = getLevelEntry(mode);
  const mod = await entry.load();
  return mod.createController(ctx);
}
