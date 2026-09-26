"""把 Exiled Exchange 2 繁中資料裡缺掉的詞綴補回去。

EE2 每個語言各自帶一份 data/<lang>/stats.ndjson。英文那份每次改版都跟著遊戲更新,
繁中(cmn-Hant)那份少了一批新賽季詞綴 —— 少的那幾條在 EE2 裡就會顯示
「Not recognized modifier」,整件物品也查不了價。

這支工具拿本專案既有的 data/stat-templates.json(官方 stat_descriptions 的中英對照)
把缺的補齊,重建 stats.ndjson 與它的兩個索引,再重新打包 app.asar。

傳奇也一樣:EE2 拿不到新傳奇的名字時只留一筆沒名字的空殼,查價跳「未知物品」;
GGG 改過英文名的,EE2 認得但拿舊名去交易站搜不到。這兩種照 ee2-items-extra.json 補。

用法:
    python tools/ee2-patch.py diff            # 只看少了哪些,不動檔
    python tools/ee2-patch.py missing         # 查交易站有、EE2 完全沒收的詞綴(要連網)
    python tools/ee2-patch.py build           # 產生補好的檔到 dist/ee2/
    python tools/ee2-patch.py apply           # 套用(會先備份 app.asar.bak)
    python tools/ee2-patch.py restore         # 從備份還原

預設找 %LOCALAPPDATA%\\Programs\\Exiled Exchange 2,裝在別處用 --app 指定。
套用前請先關掉 EE2,否則檔案鎖住寫不進去。

EE2 自己會更新,更新後 app.asar 換成官方的新檔,補丁跟著沒了,再跑一次 apply 就好
(認得出 app.asar 換過,會拿新版重新備份)。更新本身不會被補丁弄壞:electron-updater
差分比對的對象是 updater 快取裡的舊安裝檔,不是裝好的 app.asar。
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import asarlib  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LANG = 'cmn-Hant'
DEFAULT_APP = Path(os.environ.get('LOCALAPPDATA', '')) / 'Programs' / 'Exiled Exchange 2'
OVERRIDE = Path(__file__).resolve().parent / 'ee2-stats-override.zh_TW.json'
EXTRA = Path(__file__).resolve().parent / 'ee2-stats-extra.json'
ITEMS_EXTRA = Path(__file__).resolve().parent / 'ee2-items-extra.json'
TRADE_STATS = 'https://www.pathofexile.com/api/trade2/data/stats'
TRADE_ITEMS = 'https://www.pathofexile.com/api/trade2/data/items'

# 有些詞綴的 ref 帶固定前綴,EE2 的中文資料也照樣帶,對照時先拆掉再查。
REF_PREFIXES = [('Bonded: ', '命定: ')]


# ---------------------------------------------------------------- ndjson / 索引

def parse_ndjson(text):
    return [json.loads(line) for line in text.split('\n') if line.strip()]


def fnv1a32(s):
    h = 2166136261
    for b in s.encode('utf-8'):
        h ^= b
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def build_index(pairs):
    """pairs 是 (hash, offset);EE2 用二分搜尋,所以要照 hash 排序。"""
    out = bytearray()
    for h, off in sorted(pairs):
        out += struct.pack('<II', h, off)
    return bytes(out)


def render(entries, extra_matcher_hashes):
    """把 entries 排版成 stats.ndjson,順便算出兩個索引。

    offset 是 JS 字串的索引(UTF-16 code unit),不是 byte offset —— EE2 是拿
    fetch().text() 回來的字串在算的。這份資料沒有輔助對(BMP 以外的字),
    所以 Python 的 len() 就等於 UTF-16 長度,下面有斷言擋著。
    """
    lines, ref_idx, matcher_idx, pos = [], [], [], 0
    for e in entries:
        line = json.dumps(e, ensure_ascii=False, separators=(', ', ': '))
        assert all(ord(c) <= 0xFFFF for c in line), e['ref']
        ref_idx.append((fnv1a32(e['ref']), pos))
        seen = set()
        for m in e['matchers']:
            seen.add(fnv1a32(m['string']))
        seen |= extra_matcher_hashes.get(e['ref'], set())
        for h in seen:
            matcher_idx.append((h, pos))
        lines.append(line)
        pos += len(line) + 1
    return '\n'.join(lines) + '\n', build_index(ref_idx), build_index(matcher_idx)


def old_matcher_hashes(text, index_bytes):
    """記下舊索引裡每條詞綴被登記過的 hash。

    EE2 的產生器會替少數詞綴多塞幾個 hash(例如核心天賦那條把每個天賦名都登記進去),
    那些字串在 matchers 裡看不到,重建時只好照抄,免得弄丟。
    """
    arr = struct.unpack(f'<{len(index_bytes) // 4}I', index_bytes)
    by_offset, pos = {}, 0
    for line in text.split('\n'):
        if line.strip():
            by_offset[pos] = json.loads(line)['ref']
        pos += len(line) + 1
    out = {}
    for i in range(len(arr) // 2):
        ref = by_offset.get(arr[i * 2 + 1])
        if ref is not None:
            out.setdefault(ref, set()).add(arr[i * 2])
    return out


# ---------------------------------------------------------------- 中英對照

def norm(s):
    """對照用的骨架:佔位符一律當成 #,去掉數值前的正負號與多餘空白。"""
    s = re.sub(r'\{\d*\}', '#', s)
    s = re.sub(r'[+-](?=#)', '', s)
    s = re.sub(r'\s+', ' ', s)
    return s.strip().lower()


