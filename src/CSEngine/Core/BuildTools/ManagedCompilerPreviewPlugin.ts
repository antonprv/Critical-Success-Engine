// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Plugin, WebSocketClient } from "vite";
import {
	EditorManagedCompilerReply, EditorManagedCompilerRequest,
} from "../Source/Workers/Protocol/EditorPreviewProtocol.ts";
import type {
	CSManagedComponentCatalogRevision,
} from "./ManagedComponentCatalog.ts";
import { CSManagedCompilerProcess } from "./ManagedCompilerProcess.ts";
import type { CSProjectLogSessions } from "./ProjectLogSessions.ts";

type FCompiler = Pick<
	CSManagedCompilerProcess,
	"Ready" | "Prepare" | "Acknowledge" | "Close"
>;
type FOwner = { Token: string; Compiler: FCompiler; Disconnect: () => void; };
const MvidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

function ResolveProjectFile( project: string, file: string ): string {
	const root = realpathSync( project );
	const expected = resolve( root, file );
	const actual = realpathSync( expected );
	const path = relative( root, actual );

	if ( !path
		|| isAbsolute( path )
		|| path === ".."
		|| path.startsWith( `..${ sep }` )
		|| relative( expected, actual ) !== "" ) {
		throw new Error( "Managed compiler input is outside the game project" );
	}
	return actual;
}

/** Resolve the Debug inputs using the current server's last verified build. */
export function StartProjectManagedCompiler(
	project: string, csproj: string, catalog: CSManagedComponentCatalogRevision,
	mvid: string,
): CSManagedCompilerProcess {
	const snapshot = catalog.Snapshot;

	if ( snapshot.state !== "ready"
		|| snapshot.catalog?.ModuleVersionId !== mvid ) {
		throw new Error(
			"The running managed assembly does not match the ready project "
				+ "build",
		);
	}
	const assembly = ResolveProjectFile( project, join(
		"obj/Debug/net10.0/browser-wasm",
		snapshot.catalog.AssemblyName + ".dll",
	) );
	const tool = ResolveProjectFile( project, join(
		"Saved/Cache/Managed", basename( csproj ),
		"Tools/ManagedComponents/ManagedComponents",
		"bin/Debug/net10.0/ManagedComponents.dll",
	) );

	return CSManagedCompilerProcess.Start( tool, assembly, project, mvid );
}

/**
 * The Play ticket and its first socket own a compiler until Stop or disconnect.
 */
export function ManagedCompilerPreviewPlugin(
	sessions: CSProjectLogSessions,
	start: ( mvid: string ) => FCompiler,
): Plugin & { KeepsManagedPreview: ( client: WebSocketClient ) => boolean; } {
	const owners = new Map<WebSocketClient, FOwner>();
	const runningPreviews = new WeakSet<WebSocketClient>();
	const tickets = new Map<string, WebSocketClient>();
	const closing = new Set<Promise<void>>();
	let unsubscribe: ( () => void ) | undefined;
	let closed = false;

	const stop = ( client: WebSocketClient ): Promise<void> => {
		const owner = owners.get( client );

		if ( !owner ) {
			return Promise.resolve();
		}
		owners.delete( client );
		client.socket.off( "close", owner.Disconnect );
		const done = owner.Compiler.Close().finally( () => {
			tickets.delete( owner.Token );
			closing.delete( done );
		} );

		closing.add( done );
		return done;
	};

	const handle = async ( message: unknown, client: WebSocketClient ): Promise<
		void
	> => {
		if ( closed || !message || typeof message !== "object" ) {
			return;
		}
		const data = message as Record<string, unknown>;
		const requestId = data.requestId;

		if ( typeof requestId !== "number"
			|| !Number.isSafeInteger( requestId )
			|| requestId < 1 ) {
			return;
		}
		const reply = ( payload: object ): void => {
			if ( !closed && client.socket.readyState === client.socket.OPEN ) {
				client.send(
					EditorManagedCompilerReply,
					{ requestId, ...payload },
				);
			}
		};
		let owner = owners.get( client );

		try {
			if ( data.action === "start" ) {
				if ( owner || typeof data.token !== "string"
				|| !sessions.OwnsPlay( data.token )
					|| tickets.has( data.token )
					|| typeof data.mvid !== "string"
					|| !MvidPattern.test( data.mvid ) ) {
					throw new Error(
						"A current, unclaimed Play ticket and MVID are "
							+ "required",
					);
				}
				const compiler = start( data.mvid );
				const disconnect = () => {
					void stop( client );
				};

				owner = {
					Token: data.token,
					Compiler: compiler,
					Disconnect: disconnect,
				};
				owners.set( client, owner );
				tickets.set( owner.Token, client );
				client.socket.once( "close", disconnect );
				try {
					await compiler.Ready;
				}
				catch {
					if ( owners.get( client ) === owner ) {
						await stop( client );
						reply(
							{
								Status: "rejected",
								Error:
									"The managed compiler could not open this "
										+ "Play baseline",
							},
						);
					}
					return;
				}
				if ( owners.get( client ) === owner ) {
					runningPreviews.add( client );
					reply( { Status: "ready", ModuleVersionId: data.mvid } );
				}
				return;
			}
			if ( !owner || !sessions.OwnsPlay( owner.Token ) ) {
				throw new Error(
					"This connection does not own a managed Play compiler",
				);
			}
			if ( data.action === "stop" ) {
				await stop( client );
				reply( { Status: "stopped" } );
				return;
			}
			if ( data.action === "prepare"
				&& typeof data.source === "string"
				&& typeof data.text === "string" ) {
				const result = await owner.Compiler.Prepare(
					data.source,
					data.text,
				);

				if ( owners.get( client ) === owner ) {
					reply( result );
				}
				return;
			}
			if ( data.action === "ack"
				&& typeof data.id === "number"
				&& typeof data.applied === "boolean" ) {
				await owner.Compiler.Acknowledge( data.id, data.applied );
				if ( owners.get( client ) === owner ) {
					reply( { Status: "acknowledged", Id: data.id } );
				}
				return;
			}
			throw new Error( "Invalid managed compiler request" );
		}
		catch ( error ) {
			if ( !owner || owners.get( client ) === owner ) {
				reply(
					{
						Status: "rejected",
						Error: error instanceof Error
							? error.message
							: "Managed compiler request failed",
					},
				);
			}
		}
	};

	return {
		name: "cse-managed-compiler-preview",
		apply: "serve",
		KeepsManagedPreview: client => runningPreviews.has( client ),
		configureServer( server ) {
			server.ws.on( EditorManagedCompilerRequest, ( data, client ) => {
				void handle( data, client );
			} );
			unsubscribe = sessions.OnRevoke( token => {
				const client = tickets.get( token );

				if ( client ) {
					void stop( client );
				}
			} );
		},
		async closeBundle() {
			closed = true;
			unsubscribe?.();
			for ( const client of owners.keys() ) {
				void stop( client );
			}
			await Promise.all( closing );
		},
	};
}
