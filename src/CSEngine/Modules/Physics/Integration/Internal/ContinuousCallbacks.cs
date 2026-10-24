// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSPhysics;
using CSPhysics.Collidables;


namespace Physics.Internal
{
	/// <summary>
	/// What a fast body's sweep (<see cref="ContinuousCollision"/>) may stop at: what it would collide with by its layers;
	/// triggers never stop it - they are told it crossed them.
	/// </summary>
	internal sealed class ContinuousCallbacks : IContinuousCallbacks
	{
		private readonly CollidableView _view;
		private readonly TriggerSystem _triggers;

		public ContinuousCallbacks( CollidableView view, TriggerSystem triggers )
		{
			_view = view;
			_triggers = triggers;
		}

		public bool AllowStop( CollidableReference fast, CollidableReference other )
		{
			CollidableUserData a = _view.Data( fast );
			CollidableUserData b = _view.Data( other );
			return a.CanInteractWith( b ) && b.Kind != PhysicsObjectKind.Trigger;
		}

		public bool IsSensor( CollidableReference collidable ) => _view.Data( collidable ).Kind == PhysicsObjectKind.Trigger;

		public void SensorCrossed( CollidableReference sensor, CollidableReference body ) => _triggers.Crossed( sensor, body );
	}
}