#!/usr/bin/env bash
# The whole local check: what .github/workflows/ci.yml runs, on this machine (Windows Git Bash or Linux). We don't
# push, so this is the check every change passes.
#
#   bash devops/check-all.sh            C# (style and tests), every TypeScript package (types, lint, tests), the builds
#   bash devops/check-all.sh --e2e      the same, then the end-to-end tests in a real browser
#   bash devops/check-all.sh --quick    types, lint and tests only (no C# style, no builds)
#   bash devops/check-all.sh --package  the same as with no option, then the packaged executables run as a player
#                                       would: this system's (.exe on Windows, AppImage on Linux), and on Windows with
#                                       WSL the Linux ones too (devops/smoke-linux.sh: the committed branch)
#   bash devops/check-all.sh --reverse  the same, then Dev, Test and Prod builds of the samples, checked with REA's
#                                       reverse engineering tools (Tools/ReverseCheck: Test and Prod give nothing back,
#                                       Dev does - the check still sees); a big heap and some minutes
#
# Each step's output goes to a log in $CSE_CHECK_LOGS (by default a fresh folder in the system's temp); the summary
# lists every step with its result and time. The exit code is 1 when any step failed.
set -u

root="$(cd "$(dirname "$0")/.." && pwd)"
engine="$root/src/CSEngine"
. "$root/devops/initialize-toolchain.sh"
CseInitializeToolchain "$engine/package.json" || exit 1
logs="${CSE_CHECK_LOGS:-$(mktemp -d "${TMPDIR:-/tmp}/cse-check-XXXXXX")}"
mkdir -p "$logs"
e2e=0
quick=0
packaged=0
reverse=0
for arg in "$@"; do
	case "$arg" in
		--e2e) e2e=1 ;;
		--quick) quick=1 ;;
		--package) packaged=1 ;;
		--reverse) reverse=1 ;;
		*) echo "Unknown option: $arg"; exit 2 ;;
	esac
done

failed=0
summary="$logs/summary.txt"
: > "$summary"

# step <name> <folder> <command...>: runs the command in the folder, its output to <name>.log
step() {
	local name="$1" folder="$2"
	shift 2
	local log="$logs/${name//[\/ :]/_}.log" start=$SECONDS status
	( cd "$folder" && "$@" ) > "$log" 2>&1
	status=$?
	local line
	if [ $status -eq 0 ]; then line="ok    "; else line="FAILED"; failed=1; fi
	line="$line $(( SECONDS - start ))s  $name"
	echo "$line" | tee -a "$summary"
}

