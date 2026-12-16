/**
 * copy-en.js — 結果卡「複製物品」一律複製成英文(頁面層腳本,由 app.js 注入,非 content script)
 *
 * 背景:網站原生的複製鈕有一部分是直接讀畫面上的字。詞綴那行讀到 result.js 改寫後的
 * 「中文 + 灰色英文」,名稱、底材、屬性標籤讀到 engine.js 翻好的中文。貼進 PoB 會認不得底材,
 * 每一行中文都變成解析失敗的詞綴,品質與物品等級也一起丟了。
 *
 * 做法:
 *   1. 攔 /api/trade2/fetch/ 的回應,記下每件物品的原始英文 JSON(官方資料,沒被翻過)。
 *   2. 攔寫進剪貼簿的三條路:navigator.clipboard.writeText、copy 事件的 setData、
 *      execCommand('copy') 複製選取的文字方塊。看起來是物品文字又含中文,就對照 JSON 換回英文。
 *
 *   3. 其他擴充(PoE Trade Extension 等)自己加的「Copy Item」鈕:它在自己的隔離環境裡讀畫面上的字、
 *      自己寫剪貼簿,1、2 都攔不到。改成在它寫完之後,用 JSON 照遊戲內 Ctrl+C 的格式組一份英文蓋掉
 *      (formatItem)。實際使用者按的就是這顆。
 *
 * 2 的換法:網站原本的格式(段落、(augmented)/(rune) 標註、Requires/Sockets/Note 行)照留,只動含中文的部分:
 *   - 名稱、底材、類別行:照位置換成 JSON 的 name / typeLine / 沒有數值的屬性名。
 *   - 「標籤:值」的屬性行:用值去對 JSON 的 properties / 物品等級 / 賦予技能,換回英文標籤。
 *   - 詞綴段:整段照 JSON 重排(該段對到的那幾組詞綴,依 JSON 順序)。網站已經印出來的英文行原樣沿用,
 *     只有中文、沒有英文的詞綴用 JSON 的描述補;網站漏印的(例如一個詞綴帶兩條屬性的混合詞綴)也會補上。
 *   - 其他認不出來的中文行直接拿掉:留著 PoB 也只會當成解析失敗的詞綴。
 */
