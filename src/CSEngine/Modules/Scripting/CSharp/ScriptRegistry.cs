// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.DI;
using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Runtime.CompilerServices;

namespace CSEngine
{
	/// <summary>
	/// What the game's assembly brings: the C# component classes a scene can name (every public, concrete Component),
	/// its installers (every public, concrete Installer with a parameterless constructor) and its contracts.
	/// </summary>
	public class CSScriptRegistry
	{
		private Dictionary<string, Type> _types = new();
		private Dictionary<string, Type> _aliases = new();
		private readonly List<Type> _installers = new();

		/// <summary>The names scenes can use (simple, full and explicit legacy aliases).</summary>
		public IEnumerable<string> Names
		{
			get
			{
				foreach ( string name in _types.Keys )
				{
					yield return name;
				}
				foreach ( string name in _aliases.Keys )
				{
					if ( !_types.ContainsKey( name ) )
					{
						yield return name;
					}
				}
			}
		}

		// The game's assembly is a trimmer root (Sdk/CSEngine.Game.targets): its types and constructors are kept.
		[UnconditionalSuppressMessage( "Trimming", "IL2026", Justification = "The game assembly is rooted." )]
		[UnconditionalSuppressMessage( "Trimming", "IL2075", Justification = "The game assembly is rooted." )]
		[UnconditionalSuppressMessage( "Trimming", "IL2065", Justification = "The game assembly is rooted." )]
		public void Register( Assembly assembly )
		{
			// its contracts register in its module initializers (the generated .contract.cs files)
			RuntimeHelpers.RunModuleConstructor( assembly.ManifestModule.ModuleHandle );
			// Validate a complete assembly before exposing any new registry entries.
			Dictionary<string, Type> types = new( _types );
			Dictionary<string, Type> aliases = new( _aliases );
			List<Type> installers = new();
			List<Type> components = new();
			foreach ( Type type in assembly.GetExportedTypes() )
			{
				if ( !type.IsAbstract && typeof( Installer ).IsAssignableFrom( type ) && type.GetConstructor( Type.EmptyTypes ) is not null )
				{
					installers.Add( type );
				}
				if ( type.IsAbstract || type.ContainsGenericParameters || !typeof( Component ).IsAssignableFrom( type ) || type.GetConstructor( Type.EmptyTypes ) is null )
				{
					continue;
				}
				CheckAliasConflictInternal( aliases, type.FullName!, type );
				CheckAliasConflictInternal( aliases, type.Name, type );
				types[ type.FullName! ] = type;
				types.TryAdd( type.Name, type );
				components.Add( type );
			}
			foreach ( Type type in components )
			{
				foreach ( ScriptAliasAttribute alias in type.GetCustomAttributes<ScriptAliasAttribute>() )
				{
					string name = alias.Name;
					if ( string.IsNullOrWhiteSpace( name ) || name != name.Trim() || name.Contains( ',' ) )
					{
						throw new InvalidOperationException( $"Invalid script alias on {type.FullName}." );
					}
					if ( types.TryGetValue( name, out Type? existing ) && existing != type )
					{
						throw new InvalidOperationException( $"Script alias '{name}' conflicts with {existing.FullName}." );
					}
					CheckAliasConflictInternal( aliases, name, type );
					aliases.TryAdd( name, type );
				}
			}
			_types = types;
			_aliases = aliases;
			_installers.AddRange( installers );
		}

		private static void CheckAliasConflictInternal( Dictionary<string, Type> aliases, string name, Type type )
		{
			if ( aliases.TryGetValue( name, out Type? existing ) && existing != type )
			{
				throw new InvalidOperationException( $"Script identifier '{name}' conflicts with alias for {existing.FullName}." );
			}
		}

		public Type? Find( string name ) => _types.GetValueOrDefault( name ) ?? _aliases.GetValueOrDefault( name );

		/// <summary>The game's installers, by full name (each is installed once).</summary>
		[UnconditionalSuppressMessage( "Trimming", "IL2072", Justification = "The game assembly is rooted." )]
		public IEnumerable<Installer> Installers()
		{
			_installers.Sort( ( a, b ) => string.CompareOrdinal( a.FullName, b.FullName ) );
			foreach ( Type type in _installers )
			{
				yield return (Installer)Activator.CreateInstance( type )!;
			}
		}
	}

	/// <summary>Legacy construction name for <see cref="CSScriptRegistry"/>.</summary>
	[Obsolete( "Use CSScriptRegistry." )]
	public sealed class ScriptRegistry : CSScriptRegistry
	{
	}
}