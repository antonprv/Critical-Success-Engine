// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Collections.Immutable;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Text;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Emit;
using Microsoft.CodeAnalysis.Text;

namespace CSEngine.Tools
{
	internal sealed class CSManagedHotReloadSession : IDisposable
	{
		private sealed record FRequest( string? Source, string? Text, int? Accept, int? Discard );
		private sealed record FPending( int Id, CSharpCompilation Compilation, EmitBaseline Baseline );

		private readonly string _project;
		private readonly Guid _moduleId;
		private readonly ModuleMetadata _module;
		private CSharpCompilation _compilation;
		private EmitBaseline _baseline;
		private FPending? _pending;
		private int _nextId;

		private CSManagedHotReloadSession( string project, Guid moduleId, PEReader image, MetadataReader pdb,
			CSharpCommandLineArguments arguments, IReadOnlySet<string> sources )
		{
			_project = project;
			_moduleId = moduleId;
			var trees = new Dictionary<string, SyntaxTree>( OperatingSystem.IsWindows()
				? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal );
			foreach ( string source in sources )
			{
				using FileStream file = File.OpenRead( source );
				var text = SourceText.From( file, encoding: arguments.Encoding ?? Encoding.UTF8,
					checksumAlgorithm: SourceHashAlgorithm.Sha256 );
				trees.Add( source, CSharpSyntaxTree.ParseText( text, arguments.ParseOptions, source ) );
			}
			foreach ( DocumentHandle handle in pdb.Documents )
			{
				Document document = pdb.GetDocument( handle );
				string path = Path.GetFullPath( pdb.GetString( document.Name ), project );
				if ( !trees[ path ].GetText().GetChecksum().AsSpan().SequenceEqual( pdb.GetBlobBytes( document.Hash ) ) )
				{
					throw new InvalidDataException( $"A managed hot reload source changed while opening the session: {path}" );
				}
			}

			var references = arguments.MetadataReferences.Select( reference =>
			{
				string path = Path.GetFullPath( reference.Reference, project );
				return MetadataReference.CreateFromImage( ImmutableArray.CreateRange( File.ReadAllBytes( path ) ),
					reference.Properties, filePath: path );
			} );
			_compilation = CSharpCompilation.Create( arguments.CompilationName, trees.Values, references, arguments.CompilationOptions );
			if ( FirstError( _compilation ) is { } error )
			{
				throw new InvalidDataException( $"The managed hot reload snapshot cannot compile: {error}" );
			}

			_module = ModuleMetadata.CreateFromImage( image.GetEntireImage().GetContent() );
			try
			{
				MetadataReader metadata = image.GetMetadataReader();
				var localSignatures = metadata.MethodDefinitions.ToDictionary( method => method, method =>
				{
					int rva = metadata.GetMethodDefinition( method ).RelativeVirtualAddress;
					return rva == 0 ? default : image.GetMethodBody( rva ).LocalSignature;
				} );
				_baseline = EmitBaseline.CreateInitialBaseline( _compilation, _module, _ => default,
					method => localSignatures[ method ], hasPortableDebugInformation: true );
			}
			catch
			{
				_module.Dispose();
				throw;
			}
		}

		internal static CSManagedHotReloadSession Open( string assembly, string projectDirectory, Guid moduleId )
		{
			string project = Path.GetFullPath( projectDirectory );
			CSManagedHotReloadSession? session = null;
			CSManagedHotReloadBaseline.Validate( assembly, project, moduleId, ( pe, pdb, arguments, sources ) =>
				session = new( project, moduleId, pe, pdb, arguments, sources ) );
			return session!;
		}

		internal void Run( TextReader input, TextWriter output )
		{
			Write( new { Status = "ready", ModuleVersionId = _moduleId } );
			while ( input.ReadLine() is { } line )
			{
				object reply;
				try
				{
					reply = Handle( JsonSerializer.Deserialize<FRequest>( line ) );
				}
				catch ( Exception error ) when ( error is JsonException or ArgumentException or IOException )
				{
					reply = new { Status = "rejected", Error = error.Message };
				}
				Write( reply );
			}

			void Write( object message )
			{
				output.WriteLine( JsonSerializer.Serialize( message ) );
				output.Flush();
			}
		}

