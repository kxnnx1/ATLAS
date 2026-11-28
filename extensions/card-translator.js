// card-translator.js — 캐릭터 카드 · 월드 인포 번역기 (영어 → 한국어)
// 원본은 그대로 두고, 번역본은 확장 저장소에 따로 보관한 뒤 새 파일(PNG/JSON)로 내보냅니다.
export const manifest = {
  id: 'card-translator',
  name: '카드 번역기',
  version: '0.1.0',
  author: '나',
  description: '캐릭터 카드와 월드 인포를 영어에서 한국어로 번역해 별도 사본으로 저장합니다',
};

/* ───────────────────────── 1. 순수 도우미 (DOM·api 없이 동작) ───────────────────────── */

const CARD_FIELDS = [
  ['name', '이름'],
  ['description', '설명'],
  ['personality', '성격'],
  ['scenario', '시나리오'],
  ['first_mes', '첫 메시지'],
  ['mes_example', '예시 대화'],
  ['system_prompt', '시스템 프롬프트'],
  ['post_history_instructions', '기록 후 지시문'],
  ['creator_notes', '제작자 노트'],
];

// 경로(['data','description']) 로 값 읽기 / 쓰기
const getAt = (obj, path) => path.reduce((o, k) => (o == null ? o : o[k]), obj);
function setAt(obj, path, value) {
  let o = obj;
  for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
  o[path[path.length - 1]] = value;
}

// 간단한 문자열 해시 (저장 키용)
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// 불러온 JSON 이 무엇인지 알아내기
export function detectKind(json) {
  if (!json || typeof json !== 'object') return null;
  if (json.spec === 'chara_card_v2' || json.spec === 'chara_card_v3' || (json.data && 'first_mes' in json.data)) return 'card';
  if ('first_mes' in json || ('description' in json && 'name' in json && 'personality' in json)) return 'card-v1';
  if (json.entries && typeof json.entries === 'object') return 'world';
  return null;
}

// 번역할 항목 목록 만들기: [{ path, label, text, group }]
export function collectItems(json, kind) {
  const items = [];
  const push = (path, label, group) => {
    const v = getAt(json, path);
    if (typeof v === 'string' && v.trim()) items.push({ path, label, text: v, group });
  };

  const addBook = (book, base, group) => {
    if (!book || !book.entries) return;
    const entries = book.entries;
    for (const id of Object.keys(entries)) {
      const e = entries[id];
      const title = e.comment || e.name || (e.keys || e.key || []).slice(0, 2).join(', ') || '#' + id;
      push([...base, 'entries', id, 'content'], `[${title}] 내용`, group);
      if (e.comment) push([...base, 'entries', id, 'comment'], `[${title}] 메모`, group);
      if (e.name) push([...base, 'entries', id, 'name'], `[${title}] 이름`, group);
    }
  };

  if (kind === 'card' || kind === 'card-v1') {
    const base = kind === 'card' ? ['data'] : [];
    const data = kind === 'card' ? json.data : json;
    for (const [k, label] of CARD_FIELDS) push([...base, k], label, '캐릭터');
    (data.alternate_greetings || []).forEach((_, i) => push([...base, 'alternate_greetings', i], `추가 인사말 ${i + 1}`, '캐릭터'));
    (data.group_only_greetings || []).forEach((_, i) => push([...base, 'group_only_greetings', i], `그룹 인사말 ${i + 1}`, '캐릭터'));
    if (data.character_book) addBook(data.character_book, [...base, 'character_book'], '내장 월드 인포');
  } else if (kind === 'world') {
    addBook(json, [], '월드 인포');
  }
  return items;
}

// 키워드 목록 (월드 인포 항목마다)
export function collectKeywordSets(json, kind) {
  const book = kind === 'world' ? json : (kind === 'card' ? json.data : json)?.character_book;
  const base = kind === 'world' ? [] : (kind === 'card' ? ['data', 'character_book'] : ['character_book']);
  if (!book || !book.entries) return [];
  const out = [];
  for (const id of Object.keys(book.entries)) {
    const e = book.entries[id];
    const field = Array.isArray(e.keys) ? 'keys' : Array.isArray(e.key) ? 'key' : null;
    if (field && e[field].length) out.push({ path: [...base, 'entries', id, field], keys: e[field] });
  }
  return out;
}

