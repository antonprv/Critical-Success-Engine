// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EmptySkin, type PartStyle, type Skin, type SkinPart, type SkinState, type FUiLayout } from "@cse/ui";

export function ReplaceSkin(layout: FUiLayout, skin: Skin | null): void {
	if (skin) layout.Skin = JSON.parse(JSON.stringify(skin)) as Skin;
	else delete layout.Skin;
}

export function WriteSkinStyle<K extends keyof PartStyle>(
	layout: FUiLayout, part: SkinPart, state: SkinState, field: K, value: PartStyle[K] | undefined,
): void {
	const skin = layout.Skin ??= EmptySkin();
	const style = (skin.Parts[part] ??= {})[state] ??= {};
	if (value === undefined) delete style[field];
	else style[field] = value;
	if (Object.keys(style).length === 0) ClearSkinStyle(skin, part, state);
}

export function ClearSkinStyle(skin: Skin, part: SkinPart, state: SkinState): void {
	const states = skin.Parts[part]!;
	delete states[state];
	if (Object.keys(states).length === 0) delete skin.Parts[part];
}
