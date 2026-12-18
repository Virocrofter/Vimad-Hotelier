#!/usr/bin/env node
/* ds-hygiene.mjs — Amendment 2 §3.1 hygiene ratchet.
 * Counts per file: raw hex, style={{, order: in style, framer-motion imports,
 * .jsx files, money.toFixed(. Fails when any count exceeds the committed
 * baseline (docs/design-system/hygiene-baseline.json). --update rewrites it. */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
const ROOT = new URL('..', import.meta.url).pathname;
const SCAN = join(ROOT, 'apps/web');
const BASELINE = join(ROOT, 'docs/design-system/hygiene-baseline.json');
const REPORT = join(ROOT, '.vimad-evidence/production-finish/hygiene.json');
const UPDATE = process.argv.includes('--update');
const ALLOW = [ /dist\//,/node_modules/, /styles\/generated\//, /public\/vimad-booking\.js$/, /design-tokens\//, /app\/admin\/settings\/data\.js$/, /\.css$/, /\.test\./, /\.spec\./, /__tests__\//];
const MONEY_TO_FIXED = /\b\w*(amount|price|cost|total|balance|subtotal|tax|rate|minor|discount|refund|payment|charge|folio)\w*\.toFixed\(/gi;
const HEX = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g;
function* walk(d){ for (const e of readdirSync(d)){ const p=join(d,e); const s=statSync(p); if (s.isDirectory()) yield* walk(p); else yield p; } }
const perFile={}, totals={};
for (const f of walk(SCAN)){
  if (!/\.(jsx?|tsx?|css)$/.test(f)) continue;
  const rel=relative(ROOT,f);
  if (ALLOW.some(r=>r.test(rel))) continue;
  const src=readFileSync(f,'utf8');
  const c={ hex:(src.match(HEX)||[]).length, inlineStyle:(src.match(/style=\{\{/g)||[]).length, orderStyle:(src.match(/style=\{\{[^}]*\border\s*:/g)||[]).length, framerMotion:(src.match(/from ['"]framer-motion['"]/g)||[]).length, jsx:/\.jsx$/.test(f)?1:0, moneyToFixed:(src.match(MONEY_TO_FIXED)||[]).length };
  perFile[rel]=c;
  for (const [k,v] of Object.entries(c)) totals[k]=(totals[k]||0)+v;
}
mkdirSync(join(ROOT,'.vimad-evidence/production-finish'),{recursive:true});
writeFileSync(REPORT, JSON.stringify({ totals, perFile, at:new Date().toISOString() },null,2));
console.log('totals:', JSON.stringify(totals));
if (UPDATE){ mkdirSync(join(ROOT,'docs/design-system'),{recursive:true}); writeFileSync(BASELINE, JSON.stringify({ totals, perFile, updatedAt:new Date().toISOString() },null,2)); console.log('baseline written:', BASELINE); process.exit(0); }
if (!existsSync(BASELINE)){ console.error('NO BASELINE — run: npm run hygiene:baseline --workspace=apps/web'); process.exit(1); }
const base=JSON.parse(readFileSync(BASELINE,'utf8'));
const regressed=Object.entries(perFile).filter(([f,c])=>Object.entries(c).some(([k,v])=>v>(base.perFile?.[f]?.[k]??0))).map(([f])=>f);
if (regressed.length){ console.error('HYGIENE REGRESSION in:', regressed.join(', ')); console.error('report:', REPORT); process.exit(1); }
console.log('hygiene: within baseline');
