import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        css: true,
        include: ['src/**/__tests__/**/*.{spec,test}.ts'],
    },
});
