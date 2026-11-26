# OpenCrate v1.2.4

## Changes
- Added section-level search to Installed Apps → Companion Picks, Windows Tune-up, Guides & Learn, and Settings. Free & Open Library retains its existing working search.
- Expanded About OpenCrate with direct GitHub repository and Discord community links.
- Assigned a distinct, semantically representative icon to every category (17 unique icons).
- Removed the `02 / 04` decorative counter from the Explore Tools hero artwork.
- Reworked the installation destination dialog into a fixed-height flex layout with a dedicated scrollable content region and a persistent footer, keeping the Continue/Start Installation action visible on short displays and after creating multiple folder groups.

## Validation
- `node --check` passed for `src/renderer.js` and `src/main.js`.
- HTML ID validation found no duplicate IDs.
- All 17 category icons are unique.
- SHA-256 integrity manifest entries verified.
- Windows runtime and installer builds still require testing on Windows.
