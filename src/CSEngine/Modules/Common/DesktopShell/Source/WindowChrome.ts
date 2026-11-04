// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export type WindowCommand = "state" | "minimize" | "maximize" | "close" | "aero" | "opaque";
export interface WindowChromeState { Maximized: boolean; Fullscreen: boolean; Backdrop?: boolean; }
export interface WindowChromeApi {
	Command( command: WindowCommand ): Promise<WindowChromeState>;
}

interface NativeWindow {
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
): void {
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
		const state: WindowChromeState = {
			Maximized: window.isMaximized(),
			Fullscreen: window.isFullScreen(),
		};

		if ( command === "aero" || command === "opaque" ) {
			const supported = platform === "win32"
				&& Number( version.split( "." )[2] ) >= 22621;

			state.Backdrop = command === "aero" && supported;
			if ( supported ) {
				window.setBackgroundColor( state.Backdrop ? "#00000000" : "#222222" );
				window.setBackgroundMaterial( state.Backdrop ? "acrylic" : "none" );
			}
		}
		if ( command === "minimize" ) {
			window.minimize();
		}
		if ( command === "maximize" ) {
			if ( state.Maximized ) {
				window.unmaximize();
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

/** The sandboxed page receives only the window operations and backdrop selection. */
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
