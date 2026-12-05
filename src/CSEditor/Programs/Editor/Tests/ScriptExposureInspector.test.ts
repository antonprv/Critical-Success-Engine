// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { FieldsFromTypeScript } from "../../../Modules/Inspector/Source/Expose";
import { ProjectScriptTypeBodies } from "../Source/EditorProjectScriptTypes";

const source = `
class CProbe {
	@Other @Inspect Plain = 1;
	@Component.ExposeAs(" Saved Name ") Renamed = "source";
	@Expose Hidden = 2;
	@@Expose
	@Expose
	public HiddenLine = 6;
	// @Expose
	public Comment = 3;
	// @ExposeAs("Comment alias")
	public Commented = 4;
}
`;
const exposed = [
	{ Name: "Plain" },
	{ Name: "Renamed", ExposedName: "Saved Name" },
];

it("shows compiler-exposed fields and comment annotations, not local lookalikes", () => {
	expect(FieldsFromTypeScript(source, [], exposed).Fields).toEqual([
		{
			Name: "Plain", Declared: "Plain", Editable: true,
			SourceDefault: 1,
		},
		{
			Name: "Saved Name", Declared: "Renamed", Editable: true,
			ExposeAlias: "Saved Name", SourceDefault: "source",
		},
		{
			Name: "Comment", Declared: "Comment", Editable: true,
			SourceDefault: 3,
		},
		{
			Name: "Comment alias", Declared: "Commented", Editable: true,
			ExposeAlias: "Comment alias", SourceDefault: 4,
		},
	]);
	expect(FieldsFromTypeScript(
		"class CProbe {\n@Expose\npublic Legacy = 1;\n}",
	).Fields).toEqual([
		{
			Name: "Legacy", Declared: "Legacy", Editable: true,
			SourceDefault: 1,
		},
	]);
	expect(FieldsFromTypeScript(
		"class CProbe {\n@Expose\npublic Legacy = 1;\n// @Expose\npublic Note = 2;\n}",
		[],
		[],
	).Fields).toEqual([
		{
			Name: "Note", Declared: "Note", Editable: true,
			SourceDefault: 2,
		},
	]);
});

it("projects canonical exposed fields into inspector rows", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "expose", name: "Expose", description: "",
		entities: [{
			localEntityId: "probe", name: "Probe",
			components: [{ type: "CProbe", props: {} }],
		}],
	}));

	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);

	session.SetTypes(ProjectScriptTypeBodies([{
		Name: "CProbe", File: "Probe.ts", Export: "CProbe",
		Module: "Game", Text: source, ExposedFields: exposed,
	}]));
	const names = session.Rows().map(row => row.Declared);

	expect(names).toContain("CProbe.Plain");
	expect(names).toContain("CProbe.Renamed");
	expect(names).toContain("CProbe.Comment");
	expect(names).not.toContain("CProbe.Hidden");
	expect(names).not.toContain("CProbe.HiddenLine");
	expect(session.Rows().find(row => row.Declared === "CProbe.Renamed"))
		.toMatchObject({ Name: "Saved Name" });
});
