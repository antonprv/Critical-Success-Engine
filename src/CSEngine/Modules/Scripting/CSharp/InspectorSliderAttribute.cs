// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine
{
	/// <summary>Requests a bounded slider for an exposed numeric Inspector member.</summary>
	[AttributeUsage( AttributeTargets.Field | AttributeTargets.Property, Inherited = false )]
	public sealed class InspectorSliderAttribute( double minimum, double maximum ) : Attribute
	{
		public double Minimum { get; } = minimum;
		public double Maximum { get; } = maximum;
	}
}
