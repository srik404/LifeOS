import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './': works on GitHub Pages under any repo name (the app uses hash routes).
export default defineConfig({
  base: './',
  plugins: [react()],
});
