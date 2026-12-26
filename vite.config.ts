import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  // Vite's root is web/; tests live across the whole repository.
  test: {
    root: '.',
    exclude: [...configDefaults.exclude, 'dist/**', '.harn/**'],
  },
});
