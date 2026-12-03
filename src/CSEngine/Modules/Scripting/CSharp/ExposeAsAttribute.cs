// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine
{
	/// <summary>Exposes a public instance member in the Inspector with a custom label.</summary>
	[AttributeUsage( AttributeTargets.Field | AttributeTargets.Property, Inherited = false )]
	public sealed class ExposeAsAttribute( string name ) : Attribute
	{
		public string Name { get; } = name;
	}
}