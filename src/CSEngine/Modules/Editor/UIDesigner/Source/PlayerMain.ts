// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createApp } from "vue";
import { InstallButtonHover } from "./ButtonHover";
import PlayerView from "./PlayerView.vue";

/** Boots the player page in the designer window's embedded WebContentsView. */
export function StartPlayer(mount: HTMLElement): void {
	createApp(PlayerView).mount(mount);
}

const mount = document.getElementById("player");
if (mount) {
	InstallButtonHover();
	StartPlayer(mount);
}
