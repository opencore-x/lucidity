# Task sheet icons

These icons preserve the Lucide 0.563.0 paths used in the approved Android task
sheet design. `scripts/generate-task-sheet-icons.cjs` renders them at 96 × 96 pixels
with a 1.7-unit stroke on the original 24-unit viewport. Native Expo UI `Icon`
controls display them at 14–20dp and apply the current theme tint.

Expo UI 57's XML vector loader ignores stroke attributes. Raster assets preserve
the exact outlined artwork while keeping the controls, touch handling, and
accessibility labels in Compose. Hosting a React Native icon inside a Compose
button intercepted taps in emulator testing.

Run `node scripts/generate-task-sheet-icons.cjs` from `apps/mobile` to regenerate
from the installed Lucide package. Attribution and license terms are in `LICENSE`.
