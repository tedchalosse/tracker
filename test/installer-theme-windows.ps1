$ErrorActionPreference = 'Stop'
# Disposed GitHub Actions VM. Do not start the app or contact the live backend.
$old = Join-Path $env:RUNNER_TEMP 'tracker-test2-validated.exe'
$install = Join-Path $env:RUNNER_TEMP 'lat-rollback-install'
$new = (Resolve-Path 'dist/LesAilesTricolores-Tracker-Setup-2.0.1-test.3.exe').Path
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\fr.airfrancevirtuel.tracker'
$ownership = 'HKCU:\Software\Air France Virtuel\Tracker'
$data = Join-Path $env:APPDATA 'Air France Virtuel Tracker'
if ((Test-Path $registry) -or (Test-Path $ownership) -or (Test-Path $install) -or (Test-Path $data)) { throw 'Test requires a clean isolated Windows user' }
curl.exe --fail --location --retry 3 'https://github.com/tedchalosse/tracker-test/releases/download/v2.0.1-test.2/LesAilesTricolores-Tracker-Setup-2.0.1-test.2.exe' -o $old
if ($LASTEXITCODE -ne 0) { throw 'Test.2 download failed' }
if ((Get-FileHash $old -Algorithm SHA256).Hash.ToLowerInvariant() -ne '2baa2308634fe4e0c6baa16f2628fe88368d78cecc528ce9d0048b0b005f2eb5') { throw 'Unexpected Test.2 installer' }
function Verify-Version($expected) {
  $r = Get-ItemProperty $registry
  if ($r.DisplayVersion -ne $expected -or $r.InstallLocation -ne $install -or (Get-ItemProperty $ownership).InstallLocation -ne $install) { throw "App identity/version/path failed: $expected" }
}
$p = Start-Process -FilePath $old -ArgumentList @('/S', "/D=$install") -Wait -PassThru
if ($p.ExitCode -ne 0) { throw 'Test.2 installation failed' }
Verify-Version '2.0.1-test.2'
$env:AFV_INSTALL_TEST_PATH = $install
$env:AFV_USERDATA_TEST_PATH = $data
node test/installer-theme-store.cjs prepare
if ($LASTEXITCODE -ne 0) { throw 'Fixture preparation failed' }
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class LatUI {
 public delegate bool EnumProc(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc e, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumProc e, IntPtr p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,StringBuilder l,uint flags,uint timeout,out IntPtr result);
 [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
 [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
 public static string Text(IntPtr h) { var s=new StringBuilder(2048);IntPtr result;SendMessageTimeout(h,0xD,(IntPtr)s.Capacity,s,2,250,out result);if(s.Length==0)GetWindowText(h,s,s.Capacity);return s.ToString(); }
 public static IntPtr FindInstaller() { IntPtr found=IntPtr.Zero;EnumWindows((h,p)=>{ if(IsWindowVisible(h)&&Text(h).Contains("Tracker 2.0.1-test.3")){found=h;return false;}return true;},IntPtr.Zero);return found; }
 public static IntPtr FindControl(IntPtr parent,string text) { IntPtr found=IntPtr.Zero;EnumChildWindows(parent,(h,p)=>{if(IsWindowVisible(h)&&Text(h).Contains(text)){found=h;return false;}return true;},IntPtr.Zero);return found;}
 public static string Describe(IntPtr parent){var a=new List<string>();EnumChildWindows(parent,(h,p)=>{if(IsWindowVisible(h))a.Add(Text(h));return true;},IntPtr.Zero);return String.Join(" | ",a);}
 public static void Click(IntPtr h){if(h==IntPtr.Zero||!IsWindowEnabled(h))throw new Exception("button unavailable");PostMessage(h,0xF5,IntPtr.Zero,IntPtr.Zero);}
}
'@
$output = Join-Path $PWD 'ui-validation/installer'
New-Item -ItemType Directory -Force $output | Out-Null
function Wait-Until($check,[string]$what,[int]$seconds=35) {
  $until=(Get-Date).AddSeconds($seconds)
  do { $r=& $check; if ($r) { return $r }; Start-Sleep -Milliseconds 150 } while ((Get-Date) -lt $until)
  throw "Timeout: $what"
}
function Get-Capture($hwnd,$name) {
  $rec=New-Object LatUI+RECT
  if (-not [LatUI]::GetWindowRect($hwnd,[ref]$rec)) { throw 'No installer window rectangle' }
  $w=$rec.Right-$rec.Left;$h=$rec.Bottom-$rec.Top
  if ($w -lt 400 -or $h -lt 250) { throw "Invalid dialog size: $w x $h" }
  $bmp=[System.Drawing.Bitmap]::new($w,$h)
  $g=[System.Drawing.Graphics]::FromImage($bmp);$dc=$g.GetHdc()
  try { $ok=[LatUI]::PrintWindow($hwnd,$dc,2) } finally { $g.ReleaseHdc($dc);$g.Dispose() }
  if (-not $ok) { $bmp.Dispose(); throw 'PrintWindow failed' }
  $bmp.Save((Join-Path $output "$name.png"),[System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Host "Captured $name ($w x $h)"
}
$p = Start-Process -FilePath $new -PassThru
$hwnd=Wait-Until { $h=[LatUI]::FindInstaller(); if($h -ne [IntPtr]::Zero){$h} } 'installer window'
$area=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$themed=$area.Width -ge 780 -and $area.Height -ge 550
if ($themed) {
 Wait-Until { [LatUI]::FindControl($hwnd,'Bienvenue à bord.') -ne [IntPtr]::Zero } 'themed welcome' | Out-Null
 $rect=New-Object LatUI+RECT
 [LatUI]::GetWindowRect($hwnd,[ref]$rect) | Out-Null
 if(($rect.Right-$rect.Left) -lt 750){throw 'Themed window did not expand'}
}
Get-Capture $hwnd '01-accueil'
[LatUI]::Click([LatUI]::GetDlgItem($hwnd,1))
if($themed){ Wait-Until { [LatUI]::FindControl($hwnd,"Prépare l’installation.") -ne [IntPtr]::Zero } 'license options' | Out-Null }
Start-Sleep -Milliseconds 500
Get-Capture $hwnd '02-conditions'
[LatUI]::Click([LatUI]::GetDlgItem($hwnd,1))
if($themed){ Wait-Until { [LatUI]::FindControl($hwnd,'Choisis ton dossier.') -ne [IntPtr]::Zero } 'directory' | Out-Null }
Start-Sleep -Milliseconds 500
Get-Capture $hwnd '03-dossier'
if (-not [LatUI]::Describe($hwnd).Contains($install)) { throw 'Existing directory was not selected' }
[LatUI]::Click([LatUI]::GetDlgItem($hwnd,1))
if($themed){
 Wait-Until { [LatUI]::FindControl($hwnd,'Préparation au départ.') -ne [IntPtr]::Zero } 'installation progress' | Out-Null
 try { Get-Capture $hwnd '04-installation' } catch { Write-Host "Progress captured too late: $_" }
}
$run=Wait-Until { $h=[LatUI]::FindControl($hwnd,'Lancer le tracker maintenant'); if($h -ne [IntPtr]::Zero){$h} } 'finish page' 120
if($themed){ Wait-Until { [LatUI]::FindControl($hwnd,'Prêt pour le décollage.') -ne [IntPtr]::Zero } 'themed finish' | Out-Null }
# Uncheck only the actual checkbox, then complete without running Tracker.
if([LatUI]::SendMessage($run,0xF0,[IntPtr]::Zero,[IntPtr]::Zero) -ne [IntPtr]::Zero){ [LatUI]::Click($run); Start-Sleep -Milliseconds 100 }
Get-Capture $hwnd '05-termine'
[LatUI]::Click([LatUI]::GetDlgItem($hwnd,1))
if(-not $p.WaitForExit(30000)){throw 'Installer did not exit'}
if($p.ExitCode -ne 0){throw "GUI update exit $($p.ExitCode)"}
Verify-Version '2.0.1-test.3'
node test/installer-theme-store.cjs verify
if($LASTEXITCODE -ne 0){throw 'GUI upgrade verification failed'}
# Exercise existing unattended path too. This must not open the application.
$before=@{}
Get-ChildItem -LiteralPath $data -Recurse -File | ForEach-Object { $before[$_.FullName]=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
$p=Start-Process -FilePath $new -ArgumentList '/S' -Wait -PassThru
if($p.ExitCode -ne 0){throw 'Silent reinstall failed'}
Verify-Version '2.0.1-test.3'
foreach($file in $before.Keys){ if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $before[$file]){throw 'Silent reinstall changed user data'} }
Write-Host 'PASS: actual Windows GUI install, existing path and registry, user fixture bytes, silent reinstall. No real app launched.'
