// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Diagnostics;

namespace CSPhysics
{
	/// <summary>The parts of a step, in the order they run.</summary>
	public enum StepPhase
	{
		Sleep,
		BoundingBoxes,
		/// <summary>The broad phase's trees refitted and refined to the new bounds.</summary>
		BroadPhase,
		/// <summary>Overlapping pairs found and the narrow phase run on them.</summary>
		Collisions,
		/// <summary>The narrow phase flushed: contact constraints added, changed and removed.</summary>
		Flush,
		Solve,
		Continuous,
		Optimize,
		/// <summary>Before the timestep: characters, kinematic targets, bodies rising out of SDF chunks.</summary>
		Before,
		/// <summary>After the timestep: contact events and sensors.</summary>
		After,
	}

	/// <summary>
	/// Where the last step's time went, by <see cref="StepPhase"/>, in milliseconds: what to make faster (the perf
	/// stand reads it). Two timestamps a phase, nothing else.
	/// </summary>
	public sealed class StepTimings
	{
		public const int PhaseCount = 10;

		private readonly double[] _milliseconds = new double[ PhaseCount ];
		private long _mark;

		public double this[ StepPhase phase ] => _milliseconds[ (int)phase ];

		/// <summary>The last step's phases, in <see cref="StepPhase"/> order.</summary>
		public double[] Milliseconds => _milliseconds;

		public void Begin() => _mark = Stopwatch.GetTimestamp();

		/// <summary>The time since <see cref="Begin"/> or the last <see cref="End"/> goes to <paramref name="phase"/>.</summary>
		public void End( StepPhase phase )
		{
			long now = Stopwatch.GetTimestamp();
			_milliseconds[ (int)phase ] = ( now - _mark ) * 1000.0 / Stopwatch.Frequency;
			_mark = now;
		}

		/// <summary>As <see cref="End"/>, added to what <paramref name="phase"/> already has this step.</summary>
		public void Add( StepPhase phase )
		{
			long now = Stopwatch.GetTimestamp();
			_milliseconds[ (int)phase ] += ( now - _mark ) * 1000.0 / Stopwatch.Frequency;
			_mark = now;
		}
	}
}