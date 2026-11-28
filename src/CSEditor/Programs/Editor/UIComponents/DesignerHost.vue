<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, ref, shallowRef, watch, type Component } from "vue";
import { ParseUiManifest, ToolThemes, UseControl, type FMenuItem } from "@cse/ui";
import { DesignerController } from "../../../../CSEngine/Modules/Editor/UIDesigner/Source/DesignerController";
import { ProjectSession, type IDesignerApi } from "../../../../CSEngine/Modules/Editor/UIDesigner/Source/Project";
import { CSProjectCodeHost } from "../../../Modules/ContentBrowser/Source/ProjectCodeHost";

/** The real UI Designer, loaded with the editor and only hidden afterwards. */
export default defineComponent({
	name: "DesignerHost",
	inheritAttrs: false,
	ui: { name: "Designer host", category: "Editor", size: [640, 480] },
	props: {
		shellMenus: { type: String, default: "[]" },
		menuTarget: { type: String, default: '[data-name="Menu"]' },
		shown: { type: Boolean, default: false, ui: "Shown" },
		path: { type: String, default: "", ui: "Document path" },
		themeIndex: { type: String, default: "0" },
	},
	emits: ["theme", "command", "dirty"],
	setup(props, { emit }) {
		const view = shallowRef<Component | null>(null);
		const project = shallowRef<ProjectSession>();
		const designer = UseControl(new DesignerController());
		watch(() => designer.Dirty, (dirty) => emit("dirty", dirty));
		const failed = ref("");
		let opening: Promise<void> | undefined;
		let pending = Promise.resolve();
		let paths = new Map<string, string>();
		const files = new CSProjectCodeHost();
		const unavailable = async (): Promise<never> => { throw new Error("This action is available in the desktop UI Designer."); };
		async function load(): Promise<void> {
			const response = await fetch("/cse-project.json");
			if (!response.ok) throw new Error("The project could not be opened.");
			const data = await response.json() as { Name: string; Content: string[]; UiManifest?: string; };
			if (!data.Name) throw new Error("Open a project to see its UI documents.");
			const manifest = data.UiManifest ?? "Content/UI/Ui.manifest.json";
			const folder = manifest.slice(0, manifest.lastIndexOf("/") + 1);
			const documents = data.Content.includes(manifest) ? ParseUiManifest(await files.Read(manifest)).Documents : [];
			paths = new Map(documents.map((entry) => [entry.Id, `${folder}${entry.Path}`]));
			for (const path of data.Content) {
				if (!path.endsWith(".ui.json") || [...paths.values()].includes(path)) continue;
				const stem = path.split("/").at(-1)!.slice(0, -8);
				let id = stem;
				for (let suffix = 2; paths.has(id); suffix++) id = `${stem}_${suffix}`;
				paths.set(id, path);
				documents.push({ Id: id, Path: path.startsWith(folder) ? path.slice(folder.length) : path, Script: "" });
			}
			const api: IDesignerApi = {
				Open: async () => ({ Name: data.Name, File: data.Name, Documents: documents, Folders: data.Content.filter((path) => path.startsWith(folder) && path !== folder && path.endsWith("/")).map((path) => path.slice(folder.length, -1)) }),
				Read: async (_file, id) => {
					const path = paths.get(id);
					if (!path) throw new Error("The UI document could not be found.");
					return files.Read(path);
				},
				IdProblem: async () => "Create a UI document from the Content Browser.",
				Save: unavailable, SetTheme: unavailable, CodeFiles: () => files.Files(),
				ReadCode: (_file, path) => files.Read(path), WriteCode: unavailable,
			};
			project.value = await ProjectSession.Start(api, data.Name, designer, [...paths].find(([, path]) => path === props.path)?.[0]);
		}
		watch(() => [props.shown, props.path] as const, ([shown, path]) => {
			if (!shown || import.meta.env.MODE === "test") return;
			pending = pending.then(async () => {
				failed.value = "";
				await (opening ??= load().catch((error) => { opening = undefined; throw error; }));
				let id = [...paths].find(([, value]) => value === path)?.[0];
				if (path && !id) {
					await (opening = load().catch((error) => { opening = undefined; throw error; }));
					id = [...paths].find(([, value]) => value === path)?.[0];
					if (!id) throw new Error("The UI document could not be found in this project.");
				}
				if (id && project.value!.State.Current !== id) {
					const error = await project.value!.OpenDocument(id, designer);
					if (error) throw new Error(error);
				}
				view.value ??= (await import("../../../../CSEngine/Modules/Editor/UIDesigner/Source/WinDesigner.vue")).default;
			}).catch((error: Error) => { failed.value = error.message; });
		}, { immediate: true });
		return () => h("div", {
			class: "editor-designer-host",
			"data-designer-host": "true",
			"data-shown": props.shown ? "true" : "false",
			style: {
				height: "100%",
				minHeight: "0",
				visibility: props.shown ? "visible" : "hidden",
				pointerEvents: props.shown ? "auto" : "none",
			},
		}, [
			view.value && props.shown ? h(view.value, { controller: designer, project: project.value, menuTarget: props.menuTarget, menuExtensions: JSON.parse(props.shellMenus) as FMenuItem[], onMenuCommand: (id: string) => emit("command", id), browseProjectOnly: true, embeddedTheme: ToolThemes[Number(props.themeIndex)], onEmbeddedThemeChange: (index: number) => emit("theme", String(index)) }) : null,
			failed.value ? h("p", { role: "status" }, failed.value) : null,
		]);
	},
});
</script>

<style>
.editor-designer-host { position: relative; overflow: hidden; }
.editor-designer-host :deep(.win-native-frame) { position: relative; width: 100%; height: 100%; min-height: 0; }
</style>
