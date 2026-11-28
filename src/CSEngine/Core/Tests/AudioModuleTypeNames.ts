// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSAudioModule from "../Source/Modules/Audio/AudioModule";
import type { AudioModule } from "../Source/Modules/Audio/AudioModule";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof AudioModule,
	typeof CSAudioModule
>>;

export type AudioModuleTypeNameParity = [Module];
