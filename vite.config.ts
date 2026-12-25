import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Copies PDF.js CMaps, standard fonts, and WASM decoders into dist/pdfjs/
      // and serves them at /pdfjs/ in dev so custom-encoded and CID PDFs decode cleanly.
      {
        name: 'pdfjs-static-assets',
        configureServer(server) {
          const baseDir = path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist');
          const allowedSubdirs = new Set(['cmaps', 'standard_fonts', 'wasm']);
          const mimeByExt: Record<string, string> = {
            '.bcmap': 'application/octet-stream',
            '.pfb': 'application/octet-stream',
            '.ttf': 'font/ttf',
            '.otf': 'font/otf',
            '.wasm': 'application/wasm',
            '.js': 'application/javascript; charset=utf-8',
            '.mjs': 'application/javascript; charset=utf-8',
          };

          server.middlewares.use('/pdfjs', (req, res) => {
            const rawPath = (req.url || '').split('?')[0];
            let decodedPath: string;
            try {
              decodedPath = decodeURIComponent(rawPath);
            } catch {
              res.statusCode = 400;
              res.end('Bad request');
              return;
            }
            const cleanRel = decodedPath.replace(/^\/+/, '');
            const [subdir] = cleanRel.split('/');
            if (!subdir || !allowedSubdirs.has(subdir)) {
              res.statusCode = 403;
              res.end('Forbidden');
              return;
            }
            const resolved = path.resolve(baseDir, cleanRel);
            const allowedRoot = path.resolve(baseDir, subdir) + path.sep;
            if (!resolved.startsWith(allowedRoot)) {
              res.statusCode = 403;
              res.end('Forbidden');
              return;
            }
            if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
              res.statusCode = 404;
              res.end('Not found');
              return;
            }
            const ext = path.extname(resolved).toLowerCase();
            res.setHeader('Content-Type', mimeByExt[ext] || 'application/octet-stream');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            fs.createReadStream(resolved).pipe(res);
          });
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const baseDir = path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist');
          const outRoot = path.resolve(import.meta.dirname, 'dist/pdfjs');
          for (const subdir of ['cmaps', 'standard_fonts', 'wasm']) {
            const src = path.join(baseDir, subdir);
            const dest = path.join(outRoot, subdir);
            if (fs.existsSync(src)) {
              fs.cpSync(src, dest, {recursive: true, force: true});
            }
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1800,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
