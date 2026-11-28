<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { UsePointerTracking } from "@cse/ui";
import { EDialogResult, DialogResults } from "@cse/ui";
import type { CSDesignerController } from "./DesignerController";
import { ActionInfos, ActionTypes, ECheckCondition, ChoiceCondition, ChoiceIndex, ECompare, Compares, EGraphNodeKind, GroupMembers, GroupOutputs, VariableEvent, EVariableKind, VariableKinds, type EActionType, type FGraphNode, type GraphParam, type FGraphVariable } from "@cse/ui";
import { EWidgetType, type CSWidgetRegistry } from "@cse/ui";
/** The node scripting canvas: events and actions as cards, linked output to input. */
const props = defineProps<{ designer: CSDesignerController; widgets: CSWidgetRegistry; }>();

const NodeWidth = 220;
const PortY = 14;
const track = UsePointerTracking();
const canvas = ref<HTMLElement>();

const revision = ref(0);
const offGraph = props.designer.Events.On("change", () => { revision.value += 1; });
onUnmounted(offGraph);
const graph = computed(() => {
	void revision.value;
	return props.designer.Layout.Graph ?? { Nodes: [], Links: [] };
});

/** Widgets with behaviour (a controller): only they have events and can be acted on. */
const live = computed(() => props.designer.Hierarchy.map((h) => h.Node).filter((n) => props.widgets.Get(n.Type)!.CreateController));
const TypeOf = (name: GraphParam | undefined) => live.value.find((n) => n.Name === name)?.Type;
const EventsOf = (name: GraphParam | undefined): string[] => {
	const type = TypeOf(name);
	return type ? [...props.widgets.Get(type)!.Events, "enter", "leave"] : ["click"];
};

const variables = computed(() => graph.value.Variables ?? []);
const IsVariableEvent = (node: FGraphNode): boolean => node.Kind === EGraphNodeKind.Event && node.Type === VariableEvent;
const CompareOf = (node: FGraphNode): ECompare => (node.Params["Compare"] as ECompare | undefined) ?? ECompare.Any;

function Title(node: FGraphNode): string {
	if (node.Kind === EGraphNodeKind.Group) return String(node.Params["Title"] || "Group");
	if (node.Kind === EGraphNodeKind.Output) return node.Type;
	if (IsVariableEvent(node)) {
		const compare = CompareOf(node);
		return `When ${node.Params["Variable"]} ${compare === ECompare.Any ? "changes" : `${compare} ${node.Params["Value"]}`}`;
	}
	return node.Kind === EGraphNodeKind.Event ? `When ${node.Params["Widget"]} ${node.Type}` : ActionInfos[node.Type as EActionType].Label;
}

//#region adding

const Offset = (): number => 24 + graph.value.Nodes.length * 24;

function AddEvent(): void {
	const selected = live.value.find((n) => n.Name === props.designer.SelectedName) ?? live.value[0];
	const widget = selected?.Name ?? "";
	props.designer.AddGraphNode(EGraphNodeKind.Event, EventsOf(widget)[0]!, Offset(), Offset(), { Widget: widget });
}

/** A variable event: runs at the start and on every change of the variable, when its test holds. */
function AddVariableEvent(): void {
	props.designer.AddGraphNode(EGraphNodeKind.Event, VariableEvent, Offset(), Offset(), { Variable: variables.value[0]?.Name ?? "", Compare: ECompare.Any, Value: "" });
}

function AddAction(event: Event): void {
	const select = event.target as HTMLSelectElement;
	const type = select.value as EActionType;
	select.value = "";
	const firstWidget = live.value[0]?.Name ?? "";
	const firstCheck = live.value.find((n) => n.Type === EWidgetType.CheckBox)?.Name ?? firstWidget;
	const params: Record<string, GraphParam> = {};
	for (const param of ActionInfos[type].Params) {
		params[param.Key] = { widget: param.Key === "Check" ? firstCheck : firstWidget, text: "", boolean: false, result: EDialogResult.OK, variable: variables.value[0]?.Name ?? "" }[param.Kind];
	}
	props.designer.AddGraphNode(EGraphNodeKind.Action, type, Offset() + 260, Offset(), params);
}

