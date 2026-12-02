// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Reflection;
using System.Reflection.Metadata;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;
[SupportedOSPlatform("browser")]
public static partial class ProbeHost {
    private static Assembly? assembly;
    private static object? instance;
    private static Func<int>? step;
    [JSExport] public static bool Supported() => MetadataUpdater.IsSupported;
    [JSExport] public static void Load(string data) {
        assembly = Assembly.Load(Convert.FromBase64String(data));
        var type = assembly.GetType("Counter", true)!;
        instance = Activator.CreateInstance(type)!;
        step = type.GetMethod("Step")!.CreateDelegate<Func<int>>(instance);
    }
    [JSExport] public static int Step() => step!();
    [JSExport] public static void Apply(string metadata, string il, string pdb) {
        MetadataUpdater.ApplyUpdate(assembly!, Convert.FromBase64String(metadata), Convert.FromBase64String(il), Convert.FromBase64String(pdb));
    }
}
