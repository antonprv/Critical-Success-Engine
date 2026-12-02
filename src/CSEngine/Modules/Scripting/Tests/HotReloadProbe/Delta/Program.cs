// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.Emit;
using Microsoft.CodeAnalysis.Text;
using System.Text;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;

var output = args[0];
Directory.CreateDirectory(output);
var refs = new[] { MetadataReference.CreateFromFile(typeof(object).Assembly.Location) };
CSharpCompilation Compile(string body) => CSharpCompilation.Create("CseHotCounter",
    new[] { CSharpSyntaxTree.ParseText(SourceText.From("public sealed class Counter { private int count; public int Step() { " + body + " } }", Encoding.UTF8), path: "Counter.cs") },
    refs, new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary, optimizationLevel: OptimizationLevel.Debug));
var original = Compile("return ++count;");
using var pe = new MemoryStream();
using var pdb = new MemoryStream();
var emitted = original.Emit(pe, pdb, options: new EmitOptions(debugInformationFormat: DebugInformationFormat.PortablePdb));
if (!emitted.Success) throw new Exception(string.Join("\n", emitted.Diagnostics));
File.WriteAllBytes(Path.Combine(output, "baseline.dll"), pe.ToArray());
using var module = ModuleMetadata.CreateFromImage(pe.ToArray());
var baseline = EmitBaseline.CreateInitialBaseline(original, module, _ => default, _ => default, true);
var previous = original;
var changes = new[] { "const int factor = 3; return ++count * factor;", "const int factor = 5; return ++count * factor;" };
for (var index = 0; index < changes.Length; index++) {
    var next = Compile(changes[index]);
    var oldMethod = previous.GetTypeByMetadataName("Counter")!.GetMembers("Step").Single();
    var newMethod = next.GetTypeByMetadataName("Counter")!.GetMembers("Step").Single();
    using var metadata = new MemoryStream();
    using var il = new MemoryStream();
    using var symbols = new MemoryStream();
    var result = next.EmitDifference(baseline, new[] { new SemanticEdit(SemanticEditKind.Update, oldMethod, newMethod, syntaxMap: null, runtimeRudeEdit: null, instrumentation: default) }, _ => false, metadata, il, symbols);
    if (!result.Success) throw new Exception(string.Join("\n", result.Diagnostics));
    var revision = index + 1;
    File.WriteAllBytes(Path.Combine(output, revision + ".metadata"), metadata.ToArray());
    File.WriteAllBytes(Path.Combine(output, revision + ".il"), il.ToArray());
    File.WriteAllBytes(Path.Combine(output, revision + ".pdb"), symbols.ToArray());
    baseline = result.Baseline!;
    previous = next;
    Console.WriteLine("DELTA_" + revision + "_EMITTED");
}
