$ErrorActionPreference = 'Stop'
# Disposed Windows Actions VM. Do not launch either real tracker against any service.
$old = Join-Path $env:RUNNER_TEMP 'tracker-test37-validated.exe'
$install = Join-Path $env:RUNNER_TEMP 'lat-rollback-install'
$new = (Resolve-Path 'dist/LesAilesTricolores-Tracker-Setup-1.2.2-test.38.exe').Path
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\fr.airfrancevirtuel.tracker'
$ownership = 'HKCU:\Software\Air France Virtuel\Tracker'
$data = Join-Path $env:APPDATA 'Air France Virtuel Tracker'
if ((Test-Path $registry) -or (Test-Path $ownership) -or (Test-Path $install) -or (Test-Path $data)) { throw 'Test requires a clean isolated Windows user' }
curl.exe --fail --location --retry 3 'https://github.com/tedchalosse/tracker-test/releases/download/v1.2.2-test.37/LesAilesTricolores-Tracker-Setup-1.2.2-test.37.exe' -o $old
if ($LASTEXITCODE -ne 0) { throw 'Test.37 download failed' }
if ((Get-FileHash $old -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'e03d28300cf6dc4fe20b95f013d58b0b7b33e5ff2868ea0c167229ae51cdd39b') { throw 'Unexpected Test.37 installer' }
function InstallVersion($exe,$argsList,$expected) {
  $p = Start-Process -FilePath $exe -ArgumentList $argsList -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Install failed: $expected ($($p.ExitCode))" }
  $r = Get-ItemProperty $registry
  if ($r.DisplayVersion -ne $expected -or $r.InstallLocation -ne $install -or (Get-ItemProperty $ownership).InstallLocation -ne $install) { throw "App identity/version/path failed: $expected" }
}
InstallVersion $old @('/S', "/D=$install") '1.2.2-test.37'
$env:AFV_INSTALL_TEST_PATH = $install
$env:AFV_USERDATA_TEST_PATH = $data
node test/rollback-store-test38.cjs prepare
if ($LASTEXITCODE -ne 0) { throw 'Fixture preparation failed' }
InstallVersion $new @('/S') '1.2.2-test.38'
node test/rollback-store-test38.cjs verify
if ($LASTEXITCODE -ne 0) { throw 'Upgrade verification failed' }
Write-Host 'PASS: SHA256-verified published Test.37 -> silent Test.38 same install/registry, data intact, restored source load/save works.'


