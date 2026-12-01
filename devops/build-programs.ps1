#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Builds and packages the engine programs: Project Manager, UI Designer, Profiler and CSTables.
  Afterwards removes the packager's leftover folders if they are still there.
.PARAMETER WindowsOnly
  Package the Windows executables only.
.PARAMETER LinuxOnly
  Package the Linux AppImages only (on Windows: in WSL). Without either switch: both systems.
.EXAMPLE
  pwsh devops/build-programs.ps1 -WindowsOnly
#>
[CmdletBinding()]
param(
    [switch]$WindowsOnly,
    [switch]$LinuxOnly
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/initialize-toolchain.ps1"
Invoke-CseToolchain {
if ($WindowsOnly -and $LinuxOnly) { throw '-WindowsOnly and -LinuxOnly exclude each other.' }
$Systems = if ($WindowsOnly) { '--windows' } elseif ($LinuxOnly) { '--linux' } else { '--all' }

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Programs = Join-Path $Root 'src/CSEngine/Binaries/Programs'
$Desktop = Join-Path $Root 'src/CSEngine/Programs/Desktop'

function Remove-ProgramLeftovers {
    if (-not (Test-Path $Programs)) { return }
    $packing = Join-Path $Programs 'packing'
    if (Test-Path $packing) { Remove-Item $packing -Recurse -Force }
    $names = @('win-unpacked', 'linux-unpacked', 'builder-debug.yml', 'builder-effective-config.yaml')
    Get-ChildItem $Programs -Recurse -Force -ErrorAction SilentlyContinue |
        Where-Object { $names -contains $_.Name } |
        Sort-Object { $_.FullName.Length } -Descending |
        ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
}

$failed = 0
$pushed = $false
try {
    Push-Location $Desktop
    $pushed = $true
    pnpm package:programs $Systems
    if ($LASTEXITCODE -ne 0) { $failed = $LASTEXITCODE }
}
finally {
    if ($pushed) { Pop-Location }
    Remove-ProgramLeftovers
}
if ($failed -ne 0) { exit $failed }
}