		private object Handle( FRequest? request )
		{
			if ( request is { Source: null, Text: null } && _pending is { } pending )
			{
				if ( request.Accept == pending.Id && request.Discard is null )
				{
					_compilation = pending.Compilation;
					_baseline = pending.Baseline;
					_pending = null;
					return new { Status = "accepted", pending.Id };
				}
				if ( request.Discard == pending.Id && request.Accept is null )
				{
					_pending = null;
					return new { Status = "discarded", pending.Id };
				}
			}
			if ( request is not { Source: { Length: > 0 } source, Text: { } text, Accept: null, Discard: null }
				|| _pending is not null )
			{
				return new { Status = "rejected", Error = "Invalid request or unacknowledged managed delta." };
			}
			string path = Path.GetFullPath( source, _project );
			string relative = Path.GetRelativePath( _project, path );
			StringComparison pathComparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
			SyntaxTree? previous = _compilation.SyntaxTrees.FirstOrDefault( tree => string.Equals( tree.FilePath, path, pathComparison ) );
			if ( previous is null || !relative.StartsWith( $"Source{Path.DirectorySeparatorChar}", pathComparison ) )
			{
				return new { Status = "deferred", Error = "The source is outside the running game's script capture." };
			}
			var next = previous.WithChangedText( SourceText.From( text, previous.GetText().Encoding ) );
			if ( !TryFindBodyEdit( previous, next, out var oldMethod, out var newMethod ) )
			{
				return new { Status = "deferred", Error = "Only one ordinary method-body edit can be applied." };
			}
			var updated = _compilation.ReplaceSyntaxTree( previous, next );
			if ( FirstError( updated ) is { } diagnostic )
			{
				return new { Status = "rejected", Error = diagnostic.ToString() };
			}
			var oldSymbol = _compilation.GetSemanticModel( previous ).GetDeclaredSymbol( oldMethod );
			var newSymbol = updated.GetSemanticModel( next ).GetDeclaredSymbol( newMethod );
			if ( oldSymbol is null || newSymbol is null )
			{
				return new { Status = "deferred", Error = "The method has no matching compiled symbol." };
			}
			using var metadata = new MemoryStream();
			using var il = new MemoryStream();
			using var pdb = new MemoryStream();
			var edit = new SemanticEdit( SemanticEditKind.Update, oldSymbol, newSymbol, syntaxMap: null,
				runtimeRudeEdit: null, instrumentation: default );
			EmitDifferenceResult result = updated.EmitDifference( _baseline, [ edit ], _ => false, metadata, il, pdb );
			if ( !result.Success || result.Baseline is null )
			{
				return new { Status = "deferred", Error = string.Join( "\n", result.Diagnostics ) };
			}
			int id = ++_nextId;
			_pending = new( id, updated, result.Baseline );
			return new
			{
				Status = "prepared",
				Id = id,
				ModuleVersionId = _moduleId,
				Metadata = Convert.ToBase64String( metadata.ToArray() ),
				Il = Convert.ToBase64String( il.ToArray() ),
				Pdb = Convert.ToBase64String( pdb.ToArray() ),
			};
		}

		private static bool TryFindBodyEdit( SyntaxTree previous, SyntaxTree next, out MethodDeclarationSyntax oldMethod,
			out MethodDeclarationSyntax newMethod )
		{
			oldMethod = newMethod = null!;
			SyntaxNode oldRoot = previous.GetRoot(), newRoot = next.GetRoot();
			if ( oldRoot.ContainsDirectives || newRoot.ContainsDirectives )
			{
				return false;
			}
			var oldMethods = oldRoot.DescendantNodes().OfType<MethodDeclarationSyntax>().ToArray();
			var newMethods = newRoot.DescendantNodes().OfType<MethodDeclarationSyntax>().ToArray();
			if ( oldMethods.Length != newMethods.Length )
			{
				return false;
			}
			for ( int i = 0; i < oldMethods.Length; i++ )
			{
				if ( SyntaxFactory.AreEquivalent( oldMethods[ i ], newMethods[ i ] ) )
				{
					continue;
				}
				if ( oldMethod is not null || !SupportedBody( oldMethods[ i ] ) || !SupportedBody( newMethods[ i ] ) )
				{
					return false;
				}
				oldMethod = oldMethods[ i ];
				newMethod = newMethods[ i ];
			}
			return oldMethod is not null
				&& SyntaxFactory.AreEquivalent( oldRoot.ReplaceNode( oldMethod.Body!, SyntaxFactory.Block() ),
					newRoot.ReplaceNode( newMethod.Body!, SyntaxFactory.Block() ) );
		}

		private static bool SupportedBody( MethodDeclarationSyntax method ) =>
			method.Body is { } body && method.TypeParameterList is null
			&& !method.Modifiers.Any( SyntaxKind.AsyncKeyword )
			&& !body.DescendantNodes().Any( node =>
				node is AnonymousFunctionExpressionSyntax or LocalFunctionStatementSyntax or YieldStatementSyntax
					or AnonymousObjectCreationExpressionSyntax or QueryExpressionSyntax );

		private static Diagnostic? FirstError( Compilation compilation ) =>
			compilation.GetDiagnostics().FirstOrDefault( diagnostic => diagnostic.Severity == DiagnosticSeverity.Error );

		public void Dispose() => _module.Dispose();
	}
}
