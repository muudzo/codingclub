import { cp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { resolveAstroSharp } from '../../tools/shared/runtime.mjs';

export const repositoryRoot = resolve(import.meta.dirname, '../..');
export const CONTENT_SECTIONS = ['apps', 'music', 'photography', 'blog', 'experiments'];

export const sharp = resolveAstroSharp();

export async function createPngBuffer({ width = 1800, height = 1200, background = '#353535' } = {}) {
  return sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
}

export async function copyIsolatedSiteSource(destination, { includeLockfile = false, symlinkNodeModules = true, isolateAstroCache = true } = {}) {
  const files = ['src', 'public', 'astro.config.mjs', 'tsconfig.json', 'package.json'];
  if (includeLockfile) files.push('package-lock.json');
  for (const name of files) {
    await cp(join(repositoryRoot, name), join(destination, name), { recursive: true });
  }
  if (isolateAstroCache) {
    const config = join(destination, 'astro.config.mjs');
    await writeFile(
      config,
      (await readFile(config, 'utf8')).replace(
        'cacheDir: process.env.WRITER_ASTRO_CACHE_DIR || undefined,',
        "cacheDir: './.test-astro-cache/',",
      ),
    );
  }
  for (const section of CONTENT_SECTIONS) {
    await rm(join(destination, 'src/content', section), { recursive: true, force: true });
    await mkdir(join(destination, 'src/content', section), { recursive: true });
  }
  if (symlinkNodeModules) {
    await symlink(join(repositoryRoot, 'node_modules'), join(destination, 'node_modules'), 'dir');
  }
}

export async function closeHttpServer(server) {
  server.closeAllConnections?.();
  await new Promise(resolveClose => server.close(resolveClose));
}
