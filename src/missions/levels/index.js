/**
 * Declarative Mission Registry for Airwolf.
 * Adding a new mission only requires registering its config here and wiring its
 * stage/entity descriptor in missionManager.js — no hardcoded branches in main.js or HUD.
 */

export const MISSIONS = [
  {
    id: 'level1',
    mode: 'level1',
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
    lairPrompt: "MISSION 01 // JENSEN'S MISTAKE — HOLD SPACE TO CLIMB OUT OF THE LAIR",
    emergePrompt: 'CONVOY ALPHA DETECTED IN NORTHERN CANYON — WATCH FOR AA ESCORTS',
  },
  {
    id: 'skydrifter',
    mode: 'skydrifter',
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
    lairPrompt: 'MISSION 02 // SKY DRIFTER — HOLD SPACE TO CLIMB OUT OF THE LAIR',
    emergePrompt:
      'SPY BALLOON AT 93,500 FT (ABOVE 89K CEILING) — ZOOM-CLIMB (F+SPACE) & LOCK AGM MISSILE',
  },
  {
    id: 'level2',
    mode: 'level2',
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
    lairPrompt: 'MISSION 03 // DESERT INTERCEPT — HOLD SPACE TO CLIMB OUT OF THE LAIR',
    emergePrompt: '101 FC RADIO BODY SPOTTED NORTH OF LAIR — FLY CLOSE TO INSPECT',
  },
  {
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
    lairPrompt: 'MISSION 04 // CELLO ON THE RUN — LIFT OFF & PURSUE THE GETAWAY PICKUP',
    emergePrompt:
      "CELLO THIEF FLEEING ALONG LAKE ROAD — FIRE WARNING SHOTS AROUND TRUCK (DON'T HIT IT!), THEN BLOCK ROAD",
  },
  {
    id: 'freeflight',
    mode: 'freeflight',
    playable: true,
    code: 'FREE FLIGHT',
    title: 'CANYON RECON',
    sector: 'MONUMENT CANYON · OPEN AIRSPACE',
    summary:
      'Unrestricted tactical flight sortie from the Airwolf Lair. Test Mach-1 300 MPH turbojet runs, 360° loop-the-loops (Hold F + S), barrel rolls (Hold F + Q/E), Mouse-Cyclic (B), or full ACRO mode (H) with no enemy convoys.',
    goals: [
      'Climb out of the Airwolf Lair chimney (HOLD SPACE) & retract landing gear (G)',
      'Hold F for 300 MPH level Turbo, F + S for a 360° loop-the-loop, or F + Q/E to barrel roll',
      'Press H for full ACRO mode, or B to toggle Mouse-Cyclic virtual flight stick',
      'Toggle External / Cockpit view (TAB) & press ESC to return to Mission Console',
    ],
    badge: 'SANDBOX',
    badgeClass: 'badge-sandbox',
    threat: 'NONE',
    sub: 'OPEN FLIGHT · LAIR & CANYONS',
    nextMode: null,
    targetLabel: 'MODE',
    lairPrompt: 'FREE FLIGHT // CANYON RECON — CLIMB OUT OF THE LAIR (HOLD SPACE)',
    emergePrompt: 'FREE FLIGHT // CANYON RECON — WEAPONS HOT · PRESS ESC FOR MENU',
  },
];

export function getMissionConfig(mode) {
  return MISSIONS.find((m) => m.mode === mode) || MISSIONS[0];
}

export function getNextPlayableMissionIndex(currentMode) {
  const cur = getMissionConfig(currentMode);
  if (!cur || !cur.nextMode) return -1;
  return MISSIONS.findIndex((m) => m.mode === cur.nextMode && m.playable);
}
