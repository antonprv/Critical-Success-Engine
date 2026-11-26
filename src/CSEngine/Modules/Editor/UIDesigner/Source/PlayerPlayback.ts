// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readonly, ref } from "vue";
import type { IPlayerHostApi, FPlayerLaunch } from "./UiPlayer";

export function UsePlayerPlayback(
	host: () => IPlayerHostApi | undefined,
	payload: () => FPlayerLaunch,
	sendFrame: () => void,
) {
	const playback = ref<"stopped" | "paused" | "playing">("stopped");
	let run = 0;

	async function SyncPlayer(): Promise<void> {
		if (playback.value !== "playing") return;
		const desktop = host();
		if (desktop) await desktop.OpenPlayer(payload());
		else sendFrame();
	}

	function LeavePlaying(next: "stopped" | "paused"): void {
		const live = playback.value === "playing";
		playback.value = next;
		if (live) void host()?.ClosePlayer();
	}

	return {
		playback: readonly(playback),
		Run: () => run,
		SyncPlayer,
		HaltPlayback: () => LeavePlaying("stopped"),
		PausePlayback: () => LeavePlaying("paused"),
		Play: () => {
			run += 1;
			playback.value = "playing";
			void SyncPlayer();
		},
	};
}