# C#: the style (the TypeScript one, src/CSEngine/.editorconfig) and the tests, as in CI
modules="$engine/Modules"
if [ $quick -eq 0 ]; then
	for project in Common/Math/FastMath.csproj Common/DI/DotNet/DI.csproj Common/DI/DotNet.Tests/DI.Tests.csproj \
		Physics/CSPhysics.Utilities/CSPhysics.Utilities.csproj Physics/CSPhysics/CSPhysics.csproj \
		Physics/Integration/Integration.csproj Physics/Bridge/Bridge.csproj Physics/Native/Native.csproj \
		Physics/Tests/Physics.Tests.csproj \
		Common/DataStream/DotNet/DataStream.csproj Common/DataStream/DotNet.Tests/DataStream.Tests.csproj \
		Scripting/CSharp/CSEngine.Scripting.csproj Scripting/CSharp.Tests/CSEngine.Scripting.Tests.csproj \
		Scripting/Tests/TestGame/TestGame.csproj; do
		step "C# style $project" "$modules" bash -c "dotnet format whitespace '$project' --verify-no-changes && dotnet format style '$project' --verify-no-changes --severity warn"
	done
	for template in "$root"/src/Templates/*/TemplateProject.csproj; do
		step "C# style template $(basename "$(dirname "$template")")" "$modules" bash -c "dotnet format whitespace '$template' --verify-no-changes && dotnet format style '$template' --verify-no-changes --severity warn"
	done
fi
step "C# physics tests" "$modules" dotnet test Physics/Tests/Physics.Tests.csproj -c Release
step "C# physics tests without SIMD" "$modules" dotnet test Physics/Tests/Physics.Tests.csproj -c Release -p:CseNoSimd=true
step "C# DI tests" "$modules" dotnet test Common/DI/DotNet.Tests/DI.Tests.csproj -c Release
step "C# DataStream tests" "$modules" dotnet test Common/DataStream/DotNet.Tests/DataStream.Tests.csproj -c Release
step "C# scripting tests" "$modules" dotnet test Scripting/CSharp.Tests/CSEngine.Scripting.Tests.csproj -c Release
step "C# test game" "$modules" dotnet build Scripting/Tests/TestGame/TestGame.csproj

# TypeScript: every package of the workspace that CI checks
packages="Core Modules/Engine/Program Programs/TableEditor Programs/Profiler Tools/ReverseCheck Modules/Common/FastMath Modules/Common/Task Modules/Common/DI
	Modules/Common/DataStream Modules/Scripting Modules/Engine/UI Modules/Engine/SDF Modules/Engine/CSRender Modules/Common/DesktopShell
	Modules/Common/CSTables Modules/Editor/Solution Modules/Editor/UIDesigner Modules/Editor/ProjectBrowser Programs/Desktop"
for package in $packages; do
	step "$package: types" "$engine/$package" pnpm typecheck
	step "$package: lint" "$engine/$package" pnpm lint
	step "$package: tests" "$engine/$package" pnpm test
done

# the builds: the engine, every game template on its own, the modules with pages
if [ $quick -eq 0 ]; then
	step "Core: build" "$engine/Core" pnpm build
	step "engine modules: only what a project has is in its build" "$engine/Core" pnpm check:modules
	for template in "$root"/src/Templates/*/; do
		if [ -f "$template/Template.json" ] && ! grep -q '"Kind": "Program"' "$template/Template.json"; then
			step "template $(basename "$template"): build" "$engine/Core" env CSE_PROJECT="$template" pnpm build
		fi
	done
	step "Core: build again (the default project)" "$engine/Core" pnpm build
	for package in Modules/Engine/UI Modules/Engine/SDF Modules/Editor/UIDesigner Modules/Editor/ProjectBrowser Programs/Desktop; do
		step "$package: build" "$engine/$package" pnpm build
	done
fi

if [ $e2e -eq 1 ]; then
	for package in Core Modules/Engine/UI Modules/Engine/SDF Modules/Engine/CSRender Modules/Editor/UIDesigner Programs/Desktop; do
		if [ "$package" = "Core" ]; then
			step "$package: end-to-end" "$engine/$package" env E2E_REAL_PHYSICS=1 pnpm test:e2e
		else
			step "$package: end-to-end" "$engine/$package" pnpm test:e2e
		fi
	done
fi

if [ $reverse -eq 1 ]; then
	builds="$logs/reverse-builds"
	for mode in development test production; do
		step "build ($mode) for the reverse check" "$engine/Core" env CSE_OUT_DIR="$builds/$mode" pnpm exec vite build --mode "$mode"
	done
	step "reverse check: Test and Prod give nothing back" "$engine/Tools/ReverseCheck" pnpm check "$builds/test" "$builds/production"
	step "reverse check: Dev is readable (the check still sees)" "$engine/Tools/ReverseCheck" pnpm check "$builds/development" --readable
fi

if [ $packaged -eq 1 ]; then
	if command -v xvfb-run > /dev/null && [ "$(uname -s)" = "Linux" ]; then
		step "packaged executables: smoke test" "$engine/Programs/Desktop" xvfb-run -a pnpm smoke:exe
	else
		step "packaged executables: smoke test" "$engine/Programs/Desktop" pnpm smoke:exe
	fi
	if command -v wsl.exe > /dev/null; then
		step "Linux executables in WSL: smoke test" "$root" bash devops/smoke-linux.sh
	fi
fi

echo
echo "Logs: $logs"
if [ $failed -ne 0 ]; then
	echo "Some steps FAILED (see the logs above)."
	exit 1
fi
echo "Everything passed."
