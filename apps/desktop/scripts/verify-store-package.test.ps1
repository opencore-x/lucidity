$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=Join-Path ([IO.Path]::GetTempPath()) ('lucidity-store-verifier-'+[Guid]::NewGuid())
[IO.Directory]::CreateDirectory($root) | Out-Null
$verifier=Get-Content (Join-Path $PSScriptRoot 'verify-store-package.ps1') -Raw
function Write-Entry($zip, $name, $text) {
  $entry=$zip.CreateEntry($name)
  $writer=[IO.StreamWriter]::new($entry.Open())
  try { $writer.Write($text) } finally { $writer.Dispose() }
}
function Seal-Receipt {
  $stream=[IO.File]::OpenRead($package); $sha=[Security.Cryptography.SHA512]::Create()
  try { $receipt.files[0].sha512=[Convert]::ToBase64String($sha.ComputeHash($stream)) }
  finally { $stream.Dispose(); $sha.Dispose() }
  $receipt.files[0].bytes=(Get-Item $package).Length
  $receipt | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $root 'store-artifact.json')
}
function Verify { & ([ScriptBlock]::Create($verifier)) -Directory $root | Out-Null }
function Reject($message) {
  try { Verify } catch { if ($_.Exception.Message -notmatch $message) { throw }; return }
  throw "Expected verifier rejection: $message"
}
try {
  $package=Join-Path $root 'fixture.appx'
  $zip=[IO.Compression.ZipFile]::Open($package, 'Create')
  try {
    Write-Entry $zip 'app/Lucidity%20Build.exe' 'fixture'
    Write-Entry $zip 'AppxManifest.xml' '<Package><Identity Name="Fixture.App" Publisher="CN=Fixture" Version="1.0.0.0"/><Applications><Application Executable="app\Lucidity Build.exe"/></Applications></Package>'
    foreach ($asset in @('StoreLogo','Square44x44Logo','Square150x150Logo','Wide310x150Logo')) { Write-Entry $zip "assets/$asset.png" 'fixture-tile' }
    Write-Entry $zip 'AppxBlockMap.xml' '<BlockMap/>'
  } finally { $zip.Dispose() }
  $zip=[IO.Compression.ZipFile]::OpenRead($package)
  $entry=$zip.GetEntry('app/Lucidity%20Build.exe'); $stream=$entry.Open(); $sha=[Security.Cryptography.SHA256]::Create()
  try { $hash=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant(); $length=$entry.Length }
  finally { $stream.Dispose(); $sha.Dispose(); $zip.Dispose() }
  $receipt=@{ identity=@{identityName='Fixture.App';publisher='CN=Fixture';packageVersion='1.0.0.0'}; source=@{commit='fixture'};
    inputFiles=@(@{path='Lucidity Build.exe';bytes=$length;sha256=$hash}); files=@(@{path='fixture.appx';bytes=0;sha512=''}) }
  Seal-Receipt; Verify
  $zip=[IO.Compression.ZipFile]::Open($package, 'Update')
  try { Write-Entry $zip 'app/unrecorded.dll' 'injected' } finally { $zip.Dispose() }
  Reject 'differs from artifact receipt'
  Seal-Receipt; Reject 'Unrecorded application file'
  $zip=[IO.Compression.ZipFile]::Open($package, 'Update')
  try { $zip.GetEntry('app/unrecorded.dll').Delete(); $zip.GetEntry('app/Lucidity%20Build.exe').Delete(); Write-Entry $zip 'app/Lucidity%20Build.exe' 'changed' } finally { $zip.Dispose() }
  Seal-Receipt; Reject 'Missing or changed entry|Hash mismatch'
  Write-Output 'PASS: clean package, artifact digest, extra app file, changed expected file (4 checks)'
} finally { Remove-Item -LiteralPath $root -Recurse -Force }
