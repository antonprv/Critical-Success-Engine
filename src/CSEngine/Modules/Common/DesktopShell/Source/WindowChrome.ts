// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export type WindowCommand = "state"
	| "minimize"
	| "maximize"
	| "close"
	| "aero"
	| "opaque";
export interface WindowChromeState { Maximized: boolean; Fullscreen: boolean;
	Backdrop?: boolean; }
export interface WindowChromeApi {
	Command( command: WindowCommand ): Promise<WindowChromeState>;
}

export interface WindowBounds { x: number; y: number; width: number;
	height: number; }
interface NativeWindow {
	getBounds(): WindowBounds;
	setBounds( bounds: WindowBounds ): void;
	isMaximized(): boolean;
	isFullScreen(): boolean;
	minimize(): void;
	maximize(): void;
	unmaximize(): void;
	close(): void;
	setBackgroundColor( color: string ): void;
	setBackgroundMaterial( material: "acrylic" | "none" ): void;
}
interface WindowIpc {
	handle(
		channel: string,
		listener: (
			event: { sender: unknown; },
			command: unknown,
		) => WindowChromeState
	): unknown;
}

function BoundsMatch( bounds: WindowBounds, target: WindowBounds ): boolean {
	return ( ["x", "y", "width", "height"] as const )
		.every( ( key ) => Math.abs( bounds[key] - target[key] ) <= 1 );
}

function RestoreWindowBounds(
	window: NativeWindow,
	normal: WindowBounds,
): void {
	window.setBounds( normal );
	const actual = window.getBounds();
	const corrected = {...normal};
	const keys = ["x", "y", "width", "height"] as const;

	// Windows can add a DIP when converting transparent window bounds at
	// fractional DPI.
	for ( const key of keys ) {
		corrected[key] += Math.max(
			-1,
			Math.min( 1, normal[key] - actual[key] ),
		);
	}
	if ( keys.some(
		( key ) => corrected[key] !== normal[key],
	) ) {
		window.setBounds( corrected );
	}
}

/**
 * Transparent Windows windows can enter fullscreen while Electron reports
 * false.
 */
export function IsWindowFullscreen(
	window: Pick<NativeWindow, "isFullScreen" | "getBounds">,
	display?: WindowBounds,
): boolean {
	if ( window.isFullScreen() ) {
		return true;
	}
	if ( !display ) {
		return false;
	}
	const bounds = window.getBounds();

	return BoundsMatch( bounds, display );
}

const Channel = "cse:window-command";

/**
 * Only the sending page's own window can be controlled. No window IDs or
 * arbitrary method names cross IPC.
 */
export function RegisterWindowChrome(
	ipc: WindowIpc,
	find: ( sender: unknown ) => NativeWindow | null,
	platform: string = process.platform,
	version: string = "0",
	display?: ( window: NativeWindow ) => WindowBounds | undefined,
	workArea?: ( window: NativeWindow ) => WindowBounds | undefined,
): void {
	const normalBounds = new WeakMap<NativeWindow, WindowBounds>();

	ipc.handle( Channel, ( event, command ) => {
		if ( command !== "state"
			&& command !== "minimize"
			&& command !== "maximize"
			&& command !== "close"
			&& command !== "aero"
			&& command !== "opaque" ) {
			throw new Error( "Unknown window command" );
		}
		const window = find( event.sender );

		if ( !window ) {
			return { Maximized: false, Fullscreen: false };
		}
		const bounds = window.getBounds();
		const work = workArea?.( window );
		const nativeMaximized = window.isMaximized();
		const state: WindowChromeState = {
			Maximized: nativeMaximized || ( work !== undefined
				&& BoundsMatch( bounds, work ) ),
			Fullscreen: IsWindowFullscreen( window, display?.( window ) ),
		};

		if ( work
			&& !state.Maximized
			&& !state.Fullscreen ) {
			normalBounds.set( window, bounds );
		}
		if ( command === "aero" || command === "opaque" ) {
			const supported = platform === "win32"
				&& Number( version.split( "." )[2] ) >= 22621;

			state.Backdrop = command === "aero" && supported;
			if ( supported ) {
				window.setBackgroundColor(
					state.Backdrop ? "#00000000" : "#222222",
				);
				window.setBackgroundMaterial(
					state.Backdrop ? "acrylic" : "none",
				);
			}
		}
		if ( command === "minimize" ) {
			window.minimize();
		}
		if ( command === "maximize" ) {
			if ( state.Maximized ) {
				window.unmaximize();
				const normal = normalBounds.get( window );

				if ( !nativeMaximized && normal ) {
					RestoreWindowBounds( window, normal );
				}
			}
			else {
				window.maximize();
			}
			state.Maximized = !state.Maximized;
		}
		if ( command === "close" ) {
			window.close();
		}
		return state;
	} );
}

/**
 * The sandboxed page receives only the window operations and backdrop
 * selection.
 */
export function ExposeWindowChrome(
	bridge: { exposeInMainWorld( key: string, api: WindowChromeApi ): void; },
	ipc: {
		invoke( channel: string, command: WindowCommand ): Promise<unknown>;
	},
): void {
	bridge.exposeInMainWorld(
		"cseWindow",
		{
			Command: ( command ) => ipc.invoke( Channel, command ) as Promise<
				WindowChromeState
			>,
		},
	);
}
