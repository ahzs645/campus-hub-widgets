import { defineConfig } from 'vitest/config';
export default defineConfig({
  // The SDK is installed as source without its tsconfig, so the JSX runtime has to be named here.
  esbuild: { jsx: 'automatic' },
  test: { environment: 'jsdom', include: ['packages/**/*.test.{ts,tsx}'] },
});
