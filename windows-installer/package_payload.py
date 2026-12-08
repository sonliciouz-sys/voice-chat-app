#!/usr/bin/env python3
from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
base=Path(__file__).resolve().parent.parent / 'desktop'
out=Path(__file__).resolve().parent/'payload.zip'
with ZipFile(out,'w',ZIP_DEFLATED,compresslevel=7) as z:
    for name in ['main.js','preload.js','bridge.js','updater.js','package.json','update-config.json']:
        z.write(base/name,name)
    for sub in ['assets','ui']:
        for p in (base/sub).rglob('*'):
            if p.is_file():z.write(p,str(p.relative_to(base)))
print(out, out.stat().st_size)
