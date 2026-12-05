// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Identifies the Vite connection belonging to an embedded Play preview. */
export const EditorPlayPreviewEvent = "cse:editor-play-preview";
export const EditorManagedCompilerRequest =
	"cse:editor-managed-compiler-request";
export const EditorManagedCompilerReply = "cse:editor-managed-compiler-reply";
export const EditorManagedMethodSave = "cse-managed-method-save";
export const EditorManagedMethodResult = "cse-managed-method-result";

export interface FManagedMethodRequest {
	id: number;
	source: string;
	text: string;
}
