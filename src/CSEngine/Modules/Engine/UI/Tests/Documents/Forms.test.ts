// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import type { ButtonController } from "../../Source/Controls/ButtonController";
import { MessageBoxButtons, MessageBoxIcon, MessageBoxResult } from "../../Source/Controls/MessageBoxController";
import type { TextBoxController } from "../../Source/Controls/TextBoxController";
import type { WindowController } from "../../Source/Controls/WindowController";
import { EDialogResult, DialogService } from "../../Source/Documents/Dialogs";
import { CreateNode, NewLayout, EWidgetType, type LayoutNode, type UiLayout } from "../../Source/Documents/Layout";
import { CSUiDocument, ValidationContext } from "../../Source/Documents/UiDocument";
import { UiScript, CSUiScriptRegistry } from "../../Source/Documents/UiScript";
import WinDialogHost from "../../Source/Documents/WinDialogHost.vue";
import WinLayoutView from "../../Source/Documents/WinLayoutView.vue";
import { CSTask } from "@cse/task";

const Props = (node: LayoutNode, props: Record<string, unknown>): LayoutNode => ({ ...node, Props: { ...node.Props, ...props } as LayoutNode["Props"] });

/** A sign-up form: a window with name and age boxes, OK (validates, closes with OK) and Cancel (closes with Cancel). */
function SignUp(script = ""): UiLayout {
	const layout = NewLayout("Sign up");
	layout.Script = script;
	const window = Props(CreateNode(EWidgetType.Window, "Form", 0, 0), { Title: "Sign up", AcceptButton: "OkButton", CancelButton: "CancelButton" });
	window.Children!.push(
		CreateNode(EWidgetType.TextBox, "Name", 8, 8),
		CreateNode(EWidgetType.TextBox, "Age", 8, 40),
		Props(CreateNode(EWidgetType.Button, "OkButton", 8, 80), { Text: "OK", CausesValidation: true, DialogResult: EDialogResult.OK }),
		Props(CreateNode(EWidgetType.Button, "CancelButton", 96, 80), { Text: "Cancel", DialogResult: EDialogResult.Cancel }),
		Props(CreateNode(EWidgetType.Button, "Check", 184, 80), { Text: "Check", CausesValidation: true }),
	);
	layout.Root.Children!.push(window, CreateNode(EWidgetType.TextBox, "Outside", 400, 0));
	return layout;
}

class SignUpScript extends UiScript {
	public readonly Log: string[] = [];
	public CancelClosing = false;
	public override OnLoad(): void { this.Log.push("load"); }
	public override OnShown(): void { this.Log.push("shown"); }
	public override OnClosing(event: { Result: EDialogResult; Cancel(): void; }): void {
		this.Log.push(`closing ${event.Result}`);
		if (this.CancelClosing) event.Cancel();
	}
	public override OnClosed(result: EDialogResult): void { this.Log.push(`closed ${result}`); }
	public override OnDisposed(): void { this.Log.push("disposed"); }
	public override OnValidating(context: ValidationContext): void {
		context.Data["minimumAge"] = 18;
		this.Log.push(`validating ${context.Trigger}`);
	}
	public override OnValidated(context: ValidationContext): void { this.Log.push(`validated ${context.IsValid}`); }
	public override OnConstruct(): void {
		this.Validate("Name", (context) => {
			if (this.Widget<TextBoxController>("Name").Value.trim() === "") context.Error("Name", "Enter your name");
		});
		this.Validate("Age", (context) => {
			const age = Number(this.Widget<TextBoxController>("Age").Value);
			if (!(age >= (context.Data["minimumAge"] as number))) context.Error("Age", `You must be at least ${context.Data["minimumAge"]}`);
		});
		this.Validate("Outside", (context) => context.Error("Outside", "never checked by the form's buttons"));
		this.On("Name", "enter", () => this.Log.push("enter Name"));
		this.On("Name", "leave", () => this.Log.push("leave Name"));
		this.On("OkButton", "click", () => this.Log.push("click OK"));
	}
}

