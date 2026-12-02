// Two pages: the game (index.html) and the 3D gallery of every object (gallery.html).
import { defineConfig } from 'vite';

export default defineConfig({
  build: { rollupOptions: { input: { main: 'index.html', gallery: 'gallery.html' } }, chunkSizeWarningLimit: 1500 },
});
