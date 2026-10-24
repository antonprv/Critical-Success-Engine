// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;
using CSPhysics.Collidables;
using CSPhysics.CollisionDetection;
using CSPhysics.Constraints;
using CSPhysics.Utilities;
using CSPhysics.Utilities.Memory;

using System;
using System.Diagnostics;
using System.Numerics;
using System.Runtime.CompilerServices;
using Xunit;
using Xunit.Abstractions;

namespace Physics.Tests
{
	/// <summary>
	/// What protecting every dynamic body from tunnelling costs: the pass after the solver (only fast bodies sweep, once)
	/// against Bepu's continuous mode in every pair of the narrow phase, on the same scene of 2000 balls in a box.
	/// </summary>
	public class ContinuousCost
	{
		private const int Balls = 2000;
		private const float Dt = 1 / 60f;

		private readonly ITestOutputHelper _output;

		public ContinuousCost( ITestOutputHelper output ) => _output = output;

		private struct Callbacks : INarrowPhaseCallbacks
		{
			public void Initialize( Simulation simulation ) { }

			[MethodImpl( MethodImplOptions.AggressiveInlining )]
			public bool AllowContactGeneration( int workerIndex, CollidableReference a, CollidableReference b, ref float speculativeMargin ) =>
				a.Mobility == CollidableMobility.Dynamic || b.Mobility == CollidableMobility.Dynamic;

			public bool AllowContactGeneration( int workerIndex, CollidablePair pair, int childIndexA, int childIndexB ) => true;

			public bool ConfigureContactManifold<TManifold>( int workerIndex, CollidablePair pair, ref TManifold manifold, out PairMaterialProperties pairMaterial )
				where TManifold : unmanaged, IContactManifold<TManifold>
			{
				pairMaterial = new PairMaterialProperties( 0.8f, 2, new SpringSettings( 30, 1 ) );
				return true;
			}

			public bool ConfigureContactManifold( int workerIndex, CollidablePair pair, int childIndexA, int childIndexB, ref ConvexContactManifold manifold ) => true;

			public void Dispose() { }
		}

		private struct Gravity : IPoseIntegratorCallbacks
		{
			private Vector3Wide _step;

			public readonly AngularIntegrationMode AngularIntegrationMode => AngularIntegrationMode.Nonconserving;
			public readonly bool AllowSubstepsForUnconstrainedBodies => false;
			public readonly bool IntegrateVelocityForKinematics => false;

			public void Initialize( Simulation simulation ) { }

			public void PrepareForIntegration( float dt ) => _step = Vector3Wide.Broadcast( new Vector3( 0, -10, 0 ) * dt );

			public void IntegrateVelocity( Vector<int> bodyIndices, Vector3Wide position, QuaternionWide orientation, BodyInertiaWide localInertia,
				Vector<int> integrationMask, int workerIndex, Vector<float> dt, ref BodyVelocityWide velocity ) => velocity.Linear += _step;
		}

		/// <summary>Average step in milliseconds and the bodies that got out of the box by the end.</summary>
		private static (double Milliseconds, int Lost) Run( bool bepuContinuous, bool ours = true )
		{
			BufferPool pool = new BufferPool();
			Simulation simulation = Simulation.Create( pool, new Callbacks(), new Gravity(), new SolveDescription( 8, 1 ) );
			simulation.Continuous.Enabled = ours && !bepuContinuous;
			// a closed box of 0.2 m walls: thin enough for a fast ball to pass in one step
			TypedIndex floor = simulation.Shapes.Add( new Box( 40, 0.2f, 40 ) );
			TypedIndex wallX = simulation.Shapes.Add( new Box( 0.2f, 10, 40 ) );
			TypedIndex wallZ = simulation.Shapes.Add( new Box( 40, 10, 0.2f ) );
			simulation.Statics.Add( new StaticDescription( new Vector3( 0, -0.1f, 0 ), floor ) );
			// a lid, so a ball flung up stays in the box
			simulation.Statics.Add( new StaticDescription( new Vector3( 0, 10.1f, 0 ), floor ) );
			simulation.Statics.Add( new StaticDescription( new Vector3( -20, 5, 0 ), wallX ) );
			simulation.Statics.Add( new StaticDescription( new Vector3( 20, 5, 0 ), wallX ) );
			simulation.Statics.Add( new StaticDescription( new Vector3( 0, 5, -20 ), wallZ ) );
			simulation.Statics.Add( new StaticDescription( new Vector3( 0, 5, 20 ), wallZ ) );

			Sphere ball = new Sphere( 0.25f );
			TypedIndex ballShape = simulation.Shapes.Add( ball );
			BodyInertia inertia = ball.ComputeInertia( 1 );
			ContinuousDetection detection = bepuContinuous ? ContinuousDetection.Continuous() : ContinuousDetection.Discrete;
			Random random = new Random( 7 );
			for ( int i = 0; i < Balls; i++ )
			{
				Vector3 at = new Vector3( ( i % 20 ) * 1.6f - 15, 1 + ( i / 400 ) * 1.6f, ( ( i / 20 ) % 20 ) * 1.6f - 15 );
				// a tenth fly at 30-40 m/s (half a metre a step and more), the rest a few metres a second
				float speed = i % 10 == 0 ? 30 + 10 * random.NextSingle() : 3 * random.NextSingle();
				Vector3 direction = Vector3.Normalize( new Vector3( random.NextSingle() - 0.5f, random.NextSingle() - 0.5f, random.NextSingle() - 0.5f ) );
				simulation.Bodies.Add( BodyDescription.CreateDynamic( at, new BodyVelocity( direction * speed ), inertia,
					new CollidableDescription( ballShape, detection ), new BodyActivityDescription( -1 ) ) );
			}

			for ( int i = 0; i < 30; i++ )
			{
				simulation.Timestep( Dt );
			}
			const int Steps = 240;
			Stopwatch watch = Stopwatch.StartNew();
			for ( int i = 0; i < Steps; i++ )
			{
				simulation.Timestep( Dt );
			}
			watch.Stop();

			int lost = 0;
			ref BodySet active = ref simulation.Bodies.ActiveSet;
			for ( int i = 0; i < active.Count; i++ )
			{
				Vector3 p = active.DynamicsState[ i ].Motion.Pose.Position;
				if ( p.Y < 0 || p.Y > 10 || Math.Abs( p.X ) > 20 || Math.Abs( p.Z ) > 20 )
				{
					lost++;
				}
			}
			simulation.Dispose();
			pool.Clear();
			return (watch.Elapsed.TotalMilliseconds / Steps, lost);
		}

		[Fact]
		public void ThePassAfterTheSolverCostsLessThanBepusContinuousMode()
		{
			Run( false );
			Run( true );
			(double ours, int oursLost) = Run( false );
			(double bepu, int bepuLost) = Run( true );
			(double none, int noneLost) = Run( false, false );
			_output.WriteLine( $"after the solver: {ours:F2} ms a step, {oursLost} out; Bepu continuous: {bepu:F2} ms a step, {bepuLost} out; none: {none:F2} ms, {noneLost} out" );
			Assert.Equal( 0, oursLost );
			Assert.True( ours < bepu, $"after the solver {ours:F2} ms, Bepu continuous {bepu:F2} ms" );
		}
	}
}