// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { EEntityPreset } from "./EntityPresets";
import { ComponentCatalog, ComponentExportAliases, ComponentOwnershipConflict, HasAmbiguousComponentAddress, MatchesComponentKind, type FSceneComponentKind } from "./Components";
import { ReadScene, WriteScene, type FTextEntity, type FTextScene } from "./SceneText";
import { BuildViewportMarks } from "./ViewportMarks";
import { CSSceneClipboard } from "./SceneClipboard";
import { CSSceneComponentEdits } from "./SceneComponentEdits";
import { AssignLocalId, CSScenePlacement } from "./ScenePlacement";
import { ReadSessionSnapshot, WriteSessionSnapshot } from "./SceneSessionSnapshot";
import { CSSceneTransformEdits } from "./SceneTransformEdits";
import type { FViewportMark } from "./EditorViewport";
import type { FPreviewEdit } from "./PreviewGizmo";
import { BuildInspectorRows, type FInspectorRow, type FInspectorSource } from "./InspectorRows";
import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import { DefaultComponentPresentation } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation";
import { ApplyHistoryStep, CSSceneHistory, type FSceneHistoryStep } from "./SceneHistory";
import { CSSceneEntityEdits } from "./SceneEntityEdits";
import { CollisionRemovalConflict } from "./CollisionAuthoring";
import { FieldsFromTypeScript, type FInspectorJsonValue } from "../../Inspector/Source/Expose";
/** The fixture project the shell edits until a real .cseproject is opened. */
export const SampleSceneText = [
	`Ent("Lamp", [Comp("MeshRenderer", {"Power":1,"Color":{"r":1,"g":0},"Tags":["lamp"]}), CSharp("Game.Lamp", {"Power":2})], { position: [0, 1, 0] })`,
	`Ent("Camera", [Comp("FixedCamera", {"Fov":60})], { position: [0, 2, 4] })`,
].join("\n");

export const SampleTypeScript = `
class MeshRenderer extends Component {
  @Expose
  public Power = 1
  @Expose
  public Color = { r: 1, g: 0 }
  @Expose
  public Tags = ["lamp"]
  private note = "mesh"
}
class FixedCamera extends Component {
  @Expose
  public Fov = 60
}
`;

export const SampleCSharp = `
class Lamp : Component {
  [Expose]
  public int Power = 2;
  private string note = "script";
}
`;

export const SampleContent = ["Content/Meshes/Lamp.mesh", "Content/UI/Menu.ui.json"];
export const SampleSource = ["Source/Lamp.ts", "Source/Lamp.cs"];

export type { FInspectorRow, InspectorRow } from "./InspectorRows";

/** The open fixture: graph selection, inspector rows, and writing a public field. */
export class CSSceneEditorSession {
	public readonly Scene: FTextScene;
	public Catalog: FSceneComponentKind[];
	public Selected = "";
	private readonly _typescript: string;
	private readonly _csharp: string;
	private readonly _types = new Map<string, FInspectorSource>();
	private readonly _inspectorTypes = {
		ts: new Map<string, FInspectorSource | null>(),
		csharp: new Map<string, FInspectorSource | null>(),
	};
	private readonly _catalogConflicts = new Set<string>();
	private readonly _nonSpatialMapKeys = new Set<string>();
	private readonly _unavailableModules = new Map<string, string>();
	private readonly _history = new CSSceneHistory((step, forward) => this.ApplyInternal(step, forward));
	private readonly _clipboard: CSSceneClipboard;
	private readonly _placement = new CSScenePlacement();
	private readonly _components: CSSceneComponentEdits;
	private readonly _entities: CSSceneEntityEdits;
	private readonly _transforms: CSSceneTransformEdits;

