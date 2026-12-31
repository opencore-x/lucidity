$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or
    $env:RUNNER_ARCH -ne 'X64' -or $env:REHEARSAL_TARGET -ne 'win32-x64') {
  throw 'Expected the hosted Windows x64 rehearsal runner.'
}
if (-not [System.IO.Path]::IsPathFullyQualified($env:RUNNER_TEMP)) {
  throw 'Expected an absolute runner temporary path.'
}
$baseline = Join-Path $env:RUNNER_TEMP 'baseline'
New-Item -ItemType Directory -Path $baseline | Out-Null
$name = 'Lucidity-Build-0.7.0-windows-x64.exe'
$installer = Join-Path $baseline $name
$url = 'https://github.com/opencore-x/lucidity-releases/releases/download/windows-tester/' + $name
curl.exe --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 240 $url -o $installer
if ($LASTEXITCODE -ne 0) { throw 'Windows baseline download failed.' }
if ((Get-Item -LiteralPath $installer).Length -ne 531710048 -or
    (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne 'b69746da1b3c5e7d32accf022e792544baf764418cf40c3c5f1b8d5dc0490415') {
  throw 'Windows baseline installer checksum or size differs.'
}
$destination = Join-Path $baseline 'app'
$install = Start-Process -FilePath $installer -ArgumentList '/S', "/D=$destination" -Wait -PassThru
if ($install.ExitCode -ne 0) { throw 'Windows baseline installation failed.' }
$installed = Get-Item -LiteralPath (Join-Path $destination 'Lucidity Build (Tester).exe')
if ($installed.VersionInfo.ProductVersion -notmatch '^0\.7\.0(?:\.0)?$') {
  throw 'Installed Windows baseline version differs.'
}
