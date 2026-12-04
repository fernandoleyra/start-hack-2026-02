import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Single self-contained dist/index.html: opens from disk, no server needed on demo day.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
});
