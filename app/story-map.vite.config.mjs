import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';

export default defineConfig({
    plugins: [svelte()],
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
        outDir: resolve(import.meta.dirname, 'renderer/story-map/generated'),
        emptyOutDir: true,
        lib: {
            entry: resolve(import.meta.dirname, 'renderer/story-map/main.js'),
            formats: ['cjs'], fileName: () => 'story-map.cjs', cssFileName: 'story-map'
        }
    }
});
