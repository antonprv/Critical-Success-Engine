<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, provide, reactive, watchEffect } from "vue";
import { HidePortalTheme, KitContextKey, ShowPortalTheme, type FKitContext } from "../Core/KitContext";
import { BabylonThemeClasses, BootstrapThemeClasses, CraftThemeClasses, DefaultBabylonTheme, DefaultBootstrapTheme, DefaultCraftTheme, DefaultTailwindTheme, TailwindThemeClasses, EWinKit, type FTailwindTheme } from "../Core/Kits";
import { GetTheme, EWinTheme } from "../Core/Themes";
import { SkinClass, type FSkin } from "../Skins/Skin";
import { UseSkinStyle } from "../Skins/UseSkinStyle";
import "../Styles/classic-kit.css";
import "../Styles/tailwind-kit.css";
import "../Styles/bootstrap-kit.css";
import "../Styles/babylon-kit.css";
import "../Styles/craft-kit.css";
import "../Styles/layout.css";
import "../Styles/scrollbars.css";
import "../Styles/windows-scrollbars.css";
import "../Styles/motion.css";
import "../Styles/solution-tree.css";
import "../Styles/data-grid.css";

/**
 * `theme` picks the Windows look of the Classic kit; `tailwind` the palette of the Tailwind and Quasar kits (the Quasar
 * kit's default when none is given is Quasar's own blue). A skin goes on top of any. `portals`: Quasar's pop-ups (at the
 * end of <body>) take this look too - the default; a provider nested in another for a preview says false.
 */
const props = withDefaults(defineProps<{ theme: EWinTheme; kit?: EWinKit; tailwind?: FTailwindTheme | null; skin?: FSkin | null; portals?: boolean; }>(), { kit: EWinKit.Classic, tailwind: null, skin: null, portals: true });

const palette = computed(() => props.tailwind ?? (
	props.kit === EWinKit.Babylon ? { ...DefaultBabylonTheme }
		: props.kit === EWinKit.Craft ? { ...DefaultCraftTheme }
			: props.kit === EWinKit.Bootstrap || props.kit === EWinKit.Quasar ? { ...DefaultBootstrapTheme }
				: { ...DefaultTailwindTheme }
));
const kitClasses = computed(() => {
	if (props.kit === EWinKit.Tailwind) return TailwindThemeClasses(palette.value);
	if (props.kit === EWinKit.Babylon) return BabylonThemeClasses(palette.value);
	if (props.kit === EWinKit.Craft) return CraftThemeClasses(palette.value);
	if (props.kit === EWinKit.Bootstrap || props.kit === EWinKit.Quasar) return BootstrapThemeClasses(palette.value);
	const info = GetTheme(props.theme);
	return ["win-kit--classic", `win-family--${info.Family}`, info.ClassName];
});

const context: FKitContext = reactive({
	Kit: computed(() => props.kit),
	Aero: computed(() => props.kit === EWinKit.Classic && [EWinTheme.VistaAero, EWinTheme.Win7Aero].includes(props.theme)),
	Dark: computed(() => props.kit !== EWinKit.Classic && palette.value.Dark),
}) as unknown as FKitContext;
provide(KitContextKey, context);

const owner = {};
watchEffect(() => {
	if (props.portals) ShowPortalTheme(owner, kitClasses.value, context.Dark);
	else HidePortalTheme(owner);
});
onBeforeUnmount(() => HidePortalTheme(owner));
UseSkinStyle(() => props.skin);
</script>

<template>
	<div class="win-root" :class="[kitClasses, skin ? ['win-skin', SkinClass(skin)] : []]">
		<slot />
	</div>
</template>
