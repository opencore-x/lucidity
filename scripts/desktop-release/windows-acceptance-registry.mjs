import assert from 'node:assert/strict';

// electron-builder 26.18.0 derives these NSIS keys from the two app IDs.
export const testerKey = '672c4d75-c14f-5fad-841b-2676ea5f1800';
const stableKey = '38c2a03a-a9fd-5d42-a6ca-6265d5659d4d';
const locations = [
  ['CurrentUser', 'Registry64'],
  ['CurrentUser', 'Registry32'],
  ['LocalMachine', 'Registry64'],
  ['LocalMachine', 'Registry32'],
];
const fields = {
  install: { location: 'InstallLocation', shortcut: 'ShortcutName', menu: 'MenuDirectory' },
  uninstall: { name: 'DisplayName', version: 'DisplayVersion', command: 'UninstallString', quiet: 'QuietUninstallString' },
};
const keys = [testerKey, stableKey];
const kindPaths = { install: 'Software\\', uninstall: 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' };
const kinds = Object.keys(fields);
const maxValue = 4096;
const maxInventory = 16_384;
const readPhase = (hive, view) => `registry read ${hive} ${view}`;
const outputPhase = 'registry output';
export const registryPhases = [...locations.map(args => readPhase(...args)), outputPhase];

export const registryInspection = `
$rows = [System.Collections.Generic.List[string]]::new()
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$locations = @(
${locations.map(([hive, view]) => `  @{ hive = '${hive}'; view = '${view}'; phase = '${readPhase(hive, view)}' }`).join('\n')}
)
$keys = @(${keys.map(key => `'${key}'`).join(', ')})
$specs = @(
${kinds.map(kind => `  @{ kind = '${kind}'; path = '${kindPaths[kind]}'; names = @(${Object.values(fields[kind]).map(name => `'${name}'`).join(', ')}) }`).join('\n')}
)
foreach ($location in $locations) {
  [Console]::WriteLine($location.phase)
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
    [Microsoft.Win32.RegistryHive]$location.hive, [Microsoft.Win32.RegistryView]$location.view)
  try {
    foreach ($app in $keys) {
      foreach ($spec in $specs) {
        $slot = 'slot|' + $location.hive + '|' + $location.view + '|' + $app + '|' + $spec.kind
        $key = $base.OpenSubKey($spec.path + $app)
        if ($null -eq $key) {
          $rows.Add($slot + '|absent')
          continue
        }
        try {
          $values = foreach ($name in $spec.names) {
            $value = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
            if ($null -eq $value) { '-' }
            else {
              if ($value -isnot [string] -or $utf8.GetByteCount($value) -gt ${maxValue}) { throw 'Invalid registry value' }
              [Convert]::ToBase64String($utf8.GetBytes($value))
            }
          }
          $rows.Add($slot + '|present|' + ($values -join '|'))
        } finally { $key.Dispose() }
      }
    }
  } finally { $base.Dispose() }
}
[Console]::WriteLine('${outputPhase}')
foreach ($row in $rows) { [Console]::WriteLine($row) }
`;

const inventoryError = 'Invalid Windows installer inventory';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decodeValue(value) {
  if (value === '-') return null;
  const bytes = Buffer.from(value, 'base64');
  assert(bytes.length <= maxValue && bytes.toString('base64') === value, inventoryError);
  try { return utf8.decode(bytes); }
  catch { throw new Error(inventoryError); }
}

const slots = locations.flatMap(([hive, view]) =>
  keys.flatMap(app => kinds.map(kind => ({ hive, view, app, kind }))));

export function parseWindowsRegistryInventory(output) {
  assert(typeof output === 'string' && Buffer.byteLength(output) <= maxInventory, inventoryError);
  const lines = output.split(/\r?\n/);
  assert(lines.length === slots.length, inventoryError);
  const rows = [];
  for (const [index, slot] of slots.entries()) {
    const [tag, hive, view, app, kind, state, ...values] = lines[index].split('|');
    assert(tag === 'slot' && hive === slot.hive && view === slot.view && app === slot.app && kind === slot.kind, inventoryError);
    if (state === 'absent') {
      assert.equal(values.length, 0, inventoryError);
      continue;
    }
    const names = Object.keys(fields[kind]);
    assert(state === 'present' && values.length === names.length, inventoryError);
    const record = Object.fromEntries(names.map((name, index) => [name, decodeValue(values[index])]));
    assert(names.every(name => name === 'menu' || record[name] !== null), inventoryError);
    rows.push({ kind, app, user: hive === 'CurrentUser', ...record });
  }
  return rows;
}
