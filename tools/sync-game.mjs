#!/usr/bin/env node
// Builds the openmotion_game_write_files payload for this game repository.
// Usage: node tools/sync-game.mjs
// Then:  mcp__openmotion_game_write_files @<dir>/<slug>.json
// <dir> is $ARCADE_SYNC_DIR, else $TMPDIR/arcade-sync, else /tmp/arcade-sync.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { slug, id } = JSON.parse(readFileSync(join(root, 'opengame.json'), 'utf8'));

// Mirrors textExtensions in opengame/game-projects.ts; anything else must go through the asset library.
const text = /\.(html|htm|css|js|mjs|cjs|json|map|txt|md|svg|csv|yaml|yml|glsl|vert|frag)$/i;
// Repository tooling, binary sources, the Android wrapper, the site-only download page, the
// repository README and its screenshots (docs) stay out of the workspace game.
const reserved = new Set(['game.json', 'trailer', 'assets-src', 'tools', 'opengame.json', 'android', 'app', 'README.md', 'docs']);
const files = [];
const skipped = [];
// The share-preview tags in index.html name the public site by absolute URL; the workspace validator refuses
// any external host, and the tags only matter to link previews of the public site, so its copy drops them.
const workspaceCopy = (path, content) => path === 'index.html'
  ? content.replace(/^[ \t]*<meta [^>]*content="https:\/\/[^"]*"[^>]*>\r?\n/gm, '')
  : content;

const walk = current => {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const full = join(current, entry.name);
    const path = relative(root, full).split('\\').join('/');
    if (entry.name.startsWith('.') || reserved.has(path)) continue;
    if (entry.isDirectory()) walk(full);
    else if (text.test(entry.name)) files.push({ path, content: workspaceCopy(path, readFileSync(full, 'utf8')) });
    else skipped.push(path);
  }
};
walk(root);

const bytes = files.reduce((total, file) => total + Buffer.byteLength(file.content), 0);
if (!files.length || files.length > 100 || bytes > 8 * 1024 * 1024) {
  console.error(`Payload out of bounds: ${files.length} files, ${bytes} bytes (limit 1-100 files, 8 MiB).`);
  process.exit(1);
}

const dir = process.env.ARCADE_SYNC_DIR || join(process.env.TMPDIR || '/tmp', 'arcade-sync');
const out = join(dir, `${slug}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ id, files }));
console.log(`${slug} -> ${id}: ${files.length} files, ${bytes} bytes -> ${out}`);
if (skipped.length) console.log(`Not synced (binary; import to the asset library): ${skipped.join(', ')}`);
