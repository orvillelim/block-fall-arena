import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      // As in `npm run dev`.
      miniflare: { bindings: { ALLOWED_ORIGINS: 'http://localhost:5173' } },
    }),
  ],
});
