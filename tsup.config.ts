import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
    },
    format: ['cjs', 'esm'],
    dts: true,
    clean: true,
    sourcemap: true,
    minify: false,
    external: ['react', 'react-dom'],
  },
  {
    entry: {
      index: 'src/react/index.ts',
    },
    format: ['cjs', 'esm'],
    dts: true,
    sourcemap: true,
    external: ['react', 'react-dom'],
    outDir: 'dist/react',
  },
  {
    entry: {
      index: 'src/gateway/index.ts',
    },
    format: ['cjs', 'esm'],
    dts: true,
    sourcemap: true,
    outDir: 'dist/gateway',
  },
  {
    entry: {
      index: 'src/gateway/server-entry.ts',
    },
    format: ['cjs', 'esm'],
    dts: true,
    sourcemap: true,
    outDir: 'dist/gateway-server',
  },
  {
    entry: {
      cli: 'src/cli.ts',
    },
    format: ['cjs'],
    dts: false,
    sourcemap: true,
  },
]);