// {{char}}, {{user}}, <태그>, {{random::a::b}} 같은 것을 번역 전에 보호
export function protect(text) {
  const saved = [];
  const out = text.replace(/\{\{[\s\S]*?\}\}|<\/?[A-Za-z][^>]*>/g, (m) => {
    saved.push(m);
    return `⟦${saved.length - 1}⟧`;
  });
  return { text: out, saved };
}
export function restore(text, saved) {
  const missing = [];
  saved.forEach((_, i) => { if (!text.includes(`⟦${i}⟧`)) missing.push(saved[i]); });
  const out = text.replace(/⟦(\d+)⟧/g, (m, i) => (saved[+i] !== undefined ? saved[+i] : m));
  return { text: out, missing };
}

// 긴 글은 문단 단위로 나눠서 번역
export function chunk(text, max = 2500) {
  if (text.length <= max) return [text];
  const parts = text.split(/(\n\s*\n)/);
  const chunks = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > max && cur) { chunks.push(cur); cur = ''; }
    cur += p;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

// 번역 결과를 원본 사본에 적용해 새 JSON 만들기
export function buildTranslated(json, kind, translations, opts = {}) {
  const copy = JSON.parse(JSON.stringify(json));
  const items = collectItems(copy, kind);
  for (const it of items) {
    const t = translations[JSON.stringify(it.path)];
    if (typeof t === 'string' && t.trim()) setAt(copy, it.path, t);
  }
  // 키워드: 원문은 항상 남기고, 원하면 한국어 키워드를 덧붙임
  if (opts.keywordMap) {
    for (const set of collectKeywordSets(copy, kind)) {
      const extra = set.keys.map((k) => opts.keywordMap[k]).filter((k) => k && !set.keys.includes(k));
      setAt(copy, set.path, [...set.keys, ...new Set(extra)]);
    }
  }
  const suffix = ' (한국어)';
  if (kind === 'card') {
    copy.data.name = (copy.data.name || '') + suffix;
    if (copy.name !== undefined) copy.name = copy.data.name;
    copy.data.tags = [...new Set([...(copy.data.tags || []), '번역본'])];
  } else if (kind === 'card-v1') {
    copy.name = (copy.name || '') + suffix;
  } else if (kind === 'world' && copy.name) {
    copy.name += suffix;
  }
  return copy;
}

/* ── PNG 카드 읽기/쓰기 (tEXt 청크의 chara / ccv3) ── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const b64ToUtf8 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function pngChunks(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!sig.every((b, i) => u8[i] === b)) throw new Error('PNG 파일이 아니에요');
  const chunks = [];
  let p = 8;
  while (p < u8.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...u8.subarray(p + 4, p + 8));
    chunks.push({ type, data: u8.subarray(p + 8, p + 8 + len) });
    p += 12 + len;
  }
  return chunks;
}

export function readPngCard(buf) {
  const texts = {};
  for (const c of pngChunks(buf)) {
    if (c.type !== 'tEXt') continue;
    const z = c.data.indexOf(0);
    const key = new TextDecoder('latin1').decode(c.data.subarray(0, z));
    texts[key] = new TextDecoder('latin1').decode(c.data.subarray(z + 1));
  }
  const raw = texts.ccv3 || texts.chara;
  if (!raw) throw new Error('이 PNG 에는 캐릭터 정보가 없어요');
  return JSON.parse(b64ToUtf8(raw));
}

export function writePngCard(buf, json) {
  const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const makeChunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set(enc(type), 4);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const textChunk = (key, b64) => makeChunk('tEXt', enc(key + '\0' + b64));
  const b64 = utf8ToB64(JSON.stringify(json));
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
  for (const c of pngChunks(buf)) {
    if (c.type === 'tEXt') {
      const key = new TextDecoder('latin1').decode(c.data.subarray(0, c.data.indexOf(0)));
      if (key === 'chara' || key === 'ccv3') continue; // 옛 캐릭터 정보는 빼고
    }
    if (c.type === 'IEND') {
      parts.push(textChunk('chara', b64));
      if (json.spec === 'chara_card_v3') parts.push(textChunk('ccv3', b64));
    }
    parts.push(makeChunk(c.type, c.data));
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/* ───────────────────────── 2. 확장 본체 ───────────────────────── */

const SYSTEM_PROMPT = `You are a professional English→Korean translator for roleplay character cards and world-info (lorebook) entries.
Rules:
- Translate the user's text into natural, fluent Korean. Output ONLY the translation, no notes or explanations.
- Keep every placeholder like ⟦0⟧, ⟦1⟧ exactly as-is, in a sensible position.
- Preserve line breaks, markdown, quotation marks, *actions*, lists and "Name: value" structure.
- Keep proper nouns consistent; transliterate names into Korean unless they are clearly brand/code names.
- Match the tone: casual dialogue stays casual, narration stays literary.`;

