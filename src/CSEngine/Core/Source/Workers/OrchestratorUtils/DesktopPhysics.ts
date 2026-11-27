// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** What the desktop shell's preload puts on the page (ElectronShell). */
export interface IDesktopShell {
	/** The native physics library is there: physics runs in its own process. */
	NativePhysics?: boolean;
}

/** The page's message to the preload: a worker message, or null to stop. */
export interface FDesktopPhysicsPost {
	cseDesktopPhysics: { message: Record<string, unknown>; ports: string[]; }
		| null;
}

/**
 * The physics worker on the desktop, when the shell has the native library:
 * a stand-in for the Worker that hands its messages to the preload (a window
 * message, the ports transferred), which passes them on to Electron's main
 * process and the utility process running PhysicsHost.ts. Null elsewhere (the
 * browser, a shell without the library): the WebAssembly worker then.
 */
export function DesktopPhysics(
	page: Pick<Window, "postMessage"> & { cseDesktop?: IDesktopShell; }
		= window as Window & { cseDesktop?: IDesktopShell; },
): Worker | null {
	if ( !page.cseDesktop?.NativePhysics ) {
		return null;
	}
	const post = ( data: FDesktopPhysicsPost, ports: MessagePort[] = [] ) => (
		page.postMessage( data, "*", ports )
	);

	return {
		postMessage: ( message: Record<string, unknown> ) => {
			// the ports go as the transfer, their fields by name
			const fields = Object.keys( message )
				.filter( ( field ) => message[field] instanceof MessagePort );
			const rest = { ...message };

			for ( const field of fields ) {
				delete rest[field];
			}
			post(
				{ cseDesktopPhysics: { message: rest, ports: fields } },
				fields.map( ( field ) => message[field] as MessagePort ),
			);
		},
		terminate: () => post( { cseDesktopPhysics: null } ),
	} as unknown as Worker;
}

/** @deprecated Use IDesktopShell. */
export type { IDesktopShell as DesktopShell };

/** @deprecated Use FDesktopPhysicsPost. */
export type { FDesktopPhysicsPost as DesktopPhysicsPost };
