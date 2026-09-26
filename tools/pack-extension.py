"""打包成可上傳 Chrome Web Store 的 zip(只含擴充必要檔)。

產出:dist/poe2-trade-zh-<version>.zip,manifest.json 在 zip 最上層,路徑一律正斜線。
不含:tests/、tools/、docs/、CHANGELOG、README、PRIVACY、未被引用的檔(translate.zh_CN.js、materialize.min.js)。

用法:python tools/pack-extension.py
"""
import json, os, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
version = manifest['version']
if 'update_url' in manifest:
    sys.exit('manifest.json 含 update_url,商店會拒收,請先移除')

FILES = [
    'manifest.json', 'options.html',
    'js/app.js', 'js/inject.js', 'js/copy-en.js', 'js/background.js', 'js/result.js', 'js/engine.js', 'js/popup.js', 'js/translate.zh_TW.js',
    'images/icon.png', 'images/128x128.png',
    'lib/materialize/css/materialize.min.css', 'lib/materialize/LICENSE',
]
FILES += sorted('json/' + f for f in os.listdir(ROOT / 'json') if f.endswith('.json'))
FILES += sorted('data/' + f for f in os.listdir(ROOT / 'data') if f.endswith('.json'))

# manifest 引用到的檔一定要在包裡
referenced = set()
for cs in manifest.get('content_scripts', []):
    referenced.update(cs.get('js', []))
referenced.add(manifest['background']['service_worker'])
for war in manifest.get('web_accessible_resources', []):
    referenced.update(war.get('resources', []))
referenced.add(manifest['action']['default_popup'])
referenced.update(manifest['icons'].values())
missing = referenced - set(FILES)
if missing:
    sys.exit('manifest 引用但未打包:' + ', '.join(sorted(missing)))

dist = ROOT / 'dist'
dist.mkdir(exist_ok=True)
out = dist / f'poe2-trade-zh-{version}.zip'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for rel in FILES:
        src = ROOT / rel
        if not src.exists():
            sys.exit('找不到 ' + rel)
        z.write(src, rel)
size = out.stat().st_size
print(f'{out}  {size/1024/1024:.2f} MB  {len(FILES)} 個檔')
