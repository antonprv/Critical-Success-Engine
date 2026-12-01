// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

namespace Physics.Tests
{
	public class CharacterSensorEvents
	{
		private const float Dt = 1 / 60f;
		private const uint All = uint.MaxValue;
		private const uint CharacterLayer = 1 << 1;
		private const uint TriggerLayer = 1 << 3;
		private const int PlayerId = 20;

		[Theory]
		[InlineData( false )]
		[InlineData( true )]
		public void InitialCharacterOverlapEntersEachStaticSphereOnce( bool threads )
		{
			using PhysicsWorld world = new PhysicsWorld( new PhysicsWorldSettings(
				new Vector3( 0, 0, -10 ), useMultithreading: threads, zUp: true ) );
			world.AddStatic( PhysicsTransform.FromPosition( new Vector3( 0, 0, -0.5f ) ),
				world.AddBoxShape( new Vector3( 100, 100, 1 ) ), 1, All, 1 );
			ShapeHandle sphere = world.AddSphereShape( 0.6f );
			world.AddStatic( PhysicsTransform.FromPosition( new Vector3( -0.75f, -8, 1.2f ) ),
				sphere, TriggerLayer, All, 11, PhysicsObjectKind.Trigger );
			world.AddStatic( PhysicsTransform.FromPosition( new Vector3( 0.75f, -8, 1.2f ) ),
				sphere, TriggerLayer, All, 12, PhysicsObjectKind.Trigger );
			world.AddStatic( PhysicsTransform.FromPosition( new Vector3( 2, -8, 1.2f ) ),
				sphere, TriggerLayer, All, 13, PhysicsObjectKind.Trigger );
			BodyHandle player = world.AddKinematicBody( new PhysicsTransform( new Vector3( 0, -8, 1.2f ),
				Quaternion.CreateFromAxisAngle( Vector3.UnitX, MathF.PI / 2 ) ),
				world.AddCapsuleShape( 0.5f, 1 ), CharacterLayer, All, PlayerId, PhysicsObjectKind.Character );
			List<(int, bool)> events = new();
			for ( int i = 0; i < 10; i++ )
			{
				foreach ( OverlapEvent e in world.Step( Dt ) )
				{
					if ( e.OwnerIdB == PlayerId && e.OwnerIdA is >= 11 and <= 13 )
					{
						events.Add( (e.OwnerIdA, e.Entered) );
					}
				}
			}
			Assert.Equal( [ (11, true), (12, true) ], events );
			world.SetBodyPose( player, new PhysicsTransform( new Vector3( 2, -8, 1.2f ),
				Quaternion.CreateFromAxisAngle( Vector3.UnitX, MathF.PI / 2 ) ) );
			OverlapEvent[] moved = world.Step( Dt ).ToArray();
			Assert.Contains( new OverlapEvent( 11, PlayerId, false ), moved );
			Assert.Contains( new OverlapEvent( 12, PlayerId, false ), moved );
			Assert.Contains( new OverlapEvent( 13, PlayerId, true ), moved );
		}
	}
}