	public constructor(text: string | FTextScene = SampleSceneText, typescript = SampleTypeScript, csharp = SampleCSharp) {
		this.Scene = typeof text === "string" ? ReadScene(text).Scene ?? { Entities: [] } : text;
		this.Catalog = ComponentCatalog(typescript, csharp);
		this._typescript = typescript;
		this._csharp = csharp;
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
		this._components = new CSSceneComponentEdits(
			this.Scene, () => this.EntityInternal(), () => this.Rows(), this._history, this._inspectorTypes.ts,
		);
this._clipboard = new CSSceneClipboard(
			this.Scene, this._history, () => this.EntityInternal(),
		() => this.Selected, (name) => { this.Selected = name; },
		);
		this._transforms = new CSSceneTransformEdits(
			this.Scene, this._history, () => this.EntityInternal(), () => this.Rows(),
			(name) => { this.Selected = name; }, (step) => this.ApplyInternal(step, true),
			component => component.Kind !== "comp" || !this._nonSpatialMapKeys.has(component.Type),
		);
		this._entities = new CSSceneEntityEdits(
			this.Scene, this._history, () => this.Selected, (name) => { this.Selected = name; },
		);
	}

	/** Class texts used instead of the fixture sources when the project has that class. */
	public SetTypes(entries: readonly (FInspectorSource & { Name: string; Selectable?: boolean; UnavailableModule?: string; })[]): void {
		const previousTypes = new Map(this._inspectorTypes.ts);
		this._types.clear();
		this._inspectorTypes.ts.clear();
		this._inspectorTypes.csharp.clear();
		this._catalogConflicts.clear();
		this._nonSpatialMapKeys.clear();
		this._unavailableModules.clear();
		this.Catalog = [];
		const csharp: string[] = [];
		const selectable = new Set<string>();
		const compilerComponents: FSceneComponentKind[] = [];
		const legacyTypeScript: string[] = [];
		for (const entry of entries) {
			this._types.set(entry.Name, entry);
			this.BindInspectorTypeInternal(entry.Name, entry);
			if (entry.UnavailableModule) this._unavailableModules.set(entry.Name, entry.UnavailableModule);
			if (entry.bCompilerComponent) {
				compilerComponents.push( { Name: entry.Name, Language: entry.Language } );
			}
			else if (entry.Language === "csharp") csharp.push( entry.Text );
			else legacyTypeScript.push( entry.Text );
			if (entry.Selectable !== false) selectable.add(`${entry.Language}:${entry.Name}`);
		}
		for (const entry of entries) {
			for (const alias of entry.ScriptAliases ?? []) {
				this.BindInspectorTypeInternal(alias, entry);
			}
			if (entry.Language === "csharp") continue;
			if (entry.MapKey) this.BindInspectorTypeInternal(entry.MapKey, entry);
			const legacyKey = DefaultComponentDisplayName(entry.MapKey ?? entry.Name);
			this.BindInspectorTypeInternal(legacyKey, entry);
			const key = entry.DisplayName ?? legacyKey;
			this.BindInspectorTypeInternal(key, entry);
		}
		for (const [name, alias] of ComponentExportAliases(legacyTypeScript.join("\n"))) {
			const entry = this._inspectorTypes.ts.get(name);
			if (entry) this.BindInspectorTypeInternal(alias, entry);
			else if (entry === null) this._inspectorTypes.ts.set(alias, null);
		}
		if (entries.length > 0) {
			const candidates = [
				...ComponentCatalog(legacyTypeScript.join("\n"), csharp.join("\n")),
				...compilerComponents,
			];
			const counts = new Map<string, number>();
			const mapKeys = new Map<string, number>();
			const keysOf = (kind: FSceneComponentKind): Set<string> => {
				const entry = entries.find((source) => source.Name === kind.Name && source.Language === kind.Language);
				const key = entry?.MapKey ?? kind.Name;
				const legacy = DefaultComponentDisplayName(key);
				return new Set([
					entry?.Name ?? kind.Name, key, legacy, entry?.DisplayName ?? legacy,
					...(entry?.bCompilerComponent ? entry.ScriptAliases ?? [] : []),
				]);
			};
			for (const kind of candidates) {
				counts.set(kind.Name, (counts.get(kind.Name) ?? 0) + 1);
				if (kind.Language === "ts") {
					for (const key of keysOf(kind)) mapKeys.set(key, (mapKeys.get(key) ?? 0) + 1);
				}
			}
			for (const kind of candidates) {
				if ((counts.get(kind.Name) ?? 0) > 1 || kind.Language === "ts"
					&& [...keysOf(kind)].some(key => (mapKeys.get(key) ?? 0) > 1)) {
					this._catalogConflicts.add(kind.Name);
				}
			}
			this.Catalog = candidates
				.filter(({ Name, Language }) => !this._catalogConflicts.has(Name) && selectable.has(`${Language}:${Name}`))
				.map((kind) => {
					const source = this._types.get(kind.Name);
					return {
						...kind,
						...(source?.DisplayName ? { DisplayName: source.DisplayName } : {}),
						Icon: source?.Icon ?? DefaultComponentPresentation.Icon,
						Subsystem: source?.Subsystem ?? DefaultComponentPresentation.Subsystem,
						...(kind.Language === "ts" && source?.bRequiresTransform === false ? { bRequiresTransform: false as const } : {}),
						...(kind.Language === "ts" && source?.bOwnsPhysicsBody ? { bOwnsPhysicsBody: true as const } : {}),
						...(kind.Language === "ts" && source?.RenderOwnership ? { RenderOwnership: source.RenderOwnership } : {}),
						...(source?.MapKey ? { MapKey: source.MapKey } : {}),
						...(kind.Language === "ts" && source?.bCompilerComponent && source.ScriptAliases
							? { ScriptAliases: source.ScriptAliases } : {}),
					};
				});
			// Runtime maps resolve registered keys, display names and exact generated aliases.
			// Include disabled/ambiguous declarations when detecting collisions; only an
			// enabled, selectable, unique non-spatial candidate can authorize removal.
			const keys = new Map<string, Set<(typeof entries)[number]>>();
			for (const entry of entries) {
				if (entry.Language !== "ts") continue;
				const key = entry.MapKey ?? entry.Name;
				const legacy = DefaultComponentDisplayName(key);
				for (const alias of new Set([
					key, legacy, entry.DisplayName ?? legacy,
					...(entry.bCompilerComponent ? entry.ScriptAliases ?? [] : []),
				])) {
					const matches = keys.get(alias) ?? new Set<(typeof entries)[number]>();
					matches.add(entry);
					keys.set(alias, matches);
				}
			}
			for (const [key, matches] of keys) {
				if (matches.size !== 1) continue;
				const entry = [...matches][0]!;
				if (entry.Selectable === false || entry.UnavailableModule || entry.bRequiresTransform !== false) continue;
				if (this.Catalog.some(kind => kind.Language === "ts" && kind.Name === entry.Name && kind.bRequiresTransform === false)) {
					this._nonSpatialMapKeys.add(key);
				}
			}
		}
		this.MigrateExposedFieldsInternal(previousTypes);
	}