(() => {
  'use strict';
  if (window.__p2tCopyEn) return;

  const SEP = '--------';
  const MAX_ITEMS = 1000;
  // 中日韓文字、全形標點(:「」等)
  const CJK_RE = /[　-〿㐀-鿿豈-﫿＀-￯]/;
  const SUFFIX_RE = /\s+\((rune|fractured|desecrated|implicit|enchant|crafted|augmented|unmet)\)\s*$/i;
  const DOMAIN_SUFFIX = {
    rune: ' (rune)', fractured: ' (fractured)', desecrated: ' (desecrated)',
    implicit: ' (implicit)', enchant: ' (enchant)', crafted: ' (crafted)',
  };
  // 不走 JSON 也能確定的整行
  const FIXED_LINES = {
    '已汙染': 'Corrupted', '已污染': 'Corrupted', '未鑑定': 'Unidentified',
    '分裂物品': 'Fractured Item', '已分裂': 'Fractured Item',
  };
  // 屬性標籤的後備對照(本擴充字典裡的譯法)。值對不到 JSON 時(物品等級對不上之類)
  // 至少把標籤換回英文、值照留,不要整行丟掉。
  const LABELS = {
    '物品等級': 'Item Level', '品質': 'Quality', '物理傷害': 'Physical Damage', '元素傷害': 'Elemental Damage',
    '混沌傷害': 'Chaos Damage', '火焰傷害': 'Fire Damage', '冰冷傷害': 'Cold Damage', '閃電傷害': 'Lightning Damage',
    '暴擊率': 'Critical Hit Chance', '暴擊機率': 'Critical Hit Chance', '每秒攻擊次數': 'Attacks per Second',
    '每秒攻擊速度': 'Attacks per Second', '裝填時間': 'Reload Time', '護甲': 'Armour', '護甲值': 'Armour',
    '閃避值': 'Evasion Rating', '能量護盾': 'Energy Shield', '格擋機率': 'Block chance', '格擋率': 'Block chance',
    '堆疊數量': 'Stack Size', '插槽': 'Sockets', '精魂': 'Spirit', '護符插槽': 'Charm Slots',
    '換界石階級': 'Waystone Tier', '區域等級': 'Area Level', '僅限': 'Limited to', '範圍': 'Radius',
  };

  const hasCjk = (s) => CJK_RE.test(s);
  // [Critical|Critical Hit] Chance → Critical Hit Chance;[Quality] → Quality
  const strip = (s) => String(s == null ? '' : s)
    .replace(/\[([^\]|]*)\|([^\]]*)\]/g, '$2')
    .replace(/\[([^\]]*)\]/g, '$1');
  const nums = (s) => (String(s).match(/\d+(?:\.\d+)?/g) || []).join(',');
  const clean = (line) => line.replace(SUFFIX_RE, '').trim();
  const looksLikeItem = (t) => typeof t === 'string' && t.indexOf(SEP) >= 0 && /^(Item Class:|Rarity:|稀有度)/m.test(t);

  // ---------------------------------------------------------------- 物品 JSON

  const items = new Map(); // id -> item(新的排後面,超過上限從最舊的丟)

  function remember(data) {
    const list = data && Array.isArray(data.result) ? data.result : [];
    for (const r of list) {
      const it = r && r.item;
      if (!it) continue;
      // 結果列的 data-id 是刊登編號(r.id),平常跟物品編號相同,保險起見兩個都記
      for (const id of new Set([r.id, it.id].filter(Boolean))) {
        items.delete(id);
        items.set(id, it);
      }
      while (items.size > MAX_ITEMS) items.delete(items.keys().next().value);
    }
  }

  // ---------------------------------------------------------------- 直接從 JSON 組英文

  // 屬性:「名稱: 值 (augmented)」;displayMode 3 是把值填進名稱裡的 {0}{1}
  function propText(p) {
    if (!p || !p.values || !p.values.length || p.displayMode === 2) return null;
    const name = strip(p.name);
    if (p.displayMode === 3) return name.replace(/\{(\d+)\}/g, (m, i) => (p.values[i] ? strip(p.values[i][0]) : m));
    return name + ': ' + p.values.map((v) => strip(v[0]) + (v[1] === 1 ? ' (augmented)' : '')).join(', ');
  }

  // 照遊戲內 Ctrl+C 的格式與順序組出英文物品文字(PoB 就是照這個格式解析的)。
  // 用在其他擴充自己加的複製鈕:它們在自己的隔離環境裡讀畫面上的字、自己寫剪貼簿,攔不到,
  // 只能在它寫完之後用這份蓋掉。
  function formatItem(it) {
    const sections = [];
    const head = ['Rarity: ' + (it.rarity || 'Normal')];
    if (it.name) head.push(strip(it.name));
    head.push(strip(it.typeLine || it.baseType || ''));
    sections.push(head);

    const props = (it.properties || []).map(propText).filter(Boolean);
    if (props.length) sections.push(props);
    if (Array.isArray(it.requirements) && it.requirements.length) {
      sections.push(['Requires: ' + it.requirements.map((r) => {
        const name = strip(r.name);
        const v = r.values && r.values[0] ? r.values[0][0] : '';
        return name === 'Level' ? 'Level ' + v : v + ' ' + name;
      }).join(', ')]);
    }
    // 插槽要在物品等級前面:PoB 看到物品等級之後的第一段就當成詞綴開始
    if (Array.isArray(it.sockets) && it.sockets.length) sections.push(['Sockets: ' + it.sockets.map(() => 'S').join(' ') + ' ']);
    if (it.ilvl != null) sections.push(['Item Level: ' + it.ilvl]);
    const skills = (it.grantedSkills || []).map(propText).filter(Boolean);
    if (skills.length) sections.push(skills);

    // 詞綴:附魔、符文、固定、其餘(隨機詞綴與各種變體)各一段,每行帶來源標註
    const byKey = {};
    for (const g of modGroups(it)) byKey[g.key] = g.mods.map((m) => m.en + m.suffix);
    for (const key of ['enchantMods', 'runeMods', 'implicitMods']) {
      if (byKey[key]) { sections.push(byKey[key]); delete byKey[key]; }
    }
    const rest = [].concat(...Object.keys(byKey).map((k) => byKey[k]));
    if (rest.length) sections.push(rest);

    // 未鑑定的稀有物品沒有名稱行,PoB 要看到這行才知道第二行就是底材
    if (it.identified === false) sections.push(['Unidentified']);
    if (it.corrupted) sections.push(['Corrupted']);
    // 不放賣家備註(Note):PoB 用不到,而且物品沒有隨機詞綴時(白板傳奇)
    // PoB 會把物品等級後的第一段當成詞綴,備註就變成解析失敗的一行
    return sections.map((s) => s.join('\n')).join('\n' + SEP + '\n') + '\n';
  }

  // 物品上的每一組詞綴(JSON 裡一個 *Mods 陣列一組,對應複製文字裡的一段)
  // veiledMods 是「Suffix01」這種佔位字,不是真的詞綴文字,不收。
  function modGroups(it) {
    const groups = [];
    for (const key of Object.keys(it)) {
      if (!/Mods$/.test(key) || key === 'veiledMods' || !Array.isArray(it[key])) continue;
      const mods = [];
      it[key].forEach((m) => {
        const desc = typeof m === 'string' ? m : m && m.description;
        if (!desc) return;
        const domain = (m && m.domain) || key.replace(/Mods$/, '');
        strip(desc).split('\n').forEach((en) => {
          en = en.trim();
          if (en) mods.push({ en, suffix: DOMAIN_SUFFIX[domain] || '', group: key, order: mods.length });
        });
      });
      if (mods.length) groups.push({ key, mods });
    }
    return groups;
  }

  // 同一次複製可能是頁面上任何一件:用文字裡已經是英文的詞綴、物品等級、備註去比分
  function identify(text) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const english = new Set(lines.filter((l) => !hasCjk(l)).map(clean));
    const cjkNums = lines.filter(hasCjk).map((l) => nums(clean(l))).filter(Boolean);
    let best = null;
    let bestScore = 0;
    for (const it of items.values()) {
      let score = 0;
      for (const g of modGroups(it)) {
        for (const m of g.mods) {
          if (english.has(m.en)) score += 3;
          else if (nums(m.en) && cjkNums.indexOf(nums(m.en)) >= 0) score += 1;
        }
      }
      if (it.ilvl && lines.some((l) => new RegExp('[:：]\\s*' + it.ilvl + '\\s*$').test(l))) score += 1;
      const note = it.note && String(it.note).replace(/^~\S+\s+/, '');
      if (note && text.indexOf(note) >= 0) score += 2;
      if (score >= bestScore && score > 0) { best = it; bestScore = score; } // 同分取最新抓到的
    }
    return bestScore >= 3 ? best : null;
  }

  // ---------------------------------------------------------------- 換成英文

  // 「標籤:值」:用值去對 JSON,對上了就回英文標籤
  function propertyLine(line, it, usedProps) {
    const m = line.match(/^(.+?)\s*[:：]\s*(.+?)\s*$/);
    if (!m) return null;
    const suffixes = (m[2].match(/\s*\((?:augmented|unmet)\)/gi) || []).join('');
    const value = m[2].replace(/\s*\((?:augmented|unmet)\)/gi, '').trim();
    const props = []
      .concat(it.properties || [], it.additionalProperties || [], it.grantedSkills || [])
      .filter((p) => p && p.values && p.values.length);
    const joined = (p) => p.values.map((v) => v[0]).join(', ');
    let p = props.find((x) => usedProps.indexOf(x) < 0 && joined(x) === value);
    if (p) {
      usedProps.push(p);
      return strip(p.name) + ': ' + value + suffixes;
    }
    if (it.ilvl != null && value === String(it.ilvl)) return 'Item Level: ' + value;
    // 賦予技能的值本身也被翻成中文(「等級 18 ○○」)→ 只在這裡用數字對。
    // 不能對全部屬性都這樣做:「命定: 當你獲得充能時,有 8% 機率…」也長得像「標籤:值」。
    const n = nums(value);
    if (n && /技能|Skill/i.test(m[1])) {
      p = (it.grantedSkills || []).find((x) => usedProps.indexOf(x) < 0 && x.values && nums(joined(x)) === n);
      if (p) {
        usedProps.push(p);
        return strip(p.name) + ': ' + strip(joined(p)) + suffixes;
      }
    }
    if (/^需求/.test(m[1]) && Array.isArray(it.requirements)) {
      return 'Requires: ' + it.requirements.map((r) => {
        const name = strip(r.name);
        const v = r.values && r.values[0] ? r.values[0][0] : '';
        return name === 'Level' ? 'Level ' + v : v + ' ' + name;
      }).join(', ');
    }
    return null;
  }

  // 屬性行最後一道:標籤查表換英文,值本身沒有中文才用
  function labelLine(line) {
    const m = line.match(/^(.+?)\s*[:：]\s*(.+?)\s*$/);
    const en = m && LABELS[m[1].trim()];
    return en && !hasCjk(m[2]) ? en + ': ' + m[2] : null;
  }

  function toEnglish(text, it) {
    const crlf = text.indexOf('\r\n') >= 0;
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    if (!lines.some(hasCjk)) return text;

    const sections = [[]];
    for (const l of lines) {
      if (l.trim() === SEP) sections.push([]);
      else sections[sections.length - 1].push(l);
    }

    // 第一段:稀有度、名稱、底材、類別
    const head = sections[0];
    let ri = head.findIndex((l) => /^Rarity:/i.test(l));
    if (ri < 0) {
      ri = head.findIndex((l) => /^稀有度/.test(l));
      if (ri >= 0) head[ri] = 'Rarity: ' + (it.rarity || '');
    }
    if (ri >= 0) {
      // 名稱、底材照位置換;底材後面那行是網站多印的類別(「細杖」),遊戲內複製沒有這行,
      // PoB 會把它當成解析失敗的詞綴,直接拿掉
      const names = [];
      if (it.name) names.push(it.name);
      if (it.typeLine) names.push(it.typeLine);
      const keep = names.length;
      for (const p of it.properties || []) if (!p.values || !p.values.length) names.push(strip(p.name));
      for (let k = ri + 1, n = 0; k < head.length; k++, n++) {
        if (n >= keep && names[n] != null) head[k] = null;
        else if (hasCjk(head[k])) head[k] = names[n] != null ? names[n] : null;
      }
    }

    // 其他段:先分類(屬性段 / 詞綴段 / 其他),詞綴段再照 JSON 重排
    const groups = modGroups(it);
    const allMods = [].concat(...groups.map((g) => g.mods));
    const usedProps = [];
    const plan = sections.map(() => null); // 每段:{ kind:'mods', mods:Set } 或 null
    const owner = new Map();               // mod -> 段號

    // 整段本來就是英文的不動,但裡面印出來的詞綴要先記上,後面補漏印的才不會重複
    for (let si = 1; si < sections.length; si++) {
      if (sections[si].some(hasCjk)) continue;
      for (const l of sections[si]) {
        const m = allMods.find((x) => !owner.has(x) && x.en === clean(l));
        if (m) owner.set(m, si);
      }
    }

    for (let si = 1; si < sections.length; si++) {
      const sec = sections[si];
      if (!sec.some(hasCjk)) continue;
      // 屬性段:任何一行對得上 JSON 的屬性值,或是認得的屬性標籤
      if (sec.some((l) => hasCjk(l) && (propertyLine(l, it, usedProps.slice()) || labelLine(l)))) continue;
      const claimed = new Set();
      for (let i = 0; i < sec.length; i++) {
        const l = sec[i];
        if (!hasCjk(l)) {
          const m = allMods.find((x) => !owner.has(x) && !claimed.has(x) && x.en === clean(l));
          if (m) claimed.add(m);
          continue;
        }
        const next = sec[i + 1];
        // 「中文 + 英文」成對:英文那行自己會認領,中文這行跳過
        if (next != null && !hasCjk(next) && nums(clean(l)) === nums(clean(next))) continue;
        // 只有中文的詞綴(result.js 放棄、engine.js 翻的):用數字對。先找這段已經出現過的那組
        const n = nums(clean(l));
        if (!n && !claimed.size) continue; // 沒數字又還不知道是哪組 → 對不準,交給後面補漏
        const free = (x) => !owner.has(x) && !claimed.has(x) && nums(x.en) === n;
        const seen = new Set([...claimed].map((x) => x.group));
        const m = allMods.find((x) => free(x) && seen.has(x.group)) || allMods.find(free);
        if (m) claimed.add(m);
      }
      if (!claimed.size) continue;
      plan[si] = { kind: 'mods', mods: claimed };
      claimed.forEach((m) => owner.set(m, si));
    }

    // 網站漏印的詞綴(沒有任何一段認領)→ 放進同組詞綴最多的那一段
    for (const g of groups) {
      const tally = {};
      g.mods.forEach((m) => { if (owner.has(m)) tally[owner.get(m)] = (tally[owner.get(m)] || 0) + 1; });
      const home = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0];
      if (home == null || !plan[home]) continue; // 那組在全英文段,網站自己印的就算數
      g.mods.forEach((m) => { if (!owner.has(m)) { owner.set(m, +home); plan[home].mods.add(m); } });
    }

    for (let si = 1; si < sections.length; si++) {
      const sec = sections[si];
      if (plan[si]) {
        const byEn = new Map();
        sec.forEach((l) => { if (!hasCjk(l) && !byEn.has(clean(l))) byEn.set(clean(l), l); });
        sections[si] = allMods
          .filter((m) => plan[si].mods.has(m))
          .map((m) => byEn.get(m.en) || m.en + m.suffix);
        continue;
      }
      if (!sec.some(hasCjk)) continue;
      const allCjk = sec.every((l) => !l.trim() || hasCjk(l));
      if (allCjk && Array.isArray(it.flavourText) && it.flavourText.length && !sec.some((l) => nums(l))) {
        // 傳奇的說明文字;官方資料每行尾巴帶 \r
        sections[si] = it.flavourText.map((l) => strip(l).replace(/\r/g, '')).join('\n').split('\n');
        continue;
      }
      sections[si] = sec.map((l) => {
        if (!hasCjk(l)) return l;
        const fixed = FIXED_LINES[l.trim()];
        if (fixed) return fixed;
        return propertyLine(l, it, usedProps) || labelLine(l);
      });
    }

    // 網站把「物品等級」印在「插槽」前面,遊戲內是插槽在前。PoB 看到物品等級之後的第一段
    // 就當成詞綴開始,插槽那行會變成解析失敗的詞綴(插槽數也沒讀到)→ 對調回遊戲內的順序
    const isOnly = (sec, re) => sec.filter((l) => l != null && l.trim()).length === 1 && sec.some((l) => l != null && re.test(l));
    for (let si = 1; si + 1 < sections.length; si++) {
      if (isOnly(sections[si], /^Item Level:/) && isOnly(sections[si + 1], /^Sockets:/)) {
        [sections[si], sections[si + 1]] = [sections[si + 1], sections[si]];
        break;
      }
    }

    const out = [];
    sections.forEach((sec, si) => {
      const kept = sec.filter((l) => l != null && !hasCjk(l));
      if (si > 0 && !kept.length && sec.length) return; // 整段都換不掉 → 連分隔線一起拿掉
      if (si > 0) out.push(SEP);
      out.push(...kept);
    });
    const result = out.join('\n');
    return crlf ? result.replace(/\n/g, '\r\n') : result;
  }

  // 只在物品文字含中文時才動;出任何錯都原樣放行,寧可貼出中文也不能讓複製失敗
  function convert(text) {
    try {
      if (!looksLikeItem(text) || !hasCjk(text)) return text;
      const it = identify(text);
      if (!it) {
        console.warn('[POE2 Trade zh] 複製的物品對不到原始資料,改用查表:屬性標籤換英文、其餘中文行拿掉');
        return scrub(text);
      }
      return toEnglish(text, it);
    } catch (e) {
      console.warn('[POE2 Trade zh] 英文複製出錯,改用查表:', e);
      try { return scrub(text); } catch (e2) { return text; }
    }
  }

  // 沒有 JSON 可對時的後備:保證不留中文。有英文對照的詞綴本來就有英文那行,
  // 屬性標籤查表,其餘中文行(名稱、底材、只有中文的詞綴)救不回來只能拿掉
  function scrub(text) {
    const crlf = text.indexOf('\r\n') >= 0;
    const out = [];
    for (const l of text.replace(/\r\n/g, '\n').split('\n')) {
      if (!hasCjk(l)) { out.push(l); continue; }
      const fixed = FIXED_LINES[l.trim()] || labelLine(l);
      if (fixed) out.push(fixed);
    }
    const result = out.join('\n').replace(/(?:--------\n)+--------/g, SEP);
    return crlf ? result.replace(/\n/g, '\r\n') : result;
  }

  // 複製當下被選起來的文字:先看文字方塊(clipboard.js 這類套件用隱藏的 textarea,
  // 呼叫 select() 但不一定會 focus,所以不能只看 activeElement),再看一般選取範圍
  function selectedSource(doc) {
    const boxes = [];
    const a = doc && doc.activeElement;
    if (a) boxes.push(a);
    if (doc && typeof doc.querySelectorAll === 'function') boxes.push(...doc.querySelectorAll('textarea, input'));
    for (const el of boxes) {
      if (!el || (el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT') || typeof el.value !== 'string') continue;
      const s = el.selectionStart;
      const e = el.selectionEnd;
      const picked = (s != null && e != null && e > s) ? el.value.slice(s, e) : (el === a ? el.value : '');
      if (looksLikeItem(picked)) return { el, text: picked };
    }
    const sel = window.getSelection && window.getSelection();
    const text = sel ? String(sel) : '';
    return looksLikeItem(text) ? { el: null, text } : null;
  }

  // ---------------------------------------------------------------- 攔截

  const FETCH_RE = /\/api\/trade2?\/fetch\//; // trade2 = www.pathofexile.com,trade = pathofexile2.com
  const urlOf = (u) => (typeof u === 'string' ? u : (u && (u.url || u.href)) || '');

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input) {
      const p = origFetch.apply(this, arguments);
      if (FETCH_RE.test(urlOf(input)) && p && typeof p.then === 'function') {
        p.then((res) => {
          if (res && typeof res.clone === 'function') res.clone().json().then(remember).catch(() => {});
        }).catch(() => {});
      }
      return p;
    };
  }

  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      this.__p2tFetchUrl = FETCH_RE.test(urlOf(url));
      return origOpen.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      if (this.__p2tFetchUrl && typeof this.addEventListener === 'function') {
        this.addEventListener('load', () => {
          try {
            const body = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
            remember(body);
          } catch (e) { /* 不是 JSON 就算了 */ }
        });
      }
      return origSend.apply(this, arguments);
    };
  }

  const Clip = window.Clipboard && window.Clipboard.prototype;
  if (Clip && typeof Clip.writeText === 'function') {
    const origWrite = Clip.writeText;
    Clip.writeText = function (text) {
      return origWrite.call(this, convert(text));
    };
  }

  const DT = window.DataTransfer && window.DataTransfer.prototype;
  if (DT && typeof DT.setData === 'function') {
    const origSet = DT.setData;
    DT.setData = function (type, data) {
      if (/^text(\/plain)?$/i.test(String(type))) data = convert(data);
      return origSet.call(this, type, data);
    };
  }

  // navigator.clipboard.write([ClipboardItem]):把 text/plain 那份換掉再交出去
  if (Clip && typeof Clip.write === 'function' && typeof window.ClipboardItem === 'function') {
    const origW = Clip.write;
    Clip.write = function (data) {
      const self = this;
      const list = Array.isArray(data) ? data : [];
      return Promise.all(list.map(async (ci) => {
        if (!ci || !ci.types || Array.prototype.indexOf.call(ci.types, 'text/plain') < 0) return ci;
        const text = await (await ci.getType('text/plain')).text();
        const t = convert(text);
        if (t === text) return ci;
        const parts = {};
        for (const type of ci.types) {
          parts[type] = type === 'text/plain' ? new window.Blob([t], { type }) : await ci.getType(type);
        }
        return new window.ClipboardItem(parts);
      })).then((items2) => origW.call(self, items2), () => origW.call(self, data));
    };
  }

  // execCommand('copy'):瀏覽器複製的是當下選起來的文字 → 先把那個文字方塊換成英文、重新選好
  const Doc = window.Document && window.Document.prototype;
  if (Doc && typeof Doc.execCommand === 'function') {
    const origExec = Doc.execCommand;
    Doc.execCommand = function (cmd) {
      if (String(cmd).toLowerCase() === 'copy') {
        try {
          const src = selectedSource(this);
          if (src && src.el) {
            const t = convert(src.text);
            if (t !== src.text) {
              src.el.value = t;
              if (typeof src.el.select === 'function') src.el.select();
              if (typeof src.el.setSelectionRange === 'function') src.el.setSelectionRange(0, t.length);
            }
          }
        } catch (e) { /* 換不了就照原本的複製 */ }
      }
      return origExec.apply(this, arguments);
    };
  }

  // 最後一道:copy 事件(不論是 execCommand、Ctrl+C 或其他方式觸發)。網站自己的處理器如果
  // 之後又 setData,上面攔的 setData 一樣會換掉;沒人 setData 的話就由這裡把英文放進去
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('copy', (e) => {
      try {
        const src = selectedSource(window.document);
        if (!src || !e.clipboardData) return;
        const t = convert(src.text);
        if (t === src.text) return;
        e.clipboardData.setData('text/plain', t);
        e.preventDefault();
      } catch (err) { /* 放行 */ }
    }, true);
  }

  // 其他擴充(PoE Trade Extension 等)加在結果列左欄的「Copy Item」鈕:它在自己的隔離環境裡
  // 讀畫面上已經翻成中文的字、自己呼叫 clipboard.writeText,上面所有攔截都碰不到。
  // 等它寫完(這裡掛在 window 的冒泡階段,一定比按鈕自己的 onclick 晚)再用 JSON 組的英文蓋掉。
  const COPY_DELAY_MS = 80;
  function isItemCopyButton(el) {
    if (!el || typeof el.closest !== 'function' || !el.closest('.left')) return false;
    const title = String((el.getAttribute && el.getAttribute('title')) || '');
    if (/html/i.test(title)) return false; // 「Copy Item HTML」是另一個功能
    return /copy item|複製/i.test(title) || (el.classList && el.classList.contains('copy'));
  }
  function onCopyClick(e) {
    const t = e && e.target;
    if (!t || typeof t.closest !== 'function') return;
    const btn = t.closest('button, .copy');
    if (!isItemCopyButton(btn)) return;
    const row = btn.closest('[data-id]');
    const it = row && items.get(row.getAttribute('data-id'));
    if (!it) {
      console.warn('[POE2 Trade zh] 這件沒抓到原始資料,沒辦法改成英文(重新整理頁面、重新搜尋後再複製)');
      return;
    }
    const text = formatItem(it);
    const clip = window.navigator && window.navigator.clipboard;
    if (!clip || typeof clip.writeText !== 'function') return;
    setTimeout(() => {
      clip.writeText(text).then(
        () => console.info('[POE2 Trade zh] 已改成英文複製:' + (it.name || it.typeLine)),
        (err) => console.warn('[POE2 Trade zh] 英文複製寫入剪貼簿失敗:', err));
    }, COPY_DELAY_MS);
  }
  if (typeof window.addEventListener === 'function') window.addEventListener('click', onCopyClick, false);

  window.__p2tCopyEn = { remember, identify, toEnglish, convert, scrub, formatItem, onCopyClick, items };
  console.info('[POE2 Trade zh] 英文複製已啟用(複製物品一律英文,給 PoB 用)');
})();
