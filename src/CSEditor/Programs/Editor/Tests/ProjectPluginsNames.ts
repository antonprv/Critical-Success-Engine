// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FPluginPreference,
	FProjectPluginSettings,
	PluginPreference,
	ProjectPluginSettings,
} from "../Source/ProjectPlugins";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Settings = Check<Equal<ProjectPluginSettings, FProjectPluginSettings>>;
type Preference = Check<Equal<PluginPreference, FPluginPreference>>;

export type ProjectPluginNameParity = Settings | Preference;
