// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FManagedHotReloadDelta, FManagedHotReloadResult,
} from "../../Workers/Protocol/GameLogicProtocol";

type FRuntime = {
	HotReloadSupported: boolean;
	ModuleVersionId: string | null;
	ApplyHotReload: ( delta: FManagedHotReloadDelta ) => void;
};

const MvidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const DeltaLimit = 4 * 1024 * 1024;
const Base64 = /^[A-Za-z0-9+/]+={0,2}$/u;

/** Older and non-development script hosts do not advertise this capability. */
export function ManagedHotReloadIdentity( scripts: object | null ): string
	| null {
	const runtime = scripts as Partial<FRuntime> | null;
	const mvid = runtime?.ModuleVersionId;

	return runtime?.HotReloadSupported === true
	&& typeof runtime.ApplyHotReload === "function"
		&& typeof mvid === "string"
		&& MvidPattern.test( mvid ) ? mvid.toLowerCase() : null;
}

export function ApplyManagedGameDelta(
	scripts: object | null, delta: FManagedHotReloadDelta, loading: boolean,
): FManagedHotReloadResult {
	const mvid = ManagedHotReloadIdentity( scripts );

	if ( loading || !mvid || delta?.ModuleVersionId !== mvid ) {
		return "deferred";
	}
	const blobs = [delta.Metadata, delta.Il, delta.Pdb];

	if ( blobs.some(
		blob => typeof blob !== "string" || blob.length > DeltaLimit
		|| blob.length % 4 !== 0 || !Base64.test( blob ),
	)
		|| blobs.reduce(
			( bytes, blob ) => bytes + blob.length,
			0,
		) > DeltaLimit ) {
		return "deferred";
	}
	try {
		// Managed hooks and this message execute synchronously on the same
		// worker.
		( scripts as FRuntime ).ApplyHotReload( delta );
		return "applied";
	}
	catch {
		return "failed";
	}
}
