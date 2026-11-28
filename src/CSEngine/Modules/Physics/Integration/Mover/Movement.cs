// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using FastMath;

using System;
using System.Numerics;

namespace Physics
{
	/// <summary>Ready-made trait lists of a character's movement (the same five as the TypeScript MoverComponent).</summary>
	public enum EMovementPreset
	{
		Custom = 0,
		Quake = 1,
		Realistic = 2,
		Hybrid = 3,
		Doom3 = 4,
		QuakeStrafeDoom2016 = 5,
	}

	/// <summary>The tunables every preset reads (the TypeScript IMovementProfile).</summary>
	public struct FMovementProfile
	{
		public float GroundAcceleration;
		public float MaxSpeed;
		public float GroundFriction;
		public float AirAcceleration;
		public float AirMaxSpeed;
		public float AirControl;
		public float JumpHeight;
		public float JumpBufferTime;
		public float CoyoteTime;

		/// <summary>MProfile's defaults.</summary>
		public static FMovementProfile Default => new FMovementProfile
		{
			GroundAcceleration = 20,
			MaxSpeed = 7,
			GroundFriction = 12,
			AirAcceleration = 8,
			AirMaxSpeed = 5,
			AirControl = 3,
			JumpHeight = 1.8f,
			JumpBufferTime = 0.15f,
			CoyoteTime = 0.12f,
		};
	}

	/// <summary>What the traits know about a step: the wish, the floor, gravity, the profile.</summary>
	public struct FMovementContext
	{
		public Vector3 WishDirection;
		public bool JumpRequested;

		/// <summary>Set by the trait that fires the jump.</summary>
		public bool JumpConsumed;
		public float Delta;
		public bool IsOnFloor;
		public Vector3 Gravity;
		public bool ZUp;
		public readonly Vector3 Up => ZUp ? Vector3.UnitZ : Vector3.UnitY;
		public FMovementProfile Profile;
	}

	/// <summary>
	/// One slice of a character's movement (gravity, friction, acceleration...): the motor runs every trait's
	/// PreProcess, then every Process (which changes the velocity), then every PostProcess. They run inside the physics
	/// step, right before the mover moves the capsule, so they see the floor of that very step. Write your own on C#.
	/// </summary>
	public interface IMovementTrait
	{
		void PreProcess( ref FMovementContext context ) { }

		void Process( ref FMovementContext context, ref Vector3 velocity, float delta );

		void PostProcess( ref FMovementContext context ) { }
	}

	/// <summary>Runs a trait list over a velocity once a step.</summary>
	public class CSMovementMotor
	{
		public Vector3 Velocity;
		public IMovementTrait[] Traits;

		public CSMovementMotor( IMovementTrait[] traits ) => Traits = traits;

		public void Simulate( float delta, ref FMovementContext context )
		{
			context.Delta = delta;
			foreach ( IMovementTrait trait in Traits )
			{
				trait.PreProcess( ref context );
			}
			foreach ( IMovementTrait trait in Traits )
			{
				trait.Process( ref context, ref Velocity, delta );
			}
			foreach ( IMovementTrait trait in Traits )
			{
				trait.PostProcess( ref context );
			}
		}
	}

	/// <summary>Legacy construction name for <see cref="CSMovementMotor"/>.</summary>
	[Obsolete( "Use CSMovementMotor." )]
	public sealed class MovementMotor : CSMovementMotor
	{
		public MovementMotor( IMovementTrait[] traits )
			: base( traits )
		{
		}
	}

	/// <summary>Doom 3's movement constants (inches and seconds; <see cref="InchesToMeters"/>).</summary>
	public static class Doom3Constants
	{
		public const float StopSpeed = 100;
		public const float Accelerate = 10;
		public const float AirAccelerate = 1;
		public const float Friction = 6;
		public const float AirFriction = 0;
		public const float InchesToMeters = 0.0254f;
	}

