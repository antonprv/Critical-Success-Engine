// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;
using CSPhysics.Collidables;
using CSPhysics.CollisionDetection;
using CSPhysics.Utilities;

using FastMath;

using System.Collections.Generic;
using System.Numerics;

namespace Physics.Internal
{
	/// <summary>
	/// Bodies a new surface closed over (an SDF chunk rebuilt where a moving hole has gone by): their triangles face outwards
	/// only, so a body lying where the surface was open would fall through. Each one inside the solid - the first surface
	/// straight above its centre, in any surface chunk, faces up (under an overhang the first one above faces down) - is
	/// pushed up a step at a time, never teleported through what lies above: faster the deeper it is (at most
	/// <see cref="MaxRiseSpeed"/>, as a solver pushes bodies apart at a bounded speed), until its centre is over the surface,
	/// where the triangles take it; given up after <see cref="RiseSteps"/>.
	/// </summary>
	internal sealed class CSPhysicsSurfacePushOut
	{
		public const int RiseSteps = 120;
		public const float MinRiseSpeed = 1;
		public const float MaxRiseSpeed = 8;

		/// <summary>The centre is out once this far over the surface.</summary>
		public const float RiseClearance = 0.02f;

		/// <summary>How far above a body a surface may be (beyond its own size) to bury it.</summary>
		public const float Reach = 3;

		private struct Rising
		{
			public float Surface;
			public int Steps;
		}

		private readonly Simulation _simulation;
		private readonly HashSet<int> _surfaces = new HashSet<int>();
		private readonly Dictionary<int, Rising> _rising = new Dictionary<int, Rising>();
		private readonly List<CollidableReference> _found = new List<CollidableReference>();
		private readonly List<int> _done = new List<int>();
		private readonly List<int> _triangles = new List<int>();

		public CSPhysicsSurfacePushOut( Simulation simulation ) => _simulation = simulation;

		public int RisingCount => _rising.Count;

		/// <summary>A surface chunk was added or rebuilt: the bodies it closed over start rising.</summary>
		public void Changed( CSPhysics.StaticHandle chunk )
		{
			_surfaces.Add( chunk.Value );
			StaticReference reference = _simulation.Statics[ chunk ];
			BoundingBox bounds = reference.BoundingBox;
			_found.Clear();
			Collector collector = new Collector { Found = _found };
			// any body under or in it (x, z within its bounds, as deep as it reaches)
			_simulation.BroadPhase.GetOverlaps( bounds.Min - new Vector3( 0, Reach + 8, 0 ), bounds.Max, _simulation.BufferPool, ref collector );
			foreach ( CollidableReference candidate in _found )
			{
				if ( candidate.Mobility != CollidableMobility.Dynamic )
				{
					continue;
				}
				BodyReference body = _simulation.Bodies[ candidate.BodyHandle ];
				Vector3 at = body.Pose.Position;
				// over the whole chunk: it closed nothing over this one
				if ( at.X < bounds.Min.X || at.X > bounds.Max.X || at.Z < bounds.Min.Z || at.Z > bounds.Max.Z || at.Y > bounds.Max.Y )
				{
					continue;
				}
				float reach = Reach + ( body.BoundingBox.Max - body.BoundingBox.Min ).Length() * 0.5f;
				if ( NearestAbove( at, reach, out float surface ) )
				{
					_rising[ candidate.BodyHandle.Value ] = new Rising { Surface = surface };
					body.Awake = true;
				}
			}
		}

		public void Removed( CSPhysics.StaticHandle chunk ) => _surfaces.Remove( chunk.Value );

		public void BodyRemoved( CSPhysics.BodyHandle body ) => _rising.Remove( body.Value );

