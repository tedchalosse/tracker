$ErrorActionPreference = 'Stop'
# Disposed Windows Actions VM. Do not launch either real tracker against any service.
$old = Join-Path $env:RUNNER_TEMP 'tracker-test29-validated.exe'
$install = Join-Path $env:RUNNER_TEMP 'lat-rollback-install'
$new = (Resolve-Path 'dist/LesAilesTricolores-Tracker-Setup-1.2.2-test.30.exe').Path
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\fr.airfrancevirtuel.tracker'
$ownership = 'HKCU:\Software\Air France Virtuel\Tracker'
$data = Join-Path $env:APPDATA 'Air France Virtuel Tracker'
if ((Test-Path $registry) -or (Test-Path $ownership) -or (Test-Path $install) -or (Test-Path $data)) { throw 'Test requires a clean isolated Windows user' }
curl.exe --fail --location --retry 3 'https://github.com/tedchalosse/tracker-test/releases/download/v1.2.2-test.29/LesAilesTricolores-Tracker-Setup-1.2.2-test.29.exe' -o $old
if ($LASTEXITCODE -ne 0) { throw 'Test.29 download failed' }
if ((Get-FileHash $old -Algorithm SHA256).Hash.ToLowerInvariant() -ne '657495e47f8de3463701264878020e46a037e26449426ad813c41b406556bb27') { throw 'Unexpected Test.29 installer' }
function InstallVersion($exe,$argsList,$expected) {
  $p = Start-Process -FilePath $exe -ArgumentList $argsList -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Install failed: $expected ($($p.ExitCode))" }
  $r = Get-ItemProperty $registry
  if ($r.DisplayVersion -ne $expected -or $r.InstallLocation -ne $install -or (Get-ItemProperty $ownership).InstallLocation -ne $install) { throw "App identity/version/path failed: $expected" }
}
InstallVersion $old @('/S', "/D=$install") '1.2.2-test.29'
$env:AFV_INSTALL_TEST_PATH = $install
$env:AFV_USERDATA_TEST_PATH = $data
node test/rollback-store-test30.cjs prepare
if ($LASTEXITCODE -ne 0) { throw 'Fixture preparation failed' }
InstallVersion $new @('/S') '1.2.2-test.30'
node test/rollback-store-test30.cjs verify
if ($LASTEXITCODE -ne 0) { throw 'Upgrade verification failed' }
Write-Host 'PASS: SHA256-verified published Test.29 -> silent Test.30 same install/registry, data intact, restored source load/save works.'


