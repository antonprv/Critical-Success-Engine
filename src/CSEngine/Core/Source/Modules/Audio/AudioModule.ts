// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSModule } from "../../Engine/Modules/ModuleManager";

/**
 * The Audio module of the engine: sound - the audio worker resolves what plays,
 * the page's AudioContext plays it. A project without it has none of its code,
 * workers or files: its parts are loaded only behind the build's Audio flag
 * (ModuleRules.ts). This class marks it loaded in every thread.
 */
export default class CSAudioModule extends CSModule {
	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}

/** @deprecated Use CSAudioModule. */
export { CSAudioModule as AudioModule };
