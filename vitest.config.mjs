import { defineConfig } from 'vitest/config';

// n8n-workflow ships source maps without their sources, which would fill the output with warnings
export default defineConfig({ logLevel: 'error' });
