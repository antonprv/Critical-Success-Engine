import {
	ModuleInterface,
} from "../../../../Core/Source/Engine/Modules/ModuleManager.ts";
import type { SaveSubsystem } from "./Index.ts";

export default class SaveModule extends ModuleInterface {
	private stopAutosave: ReturnType<SaveSubsystem["StartAutosave"]> | undefined;
	private saveOnExit = false;

	/** Starts the project's checkpoint timer and opts into the exit checkpoint. */
	public StartAutosave(
		save: SaveSubsystem,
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