	private MigrateExposedFieldsInternal(previousTypes: ReadonlyMap<string, FInspectorSource | null>): void {
		const history = this._history.Snapshot();
		const steps = [...history.Undo, ...history.Redo];
		const entities = [...this.Scene.Entities];
		for (const step of steps) {
			if (step.Kind === "delete" || step.Kind === "spawn") entities.push(step.Entity);
			if (step.Kind === "add" || step.Kind === "remove") {
				const entity = this.Scene.Entities.find(candidate => candidate.Name === step.Name);
				if (entity && !entity.Components.includes(step.Component)) {
					entities.push({ ...entity, Components: [...entity.Components, step.Component] });
				}
			}
		}
		for (const entity of entities) {
			for (const component of entity.Components) {
				if (component.Kind !== "comp" || HasAmbiguousComponentAddress(entity, component.Type)) continue;
				const previous = previousTypes.get(component.Type);
				const current = this._inspectorTypes.ts.get(component.Type);
				if (!previous?.bCompilerComponent || !current?.bCompilerComponent
					|| !previous.Name || previous.Name !== current.Name || previous.Text === current.Text
					|| previous.Selectable === false || current.Selectable === false
					|| previous.UnavailableModule || current.UnavailableModule) continue;
				const before = FieldsFromTypeScript(previous.Text).Fields;
				const after = FieldsFromTypeScript(current.Text).Fields;
				for (const field of after) {
					const alias = field.ExposeAlias;
					if (!alias || after.filter(candidate => candidate.ExposeAlias === alias).length !== 1) continue;
					const matches = before.filter(candidate => candidate.ExposeAlias === alias);
					if (matches.length !== 1) continue;
					const oldName = matches[0]!.Declared;
					if (after.some(candidate => candidate.Declared === oldName)
						|| before.some(candidate => candidate.Declared === field.Declared)
						|| !Object.hasOwn(component.Props, oldName) || Object.hasOwn(component.Props, field.Declared)) continue;
					Object.defineProperty(component.Props, field.Declared, {
						value: component.Props[oldName], enumerable: true, configurable: true, writable: true,
					});
					delete component.Props[oldName];
					for (const step of steps) {
						if (step.Kind !== "field" || step.Name !== entity.Name || step.Type !== component.Type) continue;
						step.Before = RenameHistoryField(step.Before, oldName, field.Declared);
						step.After = RenameHistoryField(step.After, oldName, field.Declared);
						const address = component.Type + "." + oldName;
						if (step.Declared === address || step.Declared.startsWith(address + "/")) {
							step.Declared = component.Type + "." + field.Declared + step.Declared.slice(address.length);
						}
					}
				}
			}
		}
	}

