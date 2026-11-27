// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** How a form or dialog was closed (WinForms' DialogResult). The value is what layout files store. */
export const enum EDialogResult {
	None = "None",
	OK = "OK",
	Cancel = "Cancel",
	Yes = "Yes",
	No = "No",
	Abort = "Abort",
	Retry = "Retry",
	Ignore = "Ignore",
}

export const DialogResults: readonly EDialogResult[] = [
	EDialogResult.None, EDialogResult.OK, EDialogResult.Cancel, EDialogResult.Yes, EDialogResult.No, EDialogResult.Abort, EDialogResult.Retry, EDialogResult.Ignore,
];

/** @deprecated Use EDialogResult. */
export { EDialogResult as DialogResult };
