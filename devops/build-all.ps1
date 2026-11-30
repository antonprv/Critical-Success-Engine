#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Builds everything step by step: dependencies, prebuilt Physics runtimes (Debug/Release SIMD and no-SIMD WASM,
  plus host NativeAOT), the programs (devops/build-programs.ps1), and the tools (src/CSEngine/Tools/*).
.PARAMETER SkipInstall
  Do not run `pnpm install`.
.PARAMETER SkipPhysics
  Do not rebuild Physics runtimes. Physics projects can still run if their required prebuilt runtimes already exist.
.PARAMETER SkipPrograms
  Do not build or package the programs (Project Manager, UI Designer, Profiler, CSTables).
.PARAMETER SkipVsix
  Do not build or package the VSCodium extension (.vsix).
.PARAMETER WindowsOnly
  Package the programs (.exe) for Windows only.
.PARAMETER LinuxOnly
  Package the programs (.AppImage) for Linux only (on Windows: in WSL). Without both switches: for Windows and Linux.
.PARAMETER Web
  Also build the web game (Core) into src/CSEngine/Binaries/Core.
.EXAMPLE
  pwsh devops/build-all.ps1 -SkipPhysics
#>
[CmdletBinding()]
param(
    [switch]$SkipInstall,
    [switch]$SkipPhysics,
    [switch]$SkipPrograms,
    [switch]$SkipVsix,
    [switch]$WindowsOnly,
    [switch]$LinuxOnly,
    [switch]$Web
)

$ErrorActionPreference = 'Stop'
if ($WindowsOnly -and $LinuxOnly) { throw '-WindowsOnly and -LinuxOnly exclude each other.' }
$Systems = if ($WindowsOnly) { '--windows' } elseif ($LinuxOnly) { '--linux' } else { '--all' }

$Root   = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Engine = Join-Path $Root 'src/CSEngine'
$script:StepNumber = 0
$script:Warnings = @()

function Step([string]$Title) {
    $script:StepNumber++
    Write-Host "`n[$script:StepNumber] $Title" -ForegroundColor Cyan
}

function Warn([string]$Message) {
    Write-Host "WARNING: $Message" -ForegroundColor Yellow
    $script:Warnings += $Message
}

# Runs a command in a folder and fails on a non-zero exit code (native commands do not throw on their own).
function Invoke-In([string]$Directory, [scriptblock]$Command) {
    Push-Location $Directory
    try {
        & $Command
        if ($LASTEXITCODE -ne 0) { throw "Command failed with exit code $LASTEXITCODE in $Directory" }
    }
    finally { Pop-Location }
}

# --- 0. Prerequisites ---
Step 'Checking prerequisites'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is not installed (need 22.12+).' }
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { throw 'pnpm is not installed (need 10+).' }
$nodeVersion = [version]((node -v).Trim().TrimStart('v'))
if ($nodeVersion -lt [version]'22.12') { throw "Node $nodeVersion found, need 22.12 or newer." }
Write-Host "node $nodeVersion, pnpm $(pnpm -v)"

# --- 1. Dependencies ---
if ($SkipInstall) {
    Step 'Dependencies: skipped (-SkipInstall)'
}
else {
    Step 'Installing dependencies (pnpm workspace)'
    Invoke-In $Engine { pnpm install }
}

# --- 2. Physics ---
if ($SkipPhysics) {
    Step 'Physics runtimes: skipped (-SkipPhysics)'
}
else {
    Step 'Building prebuilt Physics runtimes (Debug/Release SIMD + no-SIMD WASM, NativeAOT)'
    $physicsBuild = Join-Path $PSScriptRoot 'build-physics.bat'
    if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
        throw 'The .NET 10 SDK is required to build the Physics runtimes.'
    }

    # Linux-only packaging does not need the Windows NativeAOT library. The
    # WASM variants are still built because both desktop and browser games use them.
    $physicsArgs = if ($LinuxOnly) { @('/wasm-only') } else { @() }
    & $physicsBuild @physicsArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Physics WASM/NativeAOT build failed. See $PSScriptRoot/publish.log."
    }

    # NativeAOT is platform-specific. When Linux packages are requested, build
    # the linux-x64 library in WSL; it is copied into the same engine Binaries tree.
    if (-not $WindowsOnly) {
        # This helper must run in Git Bash on Windows; it launches WSL itself.
        # Do not resolve bash.exe to the WSL launcher, which would nest WSL and
        # double-convert /mnt/c paths.
        $git = Get-Command git.exe -ErrorAction SilentlyContinue
        $gitBash = $null
        if ($git) {
            $gitRoot = Split-Path (Split-Path $git.Source -Parent) -Parent
            $candidate = Join-Path $gitRoot 'bin\bash.exe'
            if (Test-Path $candidate) { $gitBash = $candidate }
        }
        if (-not $gitBash) {
            $gitBashCommand = Get-Command bash.exe -All -ErrorAction SilentlyContinue |
                Where-Object { $_.Source -match '\\Git\\bin\\bash\.exe$' } |
                Select-Object -First 1
            if ($gitBashCommand) { $gitBash = $gitBashCommand.Source }
        }
        if (-not $gitBash) {
            throw 'Git for Windows (Git Bash) is required to build the Linux NativeAOT Physics runtime via WSL.'
        }
        & $gitBash (Join-Path $PSScriptRoot 'publish-physics-native-linux.sh')
        if ($LASTEXITCODE -ne 0) {
            throw 'Linux NativeAOT Physics build failed.'
        }
    }
}

# --- 3. Programs (Project Manager, UI Designer, Profiler, CSTables) ---
if ($SkipPrograms) {
    Step 'Programs: skipped (-SkipPrograms)'
}
else {
    Step "Building and packaging the programs ($Systems)"
    $programArgs = @()
    if ($WindowsOnly) { $programArgs = @('-WindowsOnly') } elseif ($LinuxOnly) { $programArgs = @('-LinuxOnly') }
    & (Join-Path $PSScriptRoot 'build-programs.ps1') @programArgs
    if ($LASTEXITCODE -ne 0) { throw "Program build failed with exit code $LASTEXITCODE" }
}

# --- 6. Tools (plugins) ---
# Every folder of Tools with a package.json: one that packs itself (a "package" script) is built and packed into a
# .vsix, one with only a "build" script is built. Output goes to src/CSEngine/Binaries/Tools/<name>.
Step 'Building tools (Tools/*)'
foreach ($tool in Get-ChildItem (Join-Path $Engine 'Tools') -Directory) {
    $manifest = Join-Path $tool.FullName 'package.json'
    if (-not (Test-Path $manifest)) { continue }
    $scripts = (Get-Content $manifest -Raw | ConvertFrom-Json).scripts
    $out = Join-Path $Engine "Binaries/Tools/$($tool.Name)"
    if ($scripts.PSObject.Properties.Name -contains 'package') {
        if ($SkipVsix) {
            Write-Host "$($tool.Name): skipped (-SkipVsix)"
            continue
        }
        Write-Host "$($tool.Name): build and package"
        try {
            Invoke-In $tool.FullName { pnpm run package }
        }
        catch {
            # The build comes first and leaves the unpacked extension; only the packing (it fetches @vscode/vsce with npm) can fail alone.
            if (-not (Test-Path (Join-Path $out 'package.json'))) { throw }
            Warn "$($tool.Name): built, but the .vsix was not packed (it needs the network for @vscode/vsce)."
        }
        Get-ChildItem $out -Filter *.vsix -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "$($tool.Name): $($_.FullName)" }
    }
    elseif ($scripts.PSObject.Properties.Name -contains 'build') {
        Write-Host "$($tool.Name): build"
        Invoke-In $tool.FullName { pnpm build }
    }
}

# --- 7. Optional: web game ---
if ($Web) {
    Step 'Building the web game (Core)'
    Invoke-In (Join-Path $Engine 'Core') { pnpm build }
}

Write-Host "`nDone. Start the Project Manager with: pwsh devops/start-desktop.ps1" -ForegroundColor Green
if ($script:Warnings.Count -gt 0) {
    Write-Host 'Warnings:' -ForegroundColor Yellow
    $script:Warnings | ForEach-Object { Write-Host "  - $_" }
}
