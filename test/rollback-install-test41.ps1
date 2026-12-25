$ErrorActionPreference = 'Stop'
# Disposed Windows Actions VM. Do not launch either real tracker against any service.
$old = Join-Path $env:RUNNER_TEMP 'tracker-test40-validated.exe'
$install = Join-Path $env:RUNNER_TEMP 'lat-rollback-install'
$new = (Resolve-Path 'dist/LesAilesTricolores-Tracker-Setup-1.2.2-test.41.exe').Path
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\fr.airfrancevirtuel.tracker'
$ownership = 'HKCU:\Software\Air France Virtuel\Tracker'
$data = Join-Path $env:APPDATA 'Air France Virtuel Tracker'
if ((Test-Path $registry) -or (Test-Path $ownership) -or (Test-Path $install) -or (Test-Path $data)) { throw 'Test requires a clean isolated Windows user' }
curl.exe --fail --location --retry 3 'https://github.com/tedchalosse/tracker-test/releases/download/v1.2.2-test.40/LesAilesTricolores-Tracker-Setup-1.2.2-test.40.exe' -o $old
if ($LASTEXITCODE -ne 0) { throw 'Test.40 download failed' }
if ((Get-FileHash $old -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'f2c6da18fed4953fa0e4dde31264290f08809c286f7b1a9e0d228f79e29b5636') { throw 'Unexpected Test.40 installer' }
function InstallVersion($exe,$argsList,$expected) {
  $p = Start-Process -FilePath $exe -ArgumentList $argsList -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Install failed: $expected ($($p.ExitCode))" }
  $r = Get-ItemProperty $registry
  if ($r.DisplayVersion -ne $expected -or $r.InstallLocation -ne $install -or (Get-ItemProperty $ownership).InstallLocation -ne $install) { throw "App identity/version/path failed: $expected" }
}
InstallVersion $old @('/S', "/D=$install") '1.2.2-test.40'
$env:AFV_INSTALL_TEST_PATH = $install
$env:AFV_USERDATA_TEST_PATH = $data
node test/rollback-store-test41.cjs prepare
if ($LASTEXITCODE -ne 0) { throw 'Fixture preparation failed' }
InstallVersion $new @('/S') '1.2.2-test.41'
node test/rollback-store-test41.cjs verify
if ($LASTEXITCODE -ne 0) { throw 'Upgrade verification failed' }
Write-Host 'PASS: SHA256-verified published Test.40 -> silent Test.41 same install/registry, data intact, restored source load/save works.'


