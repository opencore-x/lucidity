The desktop icon uses Lucidity's existing mobile icon, generated from the original head-and-star artwork and violet aurora palette. Its 1024px canvas has a 64px transparent inset and rounded corners; the logo geometry and composition are preserved.

Run `corepack pnpm --filter @lucidity/desktop icons:generate` on macOS to regenerate `icon.png`, the multi-resolution Windows `icon.ico`, and the Retina macOS `icon.icns`. The generator uses `apps/mobile/assets/images/icon.png` and Apple's `iconutil`. It does not change the mobile/store artwork, which keeps its opaque square canvas for the operating system's mask.

The PNG supplies the running app's Dock icon. Packaging embeds the ICNS in the Mac bundle and the ICO in the Windows executable; the Windows window also uses the ICO. Resource editing removes Electron's original Windows signature. These remain local acceptance artifacts until Lucidity distribution signing is completed.
