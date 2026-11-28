// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSButtonController } from "@cse/ui";
import type { CSStatusBarController } from "@cse/ui";
import type { CSTextBoxController } from "@cse/ui";
import type { CSValidationContext } from "@cse/ui";
import { CSUiScript, CSUiScriptRegistry } from "@cse/ui";
/** Behaviour of LoginDialog.ui.json: widgets are found by the names they were given in the designer. */
export class CSLoginDialogScript extends CSUiScript {
	public override OnConstruct(): void {
		const ok = this.Widget<CSButtonController>("OkButton");
		const name = this.Widget<CSTextBoxController>("UserName");
		const password = this.Widget<CSTextBoxController>("Password");
		const status = this.Widget<CSStatusBarController>("Status");

		ok.SetEnabled(false);
		this.On("UserName", "change", () => ok.SetEnabled(name.Value.trim() !== ""));

		// OK has CausesValidation: clicking it validates the window first; its DialogResult (OK) applies only if valid.
		this.Validate("Password", (context) => {
			if (password.Value.length < 4) context.Error("Password", "At least 4 characters");
		});
		this.On("OkButton", "validated", (context) => {
			if ((context as CSValidationContext).IsValid) status.SetText(0, `Welcome, ${name.Value.trim()}!`);
		});
		this.On("CancelButton", "click", () => {
			name.SetValue("");
			password.SetValue("");
			status.SetText(0, "Enter your name");
		});
	}
}

/** The scripts the designer's preview can run: register yours here (or pass your own registry to WinDesigner). */
export function ExampleScripts(): CSUiScriptRegistry {
	return new CSUiScriptRegistry().Register("LoginDialog", CSLoginDialogScript);
}

/** @deprecated Use CSLoginDialogScript. */
export { CSLoginDialogScript as LoginDialogScript };
