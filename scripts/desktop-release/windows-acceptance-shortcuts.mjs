const folders = ['Desktop', 'Programs'];
const phases = ['known-folder resolution', 'path validation', 'attribute inspection', 'shortcut inspection complete'];
const observations = ['configured directory absent', 'default known-folder lookup empty', 'link absent', 'link validation'];

export const shortcutPhases = folders.flatMap(folder => phases.map(phase => `${folder} ${phase}`));
export const shortcutObservations = folders.flatMap(folder => observations.map(phase => `${folder} ${phase}`));

export const inspectShortcut = String.raw`
function Read-ShortcutAttributes([string]$entry) {
  try { return [IO.File]::GetAttributes($entry) }
  catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { return $null }
}

function Assert-TesterShortcut([string]$parent, [string]$folder) {
  [Console]::WriteLine("$folder path validation")
  if ($parent -notmatch '^[a-z]:\\[^:<>|?*"\x00-\x1f]+$' -or
      [IO.Path]::GetFullPath($parent) -ine $parent -or
      -not $parent.StartsWith($scope.home + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Invalid configured per-user shortcut location'
  }
  $relative = $parent.Substring($scope.home.Length + 1)
  $parts = $relative.Split('\')
  foreach ($part in $parts) {
    if ($part -eq '' -or $part.EndsWith('.') -or $part.EndsWith(' ') -or
        $part -match '^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|CONIN\$|CONOUT\$)(\.|$)') {
      throw 'Invalid configured shortcut path component'
    }
  }

  [Console]::WriteLine("$folder attribute inspection")
  $entry = $scope.home
  foreach ($part in $parts) {
    $entry = [IO.Path]::Combine($entry, $part)
    $attributes = Read-ShortcutAttributes $entry
    if ($null -eq $attributes) {
      [Console]::WriteLine("$folder configured directory absent")
      if (-not [Environment]::GetFolderPath([Environment+SpecialFolder]$folder)) {
        [Console]::WriteLine("$folder default known-folder lookup empty")
      }
      return
    }
    if (-not ($attributes -band [IO.FileAttributes]::Directory) -or ($attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw 'Invalid configured shortcut directory'
    }
  }
  $link = [IO.Path]::Combine($entry, $scope.name)
  $attributes = Read-ShortcutAttributes $link
  if ($null -eq $attributes) {
    [Console]::WriteLine("$folder link absent")
    return
  }

  [Console]::WriteLine("$folder link validation")
  if ($scope.target -eq '' -or ($attributes -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint))) {
    throw 'Unexpected Tester shortcut'
  }
  $shell = [Activator]::CreateInstance([type]::GetTypeFromProgID('WScript.Shell', $true))
  if ($shell.CreateShortcut($link).TargetPath -ine $scope.target) { throw 'Unexpected Tester shortcut target' }
}
`;

export const shortcutInspection = `${inspectShortcut}
foreach ($folder in @(${folders.map(folder => `'${folder}'`).join(', ')})) {
  [Console]::WriteLine("$folder known-folder resolution")
  $parent = [Environment]::GetFolderPath([Environment+SpecialFolder]$folder, [Environment+SpecialFolderOption]::DoNotVerify)
  Assert-TesterShortcut $parent $folder
  [Console]::WriteLine("$folder shortcut inspection complete")
}
`;