//#endregion

//#region variables

/** A rename that is refused (a bad or taken name) puts the old name back in the field. */
function OnVariableName(variable: FGraphVariable, event: Event): void {
	const input = event.target as HTMLInputElement;
	if (!props.designer.RenameGraphVariable(variable.Name, input.value)) input.value = variable.Name;
}

function OnVariableDefault(variable: FGraphVariable, event: Event): void {
	const input = event.target as HTMLInputElement;
	props.designer.SetGraphVariable(variable.Name, { Default: variable.Kind === EVariableKind.Boolean ? input.checked : input.value });
}

//#endregion

//#region editing params

const Value = (event: Event): string => (event.target as HTMLInputElement).value;

function OnEventWidget(node: FGraphNode, event: Event): void {
	const widget = Value(event);
	// A choice condition names an option of the widget it was set for; checked/unchecked means the same on any check box.
	const keepsCondition = TypeOf(node.Params["Widget"]) === EWidgetType.CheckBox && TypeOf(widget) === EWidgetType.CheckBox;
	props.designer.SetGraphParam(node.Id, "Widget", widget);
	if (!EventsOf(widget).includes(node.Type)) props.designer.SetGraphNodeType(node.Id, EventsOf(widget)[0]!);
	if (!keepsCondition) props.designer.SetGraphParam(node.Id, "When", undefined);
}

/** A condition names a state of the widget, so it only makes sense for the change event. */
function OnEventType(node: FGraphNode, event: Event): void {
	props.designer.SetGraphNodeType(node.Id, Value(event));
	if (Value(event) !== "change") props.designer.SetGraphParam(node.Id, "When", undefined);
}

const HasCondition = (node: FGraphNode): boolean => TypeOf(node.Params["Widget"]) === EWidgetType.CheckBox && node.Type === "change";

const IsChoice = (type: string | undefined): boolean => type === EWidgetType.ComboBox || type === EWidgetType.RadioGroup;
/** Combo boxes and radio buttons: a different branch can run for each option that becomes the active one. */
const HasChoiceCondition = (node: FGraphNode): boolean => IsChoice(TypeOf(node.Params["Widget"])) && node.Type === "change";
// Only asked under HasChoiceCondition: the widget exists and is a combo box or a radio group, which always have Options.
const OptionsOf = (name: GraphParam | undefined): string[] => live.value.find((n) => n.Name === name)!.Props["Options"] as string[];
/** The option the node's condition names, when the widget no longer has it (its items were removed). */
const MissingOption = (node: FGraphNode): number | null => {
	const index = ChoiceIndex(node.Params["When"]);
	return index !== null && index >= OptionsOf(node.Params["Widget"]).length ? index : null;
};
const Results = DialogResults.filter((r) => r !== EDialogResult.None);

//#endregion

//#region dragging nodes and links

const pending = ref<{ From: string; Pin: string | undefined; X: number; Y: number; } | null>(null);
const selected = ref<string[]>([]);
const opened = ref<string | null>(null);
const query = ref("");
const menu = ref<{ X: number; Y: number; Node?: string; } | null>(null);
const marquee = ref<{ left: number; top: number; width: number; height: number; }>();

const MembersOf = (node: FGraphNode): string[] => GroupMembers(node);
const OutputsOf = (node: FGraphNode): string[] => GroupOutputs(node);
const Inside = (id: string): boolean => graph.value.Nodes.some((node) => node.Kind === EGraphNodeKind.Group && MembersOf(node).includes(id));
const shown = computed(() => graph.value.Nodes.filter((node) => {
	if (opened.value) {
		if (node.Kind === EGraphNodeKind.Output) return node.Params["Group"] === opened.value;
		return MembersOf(graph.value.Nodes.find((n) => n.Id === opened.value) ?? node).includes(node.Id);
	}
	if (node.Kind === EGraphNodeKind.Output) return false;
	return !Inside(node.Id);
}));