def load_lut():
    data = json.loads((ROOT / 'data' / 'stat-templates.json').read_text(encoding='utf-8'))
    lut = {}
    for key, variants in data['templates'].items():
        for v in variants:
            lut.setdefault(norm(v['en']), []).append(v['zh'])
        lut.setdefault(norm(key), []).extend(v['zh'] for v in variants)
    return lut


def to_matcher(zh):
    return re.sub(r'\{\d*\}', '#', zh).strip()


def lookup(lut, en, holes):
    """查一條英文詞綴的中文;holes 是這條該有幾個數值,用來排掉寫死數字的變體。"""
    for candidate in (en, en[:-7] if en.endswith(' in Map') else None):
        if candidate is None:
            continue
        hits = lut.get(norm(candidate))
        if not hits:
            continue
        exact = [z for z in hits if to_matcher(z).count('#') == holes]
        picked = exact or hits
        # 同一句可能有好幾種譯法,取最短的那句(通常是沒接後綴的原句)
        return min(picked, key=len)
    return None


def shape_like(zh, en_matchers):
    """照英文那邊的 matcher 結構,生出對應的中文句子。

    同一條詞綴英文常常收兩句:可變的複數句(帶 #)加寫死 1 的單數句(帶 value)。
    例如 `Expeditions contain # Additional Verisium Sentries in Map` 與
    `Expeditions contain 1 Additional Verisium Sentry in Map` + `value: 1`。
    中文沒有單複數,對照表只給得出寫死數字的那句,所以把數字換成 # 補出另一句 ——
    少了它,碑牌上 roll 到 2 的那些詞綴就對不上。
    """
    fixed = next((m['value'] for m in en_matchers if 'value' in m), 1)
    out = []
    for m in en_matchers:
        string = zh
        if '#' in m['string'] and '#' not in zh:
            string = zh.replace(str(fixed), '#', 1)
            if string == zh:          # 中文句子裡沒有那個數字可以換,補不出來
                continue
        elif '#' not in m['string'] and '#' in zh:
            continue
        new = {'string': string}
        if 'value' in m:
            new['value'] = m['value']
        if not any(o['string'] == string for o in out):
            out.append(new)
    return out


def translate(entry, lut):
    """回傳這條詞綴的中文 matcher 清單,查不到就回 None。"""
    prefix = ''
    body = entry['ref']
    for en_pre, zh_pre in REF_PREFIXES:
        if body.startswith(en_pre):
            prefix, body = zh_pre, body[len(en_pre):]
            break
    holes = body.count('#')
    zh = lookup(lut, body, holes)
    if zh is None:
        return None
    matchers = shape_like(prefix + to_matcher(zh), entry['matchers'])
    # 正值寫「增加」、負值寫「減少」,EE2 靠 negate 把兩句收成同一條
    if 'increased' in body:
        neg = lookup(lut, body.replace('increased', 'reduced'), holes)
        if neg:
            matchers.append({'string': prefix + to_matcher(neg), 'negate': True})
    return matchers