	/** An alias may bind only one declaration in its own script language. */
	private BindInspectorTypeInternal(key: string, source: FInspectorSource): void {
		const types = this._inspectorTypes[source.Language];
		const previous = types.get(key);
		types.set(key, previous === undefined || previous === source ? source : null);
		if (!this._types.has(key)) this._types.set(key, source);
	}

	public Move(name: string, x: number, z: number): string {
		return this._transforms.Move(name, x, z);
	}

	public EditPreview(edit: FPreviewEdit): string {
		return this._transforms.EditPreview(edit);
	}

	public ApplyInspectorTransform(fields: Readonly<Record<string, string>>): string {
		return this._transforms.ApplyInspectorTransform(fields);
	}

	public CanUndo(): boolean { return this._history.CanUndo(); }
	public CanRedo(): boolean { return this._history.CanRedo(); }
	public Undo(): string {
		const conflict = this.HistoryRemovalConflictInternal(this._history.Snapshot().Undo.at(-1), false);
		if (conflict) return conflict;
		const step = this._history.Undo();
		if (!step) return "Nothing to undo.";
		return this.StepTextInternal(step, "undone");
	}

	public Redo(): string {
		const conflict = this.HistoryRemovalConflictInternal(this._history.Snapshot().Redo.at(-1), true);
		if (conflict) return conflict;
		const step = this._history.Redo();
		if (!step) return "Nothing to redo.";
		return this.StepTextInternal(step, "redone");
	}

	public Names(): string[] {
		return this.Scene.Entities.map((entity) => entity.Name);
	}

	public Hierarchy(): { Name: string; Parent?: string; }[] {
		return this.Scene.Entities.map(({ Name, Parent }) => Parent ? { Name, Parent } : { Name });
	}

	public Reparent(name: string, parentName: string): string {
		return this._transforms.Reparent(name, parentName);
	}

	public EditWorldPreview(edit: FPreviewEdit): string {
		return this._transforms.EditWorldPreview(edit);
	}

	public Marks(): FViewportMark[] {
		return BuildViewportMarks(this.Scene.Entities, this._inspectorTypes.ts);
	}

	public KeptText(): string[] {
		return this.Scene.Entities.flatMap((entity) => (entity.Pending ?? []).map((option) => `${entity.Name}.${option.Key} was kept as text and was not evaluated.`));
	}

	public Select(name: string): boolean {
		if (name && !this.Scene.Entities.some((entity) => entity.Name === name)) return false;
		this.Selected = name;
		return true;
	}

	public Address(): { LocationId?: string; InstanceId?: string; LocalId: string; } | null {
		return this._placement.Address(this.EntityInternal()?.LocalId);
	}

	public Placement(): { LocationId: string; InstanceId: string; } | null {
		return this._placement.Placement();
	}

	public BindPlacement(locationId: string, instanceId: string): boolean {
		return this._placement.BindPlacement(locationId, instanceId);
	}

