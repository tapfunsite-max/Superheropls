import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// A single inlined index.html is handy for handing the game around as one file,
// but it makes every visit re-download ~3.4 MB. Deploys (Vercel) get the normal
// split build so textures, fonts and JS stay independently cacheable.
const single = process.env.SINGLE_FILE === "1";
// GitHub project pages are served from /<repo>/, Vercel and local dev from /
const base = process.env.BASE_PATH || "/";

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), ...(single ? [viteSingleFile()] : [])],
  // bind on every interface and accept proxied preview hosts during development
  server: {
    host: true,
    allowedHosts: true,
  },
  preview: {
    host: true,
    allowedHosts: true,
  },
  build: {
    // long-lived hashes so the immutable assets can be cached hard
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 2000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
