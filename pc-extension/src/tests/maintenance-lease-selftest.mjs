// 훑다가 탭이 닫히면 10분 뒤, 끝나면 1시간 뒤에 다시 도는지.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const src = fs.readFileSync(new URL('../maintenance.js', import.meta.url), 'utf8');
const MIN = 60_000;

async function run(answer) {
  const store = {}, listeners = {}, timers = [];
  const win = {
    addEventListener: (t, f) => (listeners[t] ??= []).push(f),
    postMessage: m => {
      if (m.type !== 'EYH_REQUEST_HISTORY' || answer === 'closed') return;
      const data = { source: 'eternal-youtube-history-page', target: 'eternal-youtube-history-content',
        type: 'EYH_HISTORY_RESULT', requestId: m.requestId, ok: answer === 'ok', error: 'x', records: [], pages: 1 };
      queueMicrotask(() => listeners.message.forEach(f => f({ source: win, data })));
    }
  };
  const ctx = {
    window: win, console, crypto, location: { href: 'https://www.youtube.com/' },
    document: { visibilityState: 'visible', addEventListener() {} },
    setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout() {}, setInterval() {},
    chrome: {
      storage: {
        local: { get: async d => ({ ...d, ...Object.fromEntries(Object.keys(d).filter(k => k in store).map(k => [k, store[k]])) }),
          set: async o => { Object.assign(store, o); } },
        onChanged: { addListener() {} }
      },
      runtime: { sendMessage: async () => ({}), onMessage: { addListener() {} } }
    }
  };
  vm.runInNewContext(src, ctx);
  const t = Date.now();
  timers[0].f();
  await new Promise(r => setTimeout(r, 50));
  return Math.round((store.eyhMaintenanceNextHistoryAt.nextAt - t) / MIN);
}
assert.equal(await run('closed'), 10);
assert.equal(await run('error'), 10);
assert.equal(await run('ok'), 60);
console.log('PASS maintenance lease');
