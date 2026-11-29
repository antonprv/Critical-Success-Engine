// A component written in C#, on the player next to the TypeScript mover (Content/Maps/ThirdPerson.csemap): every
// MilestoneMeters walked (the HUD's CDistanceHud shows the running total) it congratulates the player and publishes
// "Player.Milestone" for anyone who wants to react.

using CSEngine;
using System.Numerics;

namespace TemplateProject;

/// <summary>What "Player.Milestone" carries (TypeScript: { Meters }).</summary>
public sealed record FMilestone( int Meters );

[ScriptAlias( "WalkMilestones" )]
[ScriptAlias( "TemplateProject.WalkMilestones" )]
public sealed class CWalkMilestones : Component
{
	public float MilestoneMeters = 25;

	private Vector3 _last;
	private float _walked;
	private int _milestones;

	public override void Start() => _last = Transform.Position;

	public override void OnPhysicsUpdate( float dt )
	{
		Vector3 position = Transform.Position;
		// along the ground only, as the HUD counts: a jump is not walking
		_walked += new Vector2( position.X - _last.X, position.Y - _last.Y ).Length();
		_last = position;
		if ( _walked < ( _milestones + 1 ) * MilestoneMeters )
		{
			return;
		}
		_milestones++;
		int meters = (int)( _milestones * MilestoneMeters );
		Engine.Ui.Toast( $"{meters} m walked!" );
		Engine.Stream.Publish( "Player.Milestone", new FMilestone( meters ) );
	}
}