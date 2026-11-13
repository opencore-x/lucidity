import { windowsUpdateServicePlan } from './windowsService.js';
import { dirname, isAbsolute, join } from 'node:path';

export const UPDATE_SERVICE_LABEL = 'my.lucidity.updater';
export const UPDATE_SERVICE_UNIT = 'lucidity-updater.service';
export type ServiceCommand = { command: string; args: string[] };
export type ServiceFile = { path: string; contents: string; encoding?: 'utf8' | 'utf16le' };
export type UpdateServicePlan = ServiceFile & { register: ServiceCommand[]; start: ServiceCommand; exists?: ServiceCommand; supportFiles?: ServiceFile[] };

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// systemd interprets specifiers and environment expansion even without a shell.
const unit = (value: string, expand = false) => `"${value.replace(/%/g, '%%').replace(/\$/g, () => expand ? '$$' : '$').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export function updateServicePlan(options: {
  platform: string; home: string; node: string; supervisorEntry: string; configPath: string; logs: string; uid: number; userSid?: string; systemRoot?: string;
}): UpdateServicePlan {
  if (options.platform === 'win32') return windowsUpdateServicePlan({ ...options, userSid: options.userSid ?? '', systemRoot: options.systemRoot ?? '' });
  for (const value of [options.home, options.node, options.supervisorEntry, options.configPath, options.logs])
    if (!isAbsolute(value) || /[\0\r\n]/.test(value)) throw new Error('Service paths must be absolute single-line paths');
  const args = [options.node, options.supervisorEntry, options.configPath];
  const path = [dirname(options.node), join(options.home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':');
  if (options.platform === 'darwin') {
    if (!Number.isSafeInteger(options.uid) || options.uid < 1) throw new Error('Install the updater as a signed-in user');
    const destination = join(options.home, 'Library/LaunchAgents', `${UPDATE_SERVICE_LABEL}.plist`);
    return { path: destination, contents: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${UPDATE_SERVICE_LABEL}</string>
<key>ProgramArguments</key><array>${args.map((value) => `<string>${xml(value)}</string>`).join('')}</array>
<key>WorkingDirectory</key><string>${xml(options.home)}</string>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>60</integer>
<key>ExitTimeOut</key><integer>180</integer>
<key>AbandonProcessGroup</key><true/>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(path)}</string></dict>
<key>StandardOutPath</key><string>${xml(join(options.logs, 'updater.out.log'))}</string>
<key>StandardErrorPath</key><string>${xml(join(options.logs, 'updater.err.log'))}</string>
</dict></plist>
`, register: [], start: { command: 'launchctl', args: ['bootstrap', `gui/${options.uid}`, destination] } };
  }
  if (options.platform === 'linux') {
    return { path: join(options.home, '.config/systemd/user', UPDATE_SERVICE_UNIT), contents: `[Unit]
Description=Lucidity computer updater
After=network-online.target

[Service]
Type=simple
ExecStart=${args.map((value) => unit(value, true)).join(' ')}
WorkingDirectory=${unit(options.home)}
Environment=${unit(`PATH=${path}`)}
Restart=on-failure
RestartSec=60
KillMode=mixed
SendSIGKILL=no
TimeoutStopSec=180

[Install]
WantedBy=default.target
`, register: [{ command: 'systemctl', args: ['--user', 'daemon-reload'] }],
      start: { command: 'systemctl', args: ['--user', 'enable', '--now', UPDATE_SERVICE_UNIT] } };
  }
  throw new Error('Background updater installation supports macOS, Windows and systemd Linux; use updates run on this platform');
}
