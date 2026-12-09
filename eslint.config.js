import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:*',
                'assert',
                'async_hooks',
                'buffer',
                'child_process',
                'crypto',
                'dns',
                'events',
                'fs',
                'http',
                'http2',
                'https',
                'module',
                'net',
                'os',
                'path',
                'perf_hooks',
                'process',
                'stream',
                'timers',
                'tls',
                'url',
                'util',
                'v8',
                'vm',
                'worker_threads',
                'zlib',
                'ws',
                'fastify',
                '@fastify/*',
                'better-sqlite3',
                'preact',
                'preact/*',
                '../server',
                '../server/*',
                '../client',
                '../client/*',
              ],
              message:
                'src/shared must remain pure TypeScript with zero Node, DOM/UI framework, or server/client imports.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'self',
        'globalThis',
        'fetch',
        'WebSocket',
        'HTMLCanvasElement',
        'localStorage',
        'sessionStorage',
        'navigator',
        'process',
        'Buffer',
      ],
    },
  },
);
