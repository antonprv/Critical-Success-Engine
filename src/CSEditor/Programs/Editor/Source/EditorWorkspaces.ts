// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Editor, UI Designer and Code. The centered buttons hide when only Editor is on. */
export const Workspaces = [
	{ Id: "edit", Label: "Editor", Button: "BtnEditor", Window: "EditSpace", Setting: "" },
	{ Id: "design", Label: "UI Designer", Button: "BtnDesign", Window: "DesignSpace", Setting: "Editor.Workspace.Design" },
	{ Id: "code", Label: "Code", Button: "BtnCode", Window: "CodeSpace", Setting: "Editor.Workspace.Code" },
] as const;

export function WorkspaceEnabled(id: string, readEnabled: (key: string) => boolean): boolean {
	const workspace = Workspaces.find((entry) => entry.Id === id);
	return workspace !== undefined && (workspace.Setting === "" || readEnabled(workspace.Setting));
}
