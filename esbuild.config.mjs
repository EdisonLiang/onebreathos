import esbuild from 'esbuild'
import process from 'process'

const prod = process.argv[2] === 'production'

const ctx = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: [
    'obsidian',
    'electron',
    'child_process',
    'fs',
    'path',
    'os',
    'process',
    'http',
    'https',
    'net',
    'stream',
    'events',
    'util',
    'buffer',
  ],
  format: 'cjs',
  target: 'es2020',
  logLevel: 'info',
  sourcemap: prod ? false : 'inline',
  treeShaking: true,
  outfile: 'dist/main.js',
  loader: {
    '.css': 'text',
  },
})

if (prod) {
  await ctx.rebuild()
  await ctx.dispose()
} else {
  await ctx.watch()
}
