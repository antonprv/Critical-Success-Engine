// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Optional project defaults, read from Content/Graphics.json at build time. */
export const GraphicsPath = "Content/Graphics.json";
export interface GraphicsPreferences {
	FileVersion: 1;
	Antialias: "fxaa" | "off";
	Shadows: boolean;
	SdfOcclusion: boolean;
}
export const DefaultGraphics: Readonly<GraphicsPreferences> = {
	FileVersion: 1,
	Antialias: "fxaa",
	Shadows: true,
	SdfOcclusion: true,
};

export function ParseGraphicsPreferences( text: string ): GraphicsPreferences {
	const raw = JSON.parse( text ) as GraphicsPreferences;

	if ( !raw
		|| raw.FileVersion !== 1
		|| !["fxaa", "off"].includes( raw.Antialias )
		|| typeof raw.Shadows !== "boolean"
		|| typeof raw.SdfOcclusion !== "boolean" ) {
		throw new Error(
			"The graphics settings are damaged. Open Content/Graphics.json "
				+ "to repair them.",
		);
	}
	return raw;
}