def drop_sign(matchers):
    """補上去掉數值正號的版本。

    EE2 把數字連同正負號一起換成 #(`+30(30-40)%` → `#%`),所以遊戲裡寫 +#% 的句子
    要拿沒有 + 的那句去對才會中。兩句都留著,對哪句都行。
    """
    out = list(matchers)
    for m in matchers:
        if '+#' in m['string']:
            out.append({**m, 'string': m['string'].replace('+#', '#')})
    return out


def load_override():
    if not OVERRIDE.exists():
        return {}
    raw = json.loads(OVERRIDE.read_text(encoding='utf-8'))
    return {k: v for k, v in raw.items() if not k.startswith('_')}


def load_extra():
    """EE2 連英文都沒收的詞綴 —— 這種要連交易站 stat id 一起自己補。"""
    if not EXTRA.exists():
        return []
    return json.loads(EXTRA.read_text(encoding='utf-8')).get('entries', [])


def load_items_extra():
    if not ITEMS_EXTRA.exists():
        return []
    return json.loads(ITEMS_EXTRA.read_text(encoding='utf-8')).get('uniques', [])


# ---------------------------------------------------------------- 物品(傳奇)

def patch_items(text, name_index, ref_index, extra):
    """把 EE2 不認得的傳奇補進 items.ndjson,回傳 (新文字, name 索引, ref 索引, 補了哪些)。

    EE2 查物品是 `命名空間::名字` 的 FNV-1a 對行首位移,二分搜尋找到後往下讀,
    同名的連續幾行都收(同一件傳奇掛在不同底材上就是好幾行)。所以同名的一定要排在一起,
    索引只指向那一段的第一行。

    索引不整份重建:EE2 產生器有些怪癖(例如沒名字的空殼會登記成 `UNIQUE::undefined`),
    重建出來跟原檔對不齊。做法是保留原本每一對,只把位移換成新位置,再替新補的加上去。
    """
    lines = text.split('\n')
    starts, pos = [], 0
    for line in lines:
        starts.append(pos)
        pos += len(line) + 1
    line_at = {s: i for i, s in enumerate(starts)}
    ents = [json.loads(line) if line.strip() else None for line in lines]

    have = {(e['refName'], e['unique']['base']) for e in ents
            if e and e.get('namespace') == 'UNIQUE' and 'refName' in e}
    todo = [x for x in extra if (x['refName'], x['base']) not in have]
    if not todo:
        return None
    base_item = {e['refName']: e for e in ents
                 if e and e.get('namespace') == 'ITEM' and 'refName' in e}

    # GGG 改過英文名的:EE2 那筆還在,只是英文名過期,原地改名就好。
    # 新增一筆同中文名的反而壞事 —— 兩段同名不相連,二分搜尋只會找到其中一段。
    renamed = {}
    for x in list(todo):
        old = x.get('rename_from')
        if not old:
            continue
        hits = [i for i, e in enumerate(ents)
                if e and e.get('namespace') == 'UNIQUE' and e.get('refName') == old
                and e['unique']['base'] == x['base']]
        if hits:
            for i in hits:
                renamed[i] = {**ents[i], 'refName': x['refName'], 'name': x.get('name', ents[i].get('name'))}
            todo.remove(x)
    if not todo and not renamed:
        return None

    # 有空殼就拿空殼來填(EE2 產生器留下的,欄位比較齊),沒有才新增
    removed, fresh = set(), []
    for x in todo:
        slot = next((i for i, e in enumerate(ents)
                     if e and e.get('namespace') == 'UNIQUE' and 'name' not in e
                     and e['unique']['base'] == x['base'] and i not in removed), None)
        base = base_item.get(x['base'], {})
        if slot is not None:
            shell = ents[slot]
            removed.add(slot)
        else:
            shell = {'namespace': 'UNIQUE', 'unique': {'base': x['base']}, 'icon': '%NOT_FOUND%',
                     'tags': base.get('tags', []), 'w': base.get('w', 1), 'h': base.get('h', 1)}
        new = {'name': x['name'], 'refName': x['refName'],
               **{k: v for k, v in shell.items() if k not in ('name', 'refName')}}
        if not new.get('tags'):
            new['tags'] = base.get('tags', [])
        fresh.append(new)

    # 空殼從原位置拿掉,補好的依名字分組,接在同名那段後面(沒有同名就放檔尾)
    def dump(e):
        return json.dumps(e, ensure_ascii=False, separators=(', ', ': '))
    body = [(i, dump(renamed[i]) if i in renamed else lines[i])
            for i in range(len(lines)) if lines[i].strip() and i not in removed]
    groups = {}
    for e in fresh:
        groups.setdefault(e['refName'], []).append(e)
    for ref, grp in groups.items():
        rows = [(None, dump(e)) for e in grp]
        last = None
        for k, (i, _) in enumerate(body):
            if i is not None and ents[i].get('namespace') == 'UNIQUE' and ents[i].get('refName') == ref:
                last = k
        at = len(body) if last is None else last + 1
        body[at:at] = rows

    out_lines = [t for _, t in body]
    new_start, pos = {}, 0
    firsts = {}
    for k, (i, t) in enumerate(body):
        assert all(ord(c) <= 0xFFFF for c in t)
        if i is not None:
            new_start[i] = pos
        else:
            e = json.loads(t)
            firsts.setdefault(e['refName'], pos)
        pos += len(t) + 1
    new_text = '\n'.join(out_lines) + '\n'

    def rebuild(index_bytes, key):
        arr = struct.unpack(f'<{len(index_bytes) // 4}I', index_bytes)
        # EE2 自己的資料有中文撞名(例如兩顆寶石都叫「絕望」),同一個 hash 登記了兩次,
        # 二分搜尋落在哪一筆取決於陣列長度 —— 補丁一加新的對,落點就可能換人。
        # 所以先記下原檔實際會落在哪一筆,其他同 hash 的(原本就永遠查不到)直接拿掉。
        count = {}
        for h in arr[0::2]:
            count[h] = count.get(h, 0) + 1
        winner = {}
        for h, c in count.items():
            if c > 1:
                lo, hi = 0, len(arr) // 2 - 1
                while lo <= hi:
                    mid = (lo + hi) // 2
                    if arr[mid * 2] < h:
                        lo = mid + 1
                    elif arr[mid * 2] > h:
                        hi = mid - 1
                    else:
                        winner[h] = arr[mid * 2 + 1]
                        break
        pairs = []
        for h, off in zip(arr[0::2], arr[1::2]):
            if h in winner and off != winner[h]:
                continue
            i = line_at.get(off)
            if i is None or i in removed:
                continue                    # 指向空殼的那對(UNIQUE::undefined)跟著拿掉
            if i in renamed and h == fnv1a32(f'UNIQUE::{ents[i].get(key)}'):
                h = fnv1a32(f'UNIQUE::{renamed[i][key]}')   # 改名的那段,段首換成新名字
            pairs.append((h, new_start[i]))
        present = {h for h, _ in pairs}
        for e in fresh:
            h = fnv1a32(f'UNIQUE::{e[key]}')
            if h not in present:            # 接在既有同名段後面的,原本那對已經指向段首
                pairs.append((h, firsts[e['refName']]))
                present.add(h)
        return build_index(pairs)

    changes = fresh + [{**e, '_was': ents[i]['refName']} for i, e in sorted(renamed.items())]
    return new_text, rebuild(name_index, 'name'), rebuild(ref_index, 'refName'), changes


