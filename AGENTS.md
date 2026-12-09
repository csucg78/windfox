---
description: Project-specific Airwolf helicopter specifications and flight envelope rules.
---

# Airwolf Flight Specifications

- **Service Ceiling**: **89,000 feet pressurized** is the ceiling for the helicopter.
  - Keep the flight physics hard ceiling (`maxAltitude` in `src/helicopter.js`) and HUD altitude ceiling (`ALT_CEILING_FEET` in `src/main.js`) aligned with **89,000 ft** (at the HUD's `12 ft` per world unit scale, `maxAltitude = 89000 / 12`, with the thin-air lift taper above ~60,000 ft).
  - Keep the sky dome centered vertically on the player (`skyGroup.position.y = playerPos.y` in `src/terrain.js`) so the helicopter never clips out of the sky dome at stratospheric altitudes.
