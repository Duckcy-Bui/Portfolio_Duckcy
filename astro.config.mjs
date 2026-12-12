import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

const roomTestHooks = process.env.ROOM_TEST_HOOKS_BUILD === '1';

export default defineConfig({
  site: 'https://duckcy.me',
  output: 'static',
  outDir: roomTestHooks ? './dist-e2e' : './dist',
  trailingSlash: 'always',
  build: { format: 'directory' },
  vite: {
    define: { 'import.meta.env.ROOM_TEST_HOOKS': JSON.stringify(roomTestHooks) },
    build: { assetsInlineLimit: (path) => path.endsWith('.glb') ? false : undefined },
  },
  integrations: [sitemap({ filter: (page) => !page.endsWith('/404/') })],
});
