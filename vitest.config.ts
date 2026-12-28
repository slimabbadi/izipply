import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // jsdom's own address is localhost, where the extension records nothing.
  test: { environment: 'jsdom', maxWorkers: 4, environmentOptions: { jsdom: { url: 'https://jobs.example.com/' } }, include: ['tests/**/*.test.{ts,mjs}'] },
});
