// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The entry of <site>/physics-native/physics-host.mjs: Electron's utility
// process runs it with the native library's path as its argument.

import { CSLogger } from "../Logging/Logger";
import { NodeProcess } from "./Physics/PhysicsNativeBridge";
import { PhysicsHostLogRecord } from "./PhysicsHostLog";
import {
	ReportPhysicsStats, StartPhysicsHost, type IParentPort,
} from "./PhysicsHost";

// arguments: [--stats] <library>
const node = NodeProcess();
const argv = node.argv;
const parent = node.parentPort as ( IParentPort & {
	postMessage?( message: unknown ): void;
} ) | undefined;

CSLogger.DeliverToHost( ( line ) => {
	const record = PhysicsHostLogRecord( line );

	if ( record === undefined || parent?.postMessage === undefined ) {
		return;
	}
	parent.postMessage( { csePhysicsLog: record } );
} );

await StartPhysicsHost(
	parent as IParentPort,
	argv.at( -1 )!,
	() => import( "./PhysicsWorker" ),
);
if ( argv.includes( "--stats" ) ) {
	ReportPhysicsStats(
		() => ( globalThis as unknown as {
			__csePerf: { Take(): Record<string, number[]>; };
		} ).__csePerf.Take(),
		( line ) => console.error( line ),
	);
}
