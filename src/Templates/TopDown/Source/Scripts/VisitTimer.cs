// A component written in C# that follows the TypeScript pads (Source/Scripts/Pads.ts): every CVisitPad publishes
// "Pad.Visited" when the player first steps on it; this times the tour from the first pad to the last.

using CSEngine;

namespace TemplateProject;

/// <summary>What "Pad.Visited" carries (published by the TypeScript CVisitPad).</summary>
public sealed record FPadVisit( string Pad, int Visited, int Total );

[ScriptAlias( "VisitTimer" )]
[ScriptAlias( "TemplateProject.VisitTimer" )]
public sealed class CVisitTimer : Component
{
	private double _start = -1;

	public override void Start() => Engine.Stream.Subscribe<FPadVisit>( "Pad.Visited", OnVisitInternal );

	private void OnVisitInternal( FPadVisit visit )
	{
		if ( _start < 0 )
		{
			_start = Engine.Time.Elapsed;
		}
		if ( visit.Visited == visit.Total )
		{
			Engine.Ui.Toast( $"All {visit.Total} pads in {Engine.Time.Elapsed - _start:0.0} s" );
		}
	}
}