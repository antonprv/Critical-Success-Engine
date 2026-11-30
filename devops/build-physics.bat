@echo off
setlocal
rem Build the engine-owned Physics runtimes once, as part of the engine build:
rem Debug + Release, SIMD + no-SIMD WebAssembly, and Windows NativeAOT.
rem Project Run / Editor Play only serve these outputs; they never publish Physics.

for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "ENGINE=%ROOT%\src\CSEngine"
set "BRIDGE=%ENGINE%\Modules\Physics\Bridge\Bridge.csproj"
set "NATIVE=%ENGINE%\Modules\Physics\Native\Native.csproj"
set "LOG=%~dp0publish.log"

where dotnet >nul 2>nul
if errorlevel 1 (
  echo ERROR: The .NET 10 SDK is required to build the Physics runtimes.
  exit /b 1
)
if not exist "%BRIDGE%" (
  echo ERROR: Physics Bridge project not found: %BRIDGE%
  exit /b 1
)
if not exist "%NATIVE%" (
  echo ERROR: Native Physics project not found: %NATIVE%
  exit /b 1
)

if /I "%~1"=="/native-only" goto :native_only

>"%LOG%" echo Physics runtime build started.
call :publish Debug 0 || exit /b 1
call :publish Debug 1 || exit /b 1
call :publish Release 0 || exit /b 1
call :publish Release 1 || exit /b 1

if /I "%~1"=="/wasm-only" goto :finish

:native_only
call :init_msvc || exit /b 1
echo Physics NativeAOT: Release win-x64
dotnet publish "%NATIVE%" -c Release -r win-x64 -p:StripSymbols=false -nologo -v:normal >> "%LOG%" 2>&1
if errorlevel 1 (
  type "%LOG%" | more
  echo ERROR: Windows NativeAOT Physics publish failed. See %LOG%.
  exit /b 1
)

:finish
echo Physics runtimes published. Log: %LOG%
exit /b 0

:init_msvc
where cl.exe >nul 2>nul
if not errorlevel 1 exit /b 0

set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" (
  echo ERROR: MSVC C++ build tools are required for Windows NativeAOT.
  echo Install the Visual Studio C++ desktop workload or run from a VS Developer Prompt.
  exit /b 1
)
set "VSROOT_FILE=%TEMP%\cse-vs-path-%RANDOM%.txt"
"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath > "%VSROOT_FILE%"
set /p "VSROOT="<"%VSROOT_FILE%"
del "%VSROOT_FILE%" >nul 2>nul
if not defined VSROOT (
  echo ERROR: Visual Studio C++ build tools were not found.
  echo Install the Visual Studio C++ desktop workload.
  exit /b 1
)
set "VSDEV=%VSROOT%\Common7\Tools\VsDevCmd.bat"
if not exist "%VSDEV%" (
  echo ERROR: VsDevCmd.bat was not found: %VSDEV%
  exit /b 1
)
call "%VSDEV%" -arch=x64 -host_arch=x64 >nul
if errorlevel 1 (
  echo ERROR: Failed to initialize the MSVC x64 build environment.
  exit /b 1
)
where cl.exe >nul 2>nul
if errorlevel 1 (
  echo ERROR: MSVC compiler cl.exe is still unavailable after VsDevCmd.
  exit /b 1
)
where link.exe >nul 2>nul
if errorlevel 1 (
  echo ERROR: MSVC linker link.exe is still unavailable after VsDevCmd.
  exit /b 1
)
exit /b 0

:publish
set "CONFIGURATION=%~1"
set "NO_SIMD=%~2"
if "%NO_SIMD%"=="1" (
  echo Physics WASM: %CONFIGURATION% no-SIMD
  dotnet publish "%BRIDGE%" -c "%CONFIGURATION%" -p:TrimmerSingleWarn=false -p:CseNoSimd=true -nologo -v:normal >> "%LOG%" 2>&1
) else (
  echo Physics WASM: %CONFIGURATION% SIMD
  dotnet publish "%BRIDGE%" -c "%CONFIGURATION%" -p:TrimmerSingleWarn=false -nologo -v:normal >> "%LOG%" 2>&1
)
if errorlevel 1 (
  type "%LOG%" | more
  echo ERROR: Physics WASM publish failed. See %LOG%.
  exit /b 1
)

set "RUNTIME_ROOT=%ENGINE%\Binaries\Physics"
if "%NO_SIMD%"=="1" set "RUNTIME_ROOT=%ENGINE%\Binaries\PhysicsNoSimd"
set "RUNTIME=%RUNTIME_ROOT%\%CONFIGURATION%\net10.0\browser-wasm\AppBundle\_framework"
for %%F in (dotnet.js dotnet.boot.js dotnet.native.js dotnet.runtime.js dotnet.native.wasm.gz PhysicsBridge.wasm.gz Physics.Integration.wasm.gz CSPhysics.wasm.gz CSPhysics.Utilities.wasm.gz FastMath.wasm.gz) do (
  if not exist "%RUNTIME%\%%F" (
    echo ERROR: Missing Physics runtime artifact: %RUNTIME%\%%F
    exit /b 1
  )
)
if /I "%CONFIGURATION%"=="Release" if not exist "%RUNTIME%\aot-instances.wasm.gz" (
  echo ERROR: Missing Release AOT artifact: %RUNTIME%\aot-instances.wasm.gz
  exit /b 1
)
exit /b 0