	/// <summary>The five presets: their trait lists (order matters) and default profiles.</summary>
	public static class MovementPresets
	{
		/// <summary>The traits of <paramref name="preset"/> (none for Custom: the caller brings its own).</summary>
		public static IMovementTrait[] Build( EMovementPreset preset, float doom3JumpHeightInches = 90 ) => preset switch
		{
			EMovementPreset.Doom3 => [ new CSDoom3JumpTrait { MaxJumpHeightInches = doom3JumpHeightInches }, new CSDoom3FrictionTrait(), new CSDoom3AccelerateTrait(), new CSGravityTrait() ],
			EMovementPreset.Hybrid => [ new CSGravityTrait(), new CSJumpTrait(), new CSHybridGroundTrait(), new CSLerpAirControlTrait() ],
			EMovementPreset.Quake => [ new CSGravityTrait(), new CSJumpTrait(), new CSGroundAccelerationTrait(), new CSQuakeAirStrafeTrait(), new CSNoFrictionTrait() ],
			EMovementPreset.QuakeStrafeDoom2016 => [ new CSGravityTrait(), new CSJumpTrait(), new CSDoom3FrictionTrait(), new CSDoom3GroundAccelerationTrait(), new CSStrafeAirControlTrait() ],
			EMovementPreset.Realistic => [ new CSGravityTrait(), new CSJumpTrait(), new CSGroundFrictionTrait(), new CSRealisticGroundAccelTrait(), new CSSmoothStopTrait(), new CSLerpAirControlTrait() ],
			_ => [],
		};

		/// <summary>The preset's own defaults over <paramref name="profile"/> (the TypeScript SetDefaultProfile).</summary>
		public static void SetDefaultProfile( EMovementPreset preset, ref FMovementProfile profile )
		{
			switch ( preset )
			{
			case EMovementPreset.Doom3:
				profile.MaxSpeed = 76 * Doom3Constants.InchesToMeters;
				break;
			case EMovementPreset.Hybrid:
				profile.GroundAcceleration = 14;
				profile.MaxSpeed = 6;
				profile.AirMaxSpeed = 5;
				profile.AirControl = 5;
				profile.JumpHeight = 1.2f;
				profile.JumpBufferTime = 0.15f;
				profile.CoyoteTime = 0.15f;
				break;
			case EMovementPreset.Quake:
				profile.GroundAcceleration = 25;
				profile.MaxSpeed = 7;
				profile.AirAcceleration = 10;
				profile.AirMaxSpeed = 0.7f;
				profile.JumpHeight = 1.5f;
				profile.JumpBufferTime = 0.12f;
				profile.CoyoteTime = 0.12f;
				break;
			case EMovementPreset.QuakeStrafeDoom2016:
				profile.MaxSpeed = 7;
				profile.AirAcceleration = 6;
				profile.AirMaxSpeed = 9;
				profile.JumpHeight = 1.4f;
				profile.JumpBufferTime = 0.12f;
				profile.CoyoteTime = 0.12f;
				break;
			case EMovementPreset.Realistic:
				profile.GroundAcceleration = 20;
				profile.MaxSpeed = 5;
				profile.GroundFriction = 10;
				profile.AirAcceleration = 4;
				profile.AirMaxSpeed = 4;
				profile.AirControl = 1.5f;
				profile.JumpHeight = 1.2f;
				profile.JumpBufferTime = 0.10f;
				profile.CoyoteTime = 0.10f;
				break;
			}
		}
	}

	internal static class Accelerate
	{
		/// <summary>Quake's PM_Accelerate: up to <paramref name="accelSpeed"/> along the wish, never past <paramref name="wishSpeed"/> in it.</summary>
		public static void Along( ref Vector3 velocity, Vector3 wishDir, float wishSpeed, float accelSpeed )
		{
			float add = wishSpeed - Vector3.Dot( velocity, wishDir );
			if ( add > 0 )
			{
				velocity += wishDir * FMath.Min( accelSpeed, add );
			}
		}