const KEYWORD_PROMPT = `Translate each English keyword to the Korean word a Korean user would most likely type in chat.
Reply ONLY with a JSON object mapping original → Korean, e.g. {"sword":"검"}. Keep names transliterated.`;

export function activate(api) {
  let modal = null;
  let state = null; // { key, kind, source, fileName, pngBuf, items, translations, keywordMap }
  let busy = false;
  let cancel = false;

  /* ── 저장소 ── */
  const loadProjects = () => api.store.get('projects', []);
  async function saveProject() {
    if (!state) return;
    const { key, kind, source, fileName, translations, keywordMap } = state;
    await api.store.set('proj:' + key, { kind, source, fileName, translations, keywordMap, savedAt: Date.now() });
    const list = (await loadProjects()).filter((p) => p.key !== key);
    list.unshift({ key, kind, fileName, title: titleOf(source, kind), done: Object.keys(translations).length, total: state.items.length, savedAt: Date.now() });
    await api.store.set('projects', list.slice(0, 30));
  }
  // PNG 원본은 크기 때문에 따로 보관 (base64)
  const savePng = (key, buf) => api.store.set('png:' + key, utf8Safe(buf));
  const utf8Safe = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;

  function titleOf(json, kind) {
    if (kind === 'card') return json.data?.name || '이름 없는 캐릭터';
    if (kind === 'card-v1') return json.name || '이름 없는 캐릭터';
    return json.name || '월드 인포';
  }

  /* ── 번역 ── */
  async function translateText(text) {
    const pieces = chunk(text);
    const out = [];
    for (const piece of pieces) {
      const { text: safe, saved } = protect(piece);
      const res = String(await api.ai.quick(SYSTEM_PROMPT, safe)).trim();
      const { text: back, missing } = restore(res, saved);
      if (missing.length) console.warn('[card-translator] 사라진 보호 문구:', missing);
      // 앞뒤 공백·줄바꿈은 원문 모양을 따라감
      out.push(piece.match(/^\s*/)[0] + back + piece.match(/\s*$/)[0]);
    }
    return out.join('');
  }

  async function translateAll(onlyMissing) {
    if (busy || !state) return;
    busy = true; cancel = false;
    const targets = state.items.filter((it) => checked(it) && (!onlyMissing || !state.translations[JSON.stringify(it.path)]));
    let n = 0;
    try {
      for (const it of targets) {
        if (cancel) break;
        setStatus(`번역 중… ${++n}/${targets.length} · ${it.label}`);
        state.translations[JSON.stringify(it.path)] = await translateText(it.text);
        await saveProject();
        renderItems();
      }
      if (modal.querySelector('#ct-kw').checked) {
        const keys = [...new Set(collectKeywordSets(state.source, state.kind).flatMap((s) => s.keys))]
          .filter((k) => /[A-Za-z]/.test(k) && !(k in (state.keywordMap || {})));
        if (keys.length && !cancel) {
          setStatus(`키워드 ${keys.length}개 번역 중…`);
          const res = String(await api.ai.quick(KEYWORD_PROMPT, JSON.stringify(keys)));
          const m = res.match(/\{[\s\S]*\}/);
          state.keywordMap = { ...(state.keywordMap || {}), ...(m ? JSON.parse(m[0]) : {}) };
          await saveProject();
        }
      }
      setStatus(cancel ? '멈췄어요. 이어서 하려면 "남은 것 번역"을 눌러주세요.' : '번역 완료! 확인하고 내보내기를 눌러주세요 ✨');
    } catch (e) {
      console.error('[card-translator]', e);
      setStatus('오류가 났어요: ' + (e.message || e) + ' — 지금까지 번역한 건 저장되어 있어요.');
    } finally {
      busy = false;
    }
  }

  /* ── 불러오기 ── */
  async function openSource(json, fileName, pngBuf) {
    const kind = detectKind(json);
    if (!kind) { setStatus('캐릭터 카드나 월드 인포 형식이 아니에요 😢'); return; }
    const key = hash(JSON.stringify(json));
    const saved = await api.store.get('proj:' + key, null);
    state = {
      key, kind, source: json, fileName, pngBuf,
      items: collectItems(json, kind),
      translations: saved?.translations || {},
      keywordMap: saved?.keywordMap || null,
    };
    if (pngBuf) await savePng(key, pngBuf);
    await saveProject();
    renderItems();
    setStatus(`${titleOf(json, kind)} — 항목 ${state.items.length}개${saved ? ' (저장된 번역을 이어서 불러왔어요)' : ''}`);
  }

  async function openFile(file) {
    try {
      const buf = await file.arrayBuffer();
      if (/\.png$/i.test(file.name) || file.type === 'image/png') await openSource(readPngCard(buf), file.name, buf);
      else await openSource(JSON.parse(new TextDecoder().decode(buf)), file.name, null);
    } catch (e) {
      setStatus('파일을 읽지 못했어요: ' + e.message);
    }
  }

  // 현재 채팅에서 캐릭터 · 월드 인포 찾아보기 (드림랜드 내부 구조를 모르기 때문에 여러 이름을 시도)
  function findInChat() {
    const found = [];
    const seen = new WeakSet();
    const walk = (o, depth, label) => {
      if (!o || typeof o !== 'object' || seen.has(o) || depth > 4) return;
      seen.add(o);
      const kind = detectKind(o);
      if (kind) { found.push({ label, json: o }); return; }
      for (const k of Object.keys(o)) {
        if (/^(messages|msgs|swipes|history)$/i.test(k)) continue;
        try { walk(o[k], depth + 1, label ? label + '.' + k : k); } catch { /* 접근 불가 */ }
      }
    };
    try { walk(api.chat?.current?.(), 0, 'chat'); } catch { /* 없음 */ }
    for (const k of Object.keys(api)) {
      if (/char|card|world|lore|book/i.test(k)) try { walk(typeof api[k] === 'function' ? null : api[k], 0, 'api.' + k); } catch { /* 없음 */ }
    }
    return found;
  }

  /* ── 내보내기 ── */
  function download(data, name, type) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function exportFile() {
    if (!state) return;
    const kwOn = modal.querySelector('#ct-kw').checked;
    const out = buildTranslated(state.source, state.kind, state.translations, { keywordMap: kwOn ? state.keywordMap : null });
    const base = (state.fileName || titleOf(state.source, state.kind)).replace(/\.(png|json)$/i, '') + '_ko';
    let png = state.pngBuf;
    if (!png && state.kind !== 'world') {
      const b64 = await api.store.get('png:' + state.key, null);
      if (b64) png = fromB64(b64);
    }
    if (png && state.kind !== 'world') download(writePngCard(png, out), base + '.png', 'image/png');
    else download(JSON.stringify(out, null, 2), base + '.json', 'application/json');
    setStatus('내보냈어요! 드림랜드에 새로 임포트하면 원본과 따로 한국어판이 생겨요 🎉');
  }

  /* ── 화면 ── */
  const checks = new Map();
  const checked = (it) => checks.get(JSON.stringify(it.path)) !== false;
  const setStatus = (t) => { const s = modal?.querySelector('.ct-status'); if (s) s.textContent = t; };
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    for (const k of kids) n.append(k);
    return n;
  };

  function renderItems() {
    const box = modal?.querySelector('.ct-items');
    if (!box) return;
    box.replaceChildren();
    if (!state) return;
    let group = null;
    for (const it of state.items) {
      const pk = JSON.stringify(it.path);
      if (it.group !== group) { group = it.group; box.append(el('h4', { textContent: group })); }
      const cb = el('input', { type: 'checkbox', checked: checked(it) });
      cb.onchange = () => checks.set(pk, cb.checked);
      const ta = el('textarea', { value: state.translations[pk] || '', placeholder: '아직 번역 전이에요' });
      ta.onchange = async () => { state.translations[pk] = ta.value; await saveProject(); };
      const redo = el('button', { textContent: '다시', title: '이 항목만 다시 번역' });
      redo.onclick = async () => {
        if (busy) return;
        busy = true; setStatus('다시 번역 중… ' + it.label);
        try { ta.value = state.translations[pk] = await translateText(it.text); await saveProject(); setStatus('다시 번역했어요'); }
        catch (e) { setStatus('오류: ' + e.message); }
        finally { busy = false; }
      };
      box.append(el('div', { className: 'ct-item' },
        el('div', { className: 'ct-head' }, cb, el('b', { textContent: it.label }), redo),
        el('div', { className: 'ct-pair' }, el('pre', { textContent: it.text }), ta)));
    }
  }

  async function renderSaved() {
    const box = modal.querySelector('.ct-saved');
    const list = await loadProjects();
    box.replaceChildren(...list.map((p) => {
      const b = el('button', { textContent: `${p.title} (${p.done}/${p.total})` });
      b.onclick = async () => {
        const proj = await api.store.get('proj:' + p.key, null);
        if (!proj) return setStatus('저장된 데이터를 찾지 못했어요');
        const png = await api.store.get('png:' + p.key, null);
        await openSource(proj.source, proj.fileName, png ? fromB64(png) : null);
      };
      return b;
    }));
    if (!list.length) box.append(el('span', { textContent: '아직 없어요' }));
  }

  function openModal() {
    if (modal) { modal.hidden = false; return; }
    const file = el('input', { type: 'file', accept: '.png,.json,application/json,image/png', hidden: true });
    file.onchange = () => file.files[0] && openFile(file.files[0]);
    const btn = (text, fn) => { const b = el('button', { textContent: text }); b.onclick = fn; return b; };

    modal = el('div', { className: 'ct-overlay' },
      el('div', { className: 'ct-modal' },
        el('div', { className: 'ct-top' },
          el('b', { textContent: '🌐 카드 번역기 (영어 → 한국어)' }),
          btn('✕', () => { modal.hidden = true; })),
        el('div', { className: 'ct-bar' },
          btn('📂 파일 열기 (PNG/JSON)', () => file.click()),
          btn('💬 현재 채팅에서 찾기', async () => {
            const found = findInChat();
            if (!found.length) return setStatus('현재 채팅에서는 찾지 못했어요. 파일로 열어주세요 🙏');
            await openSource(found[0].json, null, null);
            if (found.length > 1) setStatus(`${found.length}개를 찾아서 첫 번째(${found[0].label})를 열었어요`);
          }),
          file),
        el('div', { className: 'ct-bar' },
          btn('▶ 전체 번역', () => translateAll(false)),
          btn('⏩ 남은 것 번역', () => translateAll(true)),
          btn('⏸ 멈춤', () => { cancel = true; }),
          btn('💾 번역본 내보내기', exportFile),
          el('label', {}, el('input', { type: 'checkbox', id: 'ct-kw' }), ' 월드 인포 키워드에 한국어 추가')),
        el('div', { className: 'ct-status', textContent: '캐릭터 카드나 월드 인포를 열어주세요.' }),
        el('details', {}, el('summary', { textContent: '저장된 번역본' }), el('div', { className: 'ct-saved' })),
        el('div', { className: 'ct-items' })));
    modal.querySelector('details').ontoggle = renderSaved;
    modal.onclick = (e) => { if (e.target === modal) modal.hidden = true; };
    document.body.append(modal);
    renderItems();
  }

  api.style(`
    .ct-overlay { position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; }
    .ct-overlay[hidden] { display: none; }
    .ct-modal { background: var(--bg, #1e1e24); color: var(--fg, #eee); width: min(1000px, 96vw); height: min(90vh, 900px); border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 10px 40px rgba(0,0,0,.4); }
    .ct-top { display: flex; justify-content: space-between; align-items: center; }
    .ct-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .ct-modal button { padding: 4px 10px; border-radius: 6px; border: 1px solid #8884; background: #8882; color: inherit; cursor: pointer; }
    .ct-status { font-size: .9em; opacity: .8; }
    .ct-saved { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 0; }
    .ct-items { overflow: auto; flex: 1; }
    .ct-items h4 { margin: 12px 0 4px; }
    .ct-item { border-top: 1px solid #8883; padding: 6px 0; }
    .ct-head { display: flex; gap: 6px; align-items: center; margin-bottom: 4px; }
    .ct-head b { flex: 1; }
    .ct-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .ct-pair pre, .ct-pair textarea { margin: 0; min-height: 80px; max-height: 260px; overflow: auto; white-space: pre-wrap; font: inherit; font-size: .88em; padding: 6px; border-radius: 6px; background: #8881; border: 1px solid #8883; color: inherit; resize: vertical; }
    @media (max-width: 700px) { .ct-pair { grid-template-columns: 1fr; } }
  `);

  api.command('translate', { help: '캐릭터 카드 · 월드 인포 번역기를 엽니다', run: openModal });
  api.panel({ title: '카드 번역기', icon: 'note', render: () => api.h('p', '/translate 를 입력하면 번역기가 열려요') });

  return () => { cancel = true; modal?.remove(); modal = null; };
}
