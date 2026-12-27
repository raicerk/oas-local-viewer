import typescriptEslint from "typescript-eslint";

const typeScriptFiles = ["**/*.{ts,mts,cts}"];

export default [
    { ignores: ["dist/**", "out/**", ".vscode-test/**", "node_modules/**"] },
    ...typescriptEslint.configs.recommended.map(config => ({
        ...config,
        files: typeScriptFiles,
    })),
    {
        files: ["**/*.{js,mjs,cjs,ts,mts,cts}"],
        languageOptions: { ecmaVersion: 2022 },
        rules: {
            curly: "error",
            eqeqeq: "error",
            "no-throw-literal": "error",
            semi: "error",
        },
    },
    {
        files: typeScriptFiles,
        rules: {
            "@typescript-eslint/naming-convention": ["error", {
                selector: "import",
                format: ["camelCase", "PascalCase"],
            }],
        },
    },
];