interface Choice { Label: string; Add: () => void; }
const choices = computed((): Choice[] => {
	const at = menu.value!;
	const text = query.value.trim().toLowerCase();
	if (at.Node) return [{ Label: "Delete", Add: DeleteSelected }];
	const list: Choice[] = [
		{ Label: "Event", Add: () => props.designer.AddGraphNode(EGraphNodeKind.Event, EventsOf(live.value[0]?.Name)[0]!, at.X, at.Y, { Widget: live.value.find((n) => n.Name === props.designer.SelectedName)?.Name ?? live.value[0]?.Name ?? "" }) },
		{ Label: "When variable", Add: () => props.designer.AddGraphNode(EGraphNodeKind.Event, VariableEvent, at.X, at.Y, { Variable: variables.value[0]?.Name ?? "", Compare: ECompare.Any, Value: "" }) },
		...ActionTypes.map((type) => ({ Label: ActionInfos[type].Label, Add: () => AddActionAt(type, at.X, at.Y) })),
		{ Label: "Group", Add: () => props.designer.CreateGroup(at.X, at.Y) },
	];
	if (selected.value.length > 0) list.push({ Label: "Group selected", Add: () => { props.designer.GroupNodes(selected.value, at.X, at.Y); selected.value = []; } });
	return text === "" ? list : list.filter((item) => item.Label.toLowerCase().includes(text));
});

function AddActionAt(type: EActionType, x: number, y: number): void {
	const firstWidget = live.value[0]?.Name ?? "";
	const firstCheck = live.value.find((n) => n.Type === EWidgetType.CheckBox)?.Name ?? firstWidget;
	const params: Record<string, GraphParam> = {};
	for (const param of ActionInfos[type].Params) {
		params[param.Key] = { widget: param.Key === "Check" ? firstCheck : firstWidget, text: "", boolean: false, result: EDialogResult.OK, variable: variables.value[0]?.Name ?? "" }[param.Kind];
	}
	props.designer.AddGraphNode(EGraphNodeKind.Action, type, x, y, params);
}

function OnCanvasMenu(event: MouseEvent): void {
	if ((event.target as Element).closest?.(".win-nodes__menu")) return;
	event.preventDefault();
	const id = (event.target as Element).closest<HTMLElement>("[data-node]")?.dataset.node;
	if (id && !selected.value.includes(id)) selected.value = [id];
	menu.value = id ? { ...Local(event), Node: id } : Local(event);
	query.value = "";
}

function DeleteSelected(): void {
	const ids = selected.value.filter((id) => shown.value.some((node) => node.Id === id));
	if (!ids.length) return;
	props.designer.BeginGesture();
	for (const id of ids) props.designer.DeleteGraphNode(id);
	props.designer.EndGesture();
	selected.value = [];
	menu.value = null;
}

function OnKey(event: KeyboardEvent): void {
	if (event.key === "Escape" && menu.value) { menu.value = null; event.stopPropagation(); return; }
	if (event.key !== "Delete" || (event.target as Element).closest("input, select, textarea, [contenteditable]")) return;
	event.preventDefault();
	event.stopPropagation();
	DeleteSelected();
}

function OnCanvasDown(event: PointerEvent): void {
	if (event.button !== 0 || (event.target as Element).closest(".win-nodes__menu")) return;
	menu.value = null;
	if ((event.target as Element).closest(".win-nodes__node, button, input, select")) return;
	canvas.value?.focus({ preventScroll: true });
	const start = Local(event);
	const previous = event.shiftKey ? selected.value : [];
	selected.value = previous;
	track((move) => {
		const point = Local(move);
		const left = Math.min(start.X, point.X), top = Math.min(start.Y, point.Y);
		const right = Math.max(start.X, point.X), bottom = Math.max(start.Y, point.Y);
		marquee.value = { left, top, width: right - left, height: bottom - top };
		const hits = [...canvas.value!.querySelectorAll<HTMLElement>("[data-node]")]
			.filter((el) => el.offsetLeft <= right && el.offsetLeft + el.offsetWidth >= left
				&& el.offsetTop <= bottom && el.offsetTop + el.offsetHeight >= top)
			.map((el) => el.dataset.node!);
		selected.value = [...new Set([...previous, ...hits])];
	}, () => { marquee.value = undefined; });
}

