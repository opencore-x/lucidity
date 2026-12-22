import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { setupPage } from '@lucidity/shared';
import { changelogPage, earlyAccessPage, marketingPage } from './marketingPage.js';

const analyticsScript = 'https://static.cloudflareinsights.com/beacon.min.js';

// Public product and policy information must remain readable without signing in.
const pages = {
  about: { title: 'Plan the work. Build with context.', body: '' },
  'early-access': { title: 'Early access', body: '' },
  changelog: { title: 'Changelog', body: '' },
  privacy: {
    title: 'Privacy policy',
    body: `<p class="fine">Updated 3 December 2026</p>
<p>This policy describes what Lucidity’s website, phone, tablet and watch apps, and connected-computer software do with your information. For privacy questions or requests, contact the Lucidity team at <a href="mailto:dev@opencore.in">dev@opencore.in</a>.</p>
<h2>The short version</h2><p>Lucidity has no advertising, does not track you across other apps or sites, and does not sell or rent your information. The public product page can use Cloudflare Web Analytics. The Lucidity apps include no analytics or crash-reporting kit. Your tasks, projects and messages are stored on Lucidity’s servers so they reach your devices and the people you share with. Notes and new Journal entries are files in your personal vault. Chat and coding with Lucid run on a computer you connect yourself. Task text goes to a hosted AI provider only after you allow it in the app.</p>
<h2>Early preview requests</h2><p>If you join an early preview, we store the email address and device choices you submit, the date, the invitation consent version, and whether you volunteer to test early builds and share feedback. We use these to arrange preview access and related updates. Signing up does not create a Lucidity account or immediately send a TestFlight or Google Play invitation. Contact <a href="mailto:dev@opencore.in">dev@opencore.in</a> from that address to withdraw or ask us to delete your request. We keep the request until you withdraw or the preview program ends.</p>
<h2>Website analytics</h2><p>When enabled on the public product page at lucidity.build, Cloudflare Web Analytics measures page views, referring sites and page performance. Cloudflare’s analytics script does not use cookies or browser storage.</p>
<h2>What Lucidity stores on its servers</h2><p>Your account: email, name, profile image, the handle and short bio you choose, and identifiers from your sign-in provider. Your work: tasks and their history, projects, milestones, comments, time and focus sessions, goals, habits, day plans, and requests. Collaboration: organizations, memberships, invitations (including the email addresses you invite), connections, direct and standup messages, blocks, and safety reports. Old Journal entries from the retired hosted service may remain until account deletion; new Journal entries are never stored here. Devices and access: the names of computers you connect, hashed API keys and device credentials, a push notification token for reminders and comment mentions, and your GitHub username with a sealed access credential if you connect GitHub. Lucidity does not store your IP address in its database and does not store audio.</p>
<p>Hosted data is kept in Singapore, on DigitalOcean servers and a Neon database running in Amazon Web Services’ Singapore region. If you live elsewhere, your information is transferred there.</p>
<h2>What stays on your devices</h2><p>Notes are files. On iPhone and iPad they are kept in your own iCloud Drive container, which Apple stores under your Apple Account; on Android they are kept in the app’s storage on the phone. Lucidity’s servers have no copy. Journal uses your personal iCloud vault on Apple devices. Android cloud Journal access is planned. The hosted Journal and migration controls are retired; older server copies are not used by the app and may remain until account deletion. Chat history with Lucid, voice models, drafts and the connection diagnostics log are kept on your phone. Speech is turned into text on your device. On Android, when the phone cannot recognize speech offline, its speech service (Google’s on most phones) may process the audio instead.</p>
<p>Software you install on your own computer keeps its settings, memory files, session logs and diagnostics in a Lucidity folder on that computer. Turn logs there are removed after 24 hours. Other logs and diagnostic files stay until you delete them. Lucidity cannot read or erase files on your computer.</p>
<h2>The connection between your phone and your computer</h2><p>When you use Lucid chat or Code, your messages, the replies, any images you attach, and any recording you send for transcription travel from your phone to your computer through Lucidity’s relay server. The connection is encrypted in transit but is not end-to-end encrypted: the relay could technically read these messages while forwarding them. It reads only the routing details, does not write message content to its database or logs, and holds the replies of an unfinished turn in memory for up to 30 minutes so a dropped connection can catch up.</p>
<h2>Microphone, recordings, camera and photos</h2><p>The microphone is used when you speak to Lucid, dictate a task, or record a journal entry. On the phone only the resulting text leaves the speech recognizer. Two features send audio: a recording you choose to have transcribed by your computer, and instructions recorded on Apple Watch. Both pass through Lucidity’s servers to your computer without being stored there, and your computer deletes the audio once it has been transcribed. The transcript and result of a Watch instruction stay on your computer. The camera and photo library are used only when you attach a picture to a message for Lucid; the picture is resized on your phone and sent to your computer. Lucidity does not ask for your contacts, location or calendar.</p>
<h2>AI features</h2><p><strong>On your own computer.</strong> Chat, Code and automations run on the computer you connect, using the AI provider you set up there (for example Anthropic or OpenAI). Your requests and the context they need go from your computer to that provider under its terms and privacy policy. Lucidity’s servers are not a party to that exchange beyond the relay described above.</p>
<p><strong>Hosted suggestions and quick actions.</strong> These are off until you allow them, and the app asks first. Once allowed, creating a task sends its title, its capture time and time zone, the names of projects you can add tasks to (with descriptions of your own projects, or your organization’s when it provides the feature), and the titles and due dates of up to 15 similar open tasks. Giving a quick action sends the words you said or typed, the name of the screen you are on, and up to 25 tasks that are on screen, recent, due, or match your words (title, project, status and dates), with your project and milestone names. This goes to Vercel’s AI Gateway, which passes it to TypeSafe’s Jev model. Task descriptions, comments, notes, journal entries, audio, and your name or email are not sent. Suggestions change a task only when you apply them. Lucidity keeps a record of your quick-action and chat instructions and the replies (up to 500 characters each) for 14 days to improve the feature. You can withdraw permission in Settings → AI features; nothing further is sent, including anything still waiting to be processed.</p>
<h2>Google and other sign-in providers</h2><p>Google sign-in shares your basic profile and email with Clerk, our authentication provider. Lucidity uses this information to identify your account and display your profile. Google sign-in does not request your Gmail messages, contacts, calendars, or Drive files. Other providers share the information described on their sign-in screen. Clerk handles credentials, verification, and sessions. Google user information is used for account access and requested features, rather than advertising.</p>
<h2>Sharing and messages</h2><p>Content you share with collaborators or make public is available according to those choices, including your handle, name, bio and profile image to people who look you up. Direct messages are stored by Lucidity and checked for a limited set of abusive phrases before delivery; this is not end-to-end encrypted messaging. When you report content, a snapshot of its text or profile fields, your reason and explanation, and the relevant account identifiers are available only to authorized support reviewers. Blocking prevents new direct messages and connection requests in both directions; it does not change shared project access. Support can remove reported content or restrict messaging access after review. Contact dev@opencore.in for safety help or to appeal a decision.</p>
<h2>Notifications</h2><p>Task reminders are scheduled on your phone or sent through Expo’s push service and then Apple or Google. Comment mentions also use this push service when notifications are enabled. Server alerts carry a fixed line of text and the identifiers needed to open the task or comment; task titles and comment text are not included.</p>
<h2>Service providers</h2><p>These companies process information for Lucidity: Clerk (sign-in and sessions), DigitalOcean (servers), Neon (database), Cloudflare (domain and network delivery), Expo (app updates and push delivery, which involves an identifier for your installation), Apple and Google (app distribution, push delivery, iCloud storage of your vault, and speech recognition on some Android phones), Resend (invitation emails), GitHub (only if you connect it, with read access to your profile and contribution counts), and Vercel and TypeSafe (hosted AI features, only after you allow them). Voice models are downloaded from Lucidity’s model host and Hugging Face. The AI provider on your own computer is chosen by you.</p>
<h2>Logs</h2><p>Lucidity’s servers log each request’s address, status and timing to run and troubleshoot the service. The address can include text you searched for, the name of your computer, and an identifier for your app installation. Request and message bodies are not logged. These logs rotate automatically and are limited to about 30 MB per service.</p>
<h2>How long information is kept</h2><p>Your saved work, messages and task history are kept until you delete them or your account. Deleted tasks stay in Trash for 30 days and are then removed. Safety reports and their evidence are kept for up to 90 days, with expiry checked hourly. Deleting an account removes its links from reports but does not erase the evidence before that period ends. Quick-action and chat instruction records are kept for 14 days. Records of AI suggestions and reminder deliveries are kept while your account exists. Device credentials for the Watch and Shortcuts expire within 7 and 30 days. Operational backups may hold deleted information for a limited time.</p>
<h2>Your choices</h2><p>You can edit or delete saved content and your profile, change sharing settings, turn AI features on or off, disconnect a computer or GitHub, turn off notifications and microphone access in your device settings, and revoke a sign-in provider’s access in that provider’s settings. Uninstalling the app or revoking sign-in does not itself delete saved Lucidity data.</p>
<h2>Delete your account</h2><p>In the mobile app, open Settings, tap your account, and choose Delete account. Type your account email exactly and verify your sign-in if asked, then choose Permanently delete account. This removes your account and personal hosted data, including your personal tasks and projects, journal entries held on the server, your comments, the messages you sent, your connections, API keys and computer access, and signs you out. Your sign-in account at Clerk is deleted too; that step is retried if Clerk is temporarily unavailable.</p>
<p>Before deletion, you must resolve sole ownership of organizations and shared personal projects. Tasks and projects you created inside an organization or someone else’s project stay there with anonymous attribution. Your comments and time entries are deleted. A conversation and the other person’s messages remain for them. Notes and Journal files in your personal vault remain on your devices or iCloud; files on connected computers are not erased remotely. A record that the account was deleted, with its internal identifier, the date, and hashed sign-in identifiers, remains so the deleted sign-in cannot be used to restore it. Signing up again with the same email creates a new, empty account.</p>
<p>For help with deletion or to request a copy of your data, email <a href="mailto:dev@opencore.in">dev@opencore.in</a> from your account address. We may need to verify account ownership. Information needed for security, legal obligations, or operational backups may remain after deletion.</p>
<h2>Children</h2><p>Lucidity is not directed to children under 13, and we do not knowingly collect their information. If you believe a child has created an account, contact us and we will remove it.</p>
<h2>Changes</h2><p>We update this page when our data practices change. The date above identifies this version.</p>`,
  },
  terms: {
    title: 'Terms of service',
    body: `<p class="fine">Updated 9 October 2026</p>
<p>These terms apply to Lucidity’s website, apps, and connected-computer features. Contact <a href="mailto:dev@opencore.in">dev@opencore.in</a> with questions.</p>
<h2>Your account and work</h2><p>Keep your credentials secure and use only accounts, devices, and content you are authorized to access. You retain ownership of your content and allow Lucidity and its service providers to process it to deliver the features you use, as described in our <a href="/privacy">privacy policy</a>.</p>
<h2>Responsible use</h2><p>Do not use Lucidity to break the law, infringe others’ rights, gain unauthorized access, or disrupt the service. Do not send harassment, threats, hateful or sexual abuse, spam, scams, or other objectionable content. Share content and authorize computer access only when you intend to do so. Report abusive direct messages from the message menu, block the sender from Messaging safety, or contact dev@opencore.in. Reports are reviewed by authorized support staff, who may remove content or restrict messaging. You can appeal a decision at the same address.</p>
<h2>AI and third-party services</h2><p>You choose the computers and providers you connect. Third-party services have their own terms, availability, and charges. AI output can be inaccurate; review it and proposed actions before relying on them.</p>
<h2>Beta availability and stopping use</h2><p>Lucidity is evolving. Features may change, and testing releases may have bugs or interruptions. Keep separate copies of essential work. You can stop using Lucidity and disconnect your computers at any time. For account deletion, follow the privacy policy’s deletion instructions. Access may be restricted to address abuse or protect the service.</p>`,
  },
} as const;