		/// <summary>Before the step: the buried bodies go up.</summary>
		public void Apply( float dt )
		{
			if ( _rising.Count == 0 || dt <= 0 )
			{
				return;
			}
			_done.Clear();
			foreach ( KeyValuePair<int, Rising> pair in _rising )
			{
				CSPhysics.BodyHandle handle = new CSPhysics.BodyHandle( pair.Key );
				Rising rising = pair.Value;
				if ( !_simulation.Bodies.BodyExists( handle ) || ++rising.Steps > RiseSteps )
				{
					_done.Add( pair.Key );
					continue;
				}
				BodyReference body = _simulation.Bodies[ handle ];
				float below = rising.Surface + RiseClearance - body.Pose.Position.Y;
				if ( below <= 0 )
				{
					_done.Add( pair.Key );
					continue;
				}
				float up = FMath.Min( MaxRiseSpeed, FMath.Max( MinRiseSpeed, below / ( dt * 4 ) ) );
				body.Awake = true;
				body.Velocity.Linear.Y = FMath.Max( body.Velocity.Linear.Y, up );
				_rising[ pair.Key ] = rising;
			}
			foreach ( int key in _done )
			{
				_rising.Remove( key );
			}
		}

		/// <summary>
		/// The first surface triangle straight above <paramref name="at"/> within <paramref name="limit"/>, in any surface
		/// chunk: true when it faces up (the point is inside the solid), with its height.
		/// </summary>
		private bool NearestAbove( Vector3 at, float limit, out float surface )
		{
			float best = float.MaxValue;
			bool up = false;
			foreach ( int value in _surfaces )
			{
				CSPhysics.StaticHandle chunk = new CSPhysics.StaticHandle( value );
				if ( !_simulation.Statics.StaticExists( chunk ) )
				{
					continue;
				}
				StaticReference reference = _simulation.Statics[ chunk ];
				BoundingBox bounds = reference.BoundingBox;
				if ( reference.Shape.Type != Mesh.TypeId || at.X < bounds.Min.X || at.X > bounds.Max.X || at.Z < bounds.Min.Z || at.Z > bounds.Max.Z )
				{
					continue;
				}
				ref Mesh mesh = ref _simulation.Shapes.GetShape<Mesh>( reference.Shape.Index );
				Vector3 local = at - reference.Pose.Position;
				// only the triangles the column over the point passes through, from the mesh's tree
				_triangles.Clear();
				TriangleCollector triangles = new TriangleCollector { Found = _triangles };
				mesh.FindLocalOverlaps( local, local + new Vector3( 0, limit, 0 ), _simulation.BufferPool, _simulation.Shapes, ref triangles );
				foreach ( int t in _triangles )
				{
					ref Triangle triangle = ref mesh.Triangles[ t ];
					Vector3 a = triangle.A * mesh.Scale;
					Vector3 b = triangle.B * mesh.Scale;
					Vector3 c = triangle.C * mesh.Scale;
					// where (x, z) lies in the triangle seen from above
					float d = ( b.Z - c.Z ) * ( a.X - c.X ) + ( c.X - b.X ) * ( a.Z - c.Z );
					if ( d == 0 )
					{
						continue;
					}
					float u = ( ( b.Z - c.Z ) * ( local.X - c.X ) + ( c.X - b.X ) * ( local.Z - c.Z ) ) / d;
					float v = ( ( c.Z - a.Z ) * ( local.X - c.X ) + ( a.X - c.X ) * ( local.Z - c.Z ) ) / d;
					if ( u < 0 || v < 0 || u + v > 1 )
					{
						continue;
					}
					float height = u * a.Y + v * b.Y + ( 1 - u - v ) * c.Y + reference.Pose.Position.Y;
					if ( height < at.Y || height > at.Y + limit || height >= best )
					{
						continue;
					}
					best = height;
					// which way it faces: up when its normal points up (the mesh's winding)
					up = Vector3.Cross( b - a, c - a ).Y * WindingSign > 0;
				}
			}
			surface = best;
			return best != float.MaxValue && up;
		}

		/// <summary>
		/// Bepu's meshes face the side their triangles wind clockwise from (the right-hand normal points inwards); a chunk
		/// built counter-clockwise from outside is stored the other way round by the bridge, so the stored triangle's
		/// right-hand normal points into the solid.
		/// </summary>
		private const float WindingSign = -1;

		private struct TriangleCollector : IBreakableForEach<int>
		{
			public List<int> Found;

			public bool LoopBody( int triangle )
			{
				Found.Add( triangle );
				return true;
			}
		}

		private struct Collector : IBreakableForEach<CollidableReference>
		{
			public List<CollidableReference> Found;

			public bool LoopBody( CollidableReference collidable )
			{
				Found.Add( collidable );
				return true;
			}
		}
	}
}