function Open() {
	const document = new CSUiDocument(SignUp("SignUp"), { Scripts: new CSUiScriptRegistry().Register("SignUp", SignUpScript) });
	return { document, script: document.Script as SignUpScript };
}

describe("form lifecycle (WinForms: Load, Shown, FormClosing, FormClosed, Disposed)", () => {
	it("Load runs when the widgets exist, Shown once the view first draws it, Disposed at the end", async () => {
		const { document, script } = Open();
		expect(script.Log).toEqual(["load"]);
		const view = mount(WinLayoutView, { props: { document } });
		mount(WinLayoutView, { props: { document } }); // a second view: Shown happens once
		await nextTick();
		expect(script.Log).toEqual(["load", "shown"]);
		document.Dispose();
		expect(script.Log.at(-1)).toBe("disposed");
		view.unmount();
	});

	it("Close asks OnClosing (which may cancel), then closes once with the result", () => {
		const { document, script } = Open();
		const closed = vi.fn();
		document.Events.On("closed", closed);
		script.CancelClosing = true;
		expect(document.Close(EDialogResult.OK)).toBe(false);
		expect(document.Closed).toBe(false);
		script.CancelClosing = false;
		expect(document.Close(EDialogResult.OK)).toBe(true);
		expect(document.Close(EDialogResult.Cancel)).toBe(false);
		expect([document.Closed, document.Result]).toEqual([true, EDialogResult.OK]);
		expect(script.Log.slice(1)).toEqual(["closing OK", "closing OK", "closed OK"]);
		expect(closed).toHaveBeenCalledWith(EDialogResult.OK);
		expect(new CSUiDocument(SignUp()).Close()).toBe(true); // no script: closes with Cancel
	});

	it("the close box of a top-level window closes the form with Cancel, unless OnClosing cancels it", () => {
		const { document, script } = Open();
		script.CancelClosing = true;
		const form = document.Controller<WindowController>("Form");
		expect(form.RequestClose()).toBe(false);
		script.CancelClosing = false;
		expect(form.RequestClose()).toBe(true);
		expect(document.Result).toBe(EDialogResult.Cancel);
	});
});

describe("focus events (WinForms: Enter, Leave)", () => {
	it("every control reports enter and leave; scripts subscribe by widget name", () => {
		const { document, script } = Open();
		const all: string[] = [];
		document.Events.On("widget-event", (name, event) => all.push(`${name}.${event}`));
		const name = document.Controller<TextBoxController>("Name");
		name.Focus();
		name.Blur();
		expect(script.Log.slice(1)).toEqual(["enter Name", "leave Name"]);
		expect(all).toEqual(["Name.enter", "Name.leave"]);
	});
});

