// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { reactive } from "vue";
import { EMessageBoxButtons, CSMessageBoxController, EMessageBoxIcon, type EMessageBoxResult } from "../Controls/MessageBoxController";
import { UseControl } from "../Core/UseControl";
import type { EDialogResult } from "./DialogResult";
import type { FUiLayout } from "./Layout";
import { CSUiDocument, type FUiDocumentOptions } from "./UiDocument";
import { CSTaskCompletionSource, type CSTask } from "@cse/task";

export { EDialogResult, DialogResult, DialogResults } from "./DialogResult";

/** One modal on screen: a layout shown with ShowDialog, or a message box. */
export interface FOpenDialog {
	Id: number;
	Document: CSUiDocument | null;
	MessageBox: CSMessageBoxController | null;
}

/**
 * Modal dialogs (WinForms' ShowDialog and MessageBox.Show): each call puts a modal on the WinDialogHost bound to this
 * service and resolves with the result once it closes. Dialogs opened from a dialog stack on top of it.
 */
export class CSDialogService {
	public readonly Open: FOpenDialog[] = reactive([]);
	private _nextId = 1;

	public ShowDialog(layout: FUiLayout, options: FUiDocumentOptions = {}): CSTask<EDialogResult> {
		const closed = new CSTaskCompletionSource<EDialogResult>();
		const document = new CSUiDocument(layout, { ...options, Dialogs: this });
		const entry = this.PushInternal({ Document: document, MessageBox: null });
		document.Events.On("closed", (result) => {
			this.RemoveInternal(entry);
			document.Dispose();
			closed.TrySetResult(result);
		});
		return closed.Task;
	}

	public MessageBox(text: string, title = "", buttons = EMessageBoxButtons.Ok, icon = EMessageBoxIcon.None): CSTask<EMessageBoxResult> {
		const closed = new CSTaskCompletionSource<EMessageBoxResult>();
		const box = UseControl(new CSMessageBoxController({ Text: text, Title: title, Buttons: buttons, Icon: icon }));
		const entry = this.PushInternal({ Document: null, MessageBox: box });
		box.Events.On("close", (result) => {
			this.RemoveInternal(entry);
			closed.TrySetResult(result);
		});
		return closed.Task;
	}

	private PushInternal(dialog: Omit<FOpenDialog, "Id">): FOpenDialog {
		const entry = { Id: this._nextId++, ...dialog };
		this.Open.push(entry);
		return entry;
	}

	private RemoveInternal(entry: FOpenDialog): void {
		this.Open.splice(this.Open.findIndex((dialog) => dialog.Id === entry.Id), 1);
	}
}

/** @deprecated Use FOpenDialog. */
export type { FOpenDialog as OpenDialog };

export { CSDialogService as DialogService };
