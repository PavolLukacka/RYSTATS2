# Builds "SocialStrats.exe". It needs the .NET 10 SDK; the finished exe needs the ASP.NET Core 10 Runtime.
# Usage: powershell -ExecutionPolicy Bypass -File desktop\build.ps1 [-Out folder]   (default: your desktop)
param([string]$Out = [Environment]::GetFolderPath('Desktop'))
$ErrorActionPreference = 'Stop'
$work = Join-Path $PSScriptRoot 'bin'
$app = Join-Path $work 'app'
$zip = Join-Path $work 'app.zip'
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
dotnet publish (Join-Path (Split-Path $PSScriptRoot) 'SocialStrats\SocialStrats\SocialStrats.csproj') -c Release -r win-x64 --self-contained false -o $app -v q --nologo
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Compress-Archive -Path "$app\*" -DestinationPath $zip
$exe = Join-Path $Out 'SocialStrats.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /optimize "/out:$exe" "/win32icon:$PSScriptRoot\icon.ico" /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/resource:$zip,app.zip" "$PSScriptRoot\Launcher.cs"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Get-Item -LiteralPath $exe | Select-Object Name, Length
