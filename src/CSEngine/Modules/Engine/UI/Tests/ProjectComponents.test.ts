// @vitest-environment jsdom
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { CompileProjectComponents } from "../../../../Core/BuildTools/ProjectComponents";
import { LoadComponentBundle, ProjectComponentController, ProjectWidgets } from "../Source/Documents/ProjectComponents";
import { BuiltInWidgets } from "../Source/Documents/Widgets";
import { CreateNode, NewLayout } from "../Source/Documents/Layout";
import { CSUiDocument } from "../Source/Documents/UiDocument";
import WinLayoutView from "../Source/Documents/WinLayoutView.vue";

const Source = `<script setup>
defineOptions({ui:{name:'Project counter',category:'Gameplay',size:[200,64]}});
defineProps({value:{type:Number,default:7,ui:'Value'},hidden:{type:String,default:'private'}});
defineEmits(['increment']);
</script><template><button data-project-counter @click="$emit('increment',value)">{{value}}</button></template><style scoped>button { color: rgb(255, 0, 0); }</style>`;

describe("project-local Vue components", () => {
	it("keeps project registries isolated and exposes only explicit, valid JSON properties", () => {
		const component = defineComponent({ ui: { name: "Input", category: "Game" }, props: {
			text: { type: String, ui: true }, count: { type: Number, ui: true }, checked: { type: Boolean, ui: true },
			choice: { type: String, ui: { choices: ["one", "two"], label: "Mode" } },
			data: { type: Object, default: () => ({ a: 1 }), ui: { kind: "json" } },
			empty: { type: Object, ui: true }, hidden: String,
		}, emits: { submit: null } });
		const widgets = ProjectWidgets({ "Input.vue": { default: component }, "Helper.vue": { default: {} } });
		expect(widgets.Get("project:Input")!.Props.map((p) => p.Default)).toEqual(["", 0, false, "one", { a: 1 }, null]);
		expect(widgets.Get("project:Input")!.Events).toEqual(["submit"]);
		expect(BuiltInWidgets.Has("project:Input")).toBe(false);
		for (const ui of [{ name: "", category: "Game" }, { name: "X", category: "" }, { name: "X", category: "G", size: [0, 5] }, { name: "X", category: "G", size: [1] }]) {
			expect(() => ProjectWidgets({ "Bad.vue": { default: { ui } } })).toThrow();
		}
		for (const prop of [{ default: () => Symbol(), ui: true }, { type: Number, default: "wrong", ui: true }, { ui: { kind: "unknown" } }, { ui: { choices: [] } }, { ui: { choices: [1] } }]) {
			expect(() => ProjectWidgets({ "Bad.vue": { default: { ui: { name: "Bad", category: "Game" }, props: { bad: prop } } } })).toThrow();
		}
		expect(() => new ProjectComponentController({}).SetProp("bad", undefined as never)).toThrow("JSON");
	});

	it("consumes the layout document without leaking attributes or warning on reactive updates", async () => {
		const seen: unknown[] = [];
		const component = defineComponent({
			ui: { name: "Preview", category: "Game" },
			props: { value: { type: Number, default: 0, ui: true } },
			setup: (props, { attrs }) => () => {
				seen.push(attrs["document"]);
				return h("span", { "data-preview": "" }, String(props.value));
			},
		});
		const widgets = ProjectWidgets({ "Preview.vue": { default: component } });
		const layout = NewLayout("Preview");
		layout.Root.Children!.push(CreateNode("project:Preview", "Preview", 0, 0, widgets));
		const doc = new CSUiDocument(layout, { Widgets: widgets });
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const view = mount(WinLayoutView, { props: { document: doc } });
		try {
			await flushPromises();
			const controller = doc.Controller<ProjectComponentController>("Preview");
			for (let i = 1; i <= 3; i++) {
				controller.SetProp("value", i);
				await nextTick();
				expect(view.get("[data-preview]").text()).toBe(String(i));
			}
			expect(seen.length).toBeGreaterThanOrEqual(4);
			expect(seen.every(value => value === undefined)).toBe(true);
			expect(warn.mock.calls.filter(args => String(args[0]).includes("Extraneous non-props attributes (document)"))).toHaveLength(0);
		} finally {
			view.unmount();
			doc.Dispose();
			warn.mockRestore();
		}
	});


	it("shares model changes and slots with the document controller", async () => {
		const component = defineComponent({ ui: { name: "Model", category: "Game" }, props: { modelValue: { type: String, default: "old", ui: true } }, emits: ["update:modelValue"], setup: (props, { emit, slots }) => () => h("button", { onClick: () => emit("update:modelValue", "new") }, [props.modelValue, slots.default?.()]) });
		const widgets = ProjectWidgets({ "Model.vue": { default: component } });
		const node = CreateNode("project:Model", "Model", 0, 0, widgets);
		const controller = widgets.Get(node.Type)!.CreateController!(node) as ProjectComponentController;
		let changed: unknown; controller.Events.On("change", (value) => { changed = value; });
		const view = mount(widgets.Get(node.Type)!.Component!, { props: { node, controller }, slots: { default: "Slot content" } });
		expect(view.text()).toContain("Slot content");
		await view.get("button").trigger("click");
		expect(changed).toBe("new"); expect(controller.Properties["modelValue"]).toBe("new"); expect(view.text()).toContain("new");
		view.unmount();
	});

	it("resolves local modules with caching and rejects unavailable or escaping dependencies", async () => {
		const loaded = await LoadComponentBundle({ Modules: { "nested/Widget.vue": "const a=require('../helper'); if(a!==require('../helper'))throw Error('duplicate'); exports.default={ui:{name:a.name,category:'Test'}}", "helper/index.js": "require('./cycle');exports.name='Local'", "helper/cycle.ts": "require('./index.js')" }, Entries: ["nested/Widget.vue"], Styles: [".test-project-style{}"] });
		expect(loaded.Widgets.Get("project:nested/Widget")!.Label).toBe("Local"); loaded.Dispose(); loaded.Dispose();
		for (const request of ["node:fs", "./missing", "../outside"]) {
			await expect(LoadComponentBundle({ Modules: { "Bad.vue": `require(${JSON.stringify(request)})` }, Entries: ["Bad.vue"], Styles: [] })).rejects.toThrow();
		}
	});

	it("removes previously installed styles if attaching a later stylesheet fails", async () => {
		const append = document.head.append.bind(document.head); let calls = 0;
		vi.spyOn(document.head, "append").mockImplementation((...nodes) => { if (++calls === 2) throw new Error("style unavailable"); append(...nodes); });
		await expect(LoadComponentBundle({ Modules: {}, Entries: [], Styles: [".temporary-component-style{}", ".second{}"] })).rejects.toThrow("style unavailable");
		expect([...document.head.querySelectorAll("style")].some((style) => style.textContent?.includes("temporary-component-style"))).toBe(false);
	});

	it("renders an imported Quasar component with the same injected Quasar instance", async () => {
		const loaded = await LoadComponentBundle({ Modules: { "Quasar.vue": `const {h}=require('vue'); const {QBtn,useQuasar}=require('quasar'); exports.default={ui:{name:'Quasar',category:'Game'},setup(){const q=useQuasar();return()=>h(QBtn,{label:q?'Shared Quasar':'Missing'})}}` }, Entries: ["Quasar.vue"], Styles: [] });
		const node = CreateNode("project:Quasar", "Q", 0, 0, loaded.Widgets);
		const definition = loaded.Widgets.Get(node.Type)!;
		const wrapper = mount(definition.Component!, { props: { node, controller: definition.CreateController!(node) } });
		await flushPromises(); await flushPromises();
		await vi.waitFor(() => expect(wrapper.get("button").text()).toBe("Shared Quasar"), {timeout: 10000});
		wrapper.unmount(); loaded.Dispose();
	});

	it("compiles Options API, TypeScript helpers, nested SFCs and imported images and CSS", async () => {
		const folder = mkdtempSync(join(tmpdir(), "cse-component-assets-"));
		const root = join(folder, "UIComponents"); mkdirSync(root);
		writeFileSync(join(root, "helper.ts"), "export const value:number=12");
		writeFileSync(join(root, "data.json"), '{"label":"Asset label"}');
		writeFileSync(join(root, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
		writeFileSync(join(root, "theme.css"), '.asset{background:url(./logo.svg)}');
		writeFileSync(join(root, "Child.vue"), '<template><span>Child</span></template>');
		writeFileSync(join(root, "Parent.vue"), `<script lang="ts">import {value} from './helper'; import data from './data.json';import './theme.css';import Child from './Child.vue';export default {ui:{name:'Assets',category:'Game'},components:{Child},data(){return {value,label:data.label}}}</script><template><section><img src="./logo.svg"><Child/>{{label}} {{value}}</section></template>`);
		try {
			const loaded = await LoadComponentBundle(CompileProjectComponents(folder));
			const node = CreateNode("project:Parent", "Parent", 0, 0, loaded.Widgets); const definition = loaded.Widgets.Get(node.Type)!;
			const view = mount(definition.Component!, { props: { node, controller: definition.CreateController!(node) } }); await flushPromises();
			expect(view.text()).toContain("ChildAsset label 12"); expect(view.get("img").attributes("src")).toMatch(/^data:image\/svg\+xml;base64,/);
			view.unmount(); loaded.Dispose();
		} finally { rmSync(folder, {recursive:true,force:true}); }
	});
	it("compiles an SFC, exposes annotated properties, renders with the existing Vue and forwards events", async () => {
		const folder = mkdtempSync(join(tmpdir(), "cse-component-test-"));
		mkdirSync(join(folder, "UIComponents")); writeFileSync(join(folder, "UIComponents", "Counter.vue"), Source);
		try {
			const bundle = CompileProjectComponents(folder);
			const loaded = await LoadComponentBundle(bundle);
			expect(loaded.Widgets.Get("project:Counter")).toMatchObject({ Label: "Project counter", Group: "Gameplay", Size: [200, 64], Props: [{Key:"value",Label:"Value",Kind:"number",Default:7}] });
			const layout = NewLayout("Custom"); layout.Root.Children!.push(CreateNode("project:Counter", "Counter", 0, 0, loaded.Widgets));
			const document = new CSUiDocument(layout, { Widgets: loaded.Widgets });
			const control = document.Controller<ProjectComponentController>("Counter");
			let increment: unknown; control.Events.On("increment", (value) => { increment = value; });
			const wrapper = mount(WinLayoutView, { props: { document } }); await flushPromises();
			expect(wrapper.get("[data-project-counter]").text()).toBe("7");
			control.SetProp("value", 42); await nextTick();
			expect(wrapper.get("[data-project-counter]").text()).toBe("42");
			await wrapper.get("[data-project-counter]").trigger("click"); expect(increment).toBe(42);
			wrapper.unmount(); document.Dispose(); loaded.Dispose();
			expect([...globalThis.document.querySelectorAll("style")].some((s) => s.textContent?.includes("rgb(255, 0, 0)"))).toBe(false);
		} finally { rmSync(folder, { recursive: true, force: true }); }
	});
});
