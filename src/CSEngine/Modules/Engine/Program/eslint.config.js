import cse from "../../../Tools/CSELint/Source/Index.js";
import tseslint from "typescript-eslint";

export default tseslint.config(
    {
        ignores: ["node_modules/**", "coverage/**", "test-results/**", "playwright-report/**"],
    },
    ...tseslint.configs.recommended,
    {
        files: ["**/*.{ts,tsx,js,jsx}"],
        rules: {
            // Add project-specific rule overrides here.
            "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
        },
    },
    {
        files: ["Source/**/*.{ts,js}"],
        plugins: { "@cse": cse },
        rules: { "@cse/private-method-name": "error" },
    }
);
