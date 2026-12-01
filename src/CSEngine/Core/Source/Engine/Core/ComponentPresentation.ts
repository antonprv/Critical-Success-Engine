// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * Semantic presentation groups for authorable map components. No UI runtime
 * dependency.
 */
export const ComponentSubsystems = [
	"transform",
	"render",
	"lighting",
	"physics",
	"animation",
	"audio",
	"ui",
	"gameplay",
	"custom",
] as const;

export type EComponentSubsystem = ( typeof ComponentSubsystems )[number];

export interface FComponentPresentation {
	/**
	 * Material Icons ligature name, rendered by the shared UI-kit icon
	 * component.
	 */
	Icon: string;
	Subsystem: EComponentSubsystem;
}

export const DefaultComponentPresentation: FComponentPresentation =
	Object.freeze( {
		Icon: "extension",
		Subsystem: "custom",
	} );

export function IsComponentPresentation(
	value: unknown,
): value is FComponentPresentation {
	if ( value === null || typeof value !== "object" ) {
		return false;
	}
	const presentation = value as Record<string, unknown>;

	return typeof presentation.Icon === "string"
		&& /^[a-z0-9_]+$/.test( presentation.Icon )
		&& typeof presentation.Subsystem === "string"
		&& ComponentSubsystems.includes(
			presentation.Subsystem as EComponentSubsystem,
		);
}
