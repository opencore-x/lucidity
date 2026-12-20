param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=(Resolve-Path -LiteralPath $Directory).Path
$receipt=Get-Content (Join-Path $root 'store-artifact.json') -Raw | ConvertFrom-Json
$package=Join-Path $root $receipt.files[0].path
$packageStream=[IO.File]::OpenRead($package)
$packageHash=[Security.Cryptography.SHA512]::Create()
try { $actualDigest=[Convert]::ToBase64String($packageHash.ComputeHash($packageStream)) }
finally { $packageStream.Dispose(); $packageHash.Dispose() }
if ($actualDigest -cne $receipt.files[0].sha512 -or (Get-Item -LiteralPath $package).Length -ne $receipt.files[0].bytes) { throw 'Package differs from artifact receipt' }
$zip=[IO.Compression.ZipFile]::OpenRead($package)
try {
  $entries=@{}
  foreach ($item in $zip.Entries) {
    # OPC package entry names encode spaces and other characters as URI components.
    $name=[Uri]::UnescapeDataString($item.FullName)
    if ($entries.ContainsKey($name)) { throw 'Duplicate decoded package entry' }
    $entries[$name]=$item
  }
  $expectedApps=@{}
  foreach ($file in $receipt.inputFiles) {
    $name='app/'+$file.path
    if ($expectedApps.ContainsKey($name)) { throw 'Duplicate application inventory entry' }
    $expectedApps[$name]=$true
    $entry=$entries['app/'+$file.path]
    if (!$entry -or $entry.Length -ne $file.bytes) { throw "Missing or changed entry $($file.path)" }
    $stream=$entry.Open()
    $sha=[Security.Cryptography.SHA256]::Create()
    try { $hash=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant() }
    finally { $stream.Dispose(); $sha.Dispose() }
    if ($hash -ne $file.sha256) { throw "Hash mismatch $($file.path)" }
  }
  foreach ($name in $entries.Keys) {
    if ($name.StartsWith('app/', [StringComparison]::OrdinalIgnoreCase) -and !$name.EndsWith('/') -and !$expectedApps.ContainsKey($name)) { throw 'Unrecorded application file in package' }
  }
  $reader=[IO.StreamReader]::new($zip.GetEntry('AppxManifest.xml').Open())
  try { [xml]$manifest=$reader.ReadToEnd() } finally { $reader.Dispose() }
  if ($manifest.Package.Identity.Name -ne $receipt.identity.identityName -or $manifest.Package.Identity.Publisher -ne $receipt.identity.publisher -or $manifest.Package.Identity.Version -ne $receipt.identity.packageVersion) { throw 'Package identity mismatch' }
  if ($manifest.Package.Applications.Application.Executable -ne 'app\Lucidity Build.exe') { throw 'Wrong executable' }
  if ($zip.GetEntry('AppxSignature.p7x')) { throw 'Unexpected package signature' }
  foreach ($asset in @('StoreLogo','Square44x44Logo','Square150x150Logo','Wide310x150Logo')) {
    if (!$zip.GetEntry("assets/$asset.png")) { throw "Missing tile $asset" }
  }
  if (!$zip.GetEntry('AppxBlockMap.xml')) { throw 'Missing block map' }
  $result=[ordered]@{ package=$package; sha256=(Get-FileHash $package -Algorithm SHA256).Hash; filesVerified=$receipt.inputFiles.Count; manifestVerified=$true; tilesVerified=$true; unsigned=$true; installed=$false; published=$false; source=$receipt.source.commit }
  $result | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $root 'acceptance.json')
  $result | ConvertTo-Json
} finally { $zip.Dispose() }
