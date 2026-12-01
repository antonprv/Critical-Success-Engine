// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn, spawnSync, type SpawnOptions } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import manifest from "../../../../package.json" with { type: "json" };

export const RequiredNodeVersion = manifest.engines.node;
export const RequiredPnpmVersion = manifest.engines.pnpm;

export interface FProjectToolchain {
	NodePath: string;
	PnpmPath: string;
	Env: NodeJS.ProcessEnv;
}

function ProbeVersionInternal(executable: string, env: NodeJS.ProcessEnv, cwd: string): string | undefined {
	const result = spawnSync(executable, ["--version"], { cwd, env, encoding: "utf8", windowsHide: true, timeout: 10000 });

	return result.status === 0 ? result.stdout.trim() : undefined;
}

/** Resolve actual executables, not a version manager's cwd-dependent shim. Never mutate the parent environment. */
export function ResolveProjectToolchain(env: NodeJS.ProcessEnv, cwd: string): FProjectToolchain {
	const windows = process.platform === "win32";
	const pathKeys = Object.keys(env).filter(key => windows ? key.toUpperCase() === "PATH" : key === "PATH");
	const pathKey = pathKeys[0] ?? "PATH";
	const path = env[pathKey] ?? "";
	const dirs = path.split(delimiter).filter(Boolean);
	const nodeName = windows ? "node.exe" : "node";
	const pnpmName = windows ? "pnpm.exe" : "pnpm";
	const nodeHomes = env.CSE_NODE_HOME ? [env.CSE_NODE_HOME] : [
		...(windows && env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Author Software", "nvm", "installs", `v${RequiredNodeVersion}`)] : []),
		...(env.NVM_HOME ? [join(env.NVM_HOME, `v${RequiredNodeVersion}`), join(env.NVM_HOME, "installs", `v${RequiredNodeVersion}`)] : []),
		join(env.NVM_DIR ?? join(homedir(), ".nvm"), "versions", "node", `v${RequiredNodeVersion}`, "bin"),
		join(homedir(), ".local", "node", `v${RequiredNodeVersion}`, "bin"),
		...dirs,
	];

	for (const nodeHome of new Set(nodeHomes.map(dir => resolve(dir)))) {
		const nodePath = join(nodeHome, nodeName);
		if (!existsSync(nodePath) || (windows && /[\\/](?:\.nodejs|\.shim)(?:[\\/]|$)/i.test(nodeHome))) continue;
		const pnpmHomes = env.CSE_PNPM_HOME ? [env.CSE_PNPM_HOME] : [join(nodeHome, "node_modules", "pnpm"), nodeHome, ...dirs];
		for (const pnpmHome of new Set(pnpmHomes.map(dir => resolve(dir)))) {
			const pnpmPath = join(pnpmHome, pnpmName);
			if (!existsSync(pnpmPath) || (windows && /[\\/](?:\.nodejs|\.shim)(?:[\\/]|$)/i.test(pnpmHome))) continue;
			const childEnv = { ...env };
			for (const key of pathKeys) delete childEnv[key];
			childEnv[pathKey] = [pnpmHome, nodeHome, path].join(delimiter);
			if (ProbeVersionInternal(nodePath, childEnv, cwd) !== `v${RequiredNodeVersion}`) break;
			if (ProbeVersionInternal(pnpmPath, childEnv, cwd) !== RequiredPnpmVersion) continue;

			return { NodePath: realpathSync(nodePath), PnpmPath: pnpmPath, Env: childEnv };
		}
	}
	throw new Error(`CSE requires Node ${RequiredNodeVersion} and pnpm ${RequiredPnpmVersion}. Set CSE_NODE_HOME and CSE_PNPM_HOME to executable directories.`);
}

/** Preserve injected test spawners; real desktop launches always resolve the pinned toolchain for pnpm. */
export const SpawnProjectProcess = ((command: string, args: readonly string[], options: SpawnOptions) => {
	if (command !== "pnpm") return spawn(command, args, options);
	const tools = ResolveProjectToolchain(options.env ?? process.env, typeof options.cwd === "string" ? options.cwd : process.cwd());

	return spawn(tools.PnpmPath, args, { ...options, env: tools.Env, shell: false });
}) as typeof spawn;