		public static bool NearlyZero( Vector3 v ) => v.LengthSquared() < 1e-12f;

		public static Vector3 Normalized( Vector3 v )
		{
			float length = v.Length();
			return length > 0 ? v / length : Vector3.Zero;
		}

		/// <summary>The horizontal velocity eased towards <paramref name="target"/> by <paramref name="t"/>.</summary>
		public static Vector3 Horizontal( Vector3 vector, Vector3 up ) => vector - up * Vector3.Dot( vector, up );

		public static void LerpHorizontal( ref Vector3 velocity, Vector3 target, Vector3 up, float t )
		{
			velocity += Horizontal( target - velocity, up ) * t;
		}
	}

	public class CSGravityTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( context.IsOnFloor )
			{
				velocity -= context.Up * FMath.Min( Vector3.Dot( velocity, context.Up ), 0 );
				return;
			}
			velocity += context.Gravity * delta;
		}
	}

	/// <summary>Legacy construction name for <see cref="CSGravityTrait"/>.</summary>
	[Obsolete( "Use CSGravityTrait." )]
	public sealed class GravityTrait : CSGravityTrait
	{
	}

	/// <summary>A jump with a buffer (pressed just before landing) and coyote time (just after leaving a ledge).</summary>
	public class CSJumpTrait : IMovementTrait
	{
		private float _jumpBuffer;
		private float _coyote;

		public void PreProcess( ref FMovementContext context )
		{
			if ( context.JumpRequested )
			{
				_jumpBuffer = context.Profile.JumpBufferTime;
			}
			_coyote = context.IsOnFloor ? context.Profile.CoyoteTime : _coyote - context.Delta;
		}

		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			_jumpBuffer -= delta;
			if ( _jumpBuffer > 0 && _coyote > 0 )
			{
				float gravity = FMath.Max( 0.0001f, -Vector3.Dot( context.Gravity, context.Up ) );
				velocity = Accelerate.Horizontal( velocity, context.Up ) + context.Up * MathF.Sqrt( 2 * gravity * context.Profile.JumpHeight );
				_jumpBuffer = 0;
				_coyote = 0;
				context.JumpConsumed = true;
			}
		}
	}

	/// <summary>Legacy construction name for <see cref="CSJumpTrait"/>.</summary>
	[Obsolete( "Use CSJumpTrait." )]
	public sealed class JumpTrait : CSJumpTrait
	{
	}

	public class CSGroundAccelerationTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( !context.IsOnFloor || Accelerate.NearlyZero( context.WishDirection ) )
			{
				return;
			}
			Vector3 change = Accelerate.Horizontal( context.WishDirection * context.Profile.MaxSpeed - velocity, context.Up );
			float length = change.Length();
			if ( length < 0.001f )
			{
				return;
			}
			velocity += change / length * FMath.Min( context.Profile.GroundAcceleration * delta, length );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSGroundAccelerationTrait"/>.</summary>
	[Obsolete( "Use CSGroundAccelerationTrait." )]
	public sealed class GroundAccelerationTrait : CSGroundAccelerationTrait
	{
	}

	public class CSNoFrictionTrait : IMovementTrait
	{
		/// <summary>Per-step multiplier of the horizontal speed on the ground with no input (step-rate dependent, as the original).</summary>
		public float PassiveDamping = 0.98f;

		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( !context.IsOnFloor || context.WishDirection.Length() > 0.01f )
			{
				return;
			}
			velocity += Accelerate.Horizontal( velocity, context.Up ) * ( PassiveDamping - 1 );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSNoFrictionTrait"/>.</summary>
	[Obsolete( "Use CSNoFrictionTrait." )]
	public sealed class NoFrictionTrait : CSNoFrictionTrait
	{
	}

	public class CSQuakeAirStrafeTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( context.IsOnFloor || Accelerate.NearlyZero( context.WishDirection ) )
			{
				return;
			}
			Accelerate.Along( ref velocity, context.WishDirection, context.Profile.AirMaxSpeed, context.Profile.AirAcceleration * delta );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSQuakeAirStrafeTrait"/>.</summary>
	[Obsolete( "Use CSQuakeAirStrafeTrait." )]
	public sealed class QuakeAirStrafeTrait : CSQuakeAirStrafeTrait
	{
	}

	public class CSDoom3AccelerateTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			float input = FMath.Min( context.WishDirection.Length(), 1 );
			if ( input < 0.0001f )
			{
				return;
			}
			float wishSpeed = context.Profile.MaxSpeed * input;
			float accelerate = context.IsOnFloor ? Doom3Constants.Accelerate : Doom3Constants.AirAccelerate;
			Accelerate.Along( ref velocity, Accelerate.Normalized( context.WishDirection ), wishSpeed, accelerate * delta * wishSpeed );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSDoom3AccelerateTrait"/>.</summary>
	[Obsolete( "Use CSDoom3AccelerateTrait." )]
	public sealed class Doom3AccelerateTrait : CSDoom3AccelerateTrait
	{
	}

	/// <summary>Legacy construction name for <see cref="CSDoom3FrictionTrait"/>.</summary>
	[Obsolete( "Use CSDoom3FrictionTrait." )]
	public sealed class Doom3FrictionTrait : CSDoom3FrictionTrait
	{
	}

	public class CSDoom3FrictionTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			Vector3 v = velocity;
			if ( context.IsOnFloor )
			{
				v = Accelerate.Horizontal( v, context.Up );
			}
			float speed = v.Length();
			if ( speed < Doom3Constants.InchesToMeters )
			{
				float vertical = Vector3.Dot( velocity, context.Up );
				velocity = MathF.Abs( vertical ) < 1e-5f ? Vector3.Zero : context.Up * vertical;
				return;
			}
			float drop;
			if ( context.IsOnFloor )
			{
				float stop = Doom3Constants.StopSpeed * Doom3Constants.InchesToMeters;
				drop = ( speed < stop ? stop : speed ) * Doom3Constants.Friction * delta;
			}
			else
			{
				drop = speed * Doom3Constants.AirFriction * delta;
			}
			velocity *= FMath.Max( speed - drop, 0 ) / speed;
		}
	}

	/// <summary>A jump straight off the ground at a height in inches: no buffer, no coyote time (Doom 3).</summary>
	/// <summary>Legacy construction name for <see cref="CSDoom3JumpTrait"/>.</summary>
	[Obsolete( "Use CSDoom3JumpTrait." )]
	public sealed class Doom3JumpTrait : CSDoom3JumpTrait
	{
	}

	public class CSDoom3JumpTrait : IMovementTrait
	{
		public float MaxJumpHeightInches = 48;

		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( !context.IsOnFloor || !context.JumpRequested )
			{
				return;
			}
			float g = FMath.Max( context.Gravity.Length(), 0.0001f );
			velocity = Accelerate.Horizontal( velocity, context.Up ) + context.Up * MathF.Sqrt( 2 * MaxJumpHeightInches * Doom3Constants.InchesToMeters * g );
			context.JumpConsumed = true;
		}
	}

	/// <summary>Legacy construction name for <see cref="CSDoom3GroundAccelerationTrait"/>.</summary>
	[Obsolete( "Use CSDoom3GroundAccelerationTrait." )]
	public sealed class Doom3GroundAccelTrait : CSDoom3GroundAccelerationTrait
	{
	}

	public class CSDoom3GroundAccelerationTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( !context.IsOnFloor )
			{
				return;
			}
			float input = FMath.Min( context.WishDirection.Length(), 1 );
			if ( input < 0.0001f )
			{
				return;
			}
			float wishSpeed = context.Profile.MaxSpeed * input;
			Accelerate.Along( ref velocity, Accelerate.Normalized( context.WishDirection ), wishSpeed, Doom3Constants.Accelerate * delta * wishSpeed );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSStrafeAirControlTrait"/>.</summary>
	[Obsolete( "Use CSStrafeAirControlTrait." )]
	public sealed class StrafeAirControlTrait : CSStrafeAirControlTrait
	{
	}

	public class CSStrafeAirControlTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( context.IsOnFloor || Accelerate.NearlyZero( context.WishDirection ) )
			{
				return;
			}
			float wishSpeed = context.Profile.AirMaxSpeed;
			Accelerate.Along( ref velocity, context.WishDirection, wishSpeed, context.Profile.AirAcceleration * delta * wishSpeed );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSHybridGroundTrait"/>.</summary>
	[Obsolete( "Use CSHybridGroundTrait." )]
	public sealed class HybridGroundTrait : CSHybridGroundTrait
	{
	}

	public class CSHybridGroundTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( context.IsOnFloor )
			{
				Accelerate.LerpHorizontal( ref velocity, context.WishDirection * context.Profile.MaxSpeed, context.Up, context.Profile.GroundAcceleration * delta );
			}
		}
	}

	/// <summary>Eases the horizontal velocity towards AirMaxSpeed along the wish, AirControl a second, in the air (Hybrid's and Realistic's).</summary>
	/// <summary>Legacy construction name for <see cref="CSLerpAirControlTrait"/>.</summary>
	[Obsolete( "Use CSLerpAirControlTrait." )]
	public sealed class LerpAirControlTrait : CSLerpAirControlTrait
	{
	}

	public class CSLerpAirControlTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( context.IsOnFloor || Accelerate.NearlyZero( context.WishDirection ) )
			{
				return;
			}
			Accelerate.LerpHorizontal( ref velocity, context.WishDirection * context.Profile.AirMaxSpeed, context.Up, context.Profile.AirControl * delta );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSGroundFrictionTrait"/>.</summary>
	[Obsolete( "Use CSGroundFrictionTrait." )]
	public sealed class GroundFrictionTrait : CSGroundFrictionTrait
	{
	}

	public class CSGroundFrictionTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( !context.IsOnFloor )
			{
				return;
			}
			Vector3 horizontal = Accelerate.Horizontal( velocity, context.Up );
			float speed = horizontal.Length();
			if ( speed < 0.001f )
			{
				return;
			}
			float scale = FMath.Max( speed - speed * context.Profile.GroundFriction * delta, 0 ) / speed;
			velocity += horizontal * ( scale - 1 );
		}
	}

	/// <summary>Legacy construction name for <see cref="CSRealisticGroundAccelTrait"/>.</summary>
	[Obsolete( "Use CSRealisticGroundAccelTrait." )]
	public sealed class RealisticGroundAccelTrait : CSRealisticGroundAccelTrait
	{
	}

	public class CSRealisticGroundAccelTrait : IMovementTrait
	{
		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( !context.IsOnFloor || Accelerate.NearlyZero( context.WishDirection ) )
			{
				return;
			}
			Vector3 wish = Accelerate.Horizontal( context.WishDirection, context.Up );
			float add = context.Profile.MaxSpeed - Vector3.Dot( velocity, wish );
			if ( add <= 0 )
			{
				return;
			}
			float accel = FMath.Min( context.Profile.GroundAcceleration * delta, add );
			velocity += wish * accel;
		}
	}

	/// <summary>Legacy construction name for <see cref="CSSmoothStopTrait"/>.</summary>
	[Obsolete( "Use CSSmoothStopTrait." )]
	public sealed class SmoothStopTrait : CSSmoothStopTrait
	{
	}

	public class CSSmoothStopTrait : IMovementTrait
	{
		public float StopLerpSpeed = 10;

		public void Process( ref FMovementContext context, ref Vector3 velocity, float delta )
		{
			if ( context.IsOnFloor && context.WishDirection.Length() <= 0.01f )
			{
				Accelerate.LerpHorizontal( ref velocity, Vector3.Zero, context.Up, StopLerpSpeed * delta );
			}
		}
	}
}