import { copyFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(root, 'build/backend');
const readJson = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const runtime = readJson('backend/package.json');
const lockedIpaddr = readJson('package-lock.json').packages['node_modules/ipaddr.js']?.version;
if (lockedIpaddr !== runtime.dependencies['ipaddr.js']) {
  throw new Error('Match the API runtime dependency to the version in the project lockfile.');
}
rmSync(join(dir, 'server'), { recursive: true, force: true });
const build = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.backend.json'], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
for (const name of ['package.json', 'package-lock.json', 'README.md']) {
  copyFileSync(join(root, 'backend', name), join(dir, name));
}
copyFileSync(join(root, '.env.example'), join(dir, '.env.example'));
console.log('Standalone API built in build/backend. It can run without Next.js.');
