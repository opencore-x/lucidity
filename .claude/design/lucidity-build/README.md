# Lucidity website study

3 December 2026. Proposed direction for lucidity.build, not an approved brand change or a production website. The request emphasizes a dark design, distinctive typography and text animation, Mac and Windows downloads, and email signup for upcoming iOS, iPadOS, Android and Apple Watch previews.

Open `index.html` in a browser from this checkout. It uses the original shared SVG artwork and the desktop app's existing Geist and Geist Mono files. No dependency installation or build is needed. The HTML is the complete responsive design; the [editable Figma board](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=653-167) records typography and art direction only. The Figma button-library import failed twice with an oversized response, so it does not contain the page's interactive sections.

The palette is charcoal `#101211`, chalk `#F3F4EE`, and soft mint `#C3E5CB`. Geist carries the headlines and body; Geist Mono is confined to small editorial labels and the illustrated product's technical details. The existing head, star and wordmark remain unchanged. The green website accent is an exploration, not a change to the desktop application's violet branding.

The page moves from the main promise and workspace demonstration to three concrete uses, mobile continuity, desktop downloads and the early-preview form. The workspace, phone and watch are explicitly labeled illustrations with synthetic content, not captures of shipped UI. They establish composition while final product media is prepared.

The headline enters once, line by line, over 900ms with a 130ms offset; supporting content fades in. Reduced Motion disables animation and smooth scrolling. All content stays visible without JavaScript. There is no repeating typewriter, scroll hijacking, or animation-dependent navigation.

## Reference review

[Linear](https://linear.app/) supplies a useful reference for product-led storytelling, compact navigation and a dark neutral foundation. Its page content places substantial product demonstrations around planning and building. [Intercom](https://www.intercom.com/) uses a large centered headline, contrasting type treatments and photography at the edges, followed by product demonstrations. [Render](https://render.com/) offers a dark foundation and a compact technical navigation structure. These are reference observations, not permission to reproduce their artwork or copy.

Review included live HTML and fully rendered desktop browser captures of all three homepages. Linear uses a large left-aligned headline above a detailed workspace; Render places its infrastructure diagram beneath oversized type; Intercom combines its centered headline with editorial images. Initial captures needed longer loading with motion enabled. These still captures do not establish exact animation timing. The Lucidity composition and motion timings above are original proposals.

## Assets and inputs to finish

| Needed | Useful specification | Purpose |
| --- | --- | --- |
| Desktop hero capture | Clean dark Lucidity Build window, about 2400px wide, synthetic project and conversation, no personal data | Replace the illustrative workspace with the actual product |
| Product recording | 15–25 seconds showing one idea becoming a reviewed result, plus a still poster; no notifications or private content | Demonstrate the product instead of relying on decorative motion |
| Mobile captures | One clean screen each for iPhone, iPad, Android and Apple Watch, preferably the same workflow | Replace device illustrations and support the coming-soon story |
| Verified installers | Public Windows x64 and Mac Apple Silicon/Intel URLs, minimum supported OS versions, signing status and current version | Activate accurate download links |
| Preview operations | Confirm invitation owner and collection destination; collect email and selected platforms, record consent, deduplicate, rate-limit and support removal | Turn the designed form into a reliable invitation queue |

The logo and starter font assets already exist. Real screenshots can be captured with synthetic data once the showcase workflow is chosen; stock photography and AI-generated product screens are unnecessary. A paid font is optional, not a prerequisite.

The checked-out `apps/api/src/routes/desktopDownloads.ts` exposes the unsigned Windows 0.3.0 preview and hides Mac links unless `LUCIDITY_MAC_DOWNLOADS_ENABLED=1`. This is source configuration, not independent verification that any release binary is suitable for public launch. The study deliberately does not bypass the gate. No installers were downloaded or executed.

The form demonstrates email validity, device selection and a clear preview response. It never sends or stores the address and never claims an invitation was sent. Production should only show a successful request after durable server acceptance, retain input on failure, explain retry, and distinguish a request from an actual TestFlight or Google Play invitation. Apple Watch access should be coordinated with the iPhone/TestFlight distribution path. Review the published privacy notice against the final collection behavior before enabling it.

## Verification

Headless Chrome on this Mac, 3 December 2026: images and local font loading; no horizontal overflow at 320, 390, 768 and 1440 CSS pixels; invalid email handling; missing and multiple platform selection; honest form response; download preview feedback; skip-link focus; reduced-motion behavior. Full-page desktop and phone captures were visually inspected. This is browser verification of a design prototype, not native app, screen-reader, live signup, installer or production-release acceptance.

![Desktop design](desktop.png)

![Phone design](mobile.png)
