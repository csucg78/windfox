# Airwolf 3D Model & Blender Pipeline Guide

This project separates **gameplay systems** (flight physics, cockpit avionics, rotor strobes, FX, breakable ragdoll damage, and the 3D menu showcase) from the **Airwolf Blender/GLB asset** through a single declarative contract and adapter layer.

---

## Architecture Overview

| File | Responsibility |
| --- | --- |
| `src/vehicle/airwolfModelSpec.js` | Single source of truth for the Airwolf model contract: GLB URL, root transform, ground clearances, part names/aliases, attachment socket fallbacks, rotor strobe dimensions, animation clips, cockpit CRT panel config, breakable parts, and showcase callouts. Pure JS (shared by browser & Node CLI). |
| `src/vehicle/airwolfModelAdapter.js` | Loads the cached GLB, resolves part names/aliases, extracts Blender `Socket_*` Empty transforms, normalizes `GearDeploy` / `WeaponsDeploy` animations, classifies showcase parts, and validates the rig on load. |
| `scripts/airwolf_export_config.json` | Data-driven Blender export recipe (scene cleanup, subsurf caps, cockpit cutout, rotor pivots, PBR solid overrides, procedural bake resolutions, and NLA keyframes). |
| `scripts/export_airwolf.py` | Headless Blender export script driven by `airwolf_export_config.json` and CLI flags (`--skip-bake`, `--keep-animations`, `--skip-cutout`, `--skip-pivots`, `--out`, `--config`, `--validate-only`, `--strict`). |
| `scripts/inspect_airwolf_glb.mjs` | Zero-dependency Node validator (`npm run inspect:airwolf`) that checks any exported `.glb` against `AIRWOLF_MODEL_SPEC`. |

---

## Coordinate Conventions

1. **Blender (`Z`-up)** exports to **glTF (`Y`-up)** with `export_yup=True` (`(X, Y, Z)_blender -> (X, Z, -Y)_gltf`).
2. `modelContainer` applies `AIRWOLF_MODEL_SPEC.transform` (`scale`, `rotation`, `offset`) to align the GLB into Airwolf's flight `hullPivot` frame (where **game forward is `-Z`**, **right is `+X`**, **up is `+Y`**).
3. If a new Blender model faces a different axis, uses a different scale, or has a different vertical origin, adjust only `AIRWOLF_MODEL_SPEC.transform` and `AIRWOLF_MODEL_SPEC.clearance` — no other game files need changes.

---

## Optional Blender `Socket_*` Empties (Recommended for Model Updates)

Instead of manually updating coordinates in JS whenever you move a rotor hub, cannon barrel, exhaust nozzle, wingtip, or cockpit seat in Blender, add **Empty** objects in Blender using these exact names. The runtime adapter automatically extracts their local positions (and custom rotations for cockpit panels) from the GLB:

| Blender Empty Name | Purpose | Current GLB Fallback `[x, y, z]` |
| --- | --- | --- |
| `Socket_MainRotor` | Main rotor mast pivot & 35mm strobe disc center | `[0, 3.444, 2.18]` (or blade node pivot) |
| `Socket_TailRotor` | Tail rotor hub & strobe disc center | `[0.24, 2.22, -6.18]` (or blade node pivot) |
| `Socket_Muzzle_Port` | Port (left) 30mm sponson cannon muzzle | `[1.75, 0.68, 1.75]` |
| `Socket_Muzzle_Stbd` | Starboard (right) 30mm sponson cannon muzzle | `[-1.75, 0.68, 1.75]` |
| `Socket_Muzzle_Ventral` | Ventral ADF missile/rocket launch origin | `[0, 0.42, 3.65]` |
| `Socket_Afterburner_Port` | Port rear turbojet flame cone | `[0.84, 0.7, -0.85]` |
| `Socket_Afterburner_Stbd` | Starboard rear turbojet flame cone | `[-0.84, 0.7, -0.85]` |
| `Socket_WingTrail_Port` | Port sponson-tip condensation ribbon | `[1.88, 0.68, 0.45]` |
| `Socket_WingTrail_Stbd` | Starboard sponson-tip condensation ribbon | `[-1.88, 0.68, 0.45]` |
| `Socket_Cockpit_Eye` | First-person pilot camera eye position | `[-0.36, 1.5, 3.86]` |
| `Socket_Cockpit_Light` | First-person cockpit interior point light | `[0, 1.62, 3.95]` |
| `Socket_Cockpit_MainDash` | Main CRT dashboard overlay plane | `[0, 1.0, 4.532]` |
| `Socket_Cockpit_PodCrt` | Upper attitude/telemetry CRT overlay plane | `[0, 1.21, 4.462]` |
| `Socket_Cockpit_Console` | Center console switch panel overlay plane | `[0, 0.946, 4.14]` |

