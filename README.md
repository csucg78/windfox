# WindFox

> *Mach-1 stealth rotorcraft action over the Southwest desert canyons — a Three.js pastiche of 1980s supersonic helicopter television.*

WindFox is a browser-based 3D flight game built with **Three.js** and **Vite**. Pilot a gloss-black, pearl-bellied stealth gunship straight up out of the hidden volcanic **Airwolf Lair**, climb through the sunlit canyon chimney, retract landing gear, and intercept illegal GPU-smuggling convoys in Level 1 (**"Jensen's Mistake"**).

## Quick Start

```bash
npm install
npm run dev
```

Open the local URL printed by Vite in your browser. To verify or bundle for production:

```bash
npm run build
npm run preview
```

## Flight Controls

| Key | Action |
| --- | --- |
| `W` / `ArrowUp` | Forward thrust (pitch nose down) |
| `S` / `ArrowDown` | Reverse thrust / airbrake (pitch nose up) |
| `A` / `ArrowLeft` | Yaw left |
| `D` / `ArrowRight` | Yaw right |
| `Q` / `E` | Lateral strafe left / right (bank roll) |
| `Space` | Collective climb |
| `Shift` | Collective descend |
| `Hold F` | Fire turbojets for an immediate **300 mph** surge while held (requires landing gear retracted via `G`; drains finite boost meter; restocks only when landed) |
| `G` | Retract / extend landing gear |
| `X` | Deploy / stow sponson cannons & ventral ADF pod |
| `Left-Click` / `J` | Fire twin 30mm sponson chain guns (auto-arms weapons) |
| `Right-Click` / `K` | Launch homing air-to-ground tactical missile |
| `R` | Spool main rotor down / up (`0` ↔ `348 RPM` cross-fade test) |
| `C` | Toggle 24 fps discrete film shutter stepping vs continuous 60+ FPS |
| `Tab` / `1` / `2` | Toggle or select External (`1`) vs First-Person Cockpit (`2`) view (interior audio active only in cockpit) |
| `Option (Alt) + Scroll` / `Option + Drag` | Orbit camera 360° around WindFox (or free-look head pan in Cockpit view) |
| `Scroll` | Zoom camera in / out (External view) |
| `V` / `Double-Click` | Reset camera to chase view / center cockpit head look |
| `M` | Toggle cockpit audio mute (plays strictly when in Cockpit view) |
| `~` (`Backquote`) | Show / hide bottom key controls panel (or click `×`) |

## Project Layout

- `index.html` — Viewport canvas and retro 1980s phosphor-green/amber CRT tactical HUD
- `src/style.css` — Full-bleed dark styling, HUD overlay layout, recessed segmented bays, and Turbo/Weapons states
- `src/SegmentDisplay.js` — Procedural beveled SVG 7-segment (numeric) & 14-segment (alphanumeric) LED/VFD display renderer
- `src/TacticalRadar.js` — HiDPI 1980s CRT scrolling heading compass tape & heading-up tactical radar scope
- `src/terrain.js` — Infinite chunk-streamed Monument Valley canyon heightfield, horizon-locked sunset sky dome, fog, and the hidden **Airwolf Lair** volcanic cavern (`public/models/airwolf_lair.glb`)
- `src/RotorStrobeSystem.js` — Self-contained 1980s 35mm 24 fps / 180° shutter rotor GLSL shader & stroboscopic drift controller
- `src/mission.js` — Level 1 (**"Jensen's Mistake"**) convoy interception: 6 army trucks carrying glowing contraband GPU crates, ballistics, homing missiles, explosions, and target lock projection
- `src/WindFoxAudio.js` — Zero-asset Web Audio API procedural Bell 222A interior synthesizer + combat gunfire, missile ignition, and explosion SFX
- `src/helicopter.js` — Bell 222A `windfox.glb` loader, first-person cockpit interior, 35mm main rotor strobe integration, tail rotor, animated gear/weapons, afterburners, and arcade flight physics
- `src/main.js` — Three.js renderer, sunset PMREM environment & lighting, External chase + Cockpit camera controller, input handling, and HUD telemetry loop
- `scripts/export_lair.py` — Headless Blender script that extracts and optimizes the Airwolf Lair geology, props, and sunbeam chimney into `public/models/airwolf_lair.glb`
- `scripts/export_airwolf.py` — Headless Blender script that bakes procedural two-tone materials and exports `public/models/windfox.glb`

## Roadmap (Next Steps)

- Twin chin chain-gun tracers and heat-seeking pod missiles
- Desert patrol gunships, radar sites, and canyon target rings
- Secret desert "Lair" underground hangar launch & landing sequence
- Web Audio API 1980s synthwave bassline music track