const router = new Hono();
router.get('/', (c) => {
  const { hostname, search } = new URL(c.req.url);
  if (hostname === 'lucidity.my' || hostname === 'www.lucidity.my') {
    return c.redirect(`https://lucidity.build/${search}`, 308);
  }
  return c.json({ status: 'ok' });
});

// Explicit filenames keep internal templates, scripts and source maps private.
const websiteAssets = {
  'ScanSearch.svg': 'image/svg+xml',
  'PanelLeft.svg': 'image/svg+xml',
  'PanelRight.svg': 'image/svg+xml',
  'Bot.svg': 'image/svg+xml',
  'Hammer.svg': 'image/svg+xml',
  'Pause.svg': 'image/svg+xml',
  'ChevronDown.svg': 'image/svg+xml',
  'ChevronDown1.svg': 'image/svg+xml',
  'ChartNoAxesColumn.svg': 'image/svg+xml',
  'Plug.svg': 'image/svg+xml',
  'Square.svg': 'image/svg+xml',
  'ArrowUp.svg': 'image/svg+xml',
  'desktop-app.png': 'image/png',
  'lucidity-mark-chalk.svg': 'image/svg+xml',
  'lucidity-wordmark-chalk.svg': 'image/svg+xml',
  'geist-mono.woff2': 'font/woff2',
};
for (const [file, contentType] of Object.entries(websiteAssets)) {
  router.get(`/assets/website/${file}`, async c => {
    const bytes = await readFile(new URL(`../../assets/website/${file}`, import.meta.url));
    c.header('Content-Type', contentType);
    c.header('Cache-Control', 'public, max-age=86400');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(bytes);
  });
}
router.get('/assets/geist.woff2', async (c) => {
  const font = await readFile(new URL('../../assets/Geist.woff2', import.meta.url));
  c.header('Content-Type', 'font/woff2');
  c.header('Cache-Control', 'public, max-age=86400');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(font);
});
for (const [path, page] of Object.entries(pages)) {
  router.get(`/${path}`, (c) => {
    const nonce = randomBytes(18).toString('base64');
    const token = process.env.CLOUDFLARE_WEB_ANALYTICS_TOKEN;
    const analytics =
      path === 'about' &&
      new URL(c.req.url).hostname === 'lucidity.build' &&
      token !== undefined &&
      /^[a-f0-9]{32}$/i.test(token);
    const scriptSource = analytics ? ` ${analyticsScript}` : '';
    const connectPolicy = path === 'about' || path === 'early-access' ? ` connect-src 'self'${analytics ? ' https://cloudflareinsights.com' : ''};` : '';
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'public, max-age=300');
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'${scriptSource};${connectPolicy} font-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
    );
    if (path === 'changelog') return c.html(changelogPage(nonce));
    const body = `<main class="frame public-info"><article class="content"><p class="eyebrow">Lucidity</p><h1>${page.title}</h1>${page.body}</article></main>`;
    const html = path === 'about' ? marketingPage(nonce) : path === 'early-access' ? earlyAccessPage(nonce) : setupPage(
      body,
      '',
      nonce,
      `<style nonce="${nonce}">
.public-info{display:block}
.public-info h2{font-size:22px;margin:20px 0 14px}
</style>`,
      'website',
    ).replace(
      '<title>Connect your computer · Lucidity</title>',
      `<title>${page.title} · Lucidity</title>`,
    );
    if (!analytics) return c.html(html);

    const beacon = `<script defer src="${analyticsScript}" data-cf-beacon='{"token":"${token}","spa":false}'></script>`;
    return c.html(
      html
        .replace(/<meta name="referrer" content="no-referrer"\s*\/?>/, '<meta name="referrer" content="strict-origin">')
        .replace('</body>', `${beacon}</body>`),
    );
  });
}
export default router;
