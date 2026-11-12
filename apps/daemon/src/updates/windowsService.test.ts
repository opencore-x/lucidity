import test from 'node:test';
import assert from 'node:assert/strict';
import { updateServicePlan } from './servicePlan.js';
import { windowsArgument } from './windowsService.js';

const options = { platform: 'win32', home: "C:\\Users\\O'Brien & Co", node: 'C:\\Program Files\\nodejs\\node.exe',
  supervisorEntry: 'C:\\Users\\Test\\runtime\\dist\\updateService.js', configPath: 'C:\\Users\\Test\\updates\\bootstrap.json',
  logs: 'C:\\Users\\Test\\logs', uid: 0, userSid: 'S-1-5-21-123-456-789-1001', systemRoot: 'C:\\Windows' };

test('Windows starts a hidden user agent at login without admin rights, battery stops or a time limit', () => {
  const plan = updateServicePlan(options);
  assert.match(plan.contents, /<LogonType>InteractiveToken<\/LogonType><RunLevel>LeastPrivilege/);
  assert.match(plan.contents, /<ExecutionTimeLimit>PT0S/);
  assert.match(plan.contents, /<AllowHardTerminate>false/);
  assert.match(plan.contents, /<StopIfGoingOnBatteries>false/);
  assert.match(plan.contents, /<MultipleInstancesPolicy>IgnoreNew/);
  assert.match(plan.contents, /O&apos;Brien &amp; Co/);
  assert.match(plan.supportFiles![0]!.contents, /O''Brien & Co/);
  assert.match(plan.supportFiles![0]!.contents, /-WindowStyle Hidden/);
  assert.match(plan.supportFiles![0]!.contents, /-PassThru -Wait/);
  assert.match(plan.supportFiles![0]!.contents, /if \(\$process.ExitCode -eq 0\) \{ exit 0 \}/);
  assert.match(plan.supportFiles![0]!.contents, /Start-Sleep -Seconds 60/);
  assert.deepEqual(plan.exists?.args, ['/Query', '/TN', `Lucidity-Updater-${options.userSid}`]);
  assert.equal(plan.register[0]!.args.includes('/F'), false);
  const encoded = plan.contents.match(/-EncodedCommand ([A-Za-z0-9+/=]+)</)?.[1];
  assert.ok(encoded);
  assert.equal(Buffer.from(encoded, 'base64').toString('utf16le'), plan.supportFiles![0]!.contents);
  assert.equal(plan.contents.includes('ExecutionPolicy'), false);
  assert.equal(plan.contents.includes('-File '), false);
  assert.equal(plan.contents.includes('Password'), false);
});

test('Windows arguments preserve spaces and trailing slashes and reject invalid service paths and identities', () => {
  assert.equal(windowsArgument('C:\\space dir\\'), '"C:\\space dir\\\\"');
  assert.equal(windowsArgument('a"b'), '"a\\"b"');
  assert.throws(() => updateServicePlan({ ...options, userSid: 'SYSTEM' }), /SID/);
  assert.throws(() => updateServicePlan({ ...options, node: 'node.exe' }), /absolute/);
  assert.throws(() => updateServicePlan({ ...options, logs: 'C:\\logs\n-Command evil' }), /single-line/);
});
