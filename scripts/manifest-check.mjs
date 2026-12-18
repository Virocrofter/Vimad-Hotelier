#!/usr/bin/env node
/* manifest-check.mjs — Amendment 2 §4.2 mechanical manifest check.
 * Usage: node scripts/manifest-check.mjs <manifest.md>
 * Fails if a capability token from the BASE version of a manifest `replaces:`
 * file appears neither in the manifest nor in the file's current version. */
import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
const [mp] = process.argv.slice(2);
if (!mp || !existsSync(mp)) { console.error('usage: node scripts/manifest-check.mjs <manifest.md>'); process.exit(2); }
const manifest = readFileSync(mp, 'utf8');
const ROOT = new URL('..', import.meta.url).pathname;
const base = execSync('git merge-base HEAD origin/main', { encoding: 'utf8' }).trim();
const m = manifest.match(/replaces:[^\n]*\n((?:\s*-\s*[^\n]+\n)+)/i) || manifest.match(/replaces:[^\n]*?(.+)/i);
const files = m ? (m[1] || m[2]).split('\n').map(l => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean) : [];
if (!files.length) { console.error('no replaces: list in manifest header'); process.exit(2); }
const RES = [/\bonClick=/g, /\bonSubmit=/g, /\bonKeyDown=/g, /\bonDrop=/g, /usePermission\(/g, /PermissionGuard/g, /useHotkeys\(/g, /addEventListener\(['"]keydown/g, /\buse[A-Z]\w*(Query|Mutation|Fetch)\(/g, /['"`]\/(?:api|v1)\/[a-z0-9\-_\/{}:$.'"]+['"`]/g, /\bnavigate\(/g];
const unaccounted = [];
for (const f of files) {
  let src; try { src = execSync(`git show ${base}:${f}`, { encoding: 'utf8', stdio: ['pipe','pipe','pipe'] }); } catch { console.log(`skip (absent at base): ${f}`); continue; }
  let cur = ''; try { cur = readFileSync(join(ROOT, f), 'utf8'); } catch {}
  for (const re of RES) for (const t of new Set(src.match(re) || [])) if (!manifest.includes(t) && !cur.includes(t)) unaccounted.push(`${f}: ${t.trim().slice(0,80)}`);
}
if (unaccounted.length) { console.error('UNACCOUNTED TOKENS:\n' + unaccounted.join('\n')); process.exit(1); }
console.log('manifest-check: all base tokens accounted');
