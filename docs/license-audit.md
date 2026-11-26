# License audit, 26 November 2026

Lucidity-owned code now uses the existing Lucidity Commercial License, including the daemon, runtime, shared, database, MCP, notes, decisions and tooling packages. The application license terms remain the same; the scope now explicitly preserves third-party terms and prior releases. Package manifests point to their applicable license file. This change does not retract the AGPL license or source already distributed with npm 0.9.6, or the MIT permissions on earlier tooling releases. See the [GNU copyright-holder FAQ](https://www.gnu.org/licenses/gpl-faq.html#ReleaseUnderGPLAndNF).

Git author history for the five formerly AGPL directories plus notes and decisions contains 900 commits under two spellings of the same owner/email. That is a provenance check, not proof of copyright assignment. Existing third-party notices are preserved. Original Lucidity source removal from future packages is a separate packaging change; existing signed installers and archives must not be edited or republished under their old version.

Run `python3 scripts/audit-licenses.py --payload .context/fresh-bundled-candidate/final-payload --output .context/license-audit.json` to reproduce the local declaration inventory. The initial installed-workspace scan found 1,094 distinct npm name/version pairs, and the retained payload had 313. npm lockfiles under infrastructure, tester scripts and mobile-sync pilots are included separately. The scan covers tracked license/notice/attribution files, package manifests and installed package metadata, not every license embedded inside native binaries. Missing cross-platform packages, fetched model weights and native dependencies require checks against each final release artifact.

| Material | Existing terms and treatment |
| --- | --- |
| Generated Codex protocol in `packages/runtime/src/executor/codexProtocol` | Apache-2.0; keep upstream license and provenance. |
| Shared/mobile thinking-orb, desktop thinking-orbs, border-beam and LobeHub assets | MIT; keep all attribution files. |
| Lucide task-sheet icons | ISC and included Feather MIT attribution; unchanged. |
| Geist and DM Sans fonts | SIL OFL-1.1; unchanged. |
| Expo module template licenses | MIT, copyright Expo; unchanged. |
| ONNX Runtime and speech-core headers | MIT and Apache-2.0; unchanged. |
| Android speech pilot Gradle wrapper | Apache-2.0; unchanged. |
| Anthropic Agent SDK 0.3.287 and its native CLI | Custom Anthropic terms, not Lucidity-owned. Preserve the license. Distribution and authentication must be checked against [Anthropic's current terms](https://code.claude.com/docs/en/legal-and-compliance); this audit does not grant distribution rights. |
| PowerSync service npm lockfiles | 19 FSL-1.1-ALv2 declarations per service lock; do not relabel as commercial Lucidity code. Hosted deployment rights need their own review. |
| lightningcss 1.30.1 and native package | MPL-2.0 build tooling; keep upstream terms. |
| sharp libvips 1.2.4 | LGPL-3.0-or-later native dependency; determine whether each final application ships it and satisfy its requirements if distributed. Not found in the retained daemon payload manifest inventory. |
| DOMPurify / node-forge | Dual-license declarations, respectively MPL/Apache and BSD/GPL; an expression containing GPL is not automatically a GPL-only dependency. Preserve upstream notices. |
| caniuse-lite / npm data | CC-BY declarations appear in the metadata; preserve required attribution. |
| Node, npm, FluidAudio and other native dependencies | Keep vendor notices; check the exact platform distribution and linked libraries. The inspected retained payload did not contain the optional FluidAudio speech-license directory, so it is not evidence of speech notice completeness. |

No GPL/AGPL-only third-party package was declared in the installed pnpm manifest scan. This is bounded metadata evidence, not an all-platform compatibility certification. The retained payload's AGPL declaration belongs to the old Lucidity package; its ten missing license declarations are duplicate copies of the five Lucidity libraries now given explicit license metadata.

The commercial license changes permissions, not executable visibility. JavaScript remains readable. The existing commercial terms are source/evaluation terms, not a newly drafted customer subscription or enterprise agreement. Production release approval still requires the new version, rebuilt artifacts, retained third-party notices and applicable provider distribution review.
