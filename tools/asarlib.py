"""讀寫 Electron 的 app.asar(只用得到的部分:列檔、取檔、換檔重打包)。

asar 檔頭是 Chromium 的 pickle 格式:4 個 uint32 之後接一段 JSON,
JSON 補零對齊 4 bytes,後面才是所有檔案的內容,檔頭裡的 offset 是相對於資料區開頭。
"""
import hashlib
import json
import struct
from pathlib import Path

BLOCK = 4 * 1024 * 1024


def load(asar_path):
    """回傳 (raw bytes, header dict, 資料區起點)。"""
    raw = Path(asar_path).read_bytes()
    sizes = struct.unpack('<4I', raw[:16])
    header = json.loads(raw[16:16 + sizes[3]].decode('utf-8'))
    return raw, header, 8 + sizes[1]


def walk(node, prefix=''):
    """走訪檔頭,吐出 (路徑, 該檔的 meta dict);目錄不吐。"""
    for name, meta in node.get('files', {}).items():
        path = f'{prefix}/{name}' if prefix else name
        if 'files' in meta:
            yield from walk(meta, path)
        else:
            yield path, meta


def read(raw, header, base, path):
    for p, meta in walk(header):
        if p == path:
            if 'offset' not in meta:
                raise KeyError(f'{path} 不在 asar 內(可能被 unpack 出去了)')
            off = base + int(meta['offset'])
            return raw[off:off + meta['size']]
    raise KeyError(path)


def _integrity(data):
    whole = hashlib.sha256(data).hexdigest()
    blocks = [hashlib.sha256(data[i:i + BLOCK]).hexdigest()
              for i in range(0, max(len(data), 1), BLOCK)] or [whole]
    return {'algorithm': 'SHA256', 'hash': whole, 'blockSize': BLOCK, 'blocks': blocks}


def write(asar_path, out_path, replacements):
    """把 replacements({asar 內路徑: bytes})換掉後重打包整個 asar。"""
    raw, header, base = load(asar_path)
    unknown = set(replacements) - {p for p, _ in walk(header)}
    if unknown:
        raise KeyError('asar 內沒有這些路徑:' + ', '.join(sorted(unknown)))

    chunks, cursor = [], 0
    for path, meta in walk(header):
        if 'offset' not in meta:          # unpacked 的檔,檔頭不記 offset
            continue
        if path in replacements:
            data = replacements[path]
        else:
            off = base + int(meta['offset'])
            data = raw[off:off + meta['size']]
        meta['offset'] = str(cursor)
        meta['size'] = len(data)
        if 'integrity' in meta:
            meta['integrity'] = _integrity(data)
        chunks.append(data)
        cursor += len(data)

    body = json.dumps(header, separators=(',', ':')).encode('utf-8')
    pad = (4 - len(body) % 4) % 4
    head = struct.pack('<4I', 4, 8 + len(body) + pad, 4 + len(body) + pad, len(body))
    with open(out_path, 'wb') as f:
        f.write(head)
        f.write(body)
        f.write(b'\0' * pad)
        for c in chunks:
            f.write(c)