def plan_items(app_dir):
    asar = Path(app_dir) / 'resources' / 'app.asar'
    raw, header, base = asarlib.load(asar)
    text = asarlib.read(raw, header, base, f'data/{LANG}/items.ndjson').decode('utf-8')
    name_idx = asarlib.read(raw, header, base, f'data/{LANG}/items-name.index.bin')
    ref_idx = asarlib.read(raw, header, base, f'data/{LANG}/items-ref.index.bin')
    return patch_items(text, name_idx, ref_idx, load_items_extra())


# ---------------------------------------------------------------- 主流程

def read_lang_files(app_dir):
    asar = Path(app_dir) / 'resources' / 'app.asar'
    if not asar.exists():
        sys.exit(f'找不到 {asar},用 --app 指定 EE2 的安裝資料夾')
    raw, header, base = asarlib.load(asar)
    out = {}
    for name in ('en', LANG):
        out[name] = asarlib.read(raw, header, base, f'data/{name}/stats.ndjson').decode('utf-8')
    out['matcher_index'] = asarlib.read(raw, header, base, f'data/{LANG}/stats-matcher.index.bin')
    return asar, out


def plan(app_dir):
    """算出「該補哪些、補得出哪些」,不動任何檔。"""
    asar, files = read_lang_files(app_dir)
    en = parse_ndjson(files['en'])
    zh = parse_ndjson(files[LANG])
    have = {e['ref'] for e in zh}
    missing = [e for e in en if e['ref'] not in have]

    lut = load_lut()
    override = load_override()
    # 一句中文只能對到一條詞綴。撞句的話 EE2 二分搜尋會隨便挑一條,連原本查得到的那條
    # 都會跟著壞掉,所以寧可不補 —— 除非是人工對照表寫死的,那就照寫的來。
    owner = {m['string']: e['ref'] for e in zh for m in e['matchers']}
    added, failed, dup = [], [], []
    for e in missing:
        manual = e['ref'] in override
        if manual:
            matchers = [{'string': s} for s in override[e['ref']]]
        else:
            matchers = translate(e, lut)
        matchers = drop_sign(matchers or [])
        kept = []
        for m in matchers or []:
            clash = owner.get(m['string'])
            if clash and clash != e['ref']:
                dup.append((e['ref'], m['string'], clash, manual))
                if not manual:
                    continue
            owner.setdefault(m['string'], e['ref'])
            kept.append(m)
        if kept:
            new = dict(e)
            new['matchers'] = kept
            added.append(new)
        else:
            failed.append(e['ref'])

    # EE2 連英文都沒收的,整條自己給
    for x in load_extra():
        if x['ref'] in have:
            continue                       # EE2 後來自己收了,讓給官方的
        entry = {'ref': x['ref'], 'better': x.get('better', 1),
                 'matchers': drop_sign([{'string': s} for s in x['matchers']]),
                 'trade': x['trade']}
        kept = []
        for m in entry['matchers']:
            clash = owner.get(m['string'])
            if clash and clash != x['ref']:
                dup.append((x['ref'], m['string'], clash, True))
            owner.setdefault(m['string'], x['ref'])
            kept.append(m)
        entry['matchers'] = kept
        added.append(entry)
    return asar, en, zh, files[LANG], files['matcher_index'], added, failed, dup