describe("validation (WinForms: Validating / Validated, ValidateChildren, ErrorProvider)", () => {
	it("a button with CausesValidation validates every widget in its container first, with a shared context", () => {
		const { document, script } = Open();
		const validated: ValidationContext[] = [];
		document.On("OkButton", "validated", (context) => validated.push(context as ValidationContext));
		document.Controller<ButtonController>("OkButton").PerformClick();

		const context = validated[0]!;
		expect(context).toBeInstanceOf(ValidationContext);
		expect([context.Container, context.Trigger, context.IsValid]).toEqual(["Form", "OkButton", false]);
		expect(context.Errors).toEqual([{ Widget: "Name", Message: "Enter your name" }, { Widget: "Age", Message: "You must be at least 18" }]);
		expect(context.ErrorsFor("Age")).toEqual(["You must be at least 18"]);
		expect(document.ErrorOf("Name")).toBe("Enter your name");
		expect(document.ErrorOf("Outside")).toBeNull(); // not in the form's window
		expect(script.Log.slice(1)).toEqual(["validating OkButton", "validated false", "click OK"]);
		expect(document.Closed).toBe(false); // invalid: the dialog result doesn't apply
	});

	it("when everything is valid the errors clear and the button's EDialogResult closes the form after its click handlers", () => {
		const { document, script } = Open();
		document.Controller<ButtonController>("OkButton").PerformClick();
		document.Controller<TextBoxController>("Name").SetValue("Anton");
		document.Controller<TextBoxController>("Age").SetValue("30");
		document.Controller<ButtonController>("OkButton").PerformClick();
		expect([document.ErrorOf("Name"), document.ErrorOf("Age")]).toEqual([null, null]);
		expect(script.Log.slice(-4)).toEqual(["validated true", "click OK", "closing OK", "closed OK"]);
		expect(document.Result).toBe(EDialogResult.OK);
	});

	it("a validating button without a dialog result only validates; a plain button with one just closes", () => {
		const { document } = Open();
		document.Controller<ButtonController>("Check").PerformClick();
		expect(document.ErrorOf("Name")).toBe("Enter your name");
		expect(document.Closed).toBe(false);
		document.Controller<ButtonController>("CancelButton").PerformClick();
		expect(document.Result).toBe(EDialogResult.Cancel);
	});

	it("ValidateChildren can be called from code with its own context data; a form-level Cancel makes it invalid", () => {
		const { document } = Open();
		document.Controller<TextBoxController>("Name").SetValue("Anton");
		document.Controller<TextBoxController>("Age").SetValue("20");
		const context = document.ValidateChildren("Form", { minimumAge: 30 });
		expect([context.Trigger, context.IsValid, context.Data["minimumAge"]]).toEqual([null, true, 18]); // OnValidating set it
		const all = document.ValidateChildren();
		expect(all.Container).toBe("Root");
		expect(all.ErrorsFor("Outside")).toEqual(["never checked by the form's buttons"]);

		const standalone = new ValidationContext("Root", null);
		standalone.Cancel("The server is down");
		expect([standalone.IsValid, standalone.Errors]).toEqual([false, [{ Widget: "", Message: "The server is down" }]]);
		expect(new ValidationContext("Root", null).Data).toEqual({});
	});

	it("validators can be removed; a document without a script validates nothing and is valid", () => {
		const document = new CSUiDocument(SignUp());
		const off = document.Validate("Name", (context) => context.Error("Name", "nope"));
		expect(document.ValidateChildren().IsValid).toBe(false);
		off();
		off();
		expect(document.ValidateChildren().IsValid).toBe(true);
		expect(() => document.Validate("Nobody", vi.fn())).toThrow('No widget named "Nobody"');
	});

	it("invalid widgets are marked in the view with their message, like an ErrorProvider", async () => {
		const { document } = Open();
		const view = mount(WinLayoutView, { props: { document } });
		document.Controller<ButtonController>("OkButton").PerformClick();
		await nextTick();
		const name = view.get('[data-name="Name"]');
		expect(name.classes()).toContain("win-layout__node--invalid");
		expect(name.get(".win-layout__error").attributes("title")).toBe("Enter your name");
		expect(view.get('[data-name="Outside"]').find(".win-layout__error").exists()).toBe(false);
	});
});

describe("dialog keys (WinForms: AcceptButton, CancelButton)", () => {
	it("Enter clicks the accept button and Escape the cancel button of the window; Enter in a multiline box or on a button doesn't", async () => {
		const { document } = Open();
		const view = mount(WinLayoutView, { props: { document }, attachTo: window.document.body });
		const clicks: string[] = [];
		document.Events.On("widget-event", (name, event) => { if (event === "click") clicks.push(name); });
		const form = view.get('[data-name="Form"] .win-window');
		await form.trigger("keydown", { code: "Enter" });
		await view.get('[data-name="OkButton"] button').trigger("keydown", { code: "Enter" }); // the button's own Enter
		await form.trigger("keydown", { code: "KeyA" });
		expect(clicks).toEqual(["OkButton", "OkButton"]);
		await form.trigger("keydown", { code: "Escape" });
		expect(document.Result).toBe(EDialogResult.Cancel);
		view.unmount();
	});

	it("without an accept or cancel button the keys do nothing but Escape still cancels the form", () => {
		const layout = SignUp();
		layout.Root.Children![0]!.Props["AcceptButton"] = "";
		layout.Root.Children![0]!.Props["CancelButton"] = "Nobody";
		const document = new CSUiDocument(layout);
		expect(document.DialogKey("Form", "Enter")).toBe(false);
		expect(document.DialogKey("Form", "Escape")).toBe(true);
		expect(document.Result).toBe(EDialogResult.Cancel);
		expect(document.DialogKey("Form", "Tab")).toBe(false);
	});
});

