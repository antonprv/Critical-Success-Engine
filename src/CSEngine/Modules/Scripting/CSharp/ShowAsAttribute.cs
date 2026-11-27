// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine
{
	/// <summary>Overrides the name shown for a script component in the editor.</summary>
	[AttributeUsage( AttributeTargets.Class, Inherited = false )]
	public sealed class ShowAsAttribute( string name ) : Attribute
	{
		public string Name { get; } = name;
	}
}
