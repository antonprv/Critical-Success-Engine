import type PerfSuiteModule from "../../../Perf/PerfSuite/Source/PerfSuiteModule";
import type { GameModule } from "../Source/Engine/Modules/ModuleManager";

type Check<T extends true> = T;
type IsGameModule = InstanceType<typeof PerfSuiteModule> extends GameModule
	? true
	: false;

export type PerfSuiteModuleUsesGameModule = Check<IsGameModule>;
