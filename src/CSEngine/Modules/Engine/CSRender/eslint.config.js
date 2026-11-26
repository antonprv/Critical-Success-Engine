// The engine's lint rules (the same config as Core); three.js's code as it is
// (Vendor/three) keeps its own style.
import core from "../../../Core/eslint.config.js";

export default [
	{ ignores: [ "Vendor/**", "Demo/dist/**" ] },
	...core,
	{
		files: [ "Source/**/*.{ts,js}" ],
		rules: { "@cse/private-method-name": "error" },
	},
];
