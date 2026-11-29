// A component written in C#, on the trigger pad next to its TypeScript TriggerZone (Content/Maps/CharacterTest.csemap):
// it counts who stepped in and keeps the count on the HUD.

using CSEngine;

namespace TemplateProject;

[ScriptAlias( "TriggerTally" )]
[ScriptAlias( "TemplateProject.TriggerTally" )]
public sealed class CTriggerTally : Component
{
	/// <summary>The HUD line it writes (set from the scene).</summary>
	public string HudKey = "pad.tally";

	private int _entries;

	public override void Start() => ShowInternal();

	public override void OnTriggerEnter( CSEntity other )
	{
		_entries++;
		ShowInternal();
	}

	private void ShowInternal() => Engine.Ui.SetHud( HudKey, $"Trigger pad: entered {_entries} time{( _entries == 1 ? "" : "s" )}" );
}