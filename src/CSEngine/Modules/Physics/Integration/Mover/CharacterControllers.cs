// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using FastMath;

using System;
using System.Collections.Generic;
using System.Numerics;

namespace Physics
{
	/// <summary>What a character wants this frame: written by the game, read by the next physics steps.</summary>
	public struct CharacterIntent
	{
		/// <summary>The wish direction, world space (the mover's camera-relative input; up to unit length).</summary>
		public Vector3 Wish;

		/// <summary>Jump pressed since the last intent: held until a step uses it.</summary>
		public bool Jump;

		/// <summary>No collisions, no gravity: the character flies along the wish at <see cref="NoclipSpeed"/>.</summary>
		public bool Noclip;

		public float NoclipSpeed;

		/// <summary>The next step starts from <see cref="Velocity"/> (a script set it: a launch pad, a knock-back).</summary>
		public bool SetVelocity;

		public Vector3 Velocity;
	}

	/// <summary>A character after the last step.</summary>
	public readonly struct CharacterState
	{
		public readonly Vector3 Position;
		public readonly Vector3 Velocity;
		public readonly bool IsOnFloor;
		public readonly Vector3 FloorNormal;
		public readonly int GroundOwnerId;

		public CharacterState( Vector3 position, Vector3 velocity, bool isOnFloor, Vector3 floorNormal, int groundOwnerId )
		{
			Position = position;
			Velocity = velocity;
			IsOnFloor = isOnFloor;
			FloorNormal = floorNormal;
			GroundOwnerId = groundOwnerId;
		}
	}

	/// <summary>How a character is set up: its capsule, its layers, the mover's options, its movement.</summary>
	public struct CharacterSetup
	{
		public float Radius;
		public float CylinderLength;
		public uint Layer;
		public uint Mask;
		public CharacterMoveOptions Options;
		public EMovementPreset Preset;
		public FMovementProfile Profile;

		/// <summary>The Doom 3 preset's jump, in inches.</summary>
		public float Doom3JumpHeightInches;
	}

	/// <summary>
	/// Characters moved inside the physics step: each step the movement traits turn the intent into a velocity (with the
	/// floor of that very step), then the mover moves the capsule, carried by the body it stands on. The body is a
	/// kinematic one driven to the result, so the solver sees the character move and it pushes what it walks into.
	/// </summary>
	internal sealed class CSCharacterControllers
	{
		private sealed class CSCharacterControllerState
		{
			public BodyHandle Body;
			public CharacterSetup Setup;
			public CSMovementMotor Motor = new CSMovementMotor( [] );
			public CharacterIntent Intent;
			public Vector3 Position;
			public bool IsOnFloor;
			public Vector3 FloorNormal;
			public int GroundOwnerId;
			public bool WasNoclip;
		}

		private readonly Dictionary<int, CSCharacterControllerState> _byBody = new Dictionary<int, CSCharacterControllerState>();
		private readonly List<CSCharacterControllerState> _controllers = new List<CSCharacterControllerState>();
		public bool ZUp { get; }
		private readonly Vector3 _up;
		private readonly Quaternion _orientation;

		public CSCharacterControllers( bool zUp )
		{
			ZUp = zUp;
			_up = zUp ? Vector3.UnitZ : Vector3.UnitY;
			_orientation = UprightRotation( zUp );
		}

		internal static Quaternion UprightRotation( bool zUp ) =>
			zUp ? Quaternion.CreateFromAxisAngle( Vector3.UnitX, MathF.PI / 2 ) : Quaternion.Identity;

		public int Count => _controllers.Count;

		public void Set( BodyHandle body, Vector3 position, in CharacterSetup setup, IMovementTrait[]? traits )
		{
			if ( !_byBody.TryGetValue( body.Value, out CSCharacterControllerState? controller ) )
			{
				controller = new CSCharacterControllerState { Body = body, Position = position, FloorNormal = _up };
				_byBody[ body.Value ] = controller;
				_controllers.Add( controller );
			}
			bool presetChanged = controller.Setup.Preset != setup.Preset || controller.Motor.Traits.Length == 0;
			controller.Setup = setup;
			if ( traits != null )
			{
				controller.Motor.Traits = traits;
			}
			else if ( presetChanged )
			{
				controller.Motor.Traits = MovementPresets.Build( setup.Preset, setup.Doom3JumpHeightInches );
			}
		}

		public bool Has( BodyHandle body ) => _byBody.ContainsKey( body.Value );

		public void Remove( BodyHandle body )
		{
			if ( _byBody.Remove( body.Value, out CSCharacterControllerState? controller ) )
			{
				_controllers.Remove( controller );
			}
		}

