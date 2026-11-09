// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

#include <emscripten.h>
#include <stdlib.h>

// The .NET browser profiler normally records only a method's short name.
// Its native sample callback already holds the GC unsafe region. Include the
// declaring type and signature so portable PDB maps can distinguish calls.
typedef struct _MonoMethod MonoMethod;
extern char *mono_method_full_name(MonoMethod *method, int signature);

EM_JS(void, cse_record_managed_call, (const char *name, double start), {
	performance.measure(UTF8ToString(name), { start: start });
});

void __wrap_mono_wasm_profiler_record(MonoMethod *method, double start)
{
	char *name = mono_method_full_name(method, 1);
	cse_record_managed_call(name, start);
	free(name);
}