const WidgetDrag = "application/x-cse-ui-widget";
function OnWidgetDrop(event: DragEvent): void {
	const widget = live.value.find((entry) => entry.Name === event.dataTransfer?.getData(WidgetDrag));
	if (!widget) return;
	event.preventDefault();
	const at = Local(event);
	const node = props.designer.AddGraphNode(EGraphNodeKind.Event, EventsOf(widget.Name)[0]!, at.X, at.Y, { Widget: widget.Name });
	selected.value = [node.Id];
	canvas.value?.focus({ preventScroll: true });
}

function Place(choice: Choice): void {
	choice.Add();
	menu.value = null;
}

const OutPort = (node: FGraphNode, pin?: string) => {
	const index = pin === undefined ? 0 : Math.max(0, OutputsOf(node).indexOf(pin));
	return { X: node.X + NodeWidth, Y: node.Y + PortY + index * 18 };
};
const InPort = (node: FGraphNode) => ({ X: node.X, Y: node.Y + PortY });
const Curve = (a: { X: number; Y: number; }, b: { X: number; Y: number; }) => `M ${a.X} ${a.Y} C ${a.X + 60} ${a.Y}, ${b.X - 60} ${b.Y}, ${b.X} ${b.Y}`;

const links = computed(() => {
	const visible = new Set(shown.value.map((node) => node.Id));
	return graph.value.Links.filter((link) => visible.has(link.From) && visible.has(link.To)).map((link) => {
		const from = OutPort(graph.value.Nodes.find((n) => n.Id === link.From)!, link.Pin);
		const to = InPort(graph.value.Nodes.find((n) => n.Id === link.To)!);
		return { Link: link, Path: Curve(from, to), Middle: { X: (from.X + to.X) / 2, Y: (from.Y + to.Y) / 2 } };
	});
});

function Local(event: MouseEvent): { X: number; Y: number; } {
	const rect = canvas.value!.getBoundingClientRect();
	return { X: event.clientX - rect.left + canvas.value!.scrollLeft, Y: event.clientY - rect.top + canvas.value!.scrollTop };
}

/** From an output port: a link follows the pointer until it is released on an input port. */
function OnPortOut(node: FGraphNode, event: PointerEvent, pin?: string): void {
	if (event.button !== 0) return;
	event.preventDefault();
	pending.value = { From: node.Id, Pin: pin, ...Local(event) };
	const from = node.Id;
	track((move) => { pending.value = { From: from, Pin: pin, ...Local(move) }; }, () => { pending.value = null; });
}

function OnPortIn(node: FGraphNode): void {
	if (pending.value) props.designer.Connect(pending.value.From, node.Id, pending.value.Pin);
}

function OnHeaderPointerDown(node: FGraphNode, event: PointerEvent): void {
	if (event.button !== 0) return;
	event.preventDefault();
	canvas.value?.focus({ preventScroll: true });
	if (event.shiftKey) {
		selected.value = selected.value.includes(node.Id) ? selected.value.filter((id) => id !== node.Id) : [...selected.value, node.Id];
		return;
	}
	if (!selected.value.includes(node.Id)) selected.value = [node.Id];
	const start = Local(event);
	const nodes = shown.value.filter((entry) => selected.value.includes(entry.Id)).map(({ Id, X, Y }) => ({ Id, X, Y }));
	let moving = false;
	track((move) => {
		const point = Local(move);
		if (!moving && Math.hypot(point.X - start.X, point.Y - start.Y) < 2) return;
		if (!moving) { props.designer.BeginGesture(); moving = true; }
		for (const entry of nodes) props.designer.MoveGraphNode(entry.Id, entry.X + point.X - start.X, entry.Y + point.Y - start.Y);
	}, () => { if (moving) props.designer.EndGesture(); });
}