	public ClearPlacement(): void {
		this._placement.ClearPlacement();
	}

	/** Selects by the saved local id, not by the visible name or list index. */
	public SelectLocal(localId: string): boolean {
		const entity = this.Scene.Entities.find((entry) => entry.LocalId === localId);
		if (!entity) return false;
		this.Selected = entity.Name;
		return true;
	}

	public PlaceInWorld(localId: string): string {
		return AssignLocalId(this.Scene.Entities, this.EntityInternal(), localId);
	}

	public Rows(): FInspectorRow[] {
		const entity = this.EntityInternal();
		return entity ? BuildInspectorRows(entity, this._inspectorTypes.ts, this._typescript, this._csharp, this._inspectorTypes.csharp) : [];
	}

	/** Writes one public field or a Position axis. A private field or a bad number is refused. */
	public Edit(declared: string, text: string): string {
		const row = this.Rows().find((entry) => entry.Declared === declared);
		if (!row) return "That field is not on this entity.";
		if (!row.Editable) return `${row.Name} is visible and cannot be edited.`;
		if (declared === "Entity.Name") return this.Rename(text);
		if (row.Kind === "number") {
			const value = Number(text);
			if (!text.trim() || !Number.isFinite(row.ScriptVectorAxis || row.Slider?.Type === "System.Double" ? value : Math.fround(value))) {
				return `${row.Name} needs a finite number.`;
			}
			if (row.Slider) {
				const { Minimum, Maximum, Type } = row.Slider;
				if (Type === "System.Int32" && !Number.isInteger(value)) return `${row.Name} needs an Int32 value.`;
				if (value < Minimum || value > Maximum) return `${row.Name} must be between ${Minimum} and ${Maximum}.`;
			}
			return this._components.Edit(declared, text, row.Name, false, value);
		}
		if (row.CreateCollection && text !== (row.CreateCollection === "list" ? "[]" : "{}")) {
			return `Create an empty ${row.CreateCollection} before editing its entries.`;
		}
		if (row.CreateObject && text !== "{}") return "Create an empty object to use its constructor defaults.";
		if (row.DictionaryScalar && !row.DictionaryEntry) return "Edit individual dictionary entries.";
		const scalar = row.DictionaryEntry ? row.DictionaryScalar : row.Drop ? row.ListScalar : row.ManagedScalar;
		if (scalar) {
			const value = scalar === "string" ? text
				: scalar === "boolean" ? (text === "true" || text === "false" ? text === "true" : undefined)
				: text.trim() && Number.isFinite(Number(text)) ? Number(text) : undefined;
			if (row.ManagedInt32 && (typeof value !== "number" || !Number.isInteger(value)
				|| value < -2147483648 || value > 2147483647)) return `${row.Name} needs an Int32 value.`;
			if (value === undefined || (row.ManagedSingle && !Number.isFinite(Math.fround(Number(value))))) return `${row.Name} needs a ${scalar}.`;
			return this._components.Edit(declared, text, row.Name, false, value);
		}
		if (row.ScriptEnumChoices) {
			const choice = row.ScriptEnumChoices.find(option => JSON.stringify(option.Value) === text);
			if (!choice) return "Choose a declared enum value.";
			return this._components.Edit(declared, text, row.Name, false, choice.Value);
		}
		if (row.EnumNames && !row.EnumNames.includes(text)) return "Choose a declared enum value.";
		if (declared.startsWith("Transform.Position/")) {
			return this._transforms.EditPosition(row.Name, declared, text);
		}
		if (declared.startsWith("Transform.Size/")) {
			return this._transforms.EditSize(declared, text);
		}
		if (declared.startsWith("Transform.Scale/")) {
			return this._transforms.EditScale(declared, text);
		}
		if (declared.startsWith("Transform.Rotation/")) {
			return this._transforms.EditRotation(row.Name, declared, text);
		}
		return this._components.Edit(declared, text, row.Name, row.EnumNames !== undefined);
	}

	public Append(declared: string): string {
		return this._components.Append(declared);
	}

	public AddDictionaryEntry(declared: string, key: string): string {
		return this._components.ChangeDictionaryEntry(declared, key, true);
	}

