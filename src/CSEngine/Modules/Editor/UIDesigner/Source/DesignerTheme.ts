// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { reactive, ref } from "vue";
import {
	AllKits, AllThemes, CSCheckBoxController, ECheckState, CSComboBoxController, DefaultTailwindTheme,
	DefaultToolTheme, KitLabels, RememberedTheme, RememberTheme, TailwindAccents, TailwindNeutrals,
	ToolThemes, UseControl, type CSMenuController, type FTailwindTheme, type FToolTheme,
} from "@cse/ui";

export function UseDesignerTheme(menu: CSMenuController, embedded?: FToolTheme) {
	// The designer's look: the one it was left in last time (each change is remembered), or a project's when one opens.
	const initial = embedded ?? RememberedTheme("UIDesigner") ?? DefaultToolTheme;
	let wearing = false;
	const Remember = (): void => { if (!wearing) RememberTheme("UIDesigner", Look()); SyncThemeChecks(); };

	const theme = ref(initial.Theme);
	const themes = UseControl(new CSComboBoxController({ Options: AllThemes.map((t) => ({ Value: t.Id, Label: t.Name })), SelectedIndex: AllThemes.findIndex((t) => t.Id === initial.Theme) }));
	themes.Events.On("change", (_index, value) => { theme.value = value; Remember(); });

	// The kit the designer (and the layout on its canvas) is drawn with.
	const kit = ref(initial.Kit);
	const kitValues = AllKits;
	const kits = UseControl(new CSComboBoxController({ Options: AllKits.map((value) => ({ Value: value, Label: KitLabels[value] })), SelectedIndex: kitValues.indexOf(initial.Kit) }));
	kits.Events.On("change", (_index, value) => { kit.value = value; Remember(); });
	const tailwind = reactive<FTailwindTheme>({ ...DefaultTailwindTheme, ...initial.Tailwind });
	function TailwindChoice(values: readonly string[], field: "Accent" | "Neutral"): CSComboBoxController<string> {
		const combo = UseControl(new CSComboBoxController({ Options: values.map((v) => ({ Value: v, Label: v })), SelectedIndex: values.indexOf(tailwind[field]) }));
		combo.Events.On("change", (_index, value) => { tailwind[field] = value; Remember(); });
		return combo;
	}
	const accents = TailwindChoice(TailwindAccents, "Accent");
	const neutrals = TailwindChoice(TailwindNeutrals, "Neutral");
	const dark = UseControl(new CSCheckBoxController({ Label: "Dark mode", State: tailwind.Dark ? ECheckState.Checked : ECheckState.Unchecked }));
	dark.Events.On("change", () => { tailwind.Dark = dark.Checked; Remember(); });

	function Look(): FToolTheme {
		return { Kit: kit.value, Theme: theme.value, Tailwind: { ...tailwind } };
	}

	/** Puts on a look (a project's), without remembering it as the designer's own. */
	function Wear(look: FToolTheme): void {
		wearing = true;
		themes.Choose(AllThemes.findIndex((t) => t.Id === look.Theme));
		kits.Choose(kitValues.indexOf(look.Kit));
		accents.Choose(TailwindAccents.indexOf(look.Tailwind.Accent));
		neutrals.Choose(TailwindNeutrals.indexOf(look.Tailwind.Neutral));
		dark.Checked = look.Tailwind.Dark;
		Object.assign(tailwind, look.Tailwind);
		theme.value = look.Theme;
		kit.value = look.Kit;
		wearing = false;
		SyncThemeChecks();
	}

	/** The shared theme list, the same one the other tools use. A custom accent simply leaves them all unchecked. */
	function SyncThemeChecks(): void {
		const items = menu.Items.find((top) => top.Id === "theme")!.Items!;
		const match = ToolThemes.findIndex((preset) => preset.Kit === kit.value && preset.Theme === theme.value && preset.Tailwind.Accent === tailwind.Accent && preset.Tailwind.Neutral === tailwind.Neutral && preset.Tailwind.Dark === tailwind.Dark);
		for (const item of items) item.Checked = item.Id === `theme-${match}`;
	}

	return { theme, themes, kit, kits, tailwind, accents, neutrals, dark, Look, Wear, Remember };
}
