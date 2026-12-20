import { build } from 'esbuild';

// GitHub runs actions from the repository without installing dependencies, so the action is
// bundled into one file. TypeScript is bundled too because the AST rules parse code at runtime.
await build({
  entryPoints: ['src/action.ts'],
  outfile: 'dist/action.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minify: true,
  sourcemap: false,
  legalComments: 'external',
  // The bundled TypeScript compiler is CommonJS and expects require, __filename and __dirname.
  banner: {
    js: [
      "import { createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "import { dirname as __pathDirname } from 'node:path';",
      'const require = createRequire(import.meta.url);',
      'const __filename = __fileURLToPath(import.meta.url);',
      'const __dirname = __pathDirname(__filename);',
    ].join('\n'),
  },
});
