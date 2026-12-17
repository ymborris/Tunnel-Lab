import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const stage = join(root,'.pages-stage');
const base = (process.env.NEXT_PUBLIC_TUNNELLAB_BASE_PATH || '').replace(/\/$/,'');
const api = process.env.NEXT_PUBLIC_TUNNELLAB_API_ORIGIN || '';
if (base && !/^\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(base)) throw new Error('Use a base path like /tunnellab-ai (or leave it blank for a custom Pages domain).');
if (api) {
  const origin = new URL(api);
  if (origin.protocol !== 'https:' || origin.origin !== api.replace(/\/$/,'')) throw new Error('TUNNELLAB_API_ORIGIN must be an HTTPS origin only, with no path.');
} else console.warn('No API URL set; the static build will explicitly show that network tools require a backend.');
if (!existsSync(join(root,'node_modules'))) throw new Error('Run npm ci before building.');
rmSync(stage,{recursive:true,force:true}); mkdirSync(stage);
try {
  const excluded = ['src/app/api','src/lib/server','src/backend'].map(x=>x.split('/').join(sep));
  cpSync(join(root,'src'),join(stage,'src'),{recursive:true,filter:path=>!excluded.includes(relative(root,path))});
  cpSync(join(root,'public'),join(stage,'public'),{recursive:true});
  for (const file of ['package.json','package-lock.json','next.config.ts','tsconfig.json','postcss.config.mjs']) cpSync(join(root,file),join(stage,file));
  symlinkSync(resolve(root,'node_modules'),join(stage,'node_modules'),'junction');
  const res = spawnSync(process.execPath,[join(root,'node_modules/next/dist/bin/next'),'build','--webpack'],{ cwd:stage,stdio:'inherit',env:{ ...process.env,NEXT_PUBLIC_TUNNELLAB_STATIC:'1',NEXT_PUBLIC_TUNNELLAB_BASE_PATH:base,NEXT_PUBLIC_TUNNELLAB_API_ORIGIN:api,NEXT_TELEMETRY_DISABLED:'1' } });
  if (res.status!==0) throw new Error('Static Next.js build failed.');
  const out = join(root,'out'); rmSync(out,{recursive:true,force:true}); cpSync(join(stage,'out'),out,{recursive:true});
  writeFileSync(join(out,'.nojekyll'),'');
  console.log(`GitHub Pages artifact written to ${out}`);
} finally { rmSync(stage,{recursive:true,force:true}); }
