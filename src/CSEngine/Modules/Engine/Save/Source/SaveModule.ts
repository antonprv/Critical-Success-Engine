import {
	Module,
} from "../../../../Core/Source/Engine/Modules/ModuleManager.ts";
import type { CSSaveSubsystem } from "./Index.ts";

export default class SaveModule extends Module {
	private stopAutosave:
		ReturnType<CSSaveSubsystem["StartAutosave"]> | undefined;

	private saveOnExit = false;

	/** Starts the checkpoint timer and enables the exit checkpoint. */
	public StartAutosave(
		save: CSSaveSubsystem,
		id: string,
		intervalMs: number,
		onError: ( error: unknown ) => void,
		saveOnExit = true,
	): void {
		if ( this.stopAutosave ) {
			throw new Error( "Project autosave already started" );
		}
		this.stopAutosave = save.StartAutosave( id, intervalMs, onError );
		this.saveOnExit = saveOnExit;
	}

	public override async PrepareForExit(): Promise<void> {
		await this.stopAutosave?.( this.saveOnExit );
	}

	public override ShutdownModule(): void {
		void this.stopAutosave?.().catch( () => {
			// The orderly exit caller already receives the preparation error.
		} );
		this.stopAutosave = undefined;
	}
}

export { SaveModule };

/** @deprecated Use SaveModule. */
export { SaveModule as CSSaveModule };