	public RemoveDictionaryEntry(declared: string, key: string): string {
		return this._components.ChangeDictionaryEntry(declared, key, false);
	}

	public MoveListItem(declared: string, direction: -1 | 1): string {
		return this._components.MoveListItem(declared, direction);
	}

	public DropItem(declared: string): string {
		return this._components.DropItem(declared);
	}

	public Create(preset?: EEntityPreset, mapEntity = false): string {
		return this._entities.Create(preset, mapEntity);
	}

	public PlaceModel(path: string): string {
		return this._entities.PlaceModel(path);
	}

	public Delete(): string {
		return this._entities.Delete();
	}

	public Reorder(delta: -1 | 1): string {
		return this._entities.Reorder(delta);
	}

	public Copy(): string {
		return this._clipboard.Copy();
	}

	/** Copies the selected entity and removes it. Undo puts the entity back; the clipboard stays. */
	public Cut(): string {
		const copied = this.Copy();
		const name = this._clipboard.Name;
		if (name === undefined) return copied;
		const removed = this.Delete();
		if (!removed.endsWith(" deleted")) return removed;
		return `${name} cut`;
	}

	public CanPaste(): boolean {
		return this._clipboard.CanPaste();
	}

	public Paste(): string {
		return this._clipboard.Paste();
	}

	public Duplicate(): string {
		return this._clipboard.Duplicate();
	}

	public Rename(next: string): string {
		return this._entities.Rename(next);
	}

	public SetTransformPresence(present: boolean): string {
		return this._transforms.SetTransformPresence(present);
	}

	public ResetTransform(): string {
		return this._transforms.ResetTransform();
	}

	/** Filter only the chooser; direct Add still validates against the complete catalog. */
	public AvailableCatalog(): FSceneComponentKind[] {
		const entity = this.EntityInternal();
		return entity ? this.Catalog.filter(kind => (entity.bHasTransform !== false || kind.bRequiresTransform === false)
			&& !ComponentOwnershipConflict(entity, kind, this.Catalog)) : this.Catalog;
	}

	public Add(name: string): string {
		const canonical = this.Catalog.find(kind => kind.Name === name);
		const ts = this._inspectorTypes.ts.get(name);
		const managed = this._inspectorTypes.csharp.get(name);
		const ambiguous = canonical
			? this._inspectorTypes[canonical.Language].get(name) === null
			: ts === null || managed === null || (ts !== undefined && managed !== undefined);
		if (ambiguous) return name + " is ambiguous, so it was not added.";
		const source = this._types.get(name);
		const key = source?.Language === "csharp" && source.Category === "Project"
			? source.MapKey ?? name : name;
		if (this._catalogConflicts.has(name) || this._catalogConflicts.has(key)) {
			return `${name} is ambiguous, so it was not added.`;
		}
		const module = this._unavailableModules.get(name) ?? this._unavailableModules.get(key);
		if (module) return name + " requires the disabled " + module + " module, so it was not added.";
		return this._components.Add(key, this.Catalog);
	}

	public Remove(type: string): string {
		const entity = this.EntityInternal();
		if (entity && HasAmbiguousComponentAddress(entity, type)) {
			return type + " is ambiguous, so it was not removed.";
		}
		return this._components.Remove(type);
	}

	public Write(): string {
		return WriteScene(this.Scene);
	}

	/** Opens shared scene text. A placed copy is left, and its undo is not kept here. */
	public OpenText(text: string): boolean {
		const read = ReadScene(text);
		if (!read.Scene) return false;
		this.Scene.Entities.splice(0, this.Scene.Entities.length, ...read.Scene.Entities);
		this._history.Restore([], []);
		this.ClearPlacement();
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
		return true;
	}

	/** A snapshot that unload can store and load can put back, including undo. */
	public CaptureState(): string {
		return WriteSessionSnapshot(
			this.Write(), this.Address()?.LocalId ?? null, this.Selected, this._history.Snapshot(),
		);
	}

