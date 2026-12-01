import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';

export const ignores = [
    '**/node_modules/**', '**/*.min.js',
    'app/renderer/story-map/generated/**', 'app/renderer/documentation/**'
];
export const files = ['app/**/*.{js,cjs,mjs,svelte}', 'build/**/*.{js,cjs,mjs}', 'templates/**/*.{js,cjs,mjs}'];

export default [
    { ignores },
    {
        files: ['**/*.{js,cjs,mjs,svelte}'],
        languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: globals.node },
        rules: { ...js.configs.recommended.rules, complexity: ['error', 20] }
    },
    ...svelte.configs.recommended,
    {
        files: ['app/renderer/**/*.js', 'app/renderer/**/*.svelte', 'app/resources/Documentation/*.js', 'templates/**/*.{js,cjs,mjs}'],
        languageOptions: { globals: { ...globals.browser, $: 'readonly', jQuery: 'readonly' } }
    },
    {
        files: ['**/*.mjs', 'app/renderer/story-map/main.js', '**/*.svelte'],
        languageOptions: { sourceType: 'module' }
    },
    { files: ['app/test/**/*.{js,cjs,mjs}'], languageOptions: { globals: globals.mocha } },
    { files: ['app/test/e2e/**/*.cjs'], languageOptions: { globals: globals.browser } },
    { files: ['templates/classic/main.js'], languageOptions: { globals: { inkjs: 'readonly', storyContent: 'readonly' } } },
    { files: ['templates/dimm-city/player.js'], languageOptions: { globals: { storyContent: 'readonly' } } }
];
