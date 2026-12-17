"""Package TunnelLab source and the compiled, API-only bundle without local secrets."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent.parent
out = root / 'releases'
build = root / 'build' / 'backend'
if not (build / 'server' / 'backend' / 'index.js').is_file():
    raise SystemExit('Run npm run build:api before packaging.')
out.mkdir(exist_ok=True)

source_includes = (
    'src', 'public', 'tests', 'scripts', '.github',
    'backend/Dockerfile', 'backend/package.json', 'backend/package-lock.json', 'backend/README.md',
    'README.md', 'TEST-REPORT.md', 'AGENTS.md', 'package.json', 'package-lock.json',
    'tsconfig.json', 'tsconfig.backend.json', 'next.config.ts', 'playwright.config.ts',
    'postcss.config.mjs', '.dockerignore', '.gitignore', '.env.example',
)
api_includes = ('server', '.env.example', 'README.md', 'package.json', 'package-lock.json')
ignored = {'.git', 'node_modules', '__pycache__', 'test-results', '.next'}

def make(name, relative_to, paths):
    target = out / f'{name}.zip'
    with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
        for path in paths:
            entry = relative_to / path
            if not entry.exists():
                raise FileNotFoundError(entry)
            for item in sorted(entry.rglob('*')) if entry.is_dir() else [entry]:
                relative = item.relative_to(relative_to)
                if (item.is_file() and not item.is_symlink() and not any(p in ignored for p in relative.parts)
                        and item.suffix not in {'.zip', '.pyc'} and (not item.name.startswith('.env') or item.name == '.env.example')):
                    archive.write(item, Path(name) / relative)
    print(target)

make('tunnellab-ai-source', root, source_includes)
make('tunnellab-node-api', build, api_includes)
