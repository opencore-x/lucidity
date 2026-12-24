import { spawn } from 'node:child_process';

/** The contract clients are built against: docs/paired-lan-enrollment.md. */
export const PAIRED_LAN_SERVICE_TYPE = '_lucidity-reads._tcp';
export type LanService = Readonly<{ serviceName: string; hostname: string; port: number; address: string }>;
export type LanPublisher = (service: LanService, onExit: () => void) => { close(): void };

/** macOS registers the service and the host's A record for as long as this process lives. */
export const publishWithDnsSd: LanPublisher = ({ serviceName, hostname, port, address }, onExit) => {
  let closed = false;
  const child = spawn('/usr/bin/dns-sd',
    ['-P', serviceName, PAIRED_LAN_SERVICE_TYPE, 'local', String(port), hostname, address], { stdio: 'ignore' });
  const exited = () => { if (!closed) { closed = true; onExit(); } };
  child.once('error', exited);
  child.once('exit', exited);
  return { close() { closed = true; child.kill(); } };
};
