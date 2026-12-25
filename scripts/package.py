#!/usr/bin/env python3
"""按明确白名单生成扩展和源码包，禁止把 .env、数据库、虚拟环境或缓存带入交付物。"""
from pathlib import Path
import hashlib
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'output'
ASSETS = ['LICENSE.tab-out', 'manifest.json', 'index.html', 'app.js', 'background.js', 'dashboard.js', 'home.js', 'home.css', 'appearance.js', 'style.css', 'dashboard.css']
ASSETS += [str(p.relative_to(ROOT)) for p in sorted((ROOT / 'icons').glob('*')) if p.is_file()]
SOURCE = ASSETS + ['README.md', 'compose.yaml', '.env.example', '.gitignore', 'package.json', 'package-lock.json', 'agent/probe.py', 'scripts/package.py']
SOURCE += [str(p.relative_to(ROOT)) for p in sorted((ROOT / 'server').glob('*.py'))]
SOURCE += ['server/Dockerfile', 'server/requirements.txt', 'server/requirements.lock.txt', 'deploy/nginx.example.conf']
SOURCE += [str(p.relative_to(ROOT)) for p in sorted((ROOT / 'tests').glob('*.cjs'))]
SOURCE += ['docs/home.png']


def package(name, names):
    target = OUTPUT / name
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name in names:
            path = ROOT / name
            if not path.is_file() or path.is_symlink():
                raise ValueError('白名单文件缺失或为符号链接：' + name)
            archive.write(path, name)
    with zipfile.ZipFile(target) as archive:
        if archive.testzip() is not None:
            raise ValueError('压缩包校验失败')
        assert sorted(archive.namelist()) == sorted(names)
    return hashlib.sha256(target.read_bytes()).hexdigest() + '  ' + target.name


if __name__ == '__main__':
    OUTPUT.mkdir(exist_ok=True)
    checksums = [package('my-tab-dev.zip', ASSETS), package('my-tab-source.zip', SOURCE)]
    (OUTPUT / 'SHA256SUMS.txt').write_text('\n'.join(checksums) + '\n')
    print('\n'.join(checksums))