describe("modal dialogs (WinForms: ShowDialog, MessageBox.Show)", () => {
	it("ShowDialog shows a layout modally in the host and resolves with its DialogResult", async () => {
		const dialogs = new DialogService();
		const host = mount(WinDialogHost, { props: { service: dialogs }, attachTo: document.body });
		const result = dialogs.ShowDialog(SignUp());
		await nextTick();
		expect(host.findAll(".win-dialog-host__modal")).toHaveLength(1);
		await host.get('[data-name="CancelButton"] button').trigger("keydown", { code: "Enter" });
		await expect(result).resolves.toBe(EDialogResult.Cancel);
		await nextTick();
		expect(host.findAll(".win-dialog-host__modal")).toHaveLength(0);
		host.unmount();
	});

	it("MessageBox resolves with the button chosen; scripts open dialogs and message boxes through their document", async () => {
		const dialogs = new DialogService();
		const host = mount(WinDialogHost, { props: { service: dialogs }, attachTo: document.body });
		class Asker extends UiScript {
			public Answer: MessageBoxResult | null = null;
			public Inner: EDialogResult | null = null;
			public async Ask(): Promise<void> {
				this.Answer = await this.MessageBox("Save changes?", "Notepad", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
				this.Inner = await this.ShowDialog(SignUp());
			}
		}
		const layout = NewLayout("Main");
		layout.Script = "Asker";
		const main = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Asker", Asker), Dialogs: dialogs });
		const asking = (main.Script as Asker).Ask();
		await nextTick();
		expect(host.get("[role=alertdialog]").text()).toContain("Save changes?");
		await host.findAll(".win-messagebox__buttons button")[1]!.trigger("click");
		await new Promise((resolve) => setTimeout(resolve, 0));
		await nextTick();
		expect(dialogs.Open).toHaveLength(1);
		dialogs.Open[0]!.Document!.Close(EDialogResult.Abort);
		await asking;
		expect([(main.Script as Asker).Answer, (main.Script as Asker).Inner]).toEqual([MessageBoxResult.No, EDialogResult.Abort]);
		// a Task: awaitable like a Promise, and its state readable at once
		expect(dialogs.MessageBox("Done")).toBeInstanceOf(CSTask);
		host.unmount();
	});

	it("a document without a dialog service can't open dialogs", async () => {
		class Lonely extends UiScript { public Try(): Promise<unknown> { return this.MessageBox("x"); } }
		const layout = NewLayout("x");
		layout.Script = "Lonely";
		const document = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Lonely", Lonely) });
		expect(() => (document.Script as Lonely).Try()).toThrow("This UI has no dialog service: create its UiDocument with { Dialogs }");
	});
});


describe("form edges", () => {
	it("a widget with several errors shows the first one", () => {
		const document = new CSUiDocument(SignUp());
		document.Validate("Name", (context) => { context.Error("Name", "first"); context.Error("Name", "second"); });
		expect(document.ValidateChildren().ErrorsFor("Name")).toEqual(["first", "second"]);
		expect(document.ErrorOf("Name")).toBe("first");
	});

	it("a script that overrides nothing goes through the whole lifecycle", () => {
		class Plain extends UiScript {}
		const layout = SignUp("Plain");
		const document = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Plain", Plain) });
		document.NotifyShown();
		expect(document.ValidateChildren().IsValid).toBe(true);
		expect(document.Close(EDialogResult.OK)).toBe(true);
		expect(() => document.Dispose()).not.toThrow();
	});
});