def print_dup(dup):
    if not dup:
        return
    print(f'\n有 {len(dup)} 句跟別條詞綴撞句,對照表多半收錯字,請確認後寫進 {OVERRIDE.name}:')
    for ref, string, other, manual in dup:
        print(f'  {ref}')
        print(f'      {string}')
        print(f'      ← 同一句已經是「{other}」的{"(人工指定,照補)" if manual else "(這句跳過不補)"}')


def cmd_diff(args):
    _, en, zh, _, _, added, failed, dup = plan(args.app)
    print(f'英文 {len(en)} 條,繁中 {len(zh)} 條,繁中缺 {len(added) + len(failed)} 條')
    print(f'可以補上 {len(added)} 條:')
    for e in added:
        print(f'  {e["ref"]}')
        for m in e['matchers']:
            print(f'      {m["string"]}{"  (negate)" if m.get("negate") else ""}')
    if failed:
        print(f'\n還差 {len(failed)} 條,把中文寫進 {OVERRIDE.name} 再跑一次:')
        for r in failed:
            print(f'  {r}')
    print_dup(dup)
    items = plan_items(args.app)
    if items:
        print(f'\n傳奇補上 {len(items[3])} 筆:')
        for e in items[3]:
            was = f'  ← 英文名原本是 {e["_was"]}(交易站改名了)' if '_was' in e else ''
            print(f'  {e["name"]} / {e["refName"]}({e["unique"]["base"]}){was}')


def make_patched(args):
    asar, _, zh, zh_text, matcher_index, added, failed, dup = plan(args.app)
    out = {}
    if added:
        print_dup(dup)
        extra = old_matcher_hashes(zh_text, matcher_index)
        entries = sorted(zh + added, key=lambda e: e['ref'])
        text, ref_idx, matcher_idx = render(entries, extra)
        out.update({
            f'data/{LANG}/stats.ndjson': text.encode('utf-8'),
            f'data/{LANG}/stats-ref.index.bin': ref_idx,
            f'data/{LANG}/stats-matcher.index.bin': matcher_idx,
        })
    items = plan_items(args.app)
    if items:
        text, name_idx, ref_idx, fresh = items
        out.update({
            f'data/{LANG}/items.ndjson': text.encode('utf-8'),
            f'data/{LANG}/items-name.index.bin': name_idx,
            f'data/{LANG}/items-ref.index.bin': ref_idx,
        })
        print('傳奇補上:' + '、'.join(sorted({e['name'] for e in fresh})))
    if not out:
        print('沒有要補的,繁中資料是齊的')
        return asar, None, failed
    return asar, out, failed


