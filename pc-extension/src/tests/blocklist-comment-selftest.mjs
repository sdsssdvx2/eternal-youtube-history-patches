import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '..');
const read = name => fs.readFileSync(path.join(src, name), 'utf8');

// ---------------- Block list core ----------------
vm.runInThisContext(read('blocklist-core.js'));
const BL = globalThis.EYHBlocklistCore;
assert.ok(BL, 'block list core must load');

const empty = BL.compile({});
assert.equal(empty.active, false);
assert.equal(empty.match({ title: 'anything', channelName: 'x' }), null);

const bl = BL.compile({
  channels: [
    '@SpoilerChan', 'UCabcdefghijklmnopqrstuv', 'https://www.youtube.com/channel/UCzzzzzzzzzzzzzzzzzzzzzz',
    'https://www.youtube.com/@LinkHandle/videos', '정확한 채널', '# comment', '', '@spoilerchan'
  ],
  keywords: ['스포일러', 'Ｒｅａｃｔｉｏｎ', '/\\bmukbang\\b/', '/[unclosed/']
});
assert.equal(bl.active, true);
assert.equal(bl.counts.channels, 5, 'duplicate/comment/blank lines are dropped');
assert.equal(bl.counts.keywords, 3, 'invalid regex is reported, not compiled');
assert.equal(bl.errors.length, 1);
assert.equal(bl.match({ channelHref: '/@spoilerchan' })?.kind, 'channel', 'handle match is case-insensitive');
assert.equal(bl.match({ channelHref: '/channel/UCabcdefghijklmnopqrstuv' })?.kind, 'channel');
assert.equal(bl.match({ channelHref: 'https://www.youtube.com/channel/UCzzzzzzzzzzzzzzzzzzzzzz' })?.kind, 'channel');
assert.equal(bl.match({ channelHref: '/@LinkHandle' })?.kind, 'channel');
assert.equal(bl.match({ channelName: '  정확한   채널 ' })?.kind, 'channel', 'name match is whitespace-normalized');
assert.equal(bl.match({ channelName: 'SpoilerChan' })?.kind, 'channel', 'display name equal to a blocked handle');
assert.equal(bl.match({ channelName: '정확한 채널 팬' }), null, 'channel names match exactly, not by substring');
assert.equal(bl.match({ title: '오늘 스포일러 있음' })?.kind, 'keyword');
assert.equal(bl.match({ title: 'my reaction video' })?.kind, 'keyword', 'NFKC full-width keyword matches');
assert.equal(bl.match({ title: 'MUKBANG time' })?.kind, 'regex', 'regex gets the i flag');
assert.equal(bl.match({ title: 'mukbangers' }), null);
assert.equal(bl.match({ title: 'normal', channelName: 'other', channelHref: '/@other' }), null);
assert.equal(BL.compile({ enabled: false, channels: ['@x'] }).active, false, 'disabled list is inactive');
assert.notEqual(bl.signature, BL.compile({ channels: ['@x'] }).signature);
assert.equal(BL.channelEntryFromMeta({ channelHref: '/@Foo', channelName: 'Foo' }), '@Foo');
assert.equal(BL.channelEntryFromMeta({ channelHref: '/channel/UCabcdefghijklmnopqrstuv' }), 'UCabcdefghijklmnopqrstuv');
assert.equal(BL.channelEntryFromMeta({ channelName: 'Name Only' }), 'Name Only');
assert.equal(BL.channelEntryFromMeta({}), null);
assert.deepEqual(BL.addLine(['@a'], '@A'), ['@a'], 'addLine is case-insensitive idempotent');
assert.deepEqual(BL.addLine(['@a'], '@b'), ['@a', '@b']);

// ---------------- Static wiring contracts ----------------
const manifest = JSON.parse(read('manifest.json'));
const mainWorld = manifest.content_scripts.find(cs => cs.world === 'MAIN');
const isolated = manifest.content_scripts.find(cs => cs.world === 'ISOLATED');
assert.ok(manifest.permissions.includes('contextMenus'));
assert.ok(isolated.js.indexOf('blocklist-core.js') < isolated.js.indexOf('content.js'), 'block core loads before the renderer');
// 0.11.7: 댓글 찾기는 사용자가 쓰는 다른 확장(YCS)과 겹쳐 뺐다. 다시 넣지 말 것.
assert.ok(![...mainWorld.js, ...isolated.js].some(f => /comment-search/.test(f)));
assert.doesNotMatch(read('content.css'), /eyh-cs-|eyh-comment-panel/);
// 0.11.8: 오른쪽 클릭 차단 메뉴는 '유튜브 정리' 확장으로 옮겼다. 다시 넣지 말 것.
assert.doesNotMatch(read('background.js'), /contextMenus\??\.create/);
const content = read('content.js');
assert.match(content, /const boundVideoEls = new WeakSet\(\)/, 'video listeners are bound once per element');
assert.match(content, /boundVideoEls\.has\(el\)/);
assert.match(content, /function adPlaying\(\)/, 'ad playback must never be recorded as main-video progress');
assert.doesNotMatch(content, /await chrome\.storage\.local\.get\(\{ directWatchSeconds: 5 \}\)/, 'no storage read per timeupdate');
assert.match(content, /classList\.toggle\('eyh-blocked'/);
const background = read('background.js');
assert.match(background, /function deleteOutboxEntries/, 'outbox delete must not drop re-queued keys');
assert.match(background, /current\.token === entry\.token/);
assert.doesNotMatch(background, /deleteOutboxKeys\(entries\.map/);
const options = read('options.js');
assert.doesNotMatch(options, /active: true, currentWindow: true/, 'diagnostics must not target the options tab itself');
const css = read('content.css');
assert.match(css, /yt-lockup-view-model\.eyh-blocked/);

console.log('PASS block list core + v0.11 wiring contracts');
