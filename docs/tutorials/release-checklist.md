# Checklist: before releasing a design

Run every row before a design leaves your hands. Rows 17–19 are new in 0.32; most rows can be set as requirements in the Specs tab so they are checked continuously.

| # | Check | Where | Pass when |
| --- | --- | --- | --- |
| 1 | First-order data: f, f-number, track, pupil positions | Assistant → Review; Lens | Matches the specification; the image plane is within the depth of focus ±2λN² |
| 2 | Glass data source and valid range for every row | Materials | Real catalogue or database data (no model glasses); the band lies inside each formula's range |
| 3 | Spot vs Airy over all fields and wavelengths | Spots | Within the image-quality budget; diffraction-limited where specified |
| 4 | Fans, field curves, distortion, lateral colour | Analysis | No uncorrected residual hidden by RMS averaging |
| 5 | Polychromatic MTF (and through-focus MTF) | Analysis → MTF | Meets the sensor or eye requirement at the specified frequencies |
| 6 | Vignetting and apertures | Assistant → Review; Rays | No unintended clipping; apertures ≤ the physical surface |
| 7 | Edge and centre thicknesses, intersecting surfaces | Assistant → Review | Manufacturable (edge ≥ max(1 mm, 4 % of the diameter)) |
| 8 | Coatings on every air–glass face; reflectance over the band and angles | Coatings; Review | No uncoated face reflects more than 1 % unless intended |
| 9 | Ghosts and stray light | Ghosts; nsc\_trace | No ghost focused near the detector above the contrast budget |
| 10 | Polarization (if relevant): retardance, diattenuation, leak across the pupil and field | Polarization | Within the polarization budget |
| 11 | Thermal and structural (STOP) cases | Tolerance → STOP; Thermal & laser → Thermal sweep | Focus change within the depth of focus over the temperature range, or a compensator planned |
| 12 | Tolerance Monte Carlo with the real compensators and shim steps | Tolerance | Yield at the budget meets the target (judge by the Monte Carlo, not the RSS) |
| 13 | Cost allocation cross-checked by Monte Carlo | Tolerance → Allocate | The released set's yield is verified, not just its cost |
| 14 | Stock-part substitution, if any, with vendor data | Analysis → Stock lens | Performance re-verified with the real catalogue rows |
| 15 | Engine verification on the release machine | Verify; `pt validate` | All cases pass |
| 16 | Documentation | File → Design report, Element drawings, Export CAD; Version history | Report, drawings and STEP archived with the released version's name |
| 17 | Requirements | Specs; status bar | Every requirement passes, with its margin shown in the report |
| 18 | Laser damage (if a laser is used) | Thermal & laser → Laser ghost focus | Every ghost's damage margin ≥ 2, none focusing inside glass above the bulk threshold |
| 19 | Review comments | Comments button in the header | Every comment resolved or answered |