def cmd_missing(args):
    """列出交易站查得到、EE2 卻完全沒收的詞綴 —— 這些是英文玩家也查不了的。

    同一顆 stat 的選項變體(id 帶 |)只要本體有收就跳過,EE2 是另外處理的,列出來只是雜訊。
    """
    api = fetch_json(TRADE_STATS, args.stats_json, '--stats-json')
    _, en, zh, _, _, _, _, _ = plan(args.app)
    known, bases = set(), set()
    for e in list(en) + list(zh):
        for ids in ((e.get('trade') or {}).get('ids') or {}).values():
            for i in ids:
                known.add(i)
                bases.add(i.split('|')[0])
    for x in load_extra():
        for ids in x['trade']['ids'].values():
            known.update(ids)
            bases.update(i.split('|')[0] for i in ids)

    total = 0
    for grp in api['result']:
        rows = [x for x in grp['entries']
                if x['id'] not in known and x['id'].split('|')[0] not in bases]
        if not rows:
            continue
        total += len(rows)
        print(f'\n[{grp["id"]}] {len(rows)} 條:')
        for x in rows:
            print(f'  {x["id"]}')
            print(f'      {x["text"]}'.replace('\n', ' '))
    print(f'\n詞綴共 {total} 條沒收。要補的話連 id 一起寫進 {EXTRA.name}。' if total
          else '\n詞綴沒有漏的,交易站查得到的 EE2 都收了。')

    # 傳奇:交易站有名字、EE2 沒有(或只有空殼)的
    items_api = fetch_json(TRADE_ITEMS, args.items_json, '--items-json')
    asar = Path(args.app) / 'resources' / 'app.asar'
    raw, header, base = asarlib.load(asar)
    ee2 = parse_ndjson(asarlib.read(raw, header, base, f'data/{LANG}/items.ndjson').decode('utf-8'))
    known = {(e['refName'], e['unique']['base']) for e in ee2
             if e.get('namespace') == 'UNIQUE' and 'refName' in e}
    known |= {(x['refName'], x['base']) for x in load_items_extra()}
    names = json.loads((ROOT / 'data' / 'dict.json').read_text(encoding='utf-8'))['names']
    uniques = [x for g in items_api['result'] for x in g['entries']
               if (x.get('flags') or {}).get('unique') and x.get('name')]
    live = {x['name'] for x in uniques}
    rows = [(x['name'], x['type']) for x in uniques if (x['name'], x['type']) not in known]
    # 同底材上有 EE2 認得、交易站卻已經沒有的英文名 —— 多半是 GGG 改名
    stale = {}
    for e in ee2:
        if e.get('namespace') == 'UNIQUE' and 'refName' in e and e['refName'] not in live:
            stale.setdefault(e['unique']['base'], set()).add((e['refName'], e.get('name')))
    if rows:
        print(f'\n傳奇 {len(rows)} 筆 EE2 不認得,貼進 {ITEMS_EXTRA.name} 的 uniques:')
        for name, typ in rows:
            zh = names.get(name, '??? 查不到中文,自己填')
            guess = ''
            olds = stale.get(typ, set())
            same_zh = [old for old, z in olds if z == zh]
            if len(same_zh) == 1:
                guess = f', "rename_from": {json.dumps(same_zh[0], ensure_ascii=False)}'
            elif olds:
                guess = f'  // 同底材上 EE2 有交易站已經沒有的:{"、".join(sorted(o for o, _ in olds))},可能是改名'
            print(f'    {{ "refName": {json.dumps(name, ensure_ascii=False)}, '
                  f'"base": {json.dumps(typ, ensure_ascii=False)}, '
                  f'"name": {json.dumps(zh, ensure_ascii=False)}{guess if guess.startswith(",") else ""} }},'
                  f'{guess if guess.startswith("  //") else ""}')
    else:
        print('傳奇沒有漏的。')


