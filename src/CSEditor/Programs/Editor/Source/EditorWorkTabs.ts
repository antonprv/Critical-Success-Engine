// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export const WorkTabs = [
	{ Id: "scene", Label: "Scene", Button: "BtnScene", Page: "PageScene" },
	{ Id: "game", Label: "Game", Button: "BtnGame", Page: "PageGame" },
] as const;

export const SceneTools = [
	"BtnSelect", "BtnMove", "BtnRotate", "BtnScale", "BtnWorld", "BtnLocal",
	"BtnSnap", "BtnFocus", "BtnFrameAll", "BtnFreeflow", "BtnBackground",
] as const;

export const Transport = ["BtnStop", "BtnPause", "BtnPlay"] as const;

export function WorkTabState(id: string) {
	const selected = WorkTabs.find((tab) => tab.Id === id);
	if (!selected) return undefined;
	const scene = selected.Id === "scene";
	const game = selected.Id === "game";
	return {
		Scene: scene,
		Game: game,
		Title: scene ? "Preview" : selected.Label,
		Tabs: WorkTabs.map((tab) => ({
			Page: tab.Page,
			Button: tab.Button,
			Selected: tab === selected,
			PageVisible: tab.Id === "game" && game,
		})),
	};
}
