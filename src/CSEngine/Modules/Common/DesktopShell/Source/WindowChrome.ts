// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export type FWindowCommand = "state"
	| "minimize"
	| "maximize"
	| "fullscreen"
	| "close"
	| "aero"
	| "opaque";
export interface FWindowChromeState { Maximized: boolean; Fullscreen: boolean;
	Backdrop?: boolean; NativeCaption?: boolean; }
export interface IWindowChromeApi {
	Command( command: FWindowCommand ): Promise<FWindowChromeState>;
}

export interface FWindowBounds { x: number; y: number; width: number;
	height: number; }
interface IDesktopNativeWindow {
	getBounds(): FWindowBounds;
	setBounds( bounds: FWindowBounds ): void;
	isMaximized(): boolean;
	isFullScreen(): boolean;
	setFullScreen?( value: boolean ): void;
	minimize(): void;
	maximize(): void;
	unmaximize(): void;
	close(): void;
	setBackgroundColor( color: string ): void;
	setBackgroundMaterial( material: "acrylic" | "none" ): void;
}
interface IDesktopWindowIpc {
	handle(
		channel: string,
		listener: (
			event: { sender: unknown; },
			command: unknown,
		) => FWindowChromeState
	): unknown;
}

function BoundsMatch( bounds: FWindowBounds, target: FWindowBounds ): boolean {
	return ( ["x", "y", "width", "height"] as const )
		.every( ( key ) => Math.abs( bounds[key] - target[key] ) <= 1 );
}

function RestoreWindowBounds(
	window: IDesktopNativeWindow,
	normal: FWindowBounds,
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
	window: Pick<IDesktopNativeWindow, "isFullScreen" | "getBounds">,
	display?: FWindowBounds,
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

/**
 * Windows authoring uses the OS caption and DWM frame; other hosts keep their
 * existing custom caption.
 */
export function AuthoringWindowOptions( platform: string = process.platform ): {
	frame: boolean; transparent: false; resizable: true;
} {
	return { frame: platform === "win32", transparent: false, resizable: true };
}

const Channel = "cse:window-command";

/**
 * Only the sending page's own window can be controlled. No window IDs or
 * arbitrary method names cross IPC.
 */
export function RegisterWindowChrome(
	ipc: IDesktopWindowIpc,
	find: ( sender: unknown ) => IDesktopNativeWindow | null,
	platform: string = process.platform,
	version: string = "0",
	display?: ( window: IDesktopNativeWindow ) => FWindowBounds | undefined,
	workArea?: ( window: IDesktopNativeWindow ) => FWindowBounds | undefined,
	authoring = false,
): void {
	const nativeCaption = authoring && AuthoringWindowOptions( platform ).frame;
	const normalBounds = new WeakMap<IDesktopNativeWindow, FWindowBounds>();

	ipc.handle( Channel, ( event, command ) => {
		if ( command !== "state"
			&& command !== "minimize"
			&& command !== "maximize"
			&& !( nativeCaption && command === "fullscreen" )
			&& command !== "close"
			&& command !== "aero"
			&& command !== "opaque" ) {
			throw new Error( "Unknown window command" );
		}
		const window = find( event.sender );

		if ( !window ) {
			return { Maximized: false, Fullscreen: false };
		}
		// The native authoring frame never infers OS state from monitor
		// geometry.
		if ( nativeCaption ) {
			if ( command === "minimize" ) {
				window.minimize();
			}
			if ( command === "maximize" && !window.isFullScreen() ) {
				if ( window.isMaximized() ) {
					window.unmaximize();
				}
				else {
					window.maximize();
				}
			}
			if ( command === "fullscreen" ) {
				window.setFullScreen?.(
					!window.isFullScreen(),
				);
			}
			const state: FWindowChromeState = {
				Maximized: window.isMaximized(),
				Fullscreen: window.isFullScreen(),
				NativeCaption: true,
			};

			if ( command === "aero"
				|| command === "opaque" ) {
				state.Backdrop = false;
			}
			if ( command === "close" ) {
				window.close();
			}
			return state;
		}

		const bounds = window.getBounds();
		const work = workArea?.( window );
		const nativeMaximized = window.isMaximized();
		const state: FWindowChromeState = {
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
	bridge: { exposeInMainWorld( key: string, api: IWindowChromeApi ): void; },
	ipc: {
		invoke( channel: string, command: FWindowCommand ): Promise<unknown>;
	},
): void {
	bridge.exposeInMainWorld(
		"cseWindow",
		{
			Command: ( command ) => ipc.invoke( Channel, command ) as Promise<
				FWindowChromeState
			>,
		},
	);
}

/** @deprecated Use FWindowCommand. */
export type { FWindowCommand as WindowCommand };

/** @deprecated Use FWindowChromeState. */
export type { FWindowChromeState as WindowChromeState };

/** @deprecated Use IWindowChromeApi. */
export type { IWindowChromeApi as WindowChromeApi };

/** @deprecated Use FWindowBounds. */
export type { FWindowBounds as WindowBounds };
