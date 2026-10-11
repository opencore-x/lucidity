import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { setupPage } from '@lucidity/shared';

// Public product and policy information must remain readable without signing in.
const pages = {
  about: {
    title: 'Your tasks, projects, and ideas. One place.',
    body: `<p class="lead">Lucidity brings your work into focus across your phone and computer.</p>
<h2>Keep your day together</h2><p>Capture tasks and ideas, organize projects, keep a journal, and collaborate with the people you choose.</p>
<h2>Bring your own AI</h2><p>Connect your computer to use supported AI providers from your phone. You choose the provider and authorize the connection.</p>
<h2>One account across your devices</h2><p>Your Lucidity account connects your saved work and authorized computers.</p>
<div class="actions"><a class="primary" href="/connect-computer">Connect your computer →</a></div>`,
  },
  privacy: {
    title: 'Privacy policy',
    body: `<p class="fine">Updated 11 October 2026</p>
<p>This policy describes information handled by Lucidity’s website, apps, and connected-computer features. For privacy questions or requests, contact the Lucidity team at <a href="mailto:dev@opencore.in">dev@opencore.in</a>.</p>
<h2>Information we use</h2><p>Lucidity processes account information such as your email, name, profile image, and authentication identifiers; content you save or share, including tasks, projects, journal entries, and messages; and account preferences and computer-connection records. Session information, connection details, and operational diagnostics help provide, secure, and troubleshoot the service.</p>
<h2>Google and other sign-in providers</h2><p>Google sign-in shares your basic profile and email with Clerk, our authentication provider. Lucidity uses this information to identify your account and display your profile. Google sign-in does not request your Gmail messages, contacts, calendars, or Drive files. Other providers share the information described on their sign-in screen. Clerk handles credentials, verification, and sessions. Google user information is used for account access and requested features, rather than advertising.</p>
<h2>Saved work, sharing, and AI</h2><p>Account and application data is processed by Lucidity’s hosted services. Content you share with collaborators or make public is available according to those choices. When you connect a computer and use AI, requests and relevant context are sent through that connection to your chosen provider, which processes them under its own terms and privacy policy. When smart capture is turned on for your account, a new task’s title, its capture time and time zone, the names of projects you can add tasks to (with descriptions of your own projects), and the titles and due dates of a few similar open tasks are sent to Vercel’s AI Gateway, which passes them to TypeSafe’s Jev model to suggest a project, a date, or a possible duplicate. Suggestions change a task only when you apply them. When you use Act on the Lucid button, the words you said, the titles of the items on your screen, and the names, due dates and projects of tasks that could match are sent the same way, so the app can carry out the instruction you gave. Notes, journal entries, and audio are not sent.</p>
<h2>Messaging safety</h2><p>Direct messages are stored by Lucidity and checked for a limited set of abusive phrases before delivery; this is not end-to-end encrypted messaging. When you report a message, its text, your reason and explanation, and the relevant account identifiers are available only to authorized support reviewers. Reports are retained for up to 90 days, with expiry checked hourly, and removed sooner if either account is deleted. Blocking prevents new direct messages and connection requests in both directions; it does not change shared project access. Support can remove messages or restrict messaging access after review. Contact dev@opencore.in for safety help or to appeal a decision.</p>
<h2>Service providers</h2><p>Providers supporting authentication, hosting, database storage, network delivery, app distribution, and updates include Clerk, DigitalOcean, Neon, Cloudflare, Expo, Apple, and Google. Vercel and TypeSafe process smart capture requests. Your selected AI provider processes information needed for the AI features you request.</p>
<h2>Your choices</h2><p>You can edit saved content and your profile, change sharing settings, disconnect a computer, and revoke a sign-in provider’s access in that provider’s settings. Uninstalling the app or revoking sign-in does not itself delete saved Lucidity data.</p>
<h2>Delete your account</h2><p>In the mobile app, open Settings → Account → Delete account. Type your account email exactly and verify your sign-in if asked, then choose Permanently delete account. This removes your account and personal hosted data, revokes API keys and computer access, and signs you out. Authentication-provider cleanup is retried if the provider is temporarily unavailable.</p>
<p>Before deletion, you must resolve sole ownership of organizations and shared personal projects. Work retained in other people’s projects or organizations receives anonymous attribution. Notes and Journal files in your personal vault remain on your devices or iCloud; files on connected computers are not erased remotely. Minimal hashed authentication identifiers remain to prevent a deleted identity from recreating the account.</p>
<p>For help with deletion or to request a copy of your data, email <a href="mailto:dev@opencore.in">dev@opencore.in</a> from your account address. We may need to verify account ownership. Information needed for security, legal obligations, or operational backups may remain after deletion.</p>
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
for (const [path, page] of Object.entries(pages)) {
  router.get(`/${path}`, (c) => {
    const nonce = randomBytes(18).toString('base64');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'public, max-age=300');
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; frame-ancestors 'none'`,
    );
    const body = `<main class="frame public-info"><article class="content"><p class="eyebrow">Lucidity</p><h1>${page.title}</h1>${page.body}<nav class="actions" aria-label="About Lucidity"><a href="/about">About</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="mailto:dev@opencore.in">Contact</a></nav></article></main>`;
    return c.html(
      setupPage(
        body,
        '',
        nonce,
        `<style nonce="${nonce}">.public-info{display:block}.public-info h2{font-size:22px;margin:20px 0 14px}</style>`,
        'light',
      ).replace(
        '<title>Connect your computer · Lucidity</title>',
        `<title>${page.title} · Lucidity</title>`,
      ),
    );
  });
}
export default router;
