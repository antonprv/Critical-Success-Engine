// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	EditorPluginHost,
	IEditorPluginHost,
} from "../../../Modules/Shell/Source/EditorPlugin";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Host = Check<Equal<EditorPluginHost, IEditorPluginHost>>;

export type EditorPluginHostNameParity = Host;
