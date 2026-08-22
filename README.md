# Critical Success Engine

**A love letter to CryEngine, built for a new generation of desktop games.**

Critical Success Engine (CSE) is a performance-oriented, desktop-first game engine with a browser target. Its API draws inspiration from Unreal Engine, CryEngine, Godot and Unity, combining familiar component-based workflows with a modern, modular architecture and dedicated game logic, rendering and physics workers.

## What makes CSE different

- **Two first-class gameplay languages.** C# and TypeScript share a component lifecycle, naming conventions, dependency injection and reactive communication. Define a contract once and implement it in either language; generated bindings let the runtimes call each other synchronously through shared memory, with a dedicated fast path for numeric calls.
- **Engine-native dependency injection and reactivity.** Services are injected before gameplay callbacks, so the hot path uses direct service references rather than repeated container lookups. The TypeScript container uses integer-indexed bindings without reflection; the C# container caches injection metadata. R3-inspired observables and reactive properties extend into typed data streams, letting gameplay, UI and both scripting runtimes exchange changes without tight coupling.
- **Modern UI.** Build game interfaces with Vue 3 and Quasar, reusable Vue components and a visual UI Designer.
- **CSPhysics.** A deeply adapted Bepu Physics fork, with Box3D-inspired continuous collision detection, sensors and character movement, and Jolt as a design inspiration. It integrates engine-specific math and collision features, supports SIMD and scalar WebAssembly runtimes, and provides a native AOT library for desktop games.
- **CSRender.** An engine-owned rendering layer built on a substantially modified three.js, with WebGPU and WebGL backends, Forward/Forward+ lighting, PBR materials, LODs, instancing, mesh batching, shared GPU resource tables and selective buffer uploads. It includes asynchronous compressed mesh and texture loading (glTF, Draco, meshopt and KTX2), pipeline-state reuse and asynchronous shader/pipeline warmup.
- **World Partition.** A built-in spatial cell residency system that loads and unloads world instances according to moving sources, priorities and a shared cell budget.
- **First-class signed distance fields (SDF).** A dedicated volumetric system for procedural geometry, interactive fractals, dynamic additive/subtractive edits and surface splats. SDF rendering, mesh extraction and collision integration make these fields part of the game world, not just a visual effect.

CSE includes a desktop project manager, editor tools, a profiler and game templates. See [LICENSE.md](LICENSE.md) and [THIRD_PARTY.md](THIRD_PARTY.md) for licensing and third-party credits.

## Getting started on Windows (x64)

### 1. Install the system tools

Open PowerShell and run the following commands. Windows Package Manager (`winget`) is available through the Windows App Installer. Install the C++ workload even if you do not plan to write C++ yourself: NativeAOT needs the MSVC linker and Windows SDK.

