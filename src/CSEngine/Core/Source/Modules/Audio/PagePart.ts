// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSAudioPlayer } from "../../Audio/AudioPlayer";

/**
 * The Audio module's part on the page: its worker (what plays, decoded) and
 * the player that plays it through the page's AudioContext. Reached through
 * virtual:cse/part/AudioPage, only in a build with the module.
 */
export const Part = {
	Spawn: (): { Worker: Worker; Player: CSAudioPlayer; } => {
		const worker = new Worker(
			new URL( "../../Workers/AudioWorker.ts", import.meta.url ),
			{ type: "module" },
		);

		return { Worker: worker, Player: new CSAudioPlayer( worker ) };
	},
};