> **Tip:** If your updated Blender model has its own native/emissive cockpit instrument displays, set `cockpit.proceduralPanelsEnabled: false` in `src/vehicle/airwolfModelSpec.js`.

---

## Core Node & Animation Contract

### Core Parts (`AIRWOLF_MODEL_SPEC.parts`)
- **Main rotor blades** (`Airwolf_Main_Rotor_Blades`): Pivot at the rotor mast center; rotates around `Y` in glTF (`Z` in Blender).
- **Tail rotor blades** (`Airwolf_Tail_Rotor_Blades`): Pivot at the tail hub center; rotates around `X`.
- **Canopy glazing** (`Airwolf_Canopy_Glazing`): One or more glazing meshes whose opacity switches between external (`0.52`) and cockpit (`0.08`) views, and which are excluded from wreck charring.
- **Landing gear struts** (`Airwolf_Main_Gear_Strut_Port`, `Airwolf_Main_Gear_Strut_Stbd`, `Airwolf_Nose_Gear_Strut`): Detached individually during gear-down turbo spin-outs.

You can rename any of these in a new Blender model and simply add the new names to `AIRWOLF_MODEL_SPEC.parts` (or its alias arrays).

### Animations (`AIRWOLF_MODEL_SPEC.animations`)
- **`GearDeploy`**: `t = 0` retracted, `t = end` extended.
- **`WeaponsDeploy`**: `t = 0` stowed, `t = end` deployed.
- If a future model reverses the keyframe direction, flip `deployedAtEnd: false` in `AIRWOLF_MODEL_SPEC.animations`.

---

## Updating & Exporting a New Blender Model

### 1. Standard Export (Current Config)
```bash
blender -b path/to/airwolf.blend -P scripts/export_airwolf.py
```

### 2. Fast Geometry Iteration (Skip Cycles Baking)
```bash
blender -b path/to/airwolf.blend -P scripts/export_airwolf.py -- --skip-bake
```

### 3. Exporting a Heavily Updated / New `.blend`
If the updated model already has native cockpit windows, proper rotor pivots, and Blender-authored NLA tracks (`GearDeploy` / `WeaponsDeploy`):
```bash
blender -b path/to/airwolf_v2.blend -P scripts/export_airwolf.py -- \
  --skip-cutout \
  --skip-pivots \
  --keep-animations \
  --out public/models/windfox.glb
```

Or copy `scripts/airwolf_export_config.json` to a new config file and pass `--config path/to/custom_config.json`.

### 4. Validate the Exported GLB Before Running the Game
```bash
npm run inspect:airwolf
# Or inspect a candidate export without overwriting windfox.glb:
node scripts/inspect_airwolf_glb.mjs public/models/windfox_v2.glb --strict
```

### 5. Side-by-Side Testing in Code
Both `createAirwolf({ modelSpec })` and `new MenuShowcase(canvas, { modelSpec })` accept partial overrides via `createAirwolfModelSpec(...)`, so you can test an alternate GLB or transform without modifying the default spec.
