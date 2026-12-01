# Integration test: real executable resolution in a nested workspace and child shell.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/initialize-toolchain.ps1"
$before = $env:PATH
$root = (Resolve-Path "$PSScriptRoot/..").Path
Push-Location "$root/src/CSEngine/Programs/Desktop"
try {
    Invoke-CseToolchain {
        $nodeVersion = & node --version
        if ($nodeVersion -ne 'v24.21.0') { throw "ASSERT: expected Node v24.21.0, got $nodeVersion" }
        $pnpmVersion = & pnpm --version
        if ($LASTEXITCODE -ne 0 -or $pnpmVersion -ne '12.4.1') { throw "ASSERT: expected pnpm 12.4.1, got $pnpmVersion" }
        if ($env:OS -eq 'Windows_NT') {
            $childVersions = @(& cmd.exe /d /c 'node --version && pnpm --version')
            if ($LASTEXITCODE -ne 0 -or ($childVersions -join ',') -ne 'v24.21.0,12.4.1') {
                throw "ASSERT: unexpected child versions: $childVersions"
            }
        }
        Write-Host 'PASS: nested workspace and child runtime'
    }
    if ($env:PATH -cne $before) { throw 'ASSERT: PATH leaked on success' }
    try { Invoke-CseToolchain { throw 'intentional failure' }; throw 'ASSERT: command did not throw' }
    catch { if ($_.Exception.Message -ne 'intentional failure') { throw } }
    if ($env:PATH -cne $before) { throw 'ASSERT: PATH leaked on failure' }
    Write-Host 'PASS: PATH restoration on success and failure'
} finally { Pop-Location }

$oldNodeHome = $env:CSE_NODE_HOME
try {
    $env:CSE_NODE_HOME = Join-Path $root 'devops/nonexistent-node-home'
    try {
        Invoke-CseToolchain { throw 'ASSERT: invalid explicit Node home accepted' }
        throw 'ASSERT: toolchain accepted an invalid Node home'
    } catch {
        if ($_.Exception.Message -notlike 'CSE requires Node*') { throw }
    }
    if ($env:PATH -cne $before) { throw 'ASSERT: PATH leaked on resolution failure' }
    Write-Host 'PASS: invalid explicit home rejected'
} finally { $env:CSE_NODE_HOME = $oldNodeHome }