		public void SetIntent( BodyHandle body, in CharacterIntent intent )
		{
			if ( _byBody.TryGetValue( body.Value, out CSCharacterControllerState? controller ) )
			{
				bool jump = controller.Intent.Jump || intent.Jump;
				if ( intent.SetVelocity )
				{
					controller.Motor.Velocity = intent.Velocity;
					// going up: off the floor, or the gravity trait would cancel it at once
					if ( Vector3.Dot( intent.Velocity, _up ) > 0 )
					{
						controller.IsOnFloor = false;
					}
				}
				controller.Intent = intent;
				controller.Intent.Jump = jump;
			}
		}

		/// <summary>A teleport: the character is there at once, with no velocity.</summary>
		public void Teleport( BodyHandle body, Vector3 position )
		{
			if ( _byBody.TryGetValue( body.Value, out CSCharacterControllerState? controller ) )
			{
				controller.Position = position;
				controller.Motor.Velocity = Vector3.Zero;
				controller.IsOnFloor = false;
			}
		}

		public bool TryGet( BodyHandle body, out CharacterState state )
		{
			if ( !_byBody.TryGetValue( body.Value, out CSCharacterControllerState? controller ) )
			{
				state = default;
				return false;
			}
			state = new CharacterState( controller.Position, controller.Motor.Velocity, controller.IsOnFloor, controller.FloorNormal, controller.GroundOwnerId );
			return true;
		}

		/// <summary>The characters' state, 12 numbers each: [body, position(3), velocity(3), onFloor, floorNormal(3), groundOwner].</summary>
		public int Write( Span<double> destination )
		{
			int count = FMath.Min( _controllers.Count, destination.Length / 12 );
			for ( int i = 0; i < count; i++ )
			{
				CSCharacterControllerState c = _controllers[ i ];
				Span<double> o = destination.Slice( i * 12, 12 );
				o[ 0 ] = c.Body.Value;
				o[ 1 ] = c.Position.X;
				o[ 2 ] = c.Position.Y;
				o[ 3 ] = c.Position.Z;
				o[ 4 ] = c.Motor.Velocity.X;
				o[ 5 ] = c.Motor.Velocity.Y;
				o[ 6 ] = c.Motor.Velocity.Z;
				o[ 7 ] = c.IsOnFloor ? 1 : 0;
				o[ 8 ] = c.FloorNormal.X;
				o[ 9 ] = c.FloorNormal.Y;
				o[ 10 ] = c.FloorNormal.Z;
				o[ 11 ] = c.GroundOwnerId;
			}
			return count;
		}

		/// <summary>Before the solver: every character's traits, then its move, then its body driven to the result.</summary>
		public void Step( PhysicsWorld world, float dt, Vector3 gravity )
		{
			if ( dt <= 0 )
			{
				return;
			}
			foreach ( CSCharacterControllerState c in _controllers )
			{
				if ( !world.BodyExists( c.Body ) )
				{
					continue;
				}
				ref CharacterIntent intent = ref c.Intent;
				if ( c.WasNoclip && !intent.Noclip )
				{
					// out of noclip: no flying speed carried into walking
					c.Motor.Velocity = Vector3.Zero;
				}
				c.WasNoclip = intent.Noclip;
				if ( intent.Noclip )
				{
					Vector3 wish = intent.Wish;
					float length = wish.Length();
					c.Motor.Velocity = length > 1e-6f ? wish / length * intent.NoclipSpeed : Vector3.Zero;
					c.Position += c.Motor.Velocity * dt;
					c.IsOnFloor = false;
					c.GroundOwnerId = 0;
					intent.Jump = false;
					world.SetKinematicTarget( c.Body, new PhysicsTransform( c.Position, _orientation ) );
					continue;
				}

				// carried by what it stands on (the floor's velocity this step)
				if ( c.IsOnFloor && c.GroundOwnerId != 0 && world.TryGetOwnerVelocity( c.GroundOwnerId, out Vector3 carry ) )
				{
					c.Position += carry * dt;
				}

				FMovementContext context = new FMovementContext
				{
					WishDirection = intent.Wish,
					JumpRequested = intent.Jump,
					IsOnFloor = c.IsOnFloor,
					Gravity = gravity,
					ZUp = ZUp,
					Profile = c.Setup.Profile,
				};
				c.Motor.Simulate( dt, ref context );
				intent.Jump = false;

				CharacterMoveResult result = world.MoveCharacter( c.Body, c.Position, c.Motor.Velocity, dt,
					c.Setup.Radius, c.Setup.CylinderLength, c.Setup.Layer, c.Setup.Mask, c.Setup.Options );
				c.Position = result.Position;
				c.Motor.Velocity = result.Velocity;
				// a jump leaves the floor even if the move still touches it
				c.IsOnFloor = result.IsOnFloor && !context.JumpConsumed;
				c.FloorNormal = result.FloorNormal;
				c.GroundOwnerId = c.IsOnFloor ? result.GroundOwnerId : 0;
				world.SetKinematicTarget( c.Body, new PhysicsTransform( c.Position, _orientation ) );
			}
		}
	}
}