```powershell
winget install --exact --id Git.Git
winget install --exact --id Microsoft.PowerShell
winget install --exact --id Microsoft.DotNet.SDK.10
winget install --exact --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

If using the Visual Studio Installer instead, choose **Desktop development with C++** (MSVC x64/x86 and a Windows SDK). Restart Windows if an installer requests it, then open a new PowerShell 7 (`pwsh`) terminal.

```powershell
git --version
git lfs version
git lfs install
dotnet --version
dotnet workload install wasm-tools
```

Git for Windows normally includes Git LFS. If `git lfs version` fails, install [Git LFS](https://git-lfs.com/) and run `git lfs install` again. The .NET SDK must be from the 10.0 release line.

### 2. Install the pinned Node.js and pnpm versions

CSE expects **Node.js 24.21.0** and **pnpm 12.4.1**. The versions are pinned in `src/CSEngine/package.json`.

Download and run the official Node.js installer:

```powershell
$nodeMsi = Join-Path $env:TEMP 'node-v24.21.0-x64.msi'
Invoke-WebRequest 'https://nodejs.org/dist/v24.21.0/node-v24.21.0-x64.msi' -OutFile $nodeMsi
Start-Process msiexec.exe -ArgumentList @('/i', ('"' + $nodeMsi + '"')) -Wait
```

Open a new PowerShell 7 terminal after the installer finishes. Install the standalone pnpm distribution, keeping its entire extracted directory (including `dist/`):

```powershell
$pnpmHome = Join-Path $env:LOCALAPPDATA 'CSE/pnpm-12.4.1'
$pnpmZip = Join-Path $env:TEMP 'pnpm-win32-x64-12.4.1.zip'
Invoke-WebRequest 'https://github.com/pnpm/pnpm/releases/download/v12.4.1/pnpm-win32-x64.zip' -OutFile $pnpmZip
Expand-Archive -LiteralPath $pnpmZip -DestinationPath $pnpmHome -Force
$env:CSE_NODE_HOME = Split-Path -Parent (Get-Command node.exe).Source
$env:CSE_PNPM_HOME = $pnpmHome
$env:PATH = "$env:CSE_PNPM_HOME;$env:CSE_NODE_HOME;$env:PATH"
node --version  # v24.21.0
pnpm --version  # 12.4.1
```

The build scripts use `CSE_NODE_HOME` and `CSE_PNPM_HOME` to find the directories containing the real `node.exe` and `pnpm.exe`. You can point them at an existing installation or version manager's version-specific directories instead. To reuse these settings in future terminals, save them as user environment variables:

```powershell
[Environment]::SetEnvironmentVariable('CSE_NODE_HOME', $env:CSE_NODE_HOME, 'User')
[Environment]::SetEnvironmentVariable('CSE_PNPM_HOME', $env:CSE_PNPM_HOME, 'User')
```

No global Node version switch is required by CSE.

### 3. Clone and build

```powershell
git -c core.longpaths=true clone --branch master https://github.com/antonprv/Critical-Success-Engine.git
cd Critical-Success-Engine
git config core.longpaths true
git lfs pull
pwsh -File devops\build-all.ps1 -WindowsOnly
```

The script installs the pnpm workspace dependencies, builds the prebuilt physics runtimes, packages the desktop programs and builds the tools. Add `-Web` to include the web game build. Run `pwsh -File devops\start-desktop.ps1` to launch the development Project Manager.

### 4. Optional: Linux packages

To build Linux AppImages from Windows, install WSL and Ubuntu from an elevated terminal:

```powershell
wsl --install -d Ubuntu
```

After restarting if necessary, open Ubuntu, finish its initial account setup and install the Linux build tools and the pinned Node version:

```bash
sudo apt update
sudo apt install -y curl ca-certificates xz-utils squashfs-tools clang zlib1g-dev libkrb5-dev libssl-dev
mkdir -p "$HOME/.local/node/v24.21.0"
curl -fsSL https://nodejs.org/dist/v24.21.0/node-v24.21.0-linux-x64.tar.xz | tar -xJ --strip-components=1 -C "$HOME/.local/node/v24.21.0"
"$HOME/.local/node/v24.21.0/bin/node" --version
```

Use Ubuntu as the default WSL distribution (`wsl --set-default Ubuntu`). From the repository root in Windows PowerShell, run:

```powershell
pwsh -File devops\build-all.ps1             # Windows and Linux
pwsh -File devops\build-all.ps1 -LinuxOnly  # Linux only
```

## Build outputs

Final artifacts are written under `src/CSEngine/Binaries/`:

| Directory | Contents |
| --- | --- |
| `Programs/` | Desktop executables (.exe) and Linux AppImages |
| `Physics/` | Debug and Release SIMD WebAssembly physics runtimes |
| `PhysicsNoSimd/` | Debug and Release scalar WebAssembly physics runtimes |
| `PhysicsNative/` | Platform-specific NativeAOT physics libraries |
| `Tools/` | Built tools and extension packages (.vsix) |
| `Core/` | Web game build (when using `-Web`) |

Physics XML API documentation is generated at `docs/Physics/Physics.xml`.
