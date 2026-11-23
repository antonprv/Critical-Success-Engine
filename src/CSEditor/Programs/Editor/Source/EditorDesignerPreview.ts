// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DocumentWidgets } from "../ProjectServe";

export function BuildDesignerPreview(path: string, text: string) {
	const document = DocumentWidgets(text);
	if (!document) return undefined;
	return { path, title: document.Title, widgets: JSON.stringify(document.Widgets), layout: text };
}
