import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  root: 'renderer',
  base: './',
  plugins: [
    react(),
    {
      name: 'monaco-word-highlight-cancellation',
      // Monaco 0.55.1 leaves its highlight Delayer promises unhandled when
      // switching models. Catch at the source; do not suppress renderer errors.
      // Remove when https://github.com/microsoft/monaco-editor/issues/5294 is fixed.
      transform(source, id) {
        if (
          !id.endsWith(
            '/monaco-editor/esm/vs/editor/contrib/wordHighlighter/browser/wordHighlighter.js',
          )
        )
          return;
        const patched = source.replace(
          /(this\.runDelayer\.trigger\([^\n]+\))(?=;)/g,
          '$1.catch(onUnexpectedError)',
        );
        if (patched === source)
          this.error(
            'The Monaco highlight workaround no longer matches. Review it before upgrading Monaco.',
          );
        return { code: patched, map: null };
      },
    },
  ],
  build: { outDir: '../dist', emptyOutDir: true, minify: 'esbuild', sourcemap: false },
  worker: { format: 'es' },
});
