# Expo agent skills

Verified and refreshed on 25 September 2026 from the official
[`expo/skills` repository](https://github.com/expo/skills/tree/efa52f0a9d2176db75992736281c77da1b714fa3),
revision `efa52f0a9d2176db75992736281c77da1b714fa3` (Expo plugin 1.13.7).

The checkout now has all 24 stable skills under `plugins/expo/skills`, replacing
the former 16-skill set. This includes the dedicated `eas-update` skill for OTA
setup, publishing, compatibility and debugging. Experimental skills are not
part of this installation.

Notable upstream replacements:

| Previous skill | Current coverage |
| --- | --- |
| Expo UI SwiftUI / Expo UI Jetpack Compose | `expo-ui` |
| `building-native-ui` | `expo-native-ui`, `expo-router`, `expo-animation`, `expo-design-system` |
| `expo-deployment` | `eas-app-stores`, `eas-hosting`, `eas-update` |
| `expo-api-routes` | `eas-hosting` |
| `expo-cicd-workflows` | `eas-workflows` |
| `expo-observe` | `eas-observe` |
| `native-data-fetching` | `expo-data-fetching` |
| `upgrading-expo` | `expo-upgrade` |
| `add-app-clip` | `expo-app-clip` |
| `use-dom` | `expo-dom` |

The upstream set no longer includes `expo-tailwind-setup`; its old cached copy
was removed along with the other retired names.

`skills-lock.json` tracks each source path and complete skill-folder hash.
The fetched `.agents/skills` files remain ignored by Git; `.claude/skills`
links to the same copies. New Conductor workspaces copy both from the main
checkout (`scripts/conductor-setup.sh`). Anywhere else, `npx skills
experimental_install` restores them from the lockfile; it downloads every skill
(over a minute) and fills only `.agents/skills`, so recreate the `.claude/skills`
links afterwards. The project-specific `lucidity-automations` skill is unchanged.

All 117 installed files were verified against the pinned upstream Git blob
hashes, and all 24 Claude links resolve. The previous installation matched its
lockfile except for generated workflow documentation caches; a full backup
was retained at `/private/tmp/lucidity-expo-skills-backup-20260925`.

These are agent instructions, not mobile app code. They do not require an OTA
or native rebuild. Newly discovered skills are available on the next agent turn.
