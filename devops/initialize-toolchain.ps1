# Shared process-local toolchain entry point. Dot-source; no global NVM or PATH changes.
$CseToolchainManifest = Join-Path $PSScriptRoot '../src/CSEngine/package.json'

function Invoke-CseToolchain {
    param([Parameter(Mandatory)][scriptblock]$Command)

    $manifest = Get-Content -LiteralPath $CseToolchainManifest -Raw | ConvertFrom-Json
    $nodeVersion = $manifest.engines.node
    $pnpmVersion = $manifest.engines.pnpm
    $oldPath = $env:PATH
    $windows = $env:OS -eq 'Windows_NT'
    $nodeName = if ($windows) { 'node.exe' } else { 'node' }
    $pnpmName = if ($windows) { 'pnpm.exe' } else { 'pnpm' }
    $separator = [IO.Path]::PathSeparator

    try {
        $nodeHomes = @()
        if ($env:CSE_NODE_HOME) {
            $nodeHomes += $env:CSE_NODE_HOME
        } else {
            if ($windows -and $env:LOCALAPPDATA) {
                $nodeHomes += Join-Path $env:LOCALAPPDATA "Author Software/nvm/installs/v$nodeVersion"
            }
            if ($env:NVM_HOME) {
                $nodeHomes += Join-Path $env:NVM_HOME "v$nodeVersion"
                $nodeHomes += Join-Path $env:NVM_HOME "installs/v$nodeVersion"
            }
            if ($env:NVM_DIR) { $nodeHomes += Join-Path $env:NVM_DIR "versions/node/v$nodeVersion/bin" }
            $nodeHomes += @(Get-Command $nodeName -All -CommandType Application -ErrorAction SilentlyContinue |
                ForEach-Object { Split-Path -Parent $_.Source })
        }

        $resolved = $false
        foreach ($nodeHome in $nodeHomes | Select-Object -Unique) {
            if (-not (Test-Path -LiteralPath (Join-Path $nodeHome $nodeName) -PathType Leaf)) { continue }
            $nodeHome = (Resolve-Path -LiteralPath $nodeHome).Path
            $pnpmHomes = @()
            if ($env:CSE_PNPM_HOME) {
                $pnpmHomes += $env:CSE_PNPM_HOME
            } else {
                $pnpmHomes += Join-Path $nodeHome 'node_modules/pnpm'
                $pnpmHomes += $nodeHome
                $pnpmHomes += @(Get-Command $pnpmName -All -CommandType Application -ErrorAction SilentlyContinue |
                    ForEach-Object { Split-Path -Parent $_.Source })
            }
            foreach ($pnpmHome in $pnpmHomes | Select-Object -Unique) {
                if (-not (Test-Path -LiteralPath (Join-Path $pnpmHome $pnpmName) -PathType Leaf)) { continue }
                $pnpmHome = (Resolve-Path -LiteralPath $pnpmHome).Path
                $env:PATH = "$pnpmHome$separator$nodeHome$separator$oldPath"
                # Check in the real nested workspace, where NVM proxies can resolve differently.
                Push-Location (Join-Path (Split-Path -Parent $CseToolchainManifest) 'Programs/Desktop')
                try {
                    $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
                    $pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
                    if ($nodeCommand.Source -ne (Join-Path $nodeHome $nodeName) -or
                        $pnpmCommand.Source -ne (Join-Path $pnpmHome $pnpmName)) { continue }
                    $actualNode = & node --version 2>$null
                    if ($LASTEXITCODE -ne 0 -or $actualNode -ne "v$nodeVersion") { continue }
                    $actualPnpm = & pnpm --version 2>$null
                    if ($LASTEXITCODE -ne 0 -or $actualPnpm -ne $pnpmVersion) { continue }
                    $resolved = $true
                    break
                } finally { Pop-Location }
            }
            if ($resolved) { break }
            $env:PATH = $oldPath
        }
        if (-not $resolved) {
            throw "CSE requires Node $nodeVersion and pnpm $pnpmVersion. Set CSE_NODE_HOME and CSE_PNPM_HOME to the directories containing the real executables; no global NVM switch is required."
        }
        & $Command
    } finally { $env:PATH = $oldPath }
}
