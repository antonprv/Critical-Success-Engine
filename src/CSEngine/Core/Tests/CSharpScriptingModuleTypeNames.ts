// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSharpScriptingModule
	from "../Source/Modules/CSharpScripting/CSharpScriptingModule";
import type { CSCSharpScriptingModule }
	from "../Source/Modules/CSharpScripting/CSharpScriptingModule";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof CSharpScriptingModule,
	typeof CSCSharpScriptingModule
>>;

export type CSharpScriptingModuleTypeNameParity = [Module];
