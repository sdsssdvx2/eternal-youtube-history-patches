(() => {
  const PAGE = 'eternal-youtube-history-page';
  const CONTENT = 'eternal-youtube-history-content';
  const WL = globalThis.EYHWatchLaterCore;
  const watchedCache = new Map();
  const progressCache = new Map();
  let watchedDisplayMode = 'dim';
  let watchedMinProgressPct = 0;
  let watchedThumbnailOpacityPct = 65;
  let watchedThumbnailGrayscale = false;
  let watchedLinkCardInfo = false;
  let pendingHistory = new Map();
  const pendingWatchLater = new Map();
  const watchLaterAutoAttempted = new Map();
  let watchLaterAutoCleanupEnabled = false;
  let watchLaterCleanupMinProgressPct = 60;
  let watchLaterCleanupInFlight = null;
  let lastAutoPageCleanupKey = '';
  let headerMountTimer = null;
  let lastCleanupSummary = null;
  let scanTimer = null;
  let currentVideoId = null;
  let currentVideoEl = null;
  let directTimer = null;
  let directRecorded = false;
  let lastProgressSent = null;
  let activeSyncInFlight = null;
  let lastActiveSyncRequestAt = 0;

  const clamp = value => Math.max(0, Math.min(100, Number(value) || 0));

  function surfaceKey() {
    const path = location.pathname;
    const query = new URLSearchParams(location.search);
    if (path.startsWith('/shorts/')) return 'shorts';
    if (path === '/watch') return 'watch';
    if (path === '/results') return 'search';
    if (path.startsWith('/feed/subscriptions')) return 'subscriptions';
    if (path.startsWith('/feed/history')) return 'history';
    if (path.startsWith('/feed/playlists')) return 'playlists';
    if (path === '/feed/you' || path.startsWith('/feed/library')) return 'library';
    if (path === '/playlist') {
      const list = query.get('list') || '';
      if (list === 'WL') return 'watch_later';
      if (list === 'LL') return 'liked';
      return 'playlist_detail';
    }
    if (/^\/(?:@[^/]+|channel\/|c\/|user\/)/.test(path)) return 'channel';
    if (path === '/' || path === '') return 'home';
    return 'other';
  }

  function normalizeProfile(profile, fallbackMode = 'dim', fallbackThreshold = 0) {
    if (!profile || typeof profile !== 'object') {
      const threshold = clamp(fallbackThreshold);
      return {
        dimEnabled: fallbackMode === 'dim',
        hideEnabled: fallbackMode === 'hide',
        linkedThresholds: true,
        sharedThreshold: threshold,
        dimThreshold: threshold,
        hideThreshold: threshold
      };
    }
    return {
      dimEnabled: Boolean(profile.dimEnabled),
      hideEnabled: Boolean(profile.hideEnabled),
      linkedThresholds: profile.linkedThresholds !== false,
      sharedThreshold: clamp(profile.sharedThreshold),
      dimThreshold: clamp(profile.dimThreshold),
      hideThreshold: clamp(profile.hideThreshold)
    };
  }

  function effectivePresentation(profile) {
    if (profile.hideEnabled) {
      return { mode: 'hide', threshold: profile.linkedThresholds ? profile.sharedThreshold : profile.hideThreshold };
    }
    if (profile.dimEnabled) {
      return { mode: 'dim', threshold: profile.linkedThresholds ? profile.sharedThreshold : profile.dimThreshold };
    }
    return { mode: 'none', threshold: 0 };
  }

  function normalizeProgressPct(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(100, n));
  }

  function currentVideoProgressPct(el = currentVideoEl) {
    const duration = Number(el?.duration || 0);
    const current = Number(el?.currentTime || 0);
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(current) || current < 0) return null;
    return normalizeProgressPct((current / duration) * 100);
  }

  async function syncServerWhileActive({ force = false } = {}) {
    if (document.visibilityState === 'hidden') return null;
    const now = Date.now();
    if (!force && now - lastActiveSyncRequestAt < 60_000) return null;
    if (activeSyncInFlight) return activeSyncInFlight;
    lastActiveSyncRequestAt = now;
    activeSyncInFlight = chrome.runtime.sendMessage({ type: 'ACTIVE_YOUTUBE_SYNC', force })
      .then(result => {
        if (Number(result?.pulled?.imported || 0) > 0) {
          watchedCache.clear();
          progressCache.clear();
          scheduleScan();
        }
        return result;
      })
      .catch(() => null)
      .finally(() => { activeSyncInFlight = null; });
    return activeSyncInFlight;
  }

  async function loadDisplaySettings() {
    const v = await chrome.storage.local.get({
      watchedDisplayMode: 'dim',
      watchedMinProgressPct: 0,
      watchedSurfaceDefaultProfile: null,
      watchedSurfaceProfiles: {},
      watchedThumbnailOpacityPct: 65,
      watchedThumbnailGrayscale: false,
      watchedLinkCardInfo: false,
      watchLaterAutoCleanupEnabled: false,
      watchLaterCleanupMinProgressPct: 60
    });
    const legacyMode = ['dim', 'hide', 'none'].includes(v.watchedDisplayMode) ? v.watchedDisplayMode : 'dim';
    const defaults = normalizeProfile(v.watchedSurfaceDefaultProfile, legacyMode, v.watchedMinProgressPct);
    const profiles = v.watchedSurfaceProfiles && typeof v.watchedSurfaceProfiles === 'object'
      ? v.watchedSurfaceProfiles : {};
    const key = surfaceKey();
    const profile = normalizeProfile(
      Object.prototype.hasOwnProperty.call(profiles, key) ? profiles[key] : defaults,
      legacyMode,
      v.watchedMinProgressPct
    );
    const presentation = key === 'shorts' ? { mode: 'none', threshold: 0 } : effectivePresentation(profile);
    watchedDisplayMode = presentation.mode;
    watchedMinProgressPct = presentation.threshold;
    watchedThumbnailOpacityPct = Math.max(10, Math.min(100, Number(v.watchedThumbnailOpacityPct) || 65));
    watchedThumbnailGrayscale = Boolean(v.watchedThumbnailGrayscale);
    watchedLinkCardInfo = Boolean(v.watchedLinkCardInfo);
    watchLaterAutoCleanupEnabled = Boolean(v.watchLaterAutoCleanupEnabled);
    watchLaterCleanupMinProgressPct = Math.max(1, Math.min(100, Number(v.watchLaterCleanupMinProgressPct) || 60));
    document.documentElement.style.setProperty('--eyh-watched-opacity', String(watchedThumbnailOpacityPct / 100));
    updateHeaderControls();
  }

  globalThis.EYHApplySurfacePresentation = ({ mode, threshold = null } = {}) => {
    if (!['dim', 'hide', 'none'].includes(mode)) return;
    watchedDisplayMode = mode;
    if (threshold !== null && threshold !== undefined && Number.isFinite(Number(threshold))) {
      watchedMinProgressPct = clamp(threshold);
    }
    updateHeaderControls();
    scheduleScan(0);
  };

  function nativeProgressPct(container) {
    if (!container?.querySelector) return null;
    const progressEl = container.querySelector(
      'ytd-thumbnail-overlay-resume-playback-renderer #progress, ' +
      'yt-thumbnail-overlay-progress-bar-view-model [style*="width"], ' +
      '[class*="progress"][style*="width"], [id*="progress"][style*="width"], progress'
    );
    if (!progressEl) return null;
    const aria = normalizeProgressPct(progressEl.getAttribute?.('aria-valuenow'));
    if (aria != null) return aria;
    if (progressEl.tagName === 'PROGRESS') {
      const value = Number(progressEl.value);
      const max = Number(progressEl.max || 100);
      if (Number.isFinite(value) && Number.isFinite(max) && max > 0) return normalizeProgressPct((value / max) * 100);
    }
    const style = progressEl.getAttribute?.('style') || '';
    const m = style.match(/width\s*:\s*([0-9.]+)%/i);
    if (m) return normalizeProgressPct(m[1]);
    const width = parseFloat(getComputedStyle(progressEl).width);
    const parentWidth = parseFloat(getComputedStyle(progressEl.parentElement).width);
    if (Number.isFinite(width) && Number.isFinite(parentWidth) && parentWidth > 0) return normalizeProgressPct((width / parentWidth) * 100);
    return null;
  }

  function videoIdFromUrl(raw = location.href) {
    try {
      const u = new URL(raw, location.origin);
      if (u.pathname === '/watch') {
        const id = u.searchParams.get('v');
        return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null;
      }
      const m = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})/);
      return m?.[1] || null;
    } catch { return null; }
  }

  function titleAndChannel() {
    const title = document.querySelector('h1 yt-formatted-string, h1.title, #title h1')?.textContent?.trim() || document.title.replace(/\s*-\s*YouTube\s*$/, '').trim() || null;
    const channelName = document.querySelector('ytd-watch-metadata #channel-name a, #owner #channel-name a, ytd-channel-name a')?.textContent?.trim() || null;
    const channelHref = document.querySelector('ytd-watch-metadata #channel-name a, #owner #channel-name a, ytd-channel-name a')?.getAttribute('href') || '';
    const channelId = channelHref.match(/^\/channel\/(UC[A-Za-z0-9_-]+)/)?.[1] || null;
    return { title, channelName, channelId };
  }

  async function recordDirectWatch(videoId) {
    if (!videoId || videoId !== videoIdFromUrl() || directRecorded) return;
    directRecorded = true;
    const meta = titleAndChannel();
    const watchedAt = Date.now();
    const progressPct = currentVideoProgressPct();
    await chrome.runtime.sendMessage({
      type: 'UPSERT_WATCH',
      records: [{ videoId, ...meta, source: 'pc-direct', preciseWatchedAt: watchedAt, discoveredAt: watchedAt, historyDateLabel: null, maxProgressPct: progressPct }],
      events: [{ eventId: `pc-direct:${crypto.randomUUID()}`, videoId, ...meta, source: 'pc-direct', watchedAt, discoveredAt: watchedAt, historyDateLabel: null }]
    });
    watchedCache.set(videoId, true);
    if (progressPct != null) { progressCache.set(videoId, progressPct); lastProgressSent = progressPct; }
    scheduleScan();
  }

  // One set of listeners per <video> element. YouTube reuses the same element across SPA
  // navigations; binding fresh closures on every navigation used to accumulate N timeupdate
  // handlers (each doing a storage read ~4x/s) over a long session.
  const boundVideoEls = new WeakSet();
  let directWatchSecondsCached = 5;
  chrome.storage.local.get({ directWatchSeconds: 5 })
    .then(v => { directWatchSecondsCached = Math.max(1, Number(v.directWatchSeconds) || 5); }).catch(() => {});

  function adPlaying() {
    // Pre/mid-roll ads play in the same <video>; their currentTime/duration must never be
    // recorded as progress of the main video (it could push a never-watched video over the
    // Watch Later cleanup threshold).
    return Boolean(document.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting'));
  }

  async function onVideoTick(el) {
    const vid = currentVideoId;
    if (!vid || el !== currentVideoEl || vid !== videoIdFromUrl() || adPlaying()) return;
    if (!directRecorded && !el.paused && Number(el.currentTime || 0) >= directWatchSecondsCached) await recordDirectWatch(vid).catch(() => {});
    if (!directRecorded || currentVideoId !== vid) return;
    const pct = currentVideoProgressPct(el);
    if (pct != null && (lastProgressSent == null || pct >= lastProgressSent + 5 || (pct >= 99.5 && lastProgressSent < 99.5))) {
      lastProgressSent = pct;
      progressCache.set(vid, Math.max(progressCache.get(vid) ?? 0, pct));
      chrome.runtime.sendMessage({ type: 'UPDATE_PROGRESS', entries: [{ videoId: vid, progressPct: pct }] }).catch(() => {});
      maybeAutoRemoveCurrentFromWatchLater(vid, pct).catch(() => {});
    }
  }

  function onVideoEnded(el) {
    const vid = currentVideoId;
    if (!vid || el !== currentVideoEl || vid !== videoIdFromUrl() || adPlaying() || !directRecorded) return;
    lastProgressSent = 100; progressCache.set(vid, 100);
    chrome.runtime.sendMessage({ type: 'UPDATE_PROGRESS', entries: [{ videoId: vid, progressPct: 100 }] }).catch(() => {});
    maybeAutoRemoveCurrentFromWatchLater(vid, 100).catch(() => {}); scheduleScan();
  }

  async function bindVideoWatcher() {
    const vid = videoIdFromUrl();
    if (!vid) { currentVideoId = null; currentVideoEl = null; directRecorded = false; lastProgressSent = null; clearTimeout(directTimer); return; }
    const el = document.querySelector('video.html5-main-video, video');
    if (!el || (currentVideoId === vid && currentVideoEl === el)) return;
    currentVideoId = vid; currentVideoEl = el; directRecorded = false; lastProgressSent = null; clearTimeout(directTimer);
    if (!boundVideoEls.has(el)) {
      boundVideoEls.add(el);
      const onTime = () => onVideoTick(el).catch(() => {});
      el.addEventListener('timeupdate', onTime, { passive: true });
      el.addEventListener('playing', onTime, { passive: true });
      el.addEventListener('ended', () => onVideoEnded(el), { passive: true });
    }
    directTimer = setTimeout(() => onVideoTick(el).catch(() => {}), 7000);
  }

  function idFromAnchor(a) {
    const href = a?.getAttribute?.('href');
    if (!href) return null;
    return videoIdFromUrl(new URL(href, location.origin).href);
  }

  // Live youtube.com (2026-11-15): a Shorts tile is ytm-shorts-lockup-view-model-v2 wrapping an inner
  // ytm-shorts-lockup-view-model. closest() returns the inner one, and hiding only that left an empty
  // 398px tile. Always act on the outer v2 wrapper when there is one.
  function outerShorts(node) {
    if (node?.tagName === 'YTM-SHORTS-LOCKUP-VIEW-MODEL') return node.parentElement?.closest?.('ytm-shorts-lockup-view-model-v2') || node;
    return node;
  }

  const CARD_SELECTOR = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, ytd-playlist-video-renderer, ytd-reel-item-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-rich-grid-media, ytd-thumbnail';
  function candidateContainer(a) {
    return outerShorts(a.closest(CARD_SELECTOR)) || a.parentElement;
  }

  // ---- Channel / keyword block list (BlockTube-style; rendered by this single card renderer) ----
  const BL = globalThis.EYHBlocklistCore;
  const BLOCK_SURFACES = new Set(['home', 'search', 'subscriptions', 'watch', 'other']);
  let blockMatcher = BL ? BL.compile({}) : null;
  let lastContextTarget = null;
  let lastContextAt = 0;

  async function loadBlocklist() {
    if (!BL) return;
    const v = await chrome.storage.local.get({ eyhBlockEnabled: true, eyhBlockChannels: [], eyhBlockKeywords: [] });
    const next = BL.compile({ enabled: v.eyhBlockEnabled !== false, channels: v.eyhBlockChannels, keywords: v.eyhBlockKeywords });
    if (blockMatcher?.signature !== next.signature) {
      blockMatcher = next;
      for (const node of document.querySelectorAll('.eyh-blocked')) node.classList.remove('eyh-blocked');
      scheduleScan(0);
    }
  }

  const CARD_ROOT_SELECTOR = 'ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, ytd-reel-item-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytm-shorts-lockup-view-model';
  function cardRoot(node) {
    return node?.closest?.('ytd-rich-item-renderer') || outerShorts(node?.closest?.(CARD_ROOT_SELECTOR)) || null;
  }

  function cardMeta(root, anchor = null) {
    if (!root?.querySelector) return {};
    const titleEl = root.querySelector('#video-title, a#video-title-link, .yt-lockup-metadata-view-model__title, .yt-lockup-metadata-view-model-wiz__title, h3 a, h3');
    const title = (titleEl?.textContent || titleEl?.getAttribute?.('title') || anchor?.getAttribute?.('title') || '').trim();
    const channelLink = root.querySelector('ytd-channel-name a, #channel-name a, a[href^="/@"], a[href^="/channel/"], a[href*="youtube.com/@"]');
    const channelHref = channelLink?.getAttribute('href') || '';
    const channelName = (channelLink?.textContent
      || root.querySelector('ytd-channel-name #text, #channel-name #text, .yt-content-metadata-view-model__metadata-text, .yt-content-metadata-view-model-wiz__metadata-text')?.textContent
      || '').trim();
    return { title, channelName, channelHref };
  }

  // Anchors that are not cards: player chrome, comment timestamps (watch?v=…&lc=…), our own UI.
  function isNonCardAnchor(a) {
    const href = a.getAttribute('href') || '';
    // 12-23: 댓글 검색 확장(YCS)처럼 ytd-comments 밖에 그려진 댓글도 있다. 카드 안이 아니고 글자가 '1:06:19' 같은
    // 시각뿐인 링크는 재생 시각이지 영상 카드가 아니다 — 카드로 보면 부모(댓글 한 줄)가 통째로 흐려지고 회색이 된다.
    if (/^\s*(?:\d{1,3}:)?\d{1,3}:\d{2}\s*$/.test(a.textContent || '') && !a.querySelector('img, yt-image, ytd-thumbnail') && !a.closest(CARD_SELECTOR)) return true;
    return href.includes('lc=') || Boolean(a.closest('ytd-comments, #movie_player, ytd-masthead, #eyh-comment-panel, #eyh-inline-settings-panel, ytd-engagement-panel-section-list-renderer'));
  }

  const renderKeyByContainer = new WeakMap();
  const blockKeyByRoot = new WeakMap();

  async function scanAndMark() {
    scanTimer = null;
    const map = new Map();
    for (const a of document.querySelectorAll('a[href*="watch?v="], a[href^="/shorts/"]')) {
      if (isNonCardAnchor(a)) continue;
      const id = idFromAnchor(a); if (!id) continue; if (!map.has(id)) map.set(id, []); map.get(id).push(a);
    }
    const unknown = [...map.keys()].filter(id => !watchedCache.has(id));
    if (unknown.length) {
      try {
        const resp = await chrome.runtime.sendMessage({ type: 'CHECK_WATCHED', ids: unknown });
        for (const id of unknown) { watchedCache.set(id, Boolean(resp?.watched?.[id])); progressCache.set(id, normalizeProgressPct(resp?.progress?.[id])); }
      } catch {}
    }
    const blocking = Boolean(blockMatcher?.active) && BLOCK_SURFACES.has(surfaceKey());
    const blockSig = blocking ? blockMatcher.signature : '';
    const presentationKey = `${watchedDisplayMode}|${watchedMinProgressPct}|${watchedLinkCardInfo}|${watchedThumbnailGrayscale}`;
    for (const [id, anchors] of map) {
      const watched = watchedCache.get(id) === true;
      const storedProgress = normalizeProgressPct(progressCache.get(id));
      const renderKey = `${id}|${watched}|${storedProgress}|${presentationKey}`;
      for (const a of anchors) {
        const c = candidateContainer(a); if (!c) continue;
        const cached = renderKeyByContainer.get(c);
        // YouTube's view-model renderers may rewrite `class` on re-render, so a cache hit also
        // requires our classes to still be present.
        if (!cached || cached.key !== renderKey || c.classList.contains('eyh-watched') !== cached.dimmed || c.classList.contains('eyh-hidden') !== cached.hidden) {
          const cardProgress = watched ? nativeProgressPct(c) : null;
          const effectiveProgress = storedProgress == null ? cardProgress : (cardProgress == null ? storedProgress : Math.max(storedProgress, cardProgress));
          const matchesProgress = watchedMinProgressPct <= 0 || (effectiveProgress != null && effectiveProgress >= watchedMinProgressPct);
          const matches = watched && matchesProgress && watchedDisplayMode !== 'none';
          const dimmed = matches && watchedDisplayMode === 'dim';
          c.classList.toggle('eyh-watched', dimmed); c.classList.toggle('eyh-watched-linked', dimmed && watchedLinkCardInfo);
          c.classList.toggle('eyh-watched-grayscale', dimmed && watchedThumbnailGrayscale); c.classList.toggle('eyh-hidden', matches && watchedDisplayMode === 'hide');
          c.dataset.eyhVideoId = id;
          if (effectiveProgress != null) c.dataset.eyhProgressPct = String(Math.round(effectiveProgress)); else delete c.dataset.eyhProgressPct;
          renderKeyByContainer.set(c, { key: renderKey, dimmed, hidden: matches && watchedDisplayMode === 'hide' });
        }
        if (blocking) {
          const root = cardRoot(a);
          if (root) {
            const blockKey = `${id}|${blockSig}`;
            const prev = blockKeyByRoot.get(root);
            if (!prev || prev.key !== blockKey || root.classList.contains('eyh-blocked') !== prev.blocked) {
              const meta = cardMeta(root, a);
              const blocked = Boolean(blockMatcher.match(meta));
              root.classList.toggle('eyh-blocked', blocked);
              // Lazily rendered metadata: re-check on the next scan until channel info exists.
              if (blocked || meta.channelName || meta.channelHref) blockKeyByRoot.set(root, { key: blockKey, blocked });
            }
          }
        }
      }
    }
    bindVideoWatcher().catch(() => {});
  }

  async function blockFromContextMenu(linkUrl) {
    if (!BL) return { ok: false };
    let entry = null;
    let label = null;
    const handle = BL.handleFromHref(linkUrl);
    const channelId = BL.channelIdFromHref(linkUrl);
    if (handle || channelId) { entry = handle || channelId; label = entry; }
    else if (lastContextTarget && Date.now() - lastContextAt < 60_000) {
      const meta = cardMeta(cardRoot(lastContextTarget));
      entry = BL.channelEntryFromMeta(meta);
      label = meta.channelName || entry;
    }
    if (!entry) { alert('이 항목에서 채널 정보를 찾지 못했습니다. 채널 이름이나 아바타를 우클릭해 보세요.'); return { ok: false }; }
    if (!confirm(`'${label}' 채널을 Eternal 차단 목록에 추가할까요?\n(확장 설정 › 채널·키워드 차단에서 언제든 해제할 수 있습니다.)`)) return { ok: false, cancelled: true };
    const v = await chrome.storage.local.get({ eyhBlockChannels: [] });
    await chrome.storage.local.set({ eyhBlockChannels: BL.addLine(v.eyhBlockChannels, entry), eyhBlockEnabled: true });
    setHeaderStatus(`차단됨: ${label}`);
    return { ok: true, entry };
  }

  document.addEventListener('contextmenu', event => { lastContextTarget = event.target; lastContextAt = Date.now(); }, true);

  function scheduleScan(delayMs = 650) {
    if (document.visibilityState === 'hidden') return;
    const delay = Math.max(0, Number(delayMs) || 0);
    if (scanTimer) {
      if (delay > 0) return;
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    scanTimer = setTimeout(scanAndMark, delay);
  }

  function requestWatchLater(type, payload = {}, timeoutMs = 600000) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pendingWatchLater.delete(requestId); reject(new Error('Watch Later 요청 시간이 초과되었습니다. YouTube 페이지를 새로고침한 뒤 다시 시도하세요.')); }, timeoutMs);
      pendingWatchLater.set(requestId, { resolve, reject, timeout, type });
      window.postMessage({ source: CONTENT, target: PAGE, type, requestId, ...payload }, '*');
    });
  }

  function isWatchLaterPage() { return Boolean(WL?.isWatchLaterUrl?.(location.href)) && location.pathname === '/playlist'; }
  function displayModeLabel(mode) { return mode === 'hide' ? '숨김' : mode === 'none' ? '표시' : '흐림'; }

  function setHeaderStatus(text, kind = '') {
    const status = document.querySelector('#eyh-header-status'); if (!status) return;
    status.textContent = text || ''; status.dataset.kind = kind || '';
    if (text) { const token = String(Date.now()); status.dataset.token = token; setTimeout(() => { if (status.dataset.token === token) status.textContent = ''; }, kind === 'error' ? 12000 : 7000); }
  }

  function updateHeaderControls() {
    const root = document.querySelector('#eyh-header-controls'); if (!root) return;
    for (const b of root.querySelectorAll('button[data-eyh-mode]')) { const active = b.dataset.eyhMode === watchedDisplayMode; b.classList.toggle('eyh-active', active); b.setAttribute('aria-pressed', active ? 'true' : 'false'); }
    const cleanup = root.querySelector('#eyh-watch-later-cleanup');
    if (cleanup) { cleanup.hidden = !isWatchLaterPage(); cleanup.textContent = `${watchLaterCleanupMinProgressPct}%+ 정리`; cleanup.title = `Eternal 진행률 ${watchLaterCleanupMinProgressPct}% 이상인 나중에 볼 동영상 제거`; }
    const auto = root.querySelector('#eyh-watch-later-auto');
    if (auto) { auto.hidden = !isWatchLaterPage(); auto.textContent = watchLaterAutoCleanupEnabled ? '자동✓' : '자동'; auto.classList.toggle('eyh-active', watchLaterAutoCleanupEnabled); auto.title = watchLaterAutoCleanupEnabled ? `자동 정리 켜짐 (${watchLaterCleanupMinProgressPct}% 이상)` : '나중에 볼 동영상 자동 정리 켜기'; }
  }

  function findHeaderMount() { return document.querySelector('ytd-masthead #end, ytd-masthead #buttons, #masthead-container #end, #masthead #end'); }

  function ensureHeaderControls() {
    let root = document.querySelector('#eyh-header-controls'); const mount = findHeaderMount(); if (!mount) return false;
    if (root && root.parentElement !== mount) root.remove(); root = document.querySelector('#eyh-header-controls');
    if (!root) {
      root = document.createElement('div'); root.id = 'eyh-header-controls'; root.setAttribute('role', 'group'); root.setAttribute('aria-label', 'Eternal YouTube History');
      const brand = document.createElement('span'); brand.className = 'eyh-header-brand'; brand.textContent = 'Eternal'; root.appendChild(brand);
      for (const [mode, label] of [['none','표시'], ['dim','흐림'], ['hide','숨김']]) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'eyh-header-button'; b.dataset.eyhMode = mode; b.textContent = label; b.title = `시청 영상 ${label}`;
        b.addEventListener('click', () => {
          if (typeof globalThis.EYHChooseSurfaceMode === 'function') globalThis.EYHChooseSurfaceMode(mode);
          else globalThis.EYHApplySurfacePresentation?.({ mode, threshold: null });
        });
        root.appendChild(b);
      }
      const auto = document.createElement('button'); auto.type = 'button'; auto.id = 'eyh-watch-later-auto'; auto.className = 'eyh-header-button eyh-wl-only';
      auto.addEventListener('click', async () => { watchLaterAutoCleanupEnabled = !watchLaterAutoCleanupEnabled; await chrome.storage.local.set({ watchLaterAutoCleanupEnabled }).catch(() => {}); lastAutoPageCleanupKey = ''; updateHeaderControls(); setHeaderStatus(watchLaterAutoCleanupEnabled ? 'Watch Later 자동 정리 켜짐' : '자동 정리 꺼짐'); if (watchLaterAutoCleanupEnabled) maybeAutoCleanupWatchLaterPage().catch(() => {}); }); root.appendChild(auto);
      const cleanup = document.createElement('button'); cleanup.type = 'button'; cleanup.id = 'eyh-watch-later-cleanup'; cleanup.className = 'eyh-header-button eyh-cleanup-button eyh-wl-only'; cleanup.addEventListener('click', () => cleanupWatchLater({ manual: true }).catch(error => setHeaderStatus(`정리 실패: ${error.message}`, 'error'))); root.appendChild(cleanup);
      const status = document.createElement('span'); status.id = 'eyh-header-status'; status.setAttribute('aria-live', 'polite'); root.appendChild(status); mount.prepend(root);
    }
    updateHeaderControls(); return true;
  }

  function scheduleHeaderMount() { if (headerMountTimer) return; headerMountTimer = setTimeout(() => { headerMountTimer = null; ensureHeaderControls(); }, 250); }

  async function readProgressForIds(ids) {
    const progress = {}, watched = {}; const clean = [...new Set((ids || []).filter(id => /^[A-Za-z0-9_-]{11}$/.test(id || '')) )];
    for (let i = 0; i < clean.length; i += 400) { const chunk = clean.slice(i, i + 400); const result = await chrome.runtime.sendMessage({ type: 'CHECK_WATCHED', ids: chunk }); Object.assign(progress, result?.progress || {}); Object.assign(watched, result?.watched || {}); }
    return { progress, watched };
  }

  async function cleanupWatchLater({ manual = false } = {}) {
    if (watchLaterCleanupInFlight) return watchLaterCleanupInFlight;
    watchLaterCleanupInFlight = (async () => {
      setHeaderStatus('Watch Later 확인 중…'); await syncServerWhileActive({ force: true }).catch(() => null);
      const listed = await requestWatchLater('EYH_WL_LIST_REQUEST', { maxPages: 100 }); const entries = listed.entries || []; const ledger = await readProgressForIds(entries.map(e => e.videoId)); const progress = {};
      for (const e of entries) if (ledger.watched?.[e.videoId] === true) progress[e.videoId] = ledger.progress?.[e.videoId];
      const qualified = WL?.qualifyCleanup?.(entries, progress, watchLaterCleanupMinProgressPct) || [];
      lastCleanupSummary = { at: Date.now(), threshold: watchLaterCleanupMinProgressPct, scanned: entries.length, qualified: qualified.length, removed: 0, manual, pages: listed.pages || 0 };
      if (!qualified.length) { setHeaderStatus(`${entries.length}개 확인 · ${watchLaterCleanupMinProgressPct}%+ 대상 없음`); return { ...lastCleanupSummary, failures: [] }; }
      if (manual) {
        const preview = qualified.slice(0, 5).map(e => `${e.videoId} (${Math.round(e.progressPct)}%)`).join('\n'); const more = qualified.length > 5 ? `\n외 ${qualified.length - 5}개` : '';
        if (!confirm(`Eternal 진행률 ${watchLaterCleanupMinProgressPct}% 이상인 나중에 볼 동영상 ${qualified.length}개를 제거할까요?\n\n${preview}${more}`)) { setHeaderStatus('정리를 취소했습니다.'); return { ...lastCleanupSummary, cancelled: true, failures: [] }; }
      }
      setHeaderStatus(`${qualified.length}개 정리 중…`);
      const result = await requestWatchLater('EYH_WL_REMOVE_REQUEST', { entries: qualified.map(({ videoId, setVideoId }) => ({ videoId, setVideoId })) });
      lastCleanupSummary.removed = Number(result.removed || 0); lastCleanupSummary.failures = result.failures || []; const failCount = lastCleanupSummary.failures.length;
      setHeaderStatus(failCount ? `${lastCleanupSummary.removed}개 제거 · ${failCount}개 실패` : `${lastCleanupSummary.removed}개 제거 완료`, failCount ? 'error' : ''); scheduleScan(); return { ...lastCleanupSummary };
    })().finally(() => { watchLaterCleanupInFlight = null; updateHeaderControls(); });
    return watchLaterCleanupInFlight;
  }

  async function maybeAutoCleanupWatchLaterPage() {
    if (!watchLaterAutoCleanupEnabled || !isWatchLaterPage()) return;
    const key = `${location.pathname}?list=WL:${watchLaterCleanupMinProgressPct}`; if (lastAutoPageCleanupKey === key) return; lastAutoPageCleanupKey = key;
    try { await cleanupWatchLater({ manual: false }); } catch (error) { lastAutoPageCleanupKey = ''; setHeaderStatus(`자동 정리 실패: ${error.message}`, 'error'); }
  }

  async function maybeAutoRemoveCurrentFromWatchLater(videoId, progressPct) {
    if (!watchLaterAutoCleanupEnabled || !WL) return; const id = WL.normalizeVideoId(videoId); const pct = WL.normalizeProgressPct(progressPct); if (!id || pct == null || pct < watchLaterCleanupMinProgressPct) return;
    const previous = watchLaterAutoAttempted.get(id) || 0; if (Date.now() - previous < 30 * 60 * 1000) return; watchLaterAutoAttempted.set(id, Date.now());
    try { const result = await requestWatchLater('EYH_WL_REMOVE_ONE_REQUEST', { videoId: id }, 120000); if (Number(result.removed || 0) > 0) setHeaderStatus(`Watch Later에서 제거 (${Math.round(pct)}%)`); }
    catch (error) { watchLaterAutoAttempted.delete(id); console.debug('[Eternal] Watch Later auto-remove deferred:', error); }
  }

  async function getPageDiagnostics() {
    const bridge = await requestWatchLater('EYH_WL_DIAGNOSTIC_REQUEST', {}, 15000).catch(error => ({ ok: false, error: error.message }));
    return { version: chrome.runtime.getManifest().version, url: location.href, visibility: document.visibilityState, surfaceKey: surfaceKey(), watchedDisplayMode, watchedMinProgressPct, watchedCacheSize: watchedCache.size, progressCacheSize: progressCache.size, watchLaterAutoCleanupEnabled, watchLaterCleanupMinProgressPct, isWatchLaterPage: isWatchLaterPage(), headerMounted: Boolean(document.querySelector('#eyh-header-controls')), headerMountFound: Boolean(findHeaderMount()), cleanupInFlight: Boolean(watchLaterCleanupInFlight), lastCleanupSummary, bridge: bridge?.diagnostics || bridge };
  }

  function normalizeHistoryDateLabel(raw) {
    const s = String(raw || '').replace(/\s+/g, ' ').trim(); if (!s) return null; const now = new Date(); const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    if (/^오늘$/i.test(s)) return ymd(now); if (/^어제$/i.test(s)) { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1); return ymd(d); }
    let m = s.match(/(?:(\d{4})\s*[.\-/년]\s*)?(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/); if (!m) return s;
    let year = m[1] ? Number(m[1]) : now.getFullYear(); const month = Number(m[2]); const day = Number(m[3]); if (!m[1]) { const candidate = new Date(year, month - 1, day); if (candidate.getTime() > now.getTime() + 7 * 86400000) year -= 1; }
    if (month < 1 || month > 12 || day < 1 || day > 31) return s; return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  }

  function historyDateLabelFromCard(card) {
    const section = card?.closest?.('ytd-item-section-renderer'); const candidates = [section?.querySelector?.('ytd-item-section-header-renderer #title'), section?.querySelector?.('ytd-item-section-header-renderer yt-formatted-string'), section?.querySelector?.('#header ytd-item-section-header-renderer'), section?.querySelector?.(':scope > #header #title')];
    for (const el of candidates) { const t = el?.textContent?.trim(); if (t) return normalizeHistoryDateLabel(t); } return null;
  }

  function historyDomRecordFromCard(card) {
    if (!card?.querySelector) return null;
    const a = card.querySelector('a#thumbnail[href*="watch?v="], a[href*="watch?v="], a[href*="/shorts/"]'); const videoId = idFromAnchor(a); if (!videoId) return null;
    const title = card.querySelector('#video-title, a#video-title, yt-formatted-string#video-title, h3 a, .yt-lockup-metadata-view-model__title')?.textContent?.trim() || a?.getAttribute('title')?.trim() || null;
    const channelAnchor = card.querySelector('ytd-channel-name a, #channel-name a, #metadata a[href^="/@"], #metadata a[href^="/channel/"]'); const channelName = channelAnchor?.textContent?.trim() || null; const channelHref = channelAnchor?.getAttribute('href') || ''; const channelId = channelHref.match(/^\/channel\/(UC[A-Za-z0-9_-]+)/)?.[1] || null;
    return { videoId, title, channelName, channelId, historyDateLabel: historyDateLabelFromCard(card), maxProgressPct: nativeProgressPct(card) };
  }

  function scrapeHistoryDom() {
    if (!location.pathname.startsWith('/feed/history')) return []; const out = []; const seen = new Set(); const root = document.querySelector('ytd-browse[page-subtype="history"], ytd-browse') || document;
    const cards = root.querySelectorAll('ytd-video-renderer, ytd-grid-video-renderer, ytd-reel-item-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-rich-item-renderer');
    for (const card of cards) { const rec = historyDomRecordFromCard(card); if (!rec || seen.has(rec.videoId)) continue; seen.add(rec.videoId); out.push(rec); }
    for (const a of root.querySelectorAll('a#thumbnail[href*="watch?v="], a[href*="watch?v="], a[href*="/shorts/"]')) {
      const videoId = idFromAnchor(a); if (!videoId || seen.has(videoId)) continue; seen.add(videoId); const card = candidateContainer(a);
      out.push({ videoId, title: card?.querySelector?.('#video-title, a#video-title, h3 a')?.textContent?.trim() || a.getAttribute('title')?.trim() || null, channelName: card?.querySelector?.('ytd-channel-name a, #channel-name a')?.textContent?.trim() || null, channelId: null, historyDateLabel: historyDateLabelFromCard(card), maxProgressPct: nativeProgressPct(card) });
    }
    return out;
  }

  function domSignature(records) { return (records || []).slice(0, 8).map(r => r.videoId).join('|'); }

  async function waitForHistoryDom(timeoutMs = 10000) {
    const started = Date.now(); let last = []; let lastSig = ''; let lastChangedAt = started; let firstNonEmptyAt = null;
    while (Date.now() - started < timeoutMs) {
      const current = scrapeHistoryDom(); const sig = domSignature(current); if (current.length && firstNonEmptyAt == null) firstNonEmptyAt = Date.now();
      if (sig && sig !== lastSig) { last = current; lastSig = sig; lastChangedAt = Date.now(); } else if (current.length) last = current;
      if (last.length && firstNonEmptyAt != null && Date.now() - firstNonEmptyAt >= 3500 && Date.now() - lastChangedAt >= 1000) break;
      await new Promise(r => setTimeout(r, 250));
    }
    return { records: last, waitedMs: Date.now() - started, signature: lastSig };
  }

  function requestHistory(maxPages, { useLoadedPage = false } = {}) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pendingHistory.delete(requestId); reject(new Error('History 동기화 응답 시간이 초과되었습니다. YouTube 탭을 새로고침한 뒤 다시 시도하세요.')); }, 600000);
      pendingHistory.set(requestId, { resolve, reject, timeout }); window.postMessage({ source: CONTENT, target: PAGE, type: 'EYH_REQUEST_HISTORY', requestId, maxPages, useLoadedPage }, '*');
    });
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return; const msg = event.data; if (!msg || msg.source !== PAGE || msg.target !== CONTENT) return;
    if (msg.type === 'EYH_WL_PROGRESS') { if (msg.stage === 'list') setHeaderStatus(`Watch Later ${Number(msg.count || 0)}개 확인 중…`); if (msg.stage === 'remove') setHeaderStatus(`${Number(msg.removed || 0)}/${Number(msg.total || 0)}개 제거 중…`); return; }
    if (msg.type === 'EYH_WL_RESULT') { const p = pendingWatchLater.get(msg.requestId); if (!p) return; pendingWatchLater.delete(msg.requestId); clearTimeout(p.timeout); if (msg.ok) p.resolve(msg); else p.reject(new Error(msg.error || 'Watch Later 요청 실패')); return; }
    if (msg.type === 'EYH_HISTORY_PROGRESS') { chrome.runtime.sendMessage({ type: 'HISTORY_PROGRESS', pages: msg.pages, count: msg.count }).catch(() => {}); return; }
    if (msg.type === 'EYH_HISTORY_RESULT') { const p = pendingHistory.get(msg.requestId); if (!p) return; pendingHistory.delete(msg.requestId); clearTimeout(p.timeout); if (msg.ok) p.resolve(msg); else p.reject(new Error(msg.error || 'History 동기화 실패')); }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'SYNC_HISTORY') {
      (async () => {
        const useLoadedPage = Boolean(msg.useLoadedPage); const dom = useLoadedPage && location.pathname.startsWith('/feed/history') ? await waitForHistoryDom(10000) : { records: [], waitedMs: 0, signature: '' };
        const result = await requestHistory(msg.maxPages || 3, { useLoadedPage }); const merged = new Map();
        for (const r of dom.records || []) if (!merged.has(r.videoId)) merged.set(r.videoId, r); for (const r of result.records || []) if (!merged.has(r.videoId)) merged.set(r.videoId, r);
        const latestRecord = dom.records?.[0] || result.latestRecord || [...merged.values()][0] || null; let latestAlreadyKnown = null;
        if (latestRecord?.videoId) { const before = await chrome.runtime.sendMessage({ type: 'CHECK_WATCHED', ids: [latestRecord.videoId] }).catch(() => null); latestAlreadyKnown = Boolean(before?.watched?.[latestRecord.videoId]); }
        const now = Date.now(); const records = [...merged.values()].map((r, i) => ({ ...r, source: 'youtube-history', preciseWatchedAt: null, discoveredAt: now - i })); const stored = await chrome.runtime.sendMessage({ type: 'UPSERT_RECORDS', records });
        for (const r of records) { watchedCache.set(r.videoId, true); if (normalizeProgressPct(r.maxProgressPct) != null) progressCache.set(r.videoId, normalizeProgressPct(r.maxProgressPct)); } scheduleScan();
        return { ok: true, pages: result.pages, hasMore: result.hasMore, fetched: records.length, apiFetched: (result.records || []).length, domFetched: (dom.records || []).length, stored: stored?.stored || 0, inserted: stored?.inserted || 0, latestRecord, latestAlreadyKnown, loopDetected: Boolean(result.loopDetected), stopReason: result.stopReason || null, pageStats: result.pageStats || [], diagnostics: { pageUrl: location.href, domWaitedMs: dom.waitedMs || 0, domTop: (dom.records || []).slice(0, 3).map(r => ({ videoId: r.videoId, title: r.title || null })), apiTop: (result.records || []).slice(0, 3).map(r => ({ videoId: r.videoId, title: r.title || null })), firstApiResponseSource: result.pageStats?.[0]?.responseSource || null } };
      })().then(sendResponse).catch(error => sendResponse({ ok: false, error: String(error?.message || error) })); return true;
    }
    if (msg?.type === 'GET_PAGE_DIAGNOSTICS') { getPageDiagnostics().then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message })); return true; }
    if (msg?.type === 'RUN_WATCH_LATER_CLEANUP') { cleanupWatchLater({ manual: Boolean(msg.manual) }).then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message })); return true; }
    if (msg?.type === 'EYH_BLOCK_CONTEXT_TARGET') { blockFromContextMenu(msg.linkUrl || '').then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message })); return true; }
    if (msg?.type === 'RESCAN') { watchedCache.clear(); progressCache.clear(); scheduleScan(0); sendResponse({ ok: true }); }
  });

  loadBlocklist().catch(() => {});
  loadDisplaySettings().then(() => { scheduleScan(0); scheduleHeaderMount(); maybeAutoCleanupWatchLaterPage().catch(() => {}); }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.watchedDisplayMode || changes.watchedMinProgressPct
        || changes.watchedSurfaceDefaultProfile || changes.watchedSurfaceProfiles
        || changes.watchedThumbnailOpacityPct || changes.watchedThumbnailGrayscale
        || changes.watchedLinkCardInfo || changes.watchLaterAutoCleanupEnabled
        || changes.watchLaterCleanupMinProgressPct) {
      // Presentation/profile changes do not mutate the watch ledger. Keep cached watched/progress
      // state and repaint immediately in this tab using this tab's own current surface profile.
      loadDisplaySettings().then(() => scheduleScan(0)).catch(() => {});
    }
    if (changes.directWatchSeconds) directWatchSecondsCached = Math.max(1, Number(changes.directWatchSeconds.newValue) || 5);
    if (changes.eyhBlockEnabled || changes.eyhBlockChannels || changes.eyhBlockKeywords) loadBlocklist().catch(() => {});
  });

  const observer = new MutationObserver(mutations => {
    if (document.visibilityState === 'hidden') return;
    for (const m of mutations) if (m.type === 'childList' && m.addedNodes.length) { scheduleScan(); scheduleHeaderMount(); bindVideoWatcher().catch(() => {}); break; }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true });

  const onYoutubeNavigation = () => {
    loadDisplaySettings().then(() => scheduleScan(0)).catch(() => {});
    scheduleHeaderMount();
    bindVideoWatcher().catch(() => {});
    syncServerWhileActive().then(() => maybeAutoCleanupWatchLaterPage()).catch(() => {});
  };
  window.addEventListener('yt-navigate-finish', onYoutubeNavigation, true); window.addEventListener('popstate', onYoutubeNavigation, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      loadDisplaySettings().then(() => scheduleScan(0)).catch(() => {});
      scheduleHeaderMount(); bindVideoWatcher().catch(() => {});
      syncServerWhileActive().then(() => maybeAutoCleanupWatchLaterPage()).catch(() => {});
    }
  }, true);
  scheduleHeaderMount(); bindVideoWatcher().catch(() => {}); syncServerWhileActive().then(() => maybeAutoCleanupWatchLaterPage()).catch(() => {});
})();
