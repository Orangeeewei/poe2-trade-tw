"""盯著 EE2 的 app.asar,被官方更新換掉就自動把繁中補丁補回去。

EE2 用 electron-updater,更新是在關掉 EE2 的當下才裝上去,裝完 app.asar 就換成官方新檔,
補丁跟著消失。這支常駐在背景,看到檔案變了就跑一次 ee2-patch.py apply。
EE2 開著時檔案是鎖住的,寫不進去就留著旗標,下一輪再試,所以「關掉 → 更新 → 重開」
這個流程走完,下次啟動的 EE2 就已經是補好的。

用法:
    python tools/ee2-watch.py                 # 前景跑,Ctrl+C 停
    python tools/ee2-watch.py --install       # 放進啟動資料夾,登入時自動在背景跑
    python tools/ee2-watch.py --uninstall     # 從啟動資料夾移除
    python tools/ee2-watch.py --status        # 看裝了沒、有沒有在跑、log 最後幾行

不走工作排程器:schtasks 建登入觸發的工作要系統管理員,啟動資料夾不用。

log 寫在 dist/ee2-watch.log。
"""
import argparse
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PATCH = HERE / 'ee2-patch.py'
DEFAULT_APP = Path(os.environ.get('LOCALAPPDATA', '')) / 'Programs' / 'Exiled Exchange 2'
LOG = ROOT / 'dist' / 'ee2-watch.log'
TASK = 'EE2 zh-TW patch'
INTERVAL = 30


def log(msg):
    LOG.parent.mkdir(parents=True, exist_ok=True)
    line = f'{datetime.now():%Y-%m-%d %H:%M:%S} {msg}'
    with open(LOG, 'a', encoding='utf-8') as f:
        f.write(line + '\n')
    print(line, flush=True)


SOURCES = [HERE / 'ee2-stats-override.zh_TW.json',
           HERE / 'ee2-stats-extra.json',
           HERE / 'ee2-items-extra.json',
           ROOT / 'data' / 'stat-templates.json']


def stamp(asar):
    """看一眼就知道該不該重跑的「指紋」。

    整顆 app.asar 58 MB,每輪去算 SHA 太重,大小加 mtime 就夠。
    對照表也一起看:自己改了譯文卻沒動到 app.asar 的話,只盯 app.asar 是不會重跑的。
    """
    def one(p):
        try:
            st = p.stat()
            return (st.st_size, int(st.st_mtime))
        except FileNotFoundError:
            return None
    if one(asar) is None:
        return None
    return tuple(one(p) for p in [asar, *SOURCES])


def run_patch(app_dir):
    """跑一次 apply;回傳 True 表示這輪處理完了(補好了,或本來就不用補)。"""
    # 不指定的話子行程會用主控台的預設編碼(cp950)吐中文,這邊照 utf-8 讀就變亂碼,
    # 「EE2 還開著」這種判斷會整個失效。
    env = {**os.environ, 'PYTHONIOENCODING': 'utf-8'}
    r = subprocess.run([sys.executable, str(PATCH), 'apply', '--app', str(app_dir)],
                       capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)
    out = (r.stdout or '') + (r.stderr or '')
    for line in out.splitlines():
        if any(key in line for key in ('沒有要補的', '補上', '寫不進去', '找不到')):
            log(line.strip())
    if 'EE2 還開著' in out:
        return False
    if r.returncode != 0:
        log(f'apply 失敗(returncode {r.returncode})')
        return False
    return True


_lock = None


def take_lock():
    """只准跑一個。登入自動啟動之後又手動跑一次,不該變成兩個在搶著寫同一顆檔。

    用檔案鎖而不是記 PID:行程死掉鎖自己會放掉,不會留下卡死的鎖檔。
    """
    global _lock
    if os.name != 'nt':
        return True
    import msvcrt
    LOG.parent.mkdir(parents=True, exist_ok=True)
    _lock = open(LOG.with_suffix('.lock'), 'w')
    try:
        msvcrt.locking(_lock.fileno(), msvcrt.LK_NBLCK, 1)
        return True
    except OSError:
        return False


def watch(app_dir):
    if not take_lock():
        print('已經有一個在跑了,這個就不開了')
        return
    asar = Path(app_dir) / 'resources' / 'app.asar'
    log(f'開始盯著 {asar}')
    last = stamp(asar)
    pending = True          # 啟動時先確認一次,漏掉的更新這時候補回來
    while True:
        now = stamp(asar)
        if now != last:
            log('app.asar 或對照表變了,準備重補')
            last = now
            pending = True
        if pending and now is not None and run_patch(app_dir):
            pending = False
            last = stamp(asar)      # apply 自己也會改檔,記成新的基準
        time.sleep(INTERVAL)


# ---------------------------------------------------------------- 排程工作

def pythonw():
    exe = Path(sys.executable)
    w = exe.with_name('pythonw.exe')
    return w if w.exists() else exe


def startup_vbs():
    """使用者自己的啟動資料夾。用它不用系統管理員權限,排程工作要。"""
    base = Path(os.environ['APPDATA']) / 'Microsoft' / 'Windows' / 'Start Menu' / 'Programs' / 'Startup'
    return base / f'{TASK}.vbs'


def install(app_dir):
    # 走 .vbs 是為了完全不閃視窗:pythonw 本身沒有主控台,vbs 再把它丟到背景跑。
    vbs = startup_vbs()
    cmd = f'""{pythonw()}"" ""{Path(__file__).resolve()}"" --app ""{app_dir}""'
    vbs.parent.mkdir(parents=True, exist_ok=True)
    # wscript 沒有 BOM 就當 ANSI 讀,路徑有中文會整條爛掉,所以存成帶 BOM 的 UTF-16
    vbs.write_text(f'CreateObject("WScript.Shell").Run "{cmd}", 0, False\n', encoding='utf-16')
    print(f'已放進啟動資料夾:{vbs}')
    print('下次登入 Windows 就會自動在背景盯著;現在就要開始的話,雙擊那個檔,或直接跑')
    print('  python tools/ee2-watch.py')


def uninstall():
    vbs = startup_vbs()
    if vbs.exists():
        vbs.unlink()
        print(f'已移除 {vbs}')
    else:
        print('啟動資料夾裡沒有,不用移除')
    r = subprocess.run(['schtasks', '/Delete', '/TN', TASK, '/F'],
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode == 0:
        print(f'順便移掉了舊版註冊的排程工作「{TASK}」')


def status():
    vbs = startup_vbs()
    print(f'啟動項:{"有 " + str(vbs) if vbs.exists() else "沒裝"}')
    r = subprocess.run(['tasklist', '/FI', 'IMAGENAME eq pythonw.exe', '/FO', 'CSV'],
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    print('pythonw 在跑:', 'pythonw.exe' in (r.stdout or ''))
    if LOG.exists():
        print(f'\n{LOG} 最後 10 行:')
        print('\n'.join(LOG.read_text(encoding='utf-8').splitlines()[-10:]))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--app', default=str(DEFAULT_APP), help='EE2 安裝資料夾')
    ap.add_argument('--install', action='store_true')
    ap.add_argument('--uninstall', action='store_true')
    ap.add_argument('--status', action='store_true')
    args = ap.parse_args()
    if args.install:
        install(args.app)
    elif args.uninstall:
        uninstall()
    elif args.status:
        status()
    else:
        watch(args.app)


if __name__ == '__main__':
    main()
