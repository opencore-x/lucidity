# Early-access website, 3 December 2026

Implementation captures from `a9144aaefde7f0212738f4f98f6f7fd880cd97cc`, rendered in local headless Chrome on macOS at 100% zoom, with 1440 × 1000 and 390 × 1000 viewports. These are full-page captures of `/early-access` in the default, unsubmitted state. They are implementation evidence, not a separate owner approval of the layout or proof of production deployment.

![Desktop early-access page](images/early-access-desktop.png)

![Mobile early-access page](images/early-access-mobile.png)

The page reuses the website’s charcoal/mint palette, Geist typography, separate head and wordmark, and the homepage’s signup form. The optional tester preference precedes the email and submit action. At narrow widths the extra desktop promotion is hidden so the signup form follows the introduction; the header still links to desktop downloads.

`node apps/api/scripts/check-website.mjs` covers widths 320, 390, 768 and 1440, asset loading, CSP, keyboard toggling, missing device selection, invalid email, pending state, storage failure, preserved input and successful signup. Browser storage uses an injected fixture; the separate PostgreSQL integration test verifies migration, deduplication, device merging and saving/clearing the tester preference. No real invitations are sent, and this is not an on-device Safari or Android browser review.

The implementation retains the shared reduced-motion CSS. Real mobile product screenshots are still needed before adding a product gallery; the page does not present simulated app screens as released features.
