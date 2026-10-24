// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;

using System;
using System.Diagnostics;
using System.Linq;
using System.Numerics;
using Xunit;
using Xunit.Abstractions;

namespace Physics.Tests
{
	/// <summary>
	/// The perf stand's physics-2000 scene in C#: 2 000 balls of 0.3 m in a box stirred by a turning paddle. What a step
	/// costs, and what the continuous pass adds to it.
	/// </summary>
	public class StirredBalls
	{
		private const float Dt = 1 / 60f;
		private const uint All = uint.MaxValue;

		private readonly ITestOutputHelper _output;

		public StirredBalls( ITestOutputHelper output ) => _output = output;

		private static PhysicsTransform At( float x, float y, float z ) => PhysicsTransform.FromPosition( new Vector3( x, y, z ) );

		private static (double Milliseconds, int Fast, double[] Phases) Run( bool continuous, bool threads )
		{
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings( new Vector3( 0, -9.81f, 0 ), useMultithreading: threads ) );
			world.Simulation.Continuous.Enabled = continuous;
			world.AddStatic( At( 0, -0.5f, 0 ), world.AddBoxShape( new Vector3( 24, 1, 24 ) ), All, All, 1 );
			world.AddStatic( At( 0, 3, -12 ), world.AddBoxShape( new Vector3( 24, 6, 1 ) ), All, All, 2 );
			world.AddStatic( At( 0, 3, 12 ), world.AddBoxShape( new Vector3( 24, 6, 1 ) ), All, All, 3 );
			world.AddStatic( At( 12, 3, 0 ), world.AddBoxShape( new Vector3( 1, 6, 24 ) ), All, All, 4 );
			world.AddStatic( At( -12, 3, 0 ), world.AddBoxShape( new Vector3( 1, 6, 24 ) ), All, All, 5 );
			BodyHandle paddle = world.AddKinematicBody( At( 0, 2, 0 ), world.AddBoxShape( new Vector3( 21, 4, 0.8f ) ), All, All, 6 );
			ShapeHandle ball = world.AddSphereShape( 0.3f );
			for ( int i = 0; i < 2000; i++ )
			{
				world.AddDynamicBody( At( ( i % 20 ) - 9.5f + ( ( i * 37 ) % 11 - 5 ) * 0.04f, 1 + ( i / 400 ) * 0.8f,
					( i / 20 ) % 20 - 9.5f + ( ( i * 53 ) % 13 - 6 ) * 0.04f ), ball, 1, All, All, 100 + i );
			}
			int step = 0;
			void Step()
			{
				step++;
				world.SetKinematicTarget( paddle, new PhysicsTransform( new Vector3( 0, 2, 0 ), Quaternion.CreateFromAxisAngle( Vector3.UnitY, 1.2f * step * Dt ) ) );
				world.Step( Dt );
			}
			for ( int i = 0; i < 180; i++ )
			{
				Step();
			}
			int fast = 0;
			double[] phases = new double[ StepTimings.PhaseCount ];
			Stopwatch watch = Stopwatch.StartNew();
			for ( int i = 0; i < 180; i++ )
			{
				Step();
				fast += world.ContinuousFastBodies;
				for ( int k = 0; k < phases.Length; k++ )
				{
					phases[ k ] += world.StepPhaseMilliseconds[ k ] / 180;
				}
			}
			return (watch.Elapsed.TotalMilliseconds / 180, fast / 180, phases);
		}

		[Fact]
		public void WhatAStepCosts()
		{
			foreach ( bool threads in new[] { false, true } )
			{
				(double on, int fast, double[] phases) = Run( true, threads );
				(double off, _, _) = Run( false, threads );
				_output.WriteLine( $"threads {threads}: {on:F2} ms with the continuous pass ({fast} fast bodies a step), {off:F2} ms without" );
				_output.WriteLine( "  " + string.Join( ", ", Enum.GetValues<StepPhase>().Select( p => $"{p} {phases[ (int)p ]:F2}" ) ) );
				if ( !threads )
				{
					Assert.True( on < off * 1.3, $"the continuous pass: {on:F2} ms against {off:F2} ms" );
				}
			}
		}
	}
}