//#endregion
</script>

<template>
	<div class="win-nodes">
		<div class="win-nodes__toolbar">
			<button type="button" class="win-button" data-add="event" @click="AddEvent">+ Event</button>
			<button type="button" class="win-button" data-add="variable-event" @click="AddVariableEvent">+ When variable</button>
			<select class="win-textbox" data-add="action" value="" @change="AddAction">
				<option value="">+ Action...</option>
				<option v-for="type in ActionTypes" :key="type" :value="type">{{ ActionInfos[type].Label }}</option>
			</select>
			<button type="button" class="win-button win-nodes__add-variable" data-add="variable" @click="designer.AddGraphVariable()">+ Variable</button>
		</div>
		<div v-if="variables.length" class="win-nodes__variables">
			<div v-for="variable in variables" :key="variable.Name" class="win-nodes__variable">
				<input class="win-textbox" data-variable="Name" :value="variable.Name" aria-label="Name" @change="OnVariableName(variable, $event)">
				<select class="win-textbox" data-variable="Kind" :value="variable.Kind" aria-label="Kind" @change="designer.SetGraphVariable(variable.Name, { Kind: Value($event) as EVariableKind })">
					<option v-for="kind in VariableKinds" :key="kind" :value="kind">{{ kind }}</option>
				</select>
				<input v-if="variable.Kind === EVariableKind.Boolean" type="checkbox" data-variable="Default" :checked="variable.Default === true" aria-label="Default" @change="OnVariableDefault(variable, $event)">
				<input v-else class="win-textbox" data-variable="Default" :type="variable.Kind === EVariableKind.Number ? 'number' : 'text'" :value="variable.Default" aria-label="Default" @input="OnVariableDefault(variable, $event)">
				<select class="win-textbox" data-variable="Widget" :value="variable.Widget ?? ''" aria-label="Follows widget" @change="designer.SetGraphVariable(variable.Name, { Widget: Value($event) })">
					<option value="">(none)</option>
					<option v-for="widget in live" :key="widget.Name" :value="widget.Name">{{ widget.Name }}</option>
				</select>
				<button type="button" class="win-nodes__delete" data-variable="Delete" aria-label="Delete variable" @click="designer.DeleteGraphVariable(variable.Name)">×</button>
			</div>
		</div>
		<div v-if="opened" class="win-nodes__crumb">
			<button type="button" class="win-button" data-group="back" @click="opened = null">Back</button>
			<span>{{ graph.Nodes.find((n) => n.Id === opened)?.Params["Title"] }}</span>
		</div>
		<div ref="canvas" class="win-nodes__canvas" tabindex="0" aria-label="Node canvas"
			@contextmenu="OnCanvasMenu" @pointerdown="OnCanvasDown" @keydown="OnKey"
			@dragover="($event.dataTransfer?.types.includes(WidgetDrag)) && $event.preventDefault()" @drop="OnWidgetDrop">
			<div v-if="marquee" class="win-nodes__marquee" :style="{ left: marquee.left + 'px', top: marquee.top + 'px', width: marquee.width + 'px', height: marquee.height + 'px' }" />
			<svg class="win-nodes__links">
				<path v-for="link in links" :key="`${link.Link.From}>${link.Link.To}`" :d="link.Path" />
				<path v-if="pending" class="win-nodes__pending" :d="Curve(OutPort(graph.Nodes.find((n) => n.Id === pending!.From)!, pending.Pin), pending)" />
			</svg>
			<button
				v-for="link in links"
				:key="`x${link.Link.From}>${link.Link.To}`"
				type="button"
				class="win-nodes__unlink"
				:style="{ left: `${link.Middle.X}px`, top: `${link.Middle.Y}px` }"
				aria-label="Remove link"
				@click="designer.Disconnect(link.Link.From, link.Link.To)"
			>×</button>

			<div
				v-for="node in shown"
				:key="node.Id"
				class="win-nodes__node"
				:class="[`win-nodes__node--${node.Kind}`, { 'win-nodes__node--selected': selected.includes(node.Id) }]"
				:data-node="node.Id"
				:style="{ left: `${node.X}px`, top: `${node.Y}px`, width: `${NodeWidth}px` }"
			>
				<header class="win-nodes__header" @pointerdown="OnHeaderPointerDown(node, $event)" @dblclick.stop="node.Kind === EGraphNodeKind.Group ? opened = node.Id : undefined">
					<span class="win-nodes__title">{{ Title(node) }}</span>
					<button type="button" class="win-nodes__delete" aria-label="Delete node" @pointerdown.stop @click="designer.DeleteGraphNode(node.Id)">×</button>
				</header>
				<span v-if="node.Kind === EGraphNodeKind.Action || node.Kind === EGraphNodeKind.Group || node.Kind === EGraphNodeKind.Output" class="win-nodes__port win-nodes__port--in" @pointerup="OnPortIn(node)" />
				<template v-if="node.Kind === EGraphNodeKind.Group">
					<span v-for="(pin, index) in OutputsOf(node)" :key="pin" class="win-nodes__port win-nodes__port--out" :data-pin="pin" :style="{ top: `${8 + index * 18}px` }" @pointerdown="OnPortOut(node, $event, pin)">{{ pin }}</span>
				</template>
				<span v-else-if="node.Kind !== EGraphNodeKind.Output" class="win-nodes__port win-nodes__port--out" @pointerdown="OnPortOut(node, $event)" />

				<div class="win-nodes__body">
					<template v-if="IsVariableEvent(node)">
						<label>Variable
							<select class="win-textbox" data-param="Variable" :value="node.Params['Variable']" @change="designer.SetGraphParam(node.Id, 'Variable', Value($event))">
								<option v-for="variable in variables" :key="variable.Name" :value="variable.Name">{{ variable.Name }}</option>
							</select>
						</label>
						<label>When
							<select class="win-textbox" data-param="Compare" :value="CompareOf(node)" @change="designer.SetGraphParam(node.Id, 'Compare', Value($event))">
								<option v-for="compare in Compares" :key="compare" :value="compare">{{ compare === ECompare.Any ? "changes" : compare }}</option>
							</select>
						</label>
						<label>Value
							<input class="win-textbox" data-param="Value" :value="node.Params['Value']" :disabled="CompareOf(node) === ECompare.Any" placeholder="10, or {Variable}" @input="designer.SetGraphParam(node.Id, 'Value', Value($event))">
						</label>
					</template>
					<template v-else-if="node.Kind === EGraphNodeKind.Event">
						<label>Widget
							<select class="win-textbox" data-param="Widget" :value="node.Params['Widget']" @change="OnEventWidget(node, $event)">
								<option v-for="widget in live" :key="widget.Name" :value="widget.Name">{{ widget.Name }}</option>
							</select>
						</label>
						<label>Event
							<select class="win-textbox" data-param="Event" :value="node.Type" @change="OnEventType(node, $event)">
								<option v-for="name in EventsOf(node.Params['Widget'])" :key="name" :value="name">{{ name }}</option>
							</select>
						</label>
						<label v-if="HasCondition(node)">When
							<select class="win-textbox" data-param="When" :value="node.Params['When'] ?? ECheckCondition.Always" @change="designer.SetGraphParam(node.Id, 'When', Value($event))">
								<option :value="ECheckCondition.Always">always</option>
								<option :value="ECheckCondition.Checked">checked</option>
								<option :value="ECheckCondition.Unchecked">unchecked</option>
							</select>
						</label>
						<label v-if="HasChoiceCondition(node)">When
							<select class="win-textbox" data-param="When" :value="node.Params['When'] ?? ECheckCondition.Always" @change="designer.SetGraphParam(node.Id, 'When', Value($event))">
								<option :value="ECheckCondition.Always">any option</option>
								<option v-for="(option, index) in OptionsOf(node.Params['Widget'])" :key="index" :value="ChoiceCondition(index)">{{ index + 1 }}. {{ option }}</option>
								<option v-if="MissingOption(node) !== null" :value="node.Params['When']">{{ MissingOption(node)! + 1 }}. (removed)</option>
							</select>
						</label>
					</template>
					<template v-else-if="node.Kind === EGraphNodeKind.Group">
						<label>Name <input class="win-textbox" data-param="Title" :value="node.Params['Title']" @change="designer.SetGraphParam(node.Id, 'Title', Value($event))"></label>
						<button type="button" class="win-button" data-group="open" @click="opened = node.Id">Open</button>
						<button type="button" class="win-button" data-group="output" @click="designer.AddGroupOutput(node.Id)">Add output</button>
					</template>
					<template v-else-if="node.Kind === EGraphNodeKind.Output"><span>{{ node.Type }}</span></template>
					<template v-else>
						<label v-for="param in ActionInfos[node.Type as EActionType].Params" :key="param.Key">{{ param.Label }}
							<select v-if="param.Kind === 'widget'" class="win-textbox" :data-param="param.Key" :value="node.Params[param.Key]" @change="designer.SetGraphParam(node.Id, param.Key, Value($event))">
								<option v-for="widget in live" :key="widget.Name" :value="widget.Name">{{ widget.Name }}</option>
							</select>
							<select v-else-if="param.Kind === 'variable'" class="win-textbox" :data-param="param.Key" :value="node.Params[param.Key]" @change="designer.SetGraphParam(node.Id, param.Key, Value($event))">
								<option v-for="variable in variables" :key="variable.Name" :value="variable.Name">{{ variable.Name }}</option>
							</select>
							<select v-else-if="param.Kind === 'result'" class="win-textbox" :data-param="param.Key" :value="node.Params[param.Key]" @change="designer.SetGraphParam(node.Id, param.Key, Value($event))">
								<option v-for="result in Results" :key="result" :value="result">{{ result }}</option>
							</select>
							<input v-else-if="param.Kind === 'boolean'" type="checkbox" :data-param="param.Key" :checked="node.Params[param.Key] === true" @change="designer.SetGraphParam(node.Id, param.Key, ($event.target as HTMLInputElement).checked)">
							<input v-else class="win-textbox" :data-param="param.Key" :value="node.Params[param.Key]" @input="designer.SetGraphParam(node.Id, param.Key, Value($event))">
						</label>
					</template>
				</div>
			</div>
			<div v-if="menu" class="win-nodes__menu" :style="{ left: `${menu.X}px`, top: `${menu.Y}px` }" @contextmenu.prevent>
				<input v-if="!menu.Node" v-model="query" class="win-textbox" data-field="NodeSearch" placeholder="Search nodes" @keydown.esc="menu = null">
				<button v-for="choice in choices" :key="choice.Label" type="button" class="win-button" data-node-choice @click="Place(choice)">{{ choice.Label }}</button>
			</div>
		</div>
	</div>
