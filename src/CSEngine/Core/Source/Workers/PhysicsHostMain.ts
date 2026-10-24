// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The entry of <site>/physics-native/physics-host.mjs: Electron's utility
// process runs it with the native library's path as its argument.

import { NodeProcess } from "./Physics/PhysicsNativeBridge";
import { StartPhysicsHost, type ParentPort } from "./PhysicsHost";

await StartPhysicsHost(
	NodeProcess().parentPort as ParentPort,
	NodeProcess().argv.at( -1 )!,
	() => import( "./PhysicsWorker" ),
);
