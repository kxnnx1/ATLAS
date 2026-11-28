// api-probe.js — 드림랜드 api 안에 무엇이 있는지 살펴보는 탐색용 확장
export const manifest = { id: 'api-probe', name: 'API 탐색기', version: '0.1.0', author: '나', description: 'api 구조와 현재 채팅 데이터 모양을 보여줍니다' };

// 객체의 모양(키와 타입)만 뽑아냅니다. 긴 글은 앞부분만 보여줘요.
function shape(v, depth = 0, seen = new WeakSet()) {
  if (v === null || v === undefined) return String(v);
  if (typeof v === 'function') return 'ƒ(' + v.length + ')';
  if (typeof v === 'string') return v.length > 40 ? JSON.stringify(v.slice(0, 40)) + `…(${v.length}자)` : JSON.stringify(v);
  if (typeof v !== 'object') return String(v);
  if (seen.has(v)) return '[순환]';
  seen.add(v);
  if (depth >= 3) return Array.isArray(v) ? `[배열 ${v.length}개]` : '{…}';
  if (Array.isArray(v)) return v.length ? [shape(v[0], depth + 1, seen), `…총 ${v.length}개`] : [];
  const out = {};
  for (const k of Object.keys(v)) out[k] = shape(v[k], depth + 1, seen);
  return out;
}

export function activate(api) {
  const report = () => JSON.stringify({
    api: shape(api),
    chatCurrent: shape(api.chat?.current?.()),
  }, null, 2);

  // /probe 를 입력하면 결과를 시스템 메시지로 남기고 콘솔에도 찍어요
  api.command('probe', {
    help: 'api 구조를 보여줍니다',
    run: () => {
      const r = report();
      console.log('[api-probe]', r);
      api.chat.addSystemMessage('```json\n' + r + '\n```');
      api.toast('탐색 결과를 남겼어요!');
    },
  });

  // 이벤트마다 어떤 데이터가 오는지도 콘솔에 기록해요
  for (const ev of ['ready', 'route', 'chat:open', 'prompt:ready']) {
    api.on(ev, (payload) => console.log('[api-probe] ' + ev, shape(payload)));
  }
}