</template>

<style scoped>
.win-nodes { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.win-nodes__toolbar { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px; border-bottom: 1px solid var(--d-line); }
.win-nodes__toolbar :is(.win-button, .win-textbox) { width: auto; min-width: 0; min-height: 22px; padding: 0 8px; font-size: 12px; }
.win-nodes__add-variable { margin-inline-start: auto; }
.win-nodes__marquee { position: absolute; z-index: 5; pointer-events: none; border: 1px solid var(--kit-primary, var(--accent)); background: color-mix(in srgb, var(--kit-primary, var(--accent)) 18%, transparent); }
.win-nodes__variables { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px; border-bottom: 1px solid var(--d-line); font-size: 12px; }
.win-nodes__variable { display: flex; align-items: center; gap: 4px; padding: 2px 4px; border: 1px solid var(--d-line); border-radius: 6px; background: var(--d-panel); }
.win-nodes__variable .win-textbox { width: 88px; }
.win-nodes__variable .win-nodes__delete { color: var(--d-muted); }
.win-nodes__canvas {
	position: relative;
	flex: 1;
	overflow: auto;
	background-image: radial-gradient(color-mix(in srgb, var(--d-ink) 14%, transparent) 1px, transparent 1.5px);
	background-size: 16px 16px;
	user-select: none;
}
.win-nodes__links { position: absolute; left: 0; top: 0; width: 4000px; height: 4000px; overflow: visible; pointer-events: none; }
.win-nodes__links path { fill: none; stroke: var(--kit-primary, var(--accent, #316ac5)); stroke-width: 2; }
.win-nodes__links .win-nodes__pending { stroke-dasharray: 6 4; opacity: 0.7; }
.win-nodes__unlink { position: absolute; z-index: 2; width: 18px; height: 18px; margin: -9px 0 0 -9px; padding: 0; border: 1px solid var(--d-line); border-radius: 50%; background: var(--d-panel); color: var(--d-muted); font-size: 12px; line-height: 15px; cursor: pointer; opacity: 0; transition: opacity 0.15s; }
.win-nodes__canvas:hover .win-nodes__unlink { opacity: 1; }
.win-nodes__node { position: absolute; z-index: 1; border: 1px solid var(--d-line); border-radius: 8px; background: var(--d-panel); color: var(--d-ink); box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18); animation: win-flyout-in var(--win-normal, 0.17s) var(--win-ease-out, ease-out); }
.win-nodes__header { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border-radius: 8px 8px 0 0; color: #fff; font-weight: 600; font-size: 12px; cursor: move; }
.win-nodes__node--event .win-nodes__header { background: linear-gradient(90deg, #c2410c, #ea580c); }
.win-nodes__node--action .win-nodes__header { background: linear-gradient(90deg, #1d4ed8, #4f46e5); }
.win-nodes__node--group .win-nodes__header { background: linear-gradient(90deg, #0f766e, #0d9488); }
.win-nodes__node--output .win-nodes__header { background: linear-gradient(90deg, #6d28d9, #7c3aed); }
.win-nodes__node--selected { outline: 2px solid var(--kit-primary, var(--accent, #316ac5)); }
.win-nodes__menu { position: absolute; z-index: 6; display: flex; flex-direction: column; gap: 2px; width: 220px; max-height: 280px; overflow: auto; padding: 6px; background: var(--d-panel, var(--face)); color: var(--d-ink, var(--text)); border: 1px solid var(--d-line, var(--shadow)); box-shadow: 2px 2px 8px rgb(0 0 0 / 30%); }
.win-nodes__menu .win-button { text-align: left; }
.win-nodes__crumb { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-bottom: 1px solid var(--d-line); }
.win-nodes__port--out[data-pin] { width: auto; height: auto; padding: 0 4px; border-radius: 8px; font-size: 10px; color: #fff; }
.win-nodes__title { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.win-nodes__delete { padding: 0 4px; border: 0; background: transparent; color: inherit; font-size: 15px; cursor: pointer; opacity: 0.8; }
.win-nodes__port { position: absolute; top: 8px; width: 12px; height: 12px; border: 2px solid #fff; border-radius: 50%; background: var(--kit-primary, var(--accent, #316ac5)); cursor: crosshair; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.3); }
.win-nodes__port--in { left: -7px; }
.win-nodes__port--out { right: -7px; }
.win-nodes__body { display: flex; flex-direction: column; gap: 4px; padding: 8px; }
.win-nodes__body label { display: grid; grid-template-columns: 64px 1fr; align-items: center; gap: 4px; font-size: 12px; }
.win-nodes__body .win-textbox { min-width: 0; width: 100%; }
</style>
