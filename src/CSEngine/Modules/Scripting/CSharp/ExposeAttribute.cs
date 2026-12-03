// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine
{
	/// <summary>Exposes a public instance member in the editor Inspector.</summary>
	[AttributeUsage( AttributeTargets.Field | AttributeTargets.Property, Inherited = false )]
	public sealed class ExposeAttribute : Attribute
	{
	}
}