#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Runs a project in the browser in dev mode: the engine's Vite dev server, as Run - dev does in the Project Manager.
.PARAMETER Project
  The path to the project's .cseproject.
.EXAMPLE
  pwsh devops/run-project.ps1 D:\Games\Starfall\Starfall.cseproject
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Project
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/initialize-toolchain.ps1"
Invoke-CseToolchain {

if ([IO.Path]::GetExtension($Project) -ne '.cseproject') {
    Write-Host "Not a .cseproject: $Project" -ForegroundColor Red
    exit 2
}
if (-not (Test-Path -LiteralPath $Project -PathType Leaf)) {
    Write-Host "No such file: $Project" -ForegroundColor Red
    exit 1
}
$File = (Resolve-Path -LiteralPath $Project).Path
if ((Get-Content -LiteralPath $File -Raw) -match '"Kind"\s*:\s*"Program"') {
    Write-Host "$File is a program (desktop only): it does not run in a browser." -ForegroundColor Red
    exit 1
}

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Core = Join-Path $Root 'src/CSEngine/Core'
if (-not (Test-Path (Join-Path $Core 'node_modules'))) {
    Write-Host 'Dependencies are not installed. Run: pwsh devops/build-all.ps1 -SkipPhysics' -ForegroundColor Red
    exit 1
}

$env:CSE_PROJECT = $File
Push-Location $Core
try {
    pnpm exec vite --host 127.0.0.1 --open
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally { Pop-Location }
}
