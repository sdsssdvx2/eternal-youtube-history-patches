// 훑은 목록의 순서가 discoveredAt(→ lastSeenAt)에 남는지: 위(최근)일수록 크고, 한 줄에 1ms.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const src = fs.readFileSync(new URL('../maintenance.js', import.meta.url), 'utf8');
const ids = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'];
const store = {}, listeners = {}, timers = [], sent = [];
const win = {
  addEventListener: (t, f) => (listeners[t] ??= []).push(f),
  postMessage: m => {
    if (m.type !== 'EYH_REQUEST_HISTORY') return;
    const data = { source: 'eternal-youtube-history-page', target: 'eternal-youtube-history-content', type: 'EYH_HISTORY_RESULT',
      requestId: m.requestId, ok: true, records: ids.map(videoId => ({ videoId, historyDateLabel: '2026-12-22' })), pages: 1 };
    queueMicrotask(() => listeners.message.forEach(f => f({ source: win, data })));
  }
};
vm.runInNewContext(src, {
  window: win, console, crypto, location: { href: 'https://www.youtube.com/' },
  document: { visibilityState: 'visible', addEventListener() {} },
  setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout() {}, setInterval() {},
  chrome: {
    storage: { local: { get: async d => ({ ...d, ...Object.fromEntries(Object.keys(d).filter(k => k in store).map(k => [k, store[k]])) }), set: async o => { Object.assign(store, o); } }, onChanged: { addListener() {} } },
    runtime: { sendMessage: async m => { sent.push(m); return {}; }, onMessage: { addListener() {} } }
  }
});
const before = Date.now();
timers[0].f();
await new Promise(r => setTimeout(r, 50));
const records = sent.find(m => m.type === 'UPSERT_RECORDS').records;
assert.deepEqual([...records.map(r => r.videoId)], ids);
records.forEach((r, i) => assert.equal(records[0].discoveredAt - r.discoveredAt, i));
assert.ok(records[0].discoveredAt >= before && records[0].discoveredAt <= Date.now());
assert.match(fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8'), /\.map\(\(r, i\) => \(\{ \.\.\.r, source: 'youtube-history', preciseWatchedAt: null, discoveredAt: now - i \}\)\)/);
console.log('PASS history order');
