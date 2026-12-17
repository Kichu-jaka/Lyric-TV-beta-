param(
    [switch]$DesktopShortcut
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (!(Test-Path $Csc)) {
    throw "Microsoft .NET Framework csc.exe not found at $Csc"
}

$OutExe = Join-Path $Root "LyricTV.exe"
$Icon   = Join-Path $Root "LyricTV.ico"
$Src    = Join-Path $Root "src\LyricTVLauncher.cs"

Write-Host "Building LyricTV.exe..."
& $Csc /nologo /target:winexe /optimize+ /win32icon:"$Icon" /out:"$OutExe" /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll "$Src"
if ($LASTEXITCODE -ne 0) { throw "Compilation failed (exit $LASTEXITCODE)" }
Write-Host "Built: $OutExe"

if ($DesktopShortcut) {
    $Desktop = [Environment]::GetFolderPath("Desktop")
    $Lnk = Join-Path $Desktop "Lyric TV.lnk"
    $Wsh = New-Object -ComObject WScript.Shell
    $Sc = $Wsh.CreateShortcut($Lnk)
    $Sc.TargetPath = $OutExe
    $Sc.WorkingDirectory = $Root
    $Sc.IconLocation = "$Icon, 0"
    $Sc.Description = "Lyric TV by Ren"
    $Sc.Save()
    Write-Host "Created Desktop shortcut: $Lnk"
}