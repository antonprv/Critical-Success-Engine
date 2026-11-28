// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	IPreferencesHost,
	PreferencesHost,
} from "../Source/Preferences";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Host = Check<Equal<PreferencesHost, IPreferencesHost>>;

export type PreferencesNameParity = Host;