	/** Replaces the open scene, selection and undo. Unknown text is refused. */
	public RestoreState(serialized: string): boolean {
		const snapshot = ReadSessionSnapshot(serialized);
		if (!snapshot) return false;
		this.Scene.Entities.splice(0, this.Scene.Entities.length, ...snapshot.Scene.Entities);
		this._history.Restore(snapshot.Undo, snapshot.Redo);
		if (snapshot.SelectedLocalId && this.SelectLocal(snapshot.SelectedLocalId)) return true;
		if (snapshot.SelectedName !== undefined && this.Select(snapshot.SelectedName)) return true;
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
		return true;
	}

	private HistoryRemovalConflictInternal(step: FSceneHistoryStep | undefined, forward: boolean): string | undefined {
		if (!step) return undefined;
		if (step.Kind === "field") {
			const entity = this.Scene.Entities.find(row => row.Name === step.Name);
			if (entity && HasAmbiguousComponentAddress(entity, step.Type)) {
				return step.Type + " is ambiguous, so the field was not changed.";
			}
		}
		if (step.Kind === "transform-presence" && (forward ? step.After : step.Before).bHasTransform === false) {
			const entity = this.Scene.Entities.find(row => row.Name === step.Name);
			return entity ? this._transforms.RemovalConflict(entity) : undefined;
		}
		if ((step.Kind === "add" && forward) || (step.Kind === "remove" && !forward)) {
			const entity = this.Scene.Entities.find(row => row.Name === step.Name);
			const kind = this.Catalog.find(candidate => (step.Kind === "add" || candidate.bOwnsPhysicsBody) && MatchesComponentKind(step.Component, candidate));
			if (entity && kind) return ComponentOwnershipConflict(entity, kind, this.Catalog);
		}
		if ((step.Kind === "add" && !forward) || (step.Kind === "remove" && forward)) {
			const entity = this.Scene.Entities.find(row => row.Name === step.Name);
			if (!entity) return undefined;
			const matches = (component: FTextEntity["Components"][number] | undefined): boolean =>
				component?.Type === step.Component.Type && component.Kind === step.Component.Kind;
			if (step.Kind === "remove" && matches(entity.Components[step.Index])) {
				return CollisionRemovalConflict(entity, entity.Components[step.Index]!, this._inspectorTypes.ts);
			}
			// ApplyHistoryStep removes the last matching component for add undo or a stale removal index.
			for (let index = entity.Components.length - 1; index >= 0; index--) {
				const component = entity.Components[index]!;
				if (matches(component)) return CollisionRemovalConflict(entity, component, this._inspectorTypes.ts);
			}
		}
		return undefined;
	}

	private EntityInternal(): FTextEntity | undefined {
		return this.Scene.Entities.find((entity) => entity.Name === this.Selected);
	}

	private ApplyInternal(step: FSceneHistoryStep, forward: boolean): boolean {
		const selected = ApplyHistoryStep(this.Scene.Entities, step, forward);
		if (selected === undefined) return false;
		this.Selected = selected;
		return true;
	}

	private StepTextInternal(step: FSceneHistoryStep, done: "undone" | "redone"): string {
		if (step.Kind === "rename") return `${done === "undone" ? step.Before : step.After} ${done}`;
		if (step.Kind === "delete" || step.Kind === "spawn") return `${step.Entity.Name} ${done}`;
		if (step.Kind === "transform-presence" || step.Kind === "parent" || step.Kind === "move" || step.Kind === "position" || step.Kind === "rotation" || step.Kind === "pose" || step.Kind === "preview" || step.Kind === "order") return `${step.Name} ${done}`;
		if (step.Kind === "add" || step.Kind === "remove") return `${step.Component.Type} ${done}`;
		const name = this.Rows().find((row) => row.Declared === step.Declared)?.Name ?? step.Declared;
		return `${name} ${done}`;
	}
}

function RenameHistoryField(
	props: Record<string, FInspectorJsonValue>, before: string, after: string,
): Record<string, FInspectorJsonValue> {
	if (!Object.hasOwn(props, before) || Object.hasOwn(props, after)) return props;
	const migrated = { ...props, [after]: props[before]! };
	delete migrated[before];
	return migrated;
}

/** @deprecated Use CSSceneEditorSession. */
export { CSSceneEditorSession as EditorSession };
