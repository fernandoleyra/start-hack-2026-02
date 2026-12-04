import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the built dist/ works from any static host or sub-path (GitHub Pages, a USB stick).
export default defineConfig({ base: './', plugins: [react()] });
