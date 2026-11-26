import cse from "../../../CSEngine/Tools/CSELint/Source/Index.js";
import tseslint from "typescript-eslint";

export default tseslint.config(
	{ ignores: ["node_modules/**", "coverage/**", ".e2e/**", "test-results/**", "playwright-report/**"] },
	...tseslint.configs.recommended,
	{
		files: ["**/*.{ts,tsx,js,jsx}"],
		rules: {
			"@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
		},
	},
	{
		files: ["Source/**/*.{ts,js}"],
		plugins: { "@cse": cse },
		rules: { "@cse/private-method-name": "error" },
	},
);
