// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import type { FProjectTypeBody } from "../ProjectServe";
import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import { DefaultComponentPresentation } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation";

export function BuildSceneWidgetProps(
	session: Pick<CSSceneEditorSession, "Names" | "Hierarchy" | "Selected" | "Marks" | "Rows" | "AvailableCatalog">,
	types: readonly FProjectTypeBody[],
) {
	const selected = session.Selected;
	return {
		graph: {
			names: JSON.stringify(session.Names()),
			hierarchy: JSON.stringify(session.Hierarchy()),
			selected,
		},
		preview: { marks: JSON.stringify(session.Marks()), selected },
		inspector: {
			rows: JSON.stringify(session.Rows()),
			catalog: JSON.stringify(session.AvailableCatalog().map((kind) => {
				const source = types.find((entry) => entry.Name === kind.Name && entry.Language === kind.Language);
				const displayName = kind.DisplayName ?? DefaultComponentDisplayName(kind.Name);
				return {
					Name: kind.Name, DisplayName: displayName, Category: source?.Category ?? "Components", Path: source?.Path,
					Icon: kind.Icon ?? source?.Icon ?? DefaultComponentPresentation.Icon,
					Subsystem: kind.Subsystem ?? source?.Subsystem ?? DefaultComponentPresentation.Subsystem,
				};
			})),
		},
	};
}