def fetch_json(url, local, flag):
    if local:
        return json.loads(Path(local).read_text(encoding='utf-8'))
    import urllib.error
    import urllib.request
    # 交易站對 User-Agent 很挑,短的(像 'Mozilla/5.0')直接吃 403
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                      '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
    })
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            return json.loads(r.read().decode('utf-8'))
    except urllib.error.URLError as err:
        sys.exit(f'抓不到 {url}({err})。\n'
                 f'自己存一份再用:curl -A "Mozilla/5.0 ..." {url} -o x.json,然後 {flag} x.json。')


def cmd_build(args):
    _, patched, failed = make_patched(args)
    if patched is None:
        return
    out = ROOT / 'dist' / 'ee2' / LANG
    out.mkdir(parents=True, exist_ok=True)
    for path, data in patched.items():
        (out / Path(path).name).write_bytes(data)
    print(f'產生到 {out}')
    if failed:
        print(f'還有 {len(failed)} 條沒補(見 diff)')


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def ee2_version(asar):
    raw, header, base = asarlib.load(asar)
    return json.loads(asarlib.read(raw, header, base, 'package.json'))['version']


def read_mark(asar):
    mark = asar.with_suffix('.asar.bak.json')
    if mark.exists():
        return mark, json.loads(mark.read_text(encoding='utf-8'))
    return mark, None


def cmd_apply(args):
    asar, patched, failed = make_patched(args)
    if patched is None:
        return
    backup = asar.with_suffix('.asar.bak')
    mark_path, mark = read_mark(asar)
    now = sha256(asar)
    version = ee2_version(asar)

    # EE2 自己會更新,更新後 app.asar 換成新的,這時候舊備份就是上一版的檔,不能再留著
    # —— 拿它還原會把新版 EE2 配上舊版 app.asar。認得出「這不是我們補出來的檔」就重新備份。
    if not backup.exists() or not mark or mark.get('patched') != now:
        if backup.exists():
            print(f'app.asar 換過了(EE2 更新?),備份重新取 {version} 這版')
        shutil.copy2(asar, backup)
        mark = {'version': version, 'original': now}
        print(f'已備份 {backup.name}')

    tmp = asar.with_suffix('.asar.new')
    asarlib.write(asar, tmp, patched)
    try:
        os.replace(tmp, asar)
    except PermissionError:
        tmp.unlink(missing_ok=True)
        sys.exit('寫不進去,EE2 還開著,先關掉再跑一次')
    mark['patched'] = sha256(asar)
    mark_path.write_text(json.dumps(mark, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'補上 {len(patched)} 個檔,重開 EE2 就生效')
    if failed:
        print(f'還有 {len(failed)} 條沒補(見 diff)')


def cmd_restore(args):
    asar = Path(args.app) / 'resources' / 'app.asar'
    backup = asar.with_suffix('.asar.bak')
    if not backup.exists():
        sys.exit(f'沒有 {backup.name},沒得還原')
    _, mark = read_mark(asar)
    if mark and not args.force and mark.get('patched') != sha256(asar):
        sys.exit(f'現在的 app.asar 不是這個備份補出來的(備份是 {mark.get("version")} 那版)。\n'
                 'EE2 多半已經自己更新過,本來就不帶補丁了,不用還原。\n'
                 '真的要用舊檔蓋掉請加 --force。')
    try:
        shutil.copy2(backup, asar)
    except PermissionError:
        sys.exit('寫不進去,EE2 還開著,先關掉再跑一次')
    print('已還原')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('command', choices=['diff', 'missing', 'build', 'apply', 'restore'])
    ap.add_argument('--app', default=str(DEFAULT_APP), help='EE2 安裝資料夾')
    ap.add_argument('--force', action='store_true', help='restore:備份跟現況對不上也照還原')
    ap.add_argument('--stats-json', help='missing:改讀本機的交易站 stats.json,不連網')
    ap.add_argument('--items-json', help='missing:改讀本機的交易站 items.json,不連網')
    args = ap.parse_args()
    {'diff': cmd_diff, 'missing': cmd_missing, 'build': cmd_build,
     'apply': cmd_apply, 'restore': cmd_restore}[args.command](args)


if __name__ == '__main__':
    main()
