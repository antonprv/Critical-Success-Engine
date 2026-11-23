// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import toolWindowText from "../Content/UI/ToolWindow.ui.json?raw";

export function BuildToolWindowLayout(
	title: string,
	name: string,
	type: string,
	props: Record<string, string | boolean>,
	viewportWidth: number,
	viewportHeight: number,
) {
	const width = Math.max(320, Math.min(1120, viewportWidth - 32));
	const height = Math.max(240, Math.min(800, viewportHeight - 32));
	const layout = JSON.parse(toolWindowText);
	layout.Name = title;
	layout.Root.Width = width; layout.Root.Height = height;
	const frame = layout.Root.Children[0];
	frame.Props.Title = title;
	const content = frame.Children[0];
	content.Name = name; content.Type = type; content.Props = props;
	return layout;
}
