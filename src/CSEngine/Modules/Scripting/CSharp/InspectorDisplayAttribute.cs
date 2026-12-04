// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine
{
	/// <summary>Suggests an Inspector presentation for an exposed member, independently of its CLR type.</summary>
	[AttributeUsage( AttributeTargets.Field | AttributeTargets.Property, Inherited = false )]
	public sealed class InspectorDisplayAttribute( string kind ) : Attribute
	{
		public string Kind { get; } = kind;
	}
}
