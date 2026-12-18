import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTypescript,
  {
    ignores: [
      ".next/**",
      ".data/**",
      "node_modules/**",
      "drizzle/**",
      "next-env.d.ts",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    rules: {
      // Money, stock and payment code must not hide mistakes behind `any`.
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message:
            "Raw HTML is not allowed. Render text, or use the JSON-LD helper, which escapes it.",
        },
      ],
    },
  },
  {
    // The one place raw HTML is written: JSON-LD for search engines, escaped so text can't break out.
    files: ["src/components/seo/JsonLd.tsx"],
    rules: { "no-restricted-syntax": "off" },
  },
];

export default config;
