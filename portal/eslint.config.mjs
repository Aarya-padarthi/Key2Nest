import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts", ".data/**"] },
  ...next,
  ...ts,
  // Tests read loosely typed JSON responses.
  { files: ["tests/**"], rules: { "@typescript-eslint/no-explicit-any": "off" } },
];
export default config;
