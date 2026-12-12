import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://duckcy.me',
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory' },
  vite: { build: { assetsInlineLimit: (path) => path.endsWith('.glb') ? false : undefined } },
  integrations: [sitemap({ filter: (page) => !page.endsWith('/404/') })],
});
