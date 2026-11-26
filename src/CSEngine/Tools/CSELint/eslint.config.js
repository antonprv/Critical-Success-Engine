// The tools follow the engine's lint rules (the same config as Core).
import base from "../../Core/eslint.config.js";

export default [
	...base,
	{
		files: ["Source/**/*.{ts,js}"],
		rules: { "@cse/private-method-name": "error" },
	},
];
