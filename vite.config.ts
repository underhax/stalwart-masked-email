import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    emptyOutDir: true,
    minify: false,
    modulePreload: {
      polyfill: false,
    },
    outDir: 'dist',
    rollupOptions: {
      input: {
        options: 'options.html',
        popup: 'popup.html',
      },
      output: {
        assetFileNames: 'assets/[name].[ext]',
        chunkFileNames: 'assets/[name].js',
        entryFileNames: 'assets/[name].js',
      },
    },
    sourcemap: false,
    target: 'es2023',
  },
  test: {
    coverage: {
      include: ['src/**/*.ts'],
      provider: 'v8',
      reporter: ['text'],
    },
    environment: 'happy-dom',
    globals: false,
  },
});
