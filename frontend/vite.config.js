import { existsSync, readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const PRODUCTION_API = 'arcella-api-pablojha.onrender.com';

/**
 * `vite preview` sends the same security headers as Vercel (from vercel.json), pointed at the local API, so a
 * Content-Security-Policy problem shows up locally before it reaches production.
 */
function previewHeaders() {
  const { headers } = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
  // A relative address ("/", the site's own /api as in production) previews against the local API.
  const api = new URL(process.env.VITE_API_URL || '/', 'http://localhost:5000');
  const local = (value) =>
    value
      .replaceAll(`https://${PRODUCTION_API}`, api.origin)
      .replaceAll(`wss://${PRODUCTION_API}`, `${api.protocol === 'https:' ? 'wss' : 'ws'}://${api.host}`)
      // The website gets photos and files from its own address (/uploads is rewritten to the API); a build pointed
      // at a separate API address loads them from there.
      .replace(/\b(img-src|media-src|frame-src) ([^;]*)/g, `$1 $2 ${api.origin}`)
      .replace('; upgrade-insecure-requests', '');
  return Object.fromEntries(headers.find((rule) => rule.source === '/(.*)').headers.map(({ key, value }) => [key, local(value)]));
}

/** Libraries in their own chunks, so an app release doesn't make returning visitors download them again. */
function vendorChunk(id) {
  if (!id.includes('node_modules')) return undefined;
  if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/.test(id)) return 'react';
  if (/[\\/]node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/.test(id)) return 'motion';
  if (/[\\/]node_modules[\\/](socket\.io-client|socket\.io-parser|engine\.io-client|engine\.io-parser)[\\/]/.test(id)) return 'realtime';
  return undefined;
}

/**
 * `vite build --mode app` builds the Android and iOS apps (npm run build:app). They run at https://localhost, where the
 * website's /api rewrite doesn't exist, so they call the API by its own HTTPS address. A value set in the environment
 * still wins (e.g. a staging API).
 */
const APP_DEFAULTS = {
  VITE_API_URL: `https://${PRODUCTION_API}`,
  // Notifications in the Android app need Firebase in the app itself (android/app/google-services.json); without it,
  // asking Firebase for a token would crash the app, so the pages only ask when the build has it.
  VITE_APP_PUSH: existsSync(new URL('./android/app/google-services.json', import.meta.url)) ? 'on' : 'off',
};

export default defineConfig(({ mode }) => {
  if (mode === 'app') for (const [name, value] of Object.entries(APP_DEFAULTS)) process.env[name] ??= value;
  return {
    plugins: [react(), tailwindcss()],
    server: { port: 5173 },
    preview: { headers: previewHeaders() },
    build: { rollupOptions: { output: { manualChunks: vendorChunk } } },
  };
});
