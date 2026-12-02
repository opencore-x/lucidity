import { randomBytes } from 'node:crypto';
import { escapeSetupHtml, setupPage } from '@lucidity/shared';

/** Shared website shell for links that continue in an installed Lucidity app. */
export function publicHandoffPage({ heading, detail, deepLink, autoOpen = false }: {
  heading: string;
  detail: string;
  deepLink?: string;
  autoOpen?: boolean;
}) {
  const link = deepLink ? escapeSetupHtml(deepLink) : '';
  const body = `<main class="frame handoff"><section class="content"><p class="eyebrow">Continue in Lucidity</p>
<h1>${escapeSetupHtml(heading)}</h1><p class="lead">${escapeSetupHtml(detail)}</p>
${link ? `<div class="actions"><a class="primary" href="${link}">Open in Lucidity</a></div><p class="fine">Don’t have the app? <a href="/about#desktop-downloads">Download Lucidity</a>, then open this link again.</p>` : ''}
</section></main>`;
  return setupPage(body, '', randomBytes(18).toString('base64'),
    autoOpen && link ? `<meta http-equiv="refresh" content="0; url=${link}">` : '', 'website')
    .replace('<title>Connect your computer · Lucidity</title>', `<title>${escapeSetupHtml(heading)} · Lucidity</title>`);
}
