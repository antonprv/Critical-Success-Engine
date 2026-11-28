// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;
using CSPhysics.Collidables;


namespace Physics.Internal
{
	/// <summary>
	/// What a fast body's sweep (<see cref="ContinuousCollision"/>) may stop at: what it would collide with by its layers;
	/// triggers are the physics' sensors and never stop it - they are told it crossed them.
	/// </summary>
	internal sealed class ContinuousCallbacks : IContinuousCallbacks
	{
		private readonly CSPhysicsCollidableView _view;

		public ContinuousCallbacks( CSPhysicsCollidableView view )
		{
			_view = view;
		}

		public bool AllowStop( CollidableReference fast, CollidableReference other )
		{
			CollidableUserData a = _view.Data( fast );
			CollidableUserData b = _view.Data( other );
			return a.CanInteractWith( b ) && b.Kind != PhysicsObjectKind.Trigger;
		}
	}

	/// <summary>
	/// Who a trigger (a sensor of the physics, <see cref="Sensors"/>) detects: bodies that pass its layer filter and are not
	/// triggers themselves; the events carry the owner ids, a visitor's generation tells a reused handle from the old body.
	/// </summary>
	internal sealed class SensorCallbacks : ISensorCallbacks
	{
		private readonly CSPhysicsCollidableView _view;

		public SensorCallbacks( CSPhysicsCollidableView view )
		{
			_view = view;
		}

		public bool Detects( CollidableReference sensor, CollidableReference candidate, out uint generation, out int ownerId )
		{
			CollidableUserData data = _view.Data( candidate );
			generation = data.Generation;
			ownerId = data.OwnerId;
			return data.Kind != PhysicsObjectKind.Trigger && _view.Data( sensor ).CanInteractWith( data );
		}

		public int OwnerOf( CollidableReference sensor ) => _view.Data( sensor ).OwnerId;
	}
}