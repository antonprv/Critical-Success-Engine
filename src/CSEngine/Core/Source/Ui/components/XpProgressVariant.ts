// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * The two XP progress bars. The values are CSS modifier names
 * (`xp-progress--boot`).
 */
export const enum EXpProgressVariant {
	/** The start-up screen bar: blue blocks in a black capsule. */
	Boot = "boot",
	/** The file-copy bar: green blocks in a white well. */
	Luna = "luna",
}

/** @deprecated Use EXpProgressVariant. */
export { EXpProgressVariant as XpProgressVariant };
