// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine
{
	/// <summary>Preserves an explicit former scene identifier after a script class rename.</summary>
	[AttributeUsage( AttributeTargets.Class, Inherited = false, AllowMultiple = true )]
	public sealed class ScriptAliasAttribute( string name ) : Attribute
	{
		public string Name { get; } = name;
	}
}
