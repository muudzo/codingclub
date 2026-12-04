import { mkdir, readFile, writeFile, readdir, chmod, rm, symlink, rename, stat, cp } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { createPublisher, normalisePost, postDigest, runBuild, PublishError } from '../composer/publish.mjs';
import { withPublishingLock } from './lock.mjs';
import { runGit } from './git.mjs';
import { slugify } from '../shared/runtime.mjs';
export { runGit } from './git.mjs';

function assertAbsolutePaths(paths) {
  for (const path of paths) {
    if (!isAbsolute(path)) throw new Error('Writer filesystem paths must be absolute.');
  }
}

async function makeReadable(directory) {
  await chmod(directory, 0o755);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new PublishError('The build contains an unsupported file link.', 500);
    if (entry.isDirectory()) await makeReadable(path);
    else await chmod(path, 0o644);
  }
}

export async function recoverPublicOutput(publicRoot) {
  try { await stat(publicRoot); return; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const parent = join(publicRoot, '..');
  let entries;
  try { entries = await readdir(parent, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const backups = await Promise.all(entries.filter(entry => entry.isDirectory() && /^previous-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(entry.name)).map(async entry => {
    const path = join(parent, entry.name);
    return { path, modified: (await stat(path)).mtimeMs };
  }));
  backups.sort((a, b) => b.modified - a.modified);
  if (backups.length) await rename(backups[0].path, publicRoot);
}

async function withPreparedWorktree({ repository, stateRoot, dependenciesRoot, worktreeId, lockfileErrorMessage, gitEnv, cleanPaths = [] }, work) {
  await runGit(repository, ['fetch', 'origin', 'main'], gitEnv);
  const tree = join(stateRoot, 'worktrees', worktreeId);
  await mkdir(join(stateRoot, 'worktrees'), { recursive: true, mode: 0o700 });
  // These locations belong solely to this request and are protected by the OS lock.
  await runGit(repository, ['worktree', 'remove', '--force', tree], gitEnv).catch(() => {});
  await rm(tree, { recursive: true, force: true });
  for (const target of cleanPaths) await rm(target, { recursive: true, force: true });
  await runGit(repository, ['worktree', 'add', '--detach', tree, 'origin/main'], gitEnv);
  try {
    const expected = await readFile(join(dependenciesRoot, 'package-lock.json'));
    if (!expected.equals(await readFile(join(tree, 'package-lock.json')))) {
      throw new PublishError(lockfileErrorMessage, 409);
    }
    await symlink(join(dependenciesRoot, 'node_modules'), join(tree, 'node_modules'), 'dir');
    return await work(tree);
  } finally {
    await runGit(repository, ['worktree', 'remove', '--force', tree], gitEnv).catch(() => {});
  }
}

async function buildAndStageWorktree({ tree, stagingOutput, stateRoot, siteUrl, build }) {
  // Astro renames prerender assets into its output. Keep both inside
  // the worktree: systemd can mount private state and public output
  // separately, making those renames fail with EXDEV otherwise.
  const built = join(tree, '.writer-output');
  await build(tree, built, {
    logFile: join(stateRoot, 'last-build.log'),
    remote: true,
    env: { SITE_URL: siteUrl, BASE_PATH: '/', WRITER_ASTRO_CACHE_DIR: join(tree, '.writer-cache') },
  });
  // Copy only a completed build across mounts. Activation still uses
  // the existing atomic rename beside the public site, after Git save.
  await cp(built, stagingOutput, { recursive: true, errorOnExist: true, force: false });
}

async function commitPushAndPrepareOutput({ tree, paths, commitMessage, output, assertHeld, gitEnv }) {
  assertHeld();
  await runGit(tree, ['add', '--', ...paths], gitEnv);
  const changed = await runGit(tree, ['diff', '--cached', '--name-only'], gitEnv);
  if (changed) {
    await runGit(tree, ['commit', '-m', commitMessage], gitEnv);
    assertHeld();
    await runGit(tree, ['push', 'origin', 'HEAD:refs/heads/main'], gitEnv);
  }
  await makeReadable(output);
  assertHeld();
}

export function createGitPublisher({ repository, stateRoot, publicRoot, dependenciesRoot, siteUrl, gitEnv = {}, build = runBuild, now = () => new Date() }) {
  assertAbsolutePaths([repository, stateRoot, publicRoot, dependenciesRoot]);
  let busy = false;
  return async input => {
    if (busy) throw new PublishError('A post is being published. Please wait for it to finish.', 409);
    const post = normalisePost(input);
    const digest = postDigest(post);
    busy = true;
    try {
      return await withPublishingLock(join(stateRoot, 'publish.lock'), async assertHeld => {
        await recoverPublicOutput(publicRoot);
        const receiptFile = join(stateRoot, 'receipts', `${post.id}.json`);
        try {
          const receipt = JSON.parse(await readFile(receiptFile, 'utf8'));
          if (receipt.digest !== digest) throw new PublishError('This request already published different content.', 409);
          return receipt.result;
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await mkdir(join(stateRoot, 'requests'), { recursive: true, mode: 0o700 });
        const requestFile = join(stateRoot, 'requests', `${post.id}.json`);
        let request;
        try { request = JSON.parse(await readFile(requestFile, 'utf8')); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          request = { digest, date: now().toISOString() };
          await writeFile(requestFile, JSON.stringify(request), { flag: 'wx', mode: 0o600 });
        }
        if (request.digest !== digest) throw new PublishError('This draft changed after a publishing attempt. Start a new attempt.', 409);

        return await withPreparedWorktree({
          repository,
          stateRoot,
          dependenciesRoot,
          worktreeId: post.id,
          lockfileErrorMessage: 'Deploy the latest site dependencies before publishing this draft.',
          gitEnv,
          cleanPaths: [
            join(stateRoot, `staging-${post.id}`),
            join(publicRoot, '..', `build-${post.id}`),
          ],
        }, async tree => {
          const publish = createPublisher({
            root: tree,
            stateRoot,
            publicRoot,
            resume: true,
            now: () => new Date(request.date),
            build: async (root, output) => buildAndStageWorktree({ tree: root, stagingOutput: output, stateRoot, siteUrl, build }),
            beforeActivate: async ({ root, output, post: file, assets }) => {
              const paths = [relative(root, file), ...(assets ? [relative(root, assets)] : [])];
              await commitPushAndPrepareOutput({
                tree: root,
                paths,
                commitMessage: `Publish blog post: ${post.title}`,
                output,
                assertHeld,
                gitEnv,
              });
            },
          });
          return await publish(post);
        });
      });
    } finally { busy = false; }
  };
}

export function createSketchPublisher({ repository, stateRoot, publicRoot, dependenciesRoot, siteUrl, gitEnv = {}, build = runBuild }) {
  assertAbsolutePaths([repository, stateRoot, publicRoot, dependenciesRoot]);
  let busy = false;
  return async sketch => {
    if (busy) throw new PublishError('A publish is already in progress. Please wait.', 409);
    busy = true;
    try {
      return await withPublishingLock(join(stateRoot, 'publish.lock'), async assertHeld => {
        await recoverPublicOutput(publicRoot);
        const staging = join(publicRoot, '..', `build-sketch-${sketch.id}`);
        const backup = join(publicRoot, '..', `previous-sketch-${sketch.id}`);
        try {
          return await withPreparedWorktree({
            repository,
            stateRoot,
            dependenciesRoot,
            worktreeId: `sketch-${sketch.id}`,
            lockfileErrorMessage: 'Deploy the latest site dependencies before approving sketches.',
            gitEnv,
            cleanPaths: [staging],
          }, async tree => {
            const datePrefix = String(sketch.createdAt).slice(0, 10);
            const slug = slugify(sketch.title, 'sketch', 60);
            const relFile = join('src/content/sketches', `${datePrefix}-${slug}-${sketch.id}.md`);
            await mkdir(join(tree, 'src/content/sketches'), { recursive: true });
            const frontmatter = [
              '---',
              `title: ${JSON.stringify(sketch.title)}`,
              `author: ${JSON.stringify(sketch.author || '')}`,
              `date: ${JSON.stringify(sketch.createdAt)}`,
              'published: true',
              `strokes: ${JSON.stringify(sketch.strokes)}`,
              '---',
              '',
            ].join('\n');
            await writeFile(join(tree, relFile), frontmatter, 'utf8');
            await buildAndStageWorktree({ tree, stagingOutput: staging, stateRoot, siteUrl, build });
            await commitPushAndPrepareOutput({
              tree,
              paths: [relFile],
              commitMessage: `Approve sketch: ${sketch.title}`,
              output: staging,
              assertHeld,
              gitEnv,
            });
            await rename(publicRoot, backup);
            try {
              await rename(staging, publicRoot);
              await rm(backup, { recursive: true, force: true });
            } catch (swapError) {
              await rename(backup, publicRoot).catch(() => {});
              throw swapError;
            }
            return { route: '/sketch/' };
          });
        } finally {
          await rm(staging, { recursive: true, force: true }).catch(() => {});
        }
      });
    } finally { busy = false; }
  };
}
