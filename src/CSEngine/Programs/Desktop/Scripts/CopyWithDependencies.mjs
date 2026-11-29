// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { cpSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** Node's local lookup order, excluding global module search paths. */
function ModuleDirectories(from) {
	const dirs = [];
	for (let dir = resolve(from); ; dir = dirname(dir)) {
		if (basename(dir) !== "node_modules") dirs.push(join(dir, "node_modules"));
		if (dirname(dir) === dir) return dirs;
	}
}

function Inside(root, file) {
	const path = relative(root, file);
	return path !== "" && path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

function FindPackage(name, from) {
	return ModuleDirectories(from).map(dir => join(dir, name)).find(dir => existsSync(join(dir, "package.json")));
}

/**
 * Preserve the installed hoisted workspace's module placement, including nested
 * versions. Plan and validate every edge before writing any package.
 */
export function PlanDependencies(roots, sourceDirectory, destination) {
	const anchors = ModuleDirectories(sourceDirectory);
	const targetRoot = resolve(destination, "node_modules");
	const planned = new Map();
	const edges = [];
	function Visit(name, from, targetFrom, optional = false) {
		const source = FindPackage(name, from);
		if (!source) {
			if (optional) return;
			throw new Error(`Missing required package '${name}' from '${from}'`);
		}
		const anchor = anchors.find(dir => Inside(dir, source));
		if (!anchor) throw new Error(`Package '${name}' is outside the workspace module layout: ${source}`);
		const normalize = path => process.platform === "win32" ? path.toLowerCase() : path;
		if (normalize(realpathSync(source)) !== normalize(resolve(source))) {
			throw new Error(`Linked package '${name}' is not supported by the hoisted runtime copier: ${source}`);
		}
		const target = join(targetRoot, relative(anchor, source));
		edges.push({ name, from: targetFrom, target });
		const previous = planned.get(target);
		if (previous !== undefined) {
			if (previous !== source) throw new Error(`Conflicting package placement '${target}': '${previous}' and '${source}'`);
			return;
		}
		planned.set(target, source);
		const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
		const optionalDependencies = manifest.optionalDependencies ?? {};
		const peers = manifest.peerDependencies ?? {};
		const dependencies = { ...peers, ...manifest.dependencies, ...optionalDependencies };
		for (const dep of Object.keys(dependencies)) {
			const optionalPeer = !(dep in (manifest.dependencies ?? {})) && manifest.peerDependenciesMeta?.[dep]?.optional === true;
			Visit(dep, source, target, dep in optionalDependencies || optionalPeer);
		}
	}
	for (const name of roots) Visit(name, sourceDirectory, resolve(destination));
	// A flattened workspace overlay must not shadow a different selected version.
	for (const edge of edges) {
		const resolved = ModuleDirectories(edge.from).map(dir => join(dir, edge.name)).find(dir => planned.has(dir));
		if (resolved !== edge.target) throw new Error(`Package resolution would change for '${edge.name}' from '${edge.from}'`);
	}
	return [...planned].map(([target, source]) => ({ source, target }));
}

/** Copy the reachable dependency closure into a fresh package staging folder. */
export function CopyWithDependencies(roots, sourceDirectory, destination) {
	for (const { source, target } of PlanDependencies(roots, sourceDirectory, destination)) {
		cpSync(source, target, {
			recursive: true,
			dereference: true,
			filter: file => basename(file) !== "node_modules",
		});
	}
}
