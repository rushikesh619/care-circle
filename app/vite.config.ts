import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const pdfViewer = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url));
// What the PDF preview fetches by file name while it draws a page (see src/pdf-engine.ts):
// fonts for files that do not carry their own, character maps for East Asian text, and the
// plain-JavaScript decoders for JBIG2 and JPEG 2000 scans. The WebAssembly decoders are left
// out: the page's security policy does not allow WebAssembly.
const pdfViewerFolders: [folder: string, wanted: (name: string) => boolean, atLeast: number][] = [
  ['standard_fonts', () => true, 10],
  ['cmaps', () => true, 100],
  ['wasm', (name) => name.endsWith('_nowasm_fallback.js'), 2],
];

/**
 * Copies those files into the build under the viewer's version, with their names unchanged,
 * because the viewer asks for them by name. The dev server needs no copy: it serves them from
 * node_modules. A missing folder or file fails the build instead of the preview.
 */
function pdfViewerFiles(): Plugin {
  return {
    name: 'ovi-pdf-viewer-files',
    apply: 'build',
    generateBundle() {
      const manifest = JSON.parse(readFileSync(pdfViewer + 'package.json', 'utf8')) as {
        version?: unknown;
      };
      const version = manifest.version;
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))
        throw new Error('pdfjs-dist: unexpected version in its package.json');
      for (const [folder, wanted, atLeast] of pdfViewerFolders) {
        const names = readdirSync(pdfViewer + folder).filter(wanted);
        if (names.length < atLeast)
          throw new Error('pdfjs-dist: expected at least ' + atLeast + ' files in ' + folder);
        for (const name of names)
          this.emitFile({
            type: 'asset',
            fileName: 'assets/pdfjs-' + version + '/' + folder + '/' + name,
            source: readFileSync(pdfViewer + folder + '/' + name),
          });
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  envDir: mode === 'qa' ? 'qa/no-env' : undefined,
  plugins: [pdfViewerFiles()],
  // The PDF viewer is one chunk of about 560 kB that is fetched only for a PDF preview.
  build: { chunkSizeWarningLimit: 700 },
  // Prepared when the dev server starts, so the first PDF preview does not reload the page.
  optimizeDeps: { include: ['pdfjs-dist/legacy/build/pdf.mjs'] },
  server: {
    host: '127.0.0.1',
    proxy:
      mode === 'qa'
        ? undefined
        : {
            '/api': 'http://127.0.0.1:8080',
            '/health': 'http://127.0.0.1:8080',
            // The place picker's map is a page the server sends with its own security headers.
            '/place-frame': 'http://127.0.0.1:8080',
          },
  },
}));
