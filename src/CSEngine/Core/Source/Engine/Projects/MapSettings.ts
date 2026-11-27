// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export const MapSettingsPath = "Content/Maps.json";

export interface FMapSettings {
	FileVersion: 1;
	LoadFirst: string;
}

export function ParseMapSettings( text: string ): FMapSettings {
	const value = JSON.parse( text ) as Partial<FMapSettings> | null;

	if ( value?.FileVersion !== 1 || typeof value.LoadFirst !== "string" ) {
		throw new Error(
			"Map settings require FileVersion 1 and a LoadFirst map ID.",
		);
	}
	return { FileVersion: 1, LoadFirst: value.LoadFirst };
}
