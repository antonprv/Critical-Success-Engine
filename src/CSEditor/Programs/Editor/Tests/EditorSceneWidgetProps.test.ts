// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { BuildSceneWidgetProps } from "../Source/EditorSceneWidgetProps";

it("preserves registry icon and subsystem metadata in the Inspector catalog payload", () => {
	const session = {
		Names: () => [],
		Hierarchy: () => [],
		Selected: "box",
		Marks: () => [],
		Rows: () => [],
		AvailableCatalog: () => [{
			Name: "CMeshRenderer", Language: "ts" as const, DisplayName: "Mesh Renderer",
			Icon: "view_in_ar", Subsystem: "render" as const,
		}],
	};
	const props = BuildSceneWidgetProps(session as never, [{
		Name: "CMeshRenderer", Language: "ts", Text: "", Category: "Engine",
	}]);
	const catalog = JSON.parse(props.inspector.catalog) as Record<string, unknown>[];
	expect(catalog).toEqual([expect.objectContaining({
		Name: "CMeshRenderer", DisplayName: "Mesh Renderer", Icon: "view_in_ar", Subsystem: "render",
	})]);
});
