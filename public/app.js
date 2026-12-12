// IG Archive Studio — Client Application
// Zero-dependency modular UI for streaming SQLite FTS5 message archives (100k–500k+ messages)

const PAGE_SIZE = 80;
const MAX_DOM_WINDOW = 360;
const TRIM_TARGET = 240;

const IG_PLACEHOLDER_HASHES = [
  '44884218_345707102882519',
  '84628273_176159830277856',
];

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #f59e0b, #ea580c)',
  'linear-gradient(135deg, #ec4899, #9333ea)',
  'linear-gradient(135deg, #6366f1, #3b82f6)',
  'linear-gradient(135deg, #10b981, #0d9488)',
  'linear-gradient(135deg, #8b5cf6, #ec4899)',
];

const $ = (id) => document.getElementById(id);

const dom = {
  shell: $('shell'),
  sidebar: $('sidebar'),
  sidebarBackdrop: $('sidebarBackdrop'),
  btnCloseSidebar: $('btnCloseSidebar'),
  btnMenu: $('btnMenu'),
  fileUploadInput: $('fileUploadInput'),
  emptyFileInput: $('emptyFileInput'),
  archiveCount: $('archiveCount'),
  archiveList: $('archiveList'),
  timelineLabel: $('timelineLabel'),
  timelineList: $('timelineList'),

  headerAvatar: $('headerAvatar'),
  headerTitle: $('headerTitle'),
  headerSub: $('headerSub'),
  btnToggleFilterDesktop: $('btnToggleFilterDesktop'),
  filterDotDesktop: $('filterDotDesktop'),
  btnMedia: $('btnMedia'),
  btnStats: $('btnStats'),
  btnTheme: $('btnTheme'),

  desktopToolbar: $('desktopToolbar'),
  desktopSearchInput: $('desktopSearchInput'),
  desktopClearSearch: $('desktopClearSearch'),
  desktopMatchNav: $('desktopMatchNav'),
  desktopMatchCount: $('desktopMatchCount'),
  desktopPrevMatch: $('desktopPrevMatch'),
  desktopNextMatch: $('desktopNextMatch'),
  desktopFilterTray: $('desktopFilterTray'),
  filterChipsDesktop: $('filterChipsDesktop'),

  chatScroll: $('chatScroll'),
  topSentinel: $('topSentinel'),
  msgContainer: $('msgContainer'),
  bottomSentinel: $('bottomSentinel'),

  scrubber: $('scrubber'),
  scrubberTrack: $('scrubberTrack'),
  scrubberThumb: $('scrubberThumb'),
  scrubberTooltip: $('scrubberTooltip'),
  btnJumpTop: $('btnJumpTop'),
  btnJumpBottom: $('btnJumpBottom'),

  emptyOverlay: $('emptyOverlay'),
  dropCard: $('dropCard'),
  emptyTitle: $('emptyTitle'),
  emptyDesc: $('emptyDesc'),
  progressWrap: $('progressWrap'),
  progressFill: $('progressFill'),
  progressMeta: $('progressMeta'),
  emptyActions: $('emptyActions'),

  mobileMatchBar: $('mobileMatchBar'),
  mobileMatchCount: $('mobileMatchCount'),
  mobilePrevMatch: $('mobilePrevMatch'),
  mobileNextMatch: $('mobileNextMatch'),
  mobileCloseMatch: $('mobileCloseMatch'),
  mobileSearchInput: $('mobileSearchInput'),
  mobileClearSearch: $('mobileClearSearch'),
  btnMobileFilter: $('btnMobileFilter'),
  filterDotMobile: $('filterDotMobile'),

  filterSheetBackdrop: $('filterSheetBackdrop'),
  filterSheet: $('filterSheet'),
  btnResetFilters: $('btnResetFilters'),
  btnCloseFilterSheet: $('btnCloseFilterSheet'),
  filterSheetBody: $('filterSheetBody'),

  drawerBackdrop: $('drawerBackdrop'),
  inspectorDrawer: $('inspectorDrawer'),
  drawerTitle: $('drawerTitle'),
  btnCloseDrawer: $('btnCloseDrawer'),
  drawerTabs: $('drawerTabs'),
  drawerBody: $('drawerBody'),

  lightbox: $('lightbox'),
  lbCaption: $('lbCaption'),
  lbJumpChat: $('lbJumpChat'),
  lbOpenOrig: $('lbOpenOrig'),
  lbClose: $('lbClose'),
  lbStage: $('lbStage'),
  lbPrev: $('lbPrev'),
  lbContent: $('lbContent'),
  lbNext: $('lbNext'),
};

const state = {
  runtimeMode: null, // 'node' | 'browser'
  browserStorageMode: null, // 'opfs' | 'memory'
  activeBrowserJobId: null,

  threads: [],
  activeKey: null,
  summary: null,
  senderMap: new Map(),
  mySenderIds: new Set(),

  messages: [],
  hasMoreBefore: false,
  hasMoreAfter: false,
  filterStartOffset: 0,
  filterTotal: 0,

  loadingWindow: false,
  windowReqId: 0,
  windowController: null,
  searchController: null,
  activeJobSource: null,

  filters: {
    q: '',
    mode: 'norm',          // 'norm' (bỏ dấu mặc định) | 'exact'
    caseSensitive: false,
    filterOnly: false,
    type: 'all',           // 'all' | 'image' | 'video_gif' | 'link' | 'reply'
    sender: '',
    from: '',
    to: '',
    hideReactions: true,
  },

  searchMatches: [],       // [{ seq, mid, ts }]
  searchTotal: 0,
  searchCapped: false,
  activeMatchIndex: -1,
  activeHighlightMid: null,

  drawerMode: null,        // 'media' | 'stats' | null
  mediaTab: 'all',
  galleryItems: [],
  galleryTotal: 0,
  galleryOffset: 0,
  galleryLoading: false,

  lbItems: [],
  lbIndex: -1,
};

// =========================================================
// UTILITIES
// =========================================================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

function formatNum(n) {
  return Number(n || 0).toLocaleString('vi-VN');
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTime(ts) {
  const d = new Date(Number(ts || 0));
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatDateFull(ymd) {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(y, m - 1, d);
  const wds = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  return `${wds[dt.getDay()]}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

function formatDateShort(ts) {
  const d = new Date(Number(ts || 0));
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min} · ${dd}/${mm}/${yy}`;
}

function getInitials(name) {
  const words = String(name || 'IG').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  }
  return (words[0] || 'IG').slice(0, 2).toUpperCase();
}

function gradientForId(key) {
  let h = 0;
  const s = String(key || '0');
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return AVATAR_GRADIENTS[Math.abs(h) % AVATAR_GRADIENTS.length];
}

function isUsefulAvatar(url) {
  const clean = safeHttpUrl(url);
  if (!clean) return false;
  return !IG_PLACEHOLDER_HASHES.some((h) => clean.includes(h));
}

function renderAvatarHtml(name, picUrl, seed) {
  const initials = getInitials(name);
  const bg = gradientForId(seed || name);
  if (isUsefulAvatar(picUrl)) {
    return `<img src="${escapeHtml(picUrl)}" alt="${escapeHtml(name)}" referrerpolicy="no-referrer" loading="lazy" data-initials="${escapeHtml(initials)}" data-bg="${escapeHtml(bg)}" onerror="window.__avatarFallback(this)" />`;
  }
  return `<div class="avatar-fallback" style="background:${bg}">${escapeHtml(initials)}</div>`;
}

window.__avatarFallback = (img) => {
  const div = document.createElement('div');
  div.className = 'avatar-fallback';
  div.style.background = img.dataset.bg || AVATAR_GRADIENTS[0];
  div.textContent = img.dataset.initials || 'IG';
  img.replaceWith(div);
};

window.__mediaFallback = (img) => {
  const wrap = document.createElement('div');
  wrap.className = 'media-fallback';
  const span = document.createElement('span');
  span.textContent = 'Ảnh CDN hết hạn.';
  const a = document.createElement('a');
  a.href = safeHttpUrl(img.dataset.orig || img.src) || '#';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = '↗ Mở link gốc';
  wrap.append(span, a);
  img.parentElement.replaceChildren(wrap);
};

function stripAccents(str) {
  if (!str) return '';
  return str
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isEmojiOnly(text) {
  const trimmed = (text || '').trim();
  if (!trimmed || trimmed.length > 16) return false;
  const stripped = trimmed.replace(/[\s\u200d\ufe0f]/g, '');
  if (!stripped) return false;
  return /^[\p{Extended_Pictographic}\p{Emoji_Presentation}]+$/u.test(stripped);
}

// =========================================================
// SAFE SEARCH HIGHLIGHTING & AUTO-LINKING (XSS-SAFE)
// =========================================================
function findMatchRanges(text, f) {
  const q = (f.q || '').trim();
  if (!q || !text) return [];

  const rxMatch = q.match(/^\/(.+)\/([gimsuy]*)$/);
  if (rxMatch) {
    try {
      const baseFlags = (f.caseSensitive ? rxMatch[2] : rxMatch[2] + 'i').replace(/[y]/g, '');
      const flags = [...new Set((baseFlags + 'g').split(''))].join('');
      const rx = new RegExp(rxMatch[1], flags);
      const ranges = [];
      let m;
      while ((m = rx.exec(text)) !== null) {
        if (m[0].length === 0) {
          rx.lastIndex++;
          continue;
        }
        ranges.push([m.index, m.index + m[0].length]);
        if (ranges.length >= 40) break;
      }
      return ranges;
    } catch {
      return [];
    }
  }

  const unwrapped = (q.startsWith('"') && q.endsWith('"') && q.length >= 2) ? q.slice(1, -1) : q;
  if (!unwrapped) return [];

  if (f.mode === 'norm') {
    const needle = stripAccents(unwrapped).toLowerCase();
    if (!needle) return [];
    let norm = '';
    const mapStart = [];
    for (let i = 0; i < text.length; i++) {
      const piece = stripAccents(text[i]).toLowerCase();
      for (let k = 0; k < piece.length; k++) {
        norm += piece[k];
        mapStart.push(i);
      }
    }
    const ranges = [];
    let pos = 0;
    while ((pos = norm.indexOf(needle, pos)) !== -1) {
      const sOrig = mapStart[pos];
      let eOrig = mapStart[pos + needle.length - 1] + 1;
      while (eOrig < text.length && /[\u0300-\u036f]/.test(text[eOrig])) eOrig++;
      ranges.push([sOrig, eOrig]);
      pos += needle.length;
      if (ranges.length >= 40) break;
    }
    return ranges;
  }

  const hay = f.caseSensitive ? text : text.toLowerCase();
  const needle = f.caseSensitive ? unwrapped : unwrapped.toLowerCase();
  if (!needle) return [];
  const ranges = [];
  let pos = 0;
  while ((pos = hay.indexOf(needle, pos)) !== -1) {
    ranges.push([pos, pos + needle.length]);
    pos += needle.length;
    if (ranges.length >= 40) break;
  }
  return ranges;
}

function renderSegmentWithMarks(segText, segOffset, ranges) {
  if (!ranges.length) return escapeHtml(segText);
  let out = '';
  let cursor = segOffset;
  const segEnd = segOffset + segText.length;

  for (const [rs, re] of ranges) {
    if (re <= cursor || rs >= segEnd) continue;
    const clampedStart = Math.max(rs, cursor);
    const clampedEnd = Math.min(re, segEnd);
    if (clampedStart > cursor) {
      out += escapeHtml(segText.slice(cursor - segOffset, clampedStart - segOffset));
    }
    out += `<mark>${escapeHtml(segText.slice(clampedStart - segOffset, clampedEnd - segOffset))}</mark>`;
    cursor = clampedEnd;
  }
  if (cursor < segEnd) {
    out += escapeHtml(segText.slice(cursor - segOffset));
  }
  return out;
}

function formatMessageTextHtml(text) {
  if (!text) return '';
  const hasQ = Boolean(state.filters.q.trim());
  const hasUrl = text.includes('http://') || text.includes('https://');
  if (!hasQ && !hasUrl) return escapeHtml(text);

  const ranges = hasQ ? findMatchRanges(text, state.filters) : [];
  if (!hasUrl) return renderSegmentWithMarks(text, 0, ranges);

  const urlRegex = /https?:\/\/[^\s<>"'`]+/gi;
  let out = '';
  let lastIdx = 0;
  let m;

  while ((m = urlRegex.exec(text)) !== null) {
    const start = m.index;
    const url = m[0];
    if (start > lastIdx) {
      out += renderSegmentWithMarks(text.slice(lastIdx, start), lastIdx, ranges);
    }
    const innerHtml = renderSegmentWithMarks(url, start, ranges);
    out += `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${innerHtml}</a>`;
    lastIdx = start + url.length;
  }
  if (lastIdx < text.length) {
    out += renderSegmentWithMarks(text.slice(lastIdx), lastIdx, ranges);
  }
  return out;
}

// =========================================================
// API LAYER & DUAL RUNTIME (NODE REST vs VERCEL BROWSER WASM)
// =========================================================
async function apiJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const PHASE_LABELS = {
  starting: 'Đang khởi tạo Worker...',
  reading: 'Đang đọc streaming JSON...',
  indexing: 'Đang sắp xếp dòng thời gian...',
  fts: 'Đang dựng chỉ mục tìm kiếm FTS5...',
  done: 'Hoàn tất!',
};

let browserWorker = null;
let rpcSeq = 0;
const pendingRpcs = new Map();
let backendDetectPromise = null;

function updateRuntimeBadge() {
  const brandSub = document.querySelector('.brand-sub');
  if (brandSub) {
    if (state.runtimeMode === 'browser') {
      brandSub.textContent = state.browserStorageMode === 'opfs'
        ? 'Vercel · SQLite OPFS'
        : 'Trình duyệt · RAM tạm';
    } else if (state.runtimeMode === 'node') {
      brandSub.textContent = 'Node + SQLite FTS5';
    }
  }
  if (state.runtimeMode === 'browser' && !state.activeKey && !state.activeBrowserJobId && dom.emptyDesc) {
    dom.emptyDesc.textContent = state.browserStorageMode === 'opfs'
      ? 'Kéo thả hoặc chọn file ig_messages_*.json / message_1.json. Xử lý 100% cục bộ trên trình duyệt bằng SQLite WASM + OPFS (lưu offline, không upload lên server).'
      : 'Kéo thả hoặc chọn file ig_messages_*.json / message_1.json. Xử lý 100% cục bộ trực tiếp trên RAM trình duyệt bằng SQLite WASM — không upload lên server.';
  }
}

function ensureBrowserWorker() {
  if (browserWorker) return browserWorker;
  browserWorker = new Worker(new URL('./browser-worker.js', import.meta.url), { type: 'module' });
  browserWorker.onmessage = (ev) => {
    const msg = ev.data || {};
    if (msg.type === 'jobProgress') {
      if (msg.jobId && msg.jobId === state.activeBrowserJobId && (msg.status === 'running' || msg.status === 'queued')) {
        updateIngestProgressUI(msg, msg.filename || 'Archive');
      }
      return;
    }
    if (msg.rpcId != null) {
      const pending = pendingRpcs.get(msg.rpcId);
      if (!pending) return;
      if (msg.ok) pending.resolve(msg.result);
      else pending.reject(new Error(msg.error || 'Worker error'));
    }
  };
  browserWorker.onerror = (err) => {
    const error = new Error(err?.message || 'Không thể chạy SQLite Web Worker');
    for (const pending of pendingRpcs.values()) pending.reject(error);
    pendingRpcs.clear();
  };
  return browserWorker;
}

function workerRpc(method, payload = {}, { signal } = {}) {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  const w = ensureBrowserWorker();
  const rpcId = ++rpcSeq;
  return new Promise((resolve, reject) => {
    let onAbort = null;
    const cleanup = () => {
      pendingRpcs.delete(rpcId);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    };
    if (signal) {
      onAbort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
    pendingRpcs.set(rpcId, {
      resolve: (val) => { cleanup(); resolve(val); },
      reject: (err) => { cleanup(); reject(err); },
    });
    w.postMessage({ rpcId, method, payload });
  });
}

async function detectBackendOnce() {
  if (state.runtimeMode) return null;
  if (!backendDetectPromise) {
    backendDetectPromise = (async () => {
      try {
        const res = await fetch('/api/threads', { cache: 'no-store' });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && ct.includes('application/json')) {
          const data = await res.json();
          if (data && Array.isArray(data.threads)) {
            state.runtimeMode = 'node';
            updateRuntimeBadge();
            return data;
          }
        }
      } catch {
        // Static hosting (Vercel / CDN) -> fallback to Browser WASM Worker
      }
      state.runtimeMode = 'browser';
      const initRes = await workerRpc('init');
      state.browserStorageMode = initRes?.storageMode || 'memory';
      updateRuntimeBadge();
      return await workerRpc('listThreads');
    })().catch((err) => {
      backendDetectPromise = null;
      throw err;
    });
  }
  return backendDetectPromise;
}

const backend = {
  async listThreads() {
    if (!state.runtimeMode) {
      const initial = await detectBackendOnce();
      if (initial) return initial;
    }
    return state.runtimeMode === 'browser'
      ? await workerRpc('listThreads')
      : await apiJson('/api/threads');
  },
  async openThread(key) {
    if (!state.runtimeMode) await detectBackendOnce();
    return state.runtimeMode === 'browser'
      ? await workerRpc('openThread', { key })
      : await apiJson(`/api/threads/${encodeURIComponent(key)}/open`, { method: 'POST' });
  },
  async deleteThread(key) {
    if (state.runtimeMode !== 'browser') throw new Error('Delete only supported in browser mode');
    return await workerRpc('deleteThread', { key });
  },
  async messages(key, params = {}, opts = {}) {
    if (state.runtimeMode === 'browser') {
      return await workerRpc('messages', { key, params: buildFilterParamsObj(params) }, opts);
    }
    const qs = buildFilterQueryParams(params);
    return await apiJson(`/api/threads/${encodeURIComponent(key)}/messages?${qs}`, opts);
  },
  async search(key, params = {}, opts = {}) {
    if (state.runtimeMode === 'browser') {
      return await workerRpc('search', { key, params: buildFilterParamsObj(params) }, opts);
    }
    const qs = buildFilterQueryParams(params);
    return await apiJson(`/api/threads/${encodeURIComponent(key)}/search?${qs}`, opts);
  },
  async locate(key, params = {}) {
    if (state.runtimeMode === 'browser') {
      return await workerRpc('locate', { key, params });
    }
    const qs = new URLSearchParams(params).toString();
    return await apiJson(`/api/threads/${encodeURIComponent(key)}/locate?${qs}`);
  },
  async media(key, { kind, offset, limit }) {
    if (state.runtimeMode === 'browser') {
      return await workerRpc('media', { key, params: { kind, offset, limit } });
    }
    return await apiJson(`/api/threads/${encodeURIComponent(key)}/media?kind=${encodeURIComponent(kind)}&offset=${offset}&limit=${limit}`);
  },
  async stats(key) {
    if (state.runtimeMode === 'browser') {
      return await workerRpc('stats', { key });
    }
    return await apiJson(`/api/threads/${encodeURIComponent(key)}/stats`);
  },
};

function buildFilterSearchParams(extra = {}) {
  const p = new URLSearchParams();
  const f = state.filters;
  if (f.q.trim()) p.set('q', f.q.trim());
  p.set('mode', f.mode);
  if (f.caseSensitive) p.set('caseSensitive', '1');
  if (f.filterOnly) p.set('filterOnly', '1');
  if (f.type && f.type !== 'all') p.set('type', f.type);
  if (f.sender) p.set('sender', f.sender);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  p.set('hideReactions', f.hideReactions ? '1' : '0');
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null) p.set(k, String(v));
  }
  return p;
}

function buildFilterQueryParams(extra = {}) {
  return buildFilterSearchParams(extra).toString();
}

function buildFilterParamsObj(extra = {}) {
  return Object.fromEntries(buildFilterSearchParams(extra).entries());
}

// =========================================================
// THEME & RESPONSIVE DRAWERS
// =========================================================
function initTheme() {
  const saved = localStorage.getItem('ig_studio_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('ig_studio_theme', next);
}

function isMobileViewport() {
  return window.matchMedia('(max-width: 960px)').matches;
}

function toggleSidebar(force) {
  if (isMobileViewport()) {
    const open = force ?? !dom.sidebar.classList.contains('open');
    dom.sidebar.classList.toggle('open', open);
    dom.sidebarBackdrop.classList.toggle('hidden', !open);
  } else {
    dom.shell.classList.toggle('sidebar-collapsed', force === false ? true : undefined);
  }
}

function openFilterSheet() {
  renderFilterSheetBody();
  dom.filterSheet.classList.remove('hidden');
  dom.filterSheetBackdrop.classList.remove('hidden');
}

function closeFilterSheet() {
  dom.filterSheet.classList.add('hidden');
  dom.filterSheetBackdrop.classList.add('hidden');
}

function closeInspectorDrawer() {
  state.drawerMode = null;
  dom.inspectorDrawer.classList.remove('open');
  dom.drawerBackdrop.classList.add('hidden');
}

// =========================================================
// ARCHIVE LIST & STREAMING UPLOAD / INGESTION
// =========================================================
async function loadThreads(autoSelect = false) {
  try {
    const data = await backend.listThreads();
    state.threads = data.threads || [];
    if (data.storageMode) {
      state.browserStorageMode = data.storageMode;
      updateRuntimeBadge();
    }
    renderArchiveList();
    if (autoSelect && state.threads.length > 0 && !state.activeKey) {
      await openThread(state.threads[0].key);
    }
  } catch (err) {
    console.error('loadThreads failed:', err);
    if (state.runtimeMode === 'browser') {
      showProgressOverlay(
        'Không thể khởi tạo SQLite WASM',
        err.message || 'Trình duyệt hiện tại không hỗ trợ Web Worker hoặc WebAssembly.',
        0,
        'Lỗi khởi tạo',
        true
      );
    }
  }
}

function renderArchiveList() {
  dom.archiveCount.textContent = String(state.threads.length);
  if (!state.threads.length) {
    const emptyMsg = state.runtimeMode === 'browser'
      ? 'Chưa có dữ liệu trong trình duyệt. Kéo thả hoặc bấm nút trên để mở file JSON trực tiếp trên máy (không upload lên server).'
      : 'Chưa tìm thấy file JSON nào trong thư mục dự án. Kéo thả hoặc bấm nút trên để nạp.';
    dom.archiveList.innerHTML = `<div style="padding:12px;font-size:12.5px;color:var(--muted);">${emptyMsg}</div>`;
    return;
  }

  dom.archiveList.innerHTML = state.threads.map((t) => {
    const active = t.key === state.activeKey ? 'active' : '';
    const isReady = t.status === 'ready';
    const badgeTxt = isReady
      ? `${formatNum(t.totalMessages)} tin`
      : (t.status === 'indexing' ? 'Đang nạp...' : formatBytes(t.fileSize));
    const subTxt = isReady && t.minYmd
      ? `${t.minYmd} → ${t.maxYmd}`
      : t.name;
    const delBtn = t.localBrowser
      ? `<button class="archive-del" type="button" data-delete-key="${escapeHtml(t.key)}" title="Xoá khỏi bộ nhớ trình duyệt" aria-label="Xoá khỏi bộ nhớ trình duyệt">×</button>`
      : '';

    return `
      <div class="archive-row">
        <button class="archive-item ${active}" type="button" data-thread-key="${escapeHtml(t.key)}">
          <div class="archive-item-top">
            <span class="archive-title">${escapeHtml(t.title || t.name)}</span>
            <span class="archive-badge ${isReady ? 'ready' : ''}">${escapeHtml(badgeTxt)}</span>
          </div>
          <div class="archive-meta">${escapeHtml(subTxt)}</div>
        </button>
        ${delBtn}
      </div>
    `;
  }).join('');
}

function closeActiveJobSource() {
  if (state.activeJobSource) {
    state.activeJobSource.close();
    state.activeJobSource = null;
  }
}

function showProgressOverlay(title, desc, percent, metaText, showActions = false) {
  dom.emptyOverlay.classList.remove('hidden');
  dom.emptyTitle.textContent = title;
  dom.emptyDesc.textContent = desc;
  dom.progressWrap.classList.remove('hidden');
  dom.progressFill.style.width = `${Math.max(2, Math.min(100, percent || 0))}%`;
  dom.progressMeta.textContent = metaText;
  dom.emptyActions.classList.toggle('hidden', !showActions);
}

function updateIngestProgressUI(job, filename) {
  const label = PHASE_LABELS[job.phase] || 'Đang xử lý...';
  const desc = state.runtimeMode === 'browser'
    ? (state.browserStorageMode === 'opfs'
      ? 'Đang lập chỉ mục 100% cục bộ trong trình duyệt (SQLite WASM + OPFS), dữ liệu không rời khỏi máy bạn.'
      : 'Đang lập chỉ mục trực tiếp trên RAM trình duyệt (SQLite WASM).')
    : 'Đang chuyển JSON sang SQLite FTS5 để cuộn và tìm kiếm tức thì trên hàng trăm nghìn tin nhắn.';
  showProgressOverlay(
    `Đang lập chỉ mục ${filename}`,
    desc,
    job.percent,
    `${label} (${formatNum(job.count || 0)} tin · ${job.percent || 0}%)`,
    false
  );
}

function subscribeJobEvents(jobId, key, filename) {
  closeActiveJobSource();
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  state.activeJobSource = es;

  es.onmessage = async (ev) => {
    let job;
    try { job = JSON.parse(ev.data); } catch { return; }

    if (job.status === 'running' || job.status === 'queued') {
      updateIngestProgressUI(job, filename);
    } else if (job.status === 'done') {
      closeActiveJobSource();
      showProgressOverlay('Hoàn tất!', 'Đang mở cuộc trò chuyện...', 100, `${formatNum(job.totalMessages)} tin nhắn`, false);
      await loadThreads(false);
      await openThread(key);
    } else if (job.status === 'error') {
      closeActiveJobSource();
      showProgressOverlay(
        'Lỗi xử lý file JSON',
        job.error || 'Định dạng JSON không hợp lệ.',
        0,
        'Thất bại',
        true
      );
    }
  };

  es.onerror = () => {
    closeActiveJobSource();
  };
}

async function ingestJsonFileInBrowser(file) {
  closeActiveJobSource();
  const jobId = `bw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  state.activeBrowserJobId = jobId;
  showProgressOverlay(
    `Đang mở ${file.name}`,
    `Dung lượng ${formatBytes(file.size)} — đang đọc streaming và lập chỉ mục SQLite WASM trực tiếp trên trình duyệt...`,
    3,
    'Đang khởi tạo SQLite Worker...',
    false
  );

  try {
    const res = await workerRpc('ingestFile', { file, jobId });
    state.activeBrowserJobId = null;
    state.activeKey = res.key;
    showProgressOverlay('Hoàn tất!', 'Đang mở cuộc trò chuyện...', 100, `${formatNum(res.summary?.totalMessages || 0)} tin nhắn`, false);
    await loadThreads(false);
    applyThreadSummary(res.summary);
    resetFiltersState(false);
    renderFilterUI();
    await loadLatestMessages();
  } catch (err) {
    state.activeBrowserJobId = null;
    showProgressOverlay(
      'Lỗi xử lý file JSON',
      err.message || 'Định dạng JSON không hợp lệ.',
      0,
      'Thất bại',
      true
    );
  }
}

async function uploadJsonFile(file) {
  if (!file) return;
  try {
    if (!state.runtimeMode) await detectBackendOnce();
  } catch (err) {
    showProgressOverlay('Lỗi khởi tạo', err.message || 'Không thể khởi tạo engine.', 0, 'Thất bại', true);
    return;
  }

  if (state.runtimeMode === 'browser') {
    await ingestJsonFileInBrowser(file);
    return;
  }

  showProgressOverlay(
    `Đang tải lên ${file.name}`,
    `Dung lượng ${formatBytes(file.size)} — đang stream thẳng xuống ổ đĩa Node.js...`,
    4,
    '0%',
    false
  );

  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      dom.progressFill.style.width = `${pct}%`;
      dom.progressMeta.textContent = `Tải lên: ${formatBytes(e.loaded)} / ${formatBytes(e.total)} (${pct}%)`;
    }
  };
  xhr.onload = () => {
    try {
      const res = JSON.parse(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300 && res.jobId) {
        state.activeKey = res.key;
        subscribeJobEvents(res.jobId, res.key, file.name);
      } else {
        throw new Error(res.error || 'Upload thất bại');
      }
    } catch (err) {
      showProgressOverlay('Lỗi tải file', err.message, 0, 'Thất bại', true);
    }
  };
  xhr.onerror = () => {
    showProgressOverlay('Lỗi kết nối', 'Không thể tải file lên server local.', 0, 'Thất bại', true);
  };
  xhr.send(file);
}

async function deleteBrowserThread(key) {
  if (state.runtimeMode !== 'browser' || !key) return;
  if (!window.confirm('Xoá bản lưu tạm của cuộc trò chuyện này khỏi trình duyệt?')) return;
  try {
    const data = await backend.deleteThread(key);
    state.threads = data.threads || [];
    if (state.activeKey === key) {
      state.activeKey = null;
      state.summary = null;
      state.messages = [];
      dom.msgContainer.innerHTML = '';
      dom.timelineList.innerHTML = '';
      dom.headerTitle.textContent = 'Chưa chọn cuộc trò chuyện';
      dom.headerSub.textContent = 'Chọn file JSON hoặc kéo thả vào để bắt đầu';
      dom.headerAvatar.innerHTML = '<div class="avatar-fallback">IG</div>';
      dom.scrubber.classList.add('hidden');
      renderArchiveList();
      if (state.threads.length > 0) {
        await openThread(state.threads[0].key);
      } else {
        dom.emptyOverlay.classList.remove('hidden');
        dom.progressWrap.classList.add('hidden');
        dom.emptyActions.classList.remove('hidden');
        dom.emptyTitle.textContent = 'Chào mừng tới IG Archive Studio';
        updateRuntimeBadge();
      }
    } else {
      renderArchiveList();
    }
  } catch (err) {
    console.error('deleteBrowserThread failed:', err);
  }
}

async function openThread(key) {
  if (!key) return;
  closeActiveJobSource();
  state.activeKey = key;
  renderArchiveList();

  if (isMobileViewport()) {
    dom.sidebar.classList.remove('open');
    dom.sidebarBackdrop.classList.add('hidden');
  }

  try {
    const data = await backend.openThread(key);

    if (data.status === 'indexing') {
      const item = state.threads.find((t) => t.key === key);
      showProgressOverlay(
        `Đang lập chỉ mục ${item?.name || ''}`,
        'Lần đầu mở file sẽ lập chỉ mục SQLite FTS5; những lần sau mở tức thì trong vài mili-giây.',
        5,
        'Đang khởi chạy Worker...',
        false
      );
      subscribeJobEvents(data.jobId, key, item?.name || 'Archive');
      return;
    }

    applyThreadSummary(data.summary);
    resetFiltersState(false);
    renderFilterUI();
    await loadLatestMessages();
  } catch (err) {
    showProgressOverlay('Không thể mở hội thoại', err.message, 0, 'Lỗi', true);
  }
}

function applyThreadSummary(summary) {
  state.summary = summary;
  state.senderMap = new Map();
  state.mySenderIds = new Set();

  if (summary.viewerFbid) state.mySenderIds.add(String(summary.viewerFbid));
  if (summary.viewerIgid) state.mySenderIds.add(String(summary.viewerIgid));

  for (const s of summary.senders || []) {
    state.senderMap.set(String(s.id), s);
    if (s.igid && summary.viewerIgid && String(s.igid) === String(summary.viewerIgid)) {
      state.mySenderIds.add(String(s.id));
    }
  }

  dom.emptyOverlay.classList.add('hidden');
  dom.progressWrap.classList.add('hidden');

  dom.headerTitle.textContent = summary.title || summary.filename;
  dom.headerSub.textContent = `${formatNum(summary.totalMessages)} tin · ${formatNum(summary.totalMedia)} media · ${formatDateFull(summary.minYmd).split(', ')[1] || summary.minYmd} → ${formatDateFull(summary.maxYmd).split(', ')[1] || summary.maxYmd}`;

  // Partner avatar in header
  const partner = (summary.senders || []).find((s) => !state.mySenderIds.has(String(s.id))) || (summary.senders || [])[0];
  dom.headerAvatar.innerHTML = partner
    ? renderAvatarHtml(partner.name || summary.title, partner.profile_pic_url, partner.id)
    : `<div class="avatar-fallback">${escapeHtml(getInitials(summary.title))}</div>`;

  // Scrubber & timeline
  dom.scrubber.classList.toggle('hidden', !(summary.totalMessages > 20));
  renderSidebarTimeline(summary.timeline || []);
  renderArchiveList();
}

function renderSidebarTimeline(timeline) {
  if (!timeline.length) {
    dom.timelineLabel.classList.add('hidden');
    dom.timelineList.innerHTML = '';
    return;
  }
  dom.timelineLabel.classList.remove('hidden');
  dom.timelineList.innerHTML = timeline.map((row) => `
    <button class="timeline-btn" data-ym-seq="${row.first_seq}">
      <span>${escapeHtml(row.ym)}</span>
      <span>${formatNum(row.cnt)} tin</span>
    </button>
  `).join('');
}

// =========================================================
// BIDIRECTIONAL MESSAGE WINDOWING & STREAMING SCROLL
// =========================================================
function getScrollAnchor() {
  const scrollTop = dom.chatScroll.scrollTop;
  const rows = dom.msgContainer.querySelectorAll('.msg-row[data-seq], .admin-row[data-seq]');
  const containerTop = dom.chatScroll.getBoundingClientRect().top;
  for (const el of rows) {
    const r = el.getBoundingClientRect();
    if (r.bottom >= containerTop + 4) {
      return { seq: el.getAttribute('data-seq'), offset: r.top - containerTop, prevScrollTop: scrollTop };
    }
  }
  return null;
}

function restoreScrollAnchor(anchor) {
  if (!anchor) return;
  const target = dom.msgContainer.querySelector(`[data-seq="${anchor.seq}"]`);
  if (!target) return;
  const containerTop = dom.chatScroll.getBoundingClientRect().top;
  const newOffset = target.getBoundingClientRect().top - containerTop;
  dom.chatScroll.scrollTop += (newOffset - anchor.offset);
}

async function fetchWindow(params = {}) {
  if (!state.activeKey) return null;
  if (state.windowController) state.windowController.abort();
  state.windowController = new AbortController();
  const reqId = ++state.windowReqId;
  state.loadingWindow = true;
  try {
    return await backend.messages(state.activeKey, { limit: PAGE_SIZE, ...params }, {
      signal: state.windowController.signal,
    });
  } catch (err) {
    if (err.name !== 'AbortError') console.error('fetchWindow:', err);
    return null;
  } finally {
    if (reqId === state.windowReqId) state.loadingWindow = false;
  }
}

async function loadLatestMessages() {
  if (state.filters.filterOnly) {
    // Load last page of filtered results
    const first = await fetchWindow({ offset: 0 });
    if (!first) return;
    const total = first.total || 0;
    if (total > PAGE_SIZE) {
      const startOff = Math.max(0, total - PAGE_SIZE);
      const last = await fetchWindow({ offset: startOff });
      if (!last) return;
      state.messages = last.messages || [];
      state.filterStartOffset = startOff;
      state.filterTotal = last.total || total;
      state.hasMoreBefore = last.hasMoreBefore;
      state.hasMoreAfter = last.hasMoreAfter;
    } else {
      state.messages = first.messages || [];
      state.filterStartOffset = 0;
      state.filterTotal = total;
      state.hasMoreBefore = false;
      state.hasMoreAfter = false;
    }
  } else {
    const data = await fetchWindow({});
    if (!data) return;
    state.messages = data.messages || [];
    state.hasMoreBefore = Boolean(data.hasMoreBefore);
    state.hasMoreAfter = Boolean(data.hasMoreAfter);
  }
  renderMessages({ scrollTo: 'bottom' });
}

async function jumpToSeq(seq, highlightMid = null) {
  if (!state.activeKey) return;
  state.activeHighlightMid = highlightMid;

  // Check if message is already in rendered DOM
  const existing = highlightMid
    ? dom.msgContainer.querySelector(`[data-mid="${CSS.escape(highlightMid)}"]`)
    : dom.msgContainer.querySelector(`[data-seq="${seq}"]`);

  if (existing) {
    renderMessages({ preserveScroll: true });
    const refind = highlightMid
      ? dom.msgContainer.querySelector(`[data-mid="${CSS.escape(highlightMid)}"]`)
      : dom.msgContainer.querySelector(`[data-seq="${seq}"]`);
    if (refind) {
      refind.scrollIntoView({ behavior: 'smooth', block: 'center' });
      refind.classList.add('flash-focus');
      setTimeout(() => refind.classList.remove('flash-focus'), 1500);
      return;
    }
  }

  if (state.filters.filterOnly) {
    const matchIdx = state.searchMatches.findIndex((m) => Number(m.seq) === Number(seq) || (highlightMid && m.mid === highlightMid));
    const targetOff = matchIdx >= 0 ? Math.max(0, matchIdx - Math.floor(PAGE_SIZE / 2)) : 0;
    const data = await fetchWindow({ offset: targetOff });
    if (!data) return;
    state.messages = data.messages || [];
    state.filterStartOffset = targetOff;
    state.filterTotal = data.total || 0;
    state.hasMoreBefore = data.hasMoreBefore;
    state.hasMoreAfter = data.hasMoreAfter;
  } else {
    const data = await fetchWindow({ aroundSeq: seq });
    if (!data) return;
    state.messages = data.messages || [];
    state.hasMoreBefore = Boolean(data.hasMoreBefore);
    state.hasMoreAfter = Boolean(data.hasMoreAfter);
  }

  renderMessages({ focusSeq: seq, focusMid: highlightMid });
}

async function jumpToMid(mid) {
  if (!state.activeKey || !mid) return;
  const existing = dom.msgContainer.querySelector(`[data-mid="${CSS.escape(mid)}"]`);
  if (existing) {
    state.activeHighlightMid = mid;
    renderMessages({ preserveScroll: true });
    const el = dom.msgContainer.querySelector(`[data-mid="${CSS.escape(mid)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('flash-focus');
      setTimeout(() => el.classList.remove('flash-focus'), 1500);
    }
    return;
  }
  try {
    const loc = await backend.locate(state.activeKey, { mid });
    await jumpToSeq(loc.seq_idx, loc.mid);
  } catch (err) {
    console.warn('locate mid failed:', err.message);
  }
}

async function jumpToDate(ymd) {
  if (!state.activeKey || !ymd) return;
  try {
    const loc = await backend.locate(state.activeKey, { ymd });
    await jumpToSeq(loc.seq_idx, loc.mid);
  } catch (err) {
    console.warn('locate ymd failed:', err.message);
  }
}

async function loadMoreBefore() {
  if (state.loadingWindow || !state.hasMoreBefore || !state.messages.length) return;
  const anchor = getScrollAnchor();

  if (state.filters.filterOnly) {
    const nextOff = Math.max(0, state.filterStartOffset - PAGE_SIZE);
    const limit = state.filterStartOffset - nextOff;
    if (limit <= 0) return;
    const data = await fetchWindow({ offset: nextOff, limit });
    if (!data || !data.messages?.length) {
      state.hasMoreBefore = false;
      return;
    }
    state.filterStartOffset = nextOff;
    state.messages = [...data.messages, ...state.messages];
    state.hasMoreBefore = nextOff > 0;
    if (state.messages.length > MAX_DOM_WINDOW) {
      state.messages = state.messages.slice(0, TRIM_TARGET);
      state.hasMoreAfter = state.filterStartOffset + state.messages.length < state.filterTotal;
    }
  } else {
    const firstSeq = state.messages[0].seq_idx;
    const data = await fetchWindow({ beforeSeq: firstSeq });
    if (!data || !data.messages?.length) {
      state.hasMoreBefore = false;
      renderLoadBanners();
      return;
    }
    state.messages = [...data.messages, ...state.messages];
    state.hasMoreBefore = Boolean(data.hasMoreBefore);
    if (state.messages.length > MAX_DOM_WINDOW) {
      state.messages = state.messages.slice(0, TRIM_TARGET);
      state.hasMoreAfter = true;
    }
  }

  renderMessages({ anchor });
}

async function loadMoreAfter() {
  if (state.loadingWindow || !state.hasMoreAfter || !state.messages.length) return;
  const anchor = getScrollAnchor();

  if (state.filters.filterOnly) {
    const nextOff = state.filterStartOffset + state.messages.length;
    const data = await fetchWindow({ offset: nextOff });
    if (!data || !data.messages?.length) {
      state.hasMoreAfter = false;
      return;
    }
    state.messages = [...state.messages, ...data.messages];
    state.hasMoreAfter = Boolean(data.hasMoreAfter);
    if (state.messages.length > MAX_DOM_WINDOW) {
      const cut = state.messages.length - TRIM_TARGET;
      state.messages = state.messages.slice(cut);
      state.filterStartOffset += cut;
      state.hasMoreBefore = state.filterStartOffset > 0;
    }
  } else {
    const lastSeq = state.messages[state.messages.length - 1].seq_idx;
    const data = await fetchWindow({ afterSeq: lastSeq });
    if (!data || !data.messages?.length) {
      state.hasMoreAfter = false;
      renderLoadBanners();
      return;
    }
    state.messages = [...state.messages, ...data.messages];
    state.hasMoreAfter = Boolean(data.hasMoreAfter);
    if (state.messages.length > MAX_DOM_WINDOW) {
      state.messages = state.messages.slice(state.messages.length - TRIM_TARGET);
      state.hasMoreBefore = true;
    }
  }

  renderMessages({ anchor });
}

// =========================================================
// MESSAGE RENDERING
// =========================================================
function isMyMessage(m) {
  const sId = String(m.sender_id || m.sender_fbid || m.sender?.id || '');
  const sIgid = String(m.sender?.igid || '');
  return state.mySenderIds.has(sId) || (sIgid && state.mySenderIds.has(sIgid));
}

function getMessageText(m) {
  const c = m.content || {};
  if (m.text_body) return m.text_body;
  if (c.text_body) return c.text_body;
  if (c.xma_text_body) return c.xma_text_body;
  if (c.unified_response) return c.unified_response;
  if (Array.isArray(c.text_fragments)) {
    return c.text_fragments.map((f) => f.plaintext || '').join('');
  }
  return '';
}

function renderMediaCardsHtml(m) {
  const c = m.content || {};
  const tn = c.__typename || '';
  const cards = [];

  if (Array.isArray(c.attachments)) {
    for (const a of c.attachments) {
      const videoUrl = safeHttpUrl(a.playable_url || a.video_url || a.dash_manifest_url);
      const cdnUrl = safeHttpUrl(a.attachment_cdn_url || a.preview_cdn_url || a.url);
      const thumb = safeHttpUrl(a.preview_cdn_url || a.attachment_cdn_url || a.url);
      const isVid = Boolean(videoUrl) || /\.mp4(\?|$)/i.test(cdnUrl) || a.attachment_type === 4;
      if (isVid && (videoUrl || cdnUrl)) {
        const src = escapeHtml(videoUrl || cdnUrl);
        const poster = thumb ? `poster="${escapeHtml(thumb)}"` : '';
        cards.push(`
          <div class="media-card" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="video">
            <video src="${src}" ${poster} preload="metadata" playsinline muted referrerpolicy="no-referrer"></video>
            <span class="media-badge">VIDEO</span>
            <div class="play-badge">▶</div>
          </div>
        `);
      } else if (cdnUrl) {
        const src = escapeHtml(cdnUrl);
        cards.push(`
          <div class="media-card" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="image">
            <img src="${src}" data-orig="${src}" alt="Ảnh" loading="lazy" referrerpolicy="no-referrer" onerror="window.__mediaFallback(this)" />
          </div>
        `);
      }
    }
  }

  if (c.attachment && typeof c.attachment === 'object') {
    const a = c.attachment;
    const v = safeHttpUrl(a.playable_url || a.video_url);
    const u = safeHttpUrl(a.attachment_cdn_url || a.preview_cdn_url || a.url);
    if (v) {
      const src = escapeHtml(v);
      cards.push(`
        <div class="media-card" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="video">
          <video src="${src}" preload="metadata" playsinline muted referrerpolicy="no-referrer"></video>
          <span class="media-badge">VIDEO</span>
          <div class="play-badge">▶</div>
        </div>
      `);
    } else if (u) {
      const src = escapeHtml(u);
      cards.push(`
        <div class="media-card" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="image">
          <img src="${src}" alt="Media" loading="lazy" referrerpolicy="no-referrer" />
        </div>
      `);
    }
  }

  if (tn === 'SlideMessageStoreStickerContent' && safeHttpUrl(c.preview_url)) {
    const src = escapeHtml(safeHttpUrl(c.preview_url));
    cards.push(`
      <div class="media-card sticker-card" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="image">
        <img src="${src}" alt="${escapeHtml(c.alt_text || 'Sticker')}" loading="lazy" referrerpolicy="no-referrer" />
      </div>
    `);
  }

  if (Array.isArray(c.animated_media)) {
    for (const am of c.animated_media) {
      const u = safeHttpUrl(am.attachment_webp_url || am.url);
      if (u) {
        const src = escapeHtml(u);
        cards.push(`
          <div class="media-card" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="gif">
            <img src="${src}" alt="${escapeHtml(am.alt_text || 'GIF')}" loading="lazy" referrerpolicy="no-referrer" />
            <span class="media-badge">GIF</span>
          </div>
        `);
      }
    }
  }

  const audioUrl = safeHttpUrl(c.playable_url || c.audio_url);
  if (audioUrl && /audio|voice/i.test(`${tn} ${m.content_type || ''}`)) {
    cards.push(`
      <div class="audio-card">
        <audio controls preload="none" src="${escapeHtml(audioUrl)}" referrerpolicy="no-referrer"></audio>
      </div>
    `);
  }

  if (c.xma && typeof c.xma === 'object') {
    const x = c.xma;
    const xTn = x.__typename || '';
    if (xTn === 'SlideMessageExpiredPlaceholderXMA') {
      cards.push(`<div class="expired-pill">${escapeHtml(x.title_text || 'Nội dung được chia sẻ không còn khả dụng')}</div>`);
    } else {
      const xVid = safeHttpUrl(x.playable_url || x.video_url);
      const xImg = safeHttpUrl(x.preview_image?.url || x.xmaPreviewImage?.url);
      const targetUrl = safeHttpUrl(x.target_url);
      let thumbHtml = '';
      if (xVid) {
        const src = escapeHtml(xVid);
        thumbHtml = `<div class="xma-thumb" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="video"><img src="${escapeHtml(xImg || '')}" alt="XMA" loading="lazy" referrerpolicy="no-referrer" /><div class="play-badge">▶</div></div>`;
      } else if (xImg) {
        const src = escapeHtml(xImg);
        thumbHtml = `<div class="xma-thumb" data-lb-mid="${escapeHtml(m.mid)}" data-lb-url="${src}" data-lb-kind="image"><img src="${src}" alt="Preview" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.style.display='none'" /></div>`;
      }
      const eyebrow = x.eyebrow_text ? `<div class="xma-eyebrow">${escapeHtml(x.eyebrow_text)}</div>` : '';
      const title = x.title_text || x.header_title_text ? `<div class="xma-title">${formatMessageTextHtml(x.title_text || x.header_title_text)}</div>` : '';
      const caption = x.caption_body_text ? `<div class="xma-caption">${formatMessageTextHtml(x.caption_body_text)}</div>` : '';
      const linkBtn = targetUrl ? `<a class="xma-link" href="${escapeHtml(targetUrl)}" target="_blank" rel="noopener noreferrer">↗ Mở trên Instagram</a>` : '';
      if (thumbHtml || title || caption || linkBtn) {
        cards.push(`<div class="xma-card">${thumbHtml}<div class="xma-body">${eyebrow}${title}${caption}${linkBtn}</div></div>`);
      }
    }
  }

  return cards.length ? `<div class="media-stack">${cards.join('')}</div>` : '';
}

function renderReplyHtml(m) {
  const r = m.replied_to_message;
  if (!r) return '';
  const rMid = r.message_id || r.id || m.replied_to_message_id || '';
  const rSender = r.sender?.name || state.senderMap.get(String(r.sender?.id || ''))?.name || 'Tin nhắn';
  const rText = r.text_body || r.content?.text_body || r.content?.xma?.title_text || '[Media / Đính kèm]';
  return `
    <button class="msg-reply-chip" data-jump-mid="${escapeHtml(rMid)}">
      <span class="msg-reply-author">Trả lời ${escapeHtml(rSender)}</span>
      <span class="msg-reply-preview">${escapeHtml(rText)}</span>
    </button>
  `;
}

function renderReactionsHtml(m) {
  if (!Array.isArray(m.reactions) || !m.reactions.length) return '';
  const map = new Map();
  for (const r of m.reactions) {
    if (!r?.reaction) continue;
    const arr = map.get(r.reaction) || [];
    arr.push(r.sender?.name || r.sender_fbid || '');
    map.set(r.reaction, arr);
  }
  if (!map.size) return '';
  return `<div class="reaction-strip">${[...map.entries()].map(([emoji, names]) => {
    const cnt = names.length > 1 ? `<span>${names.length}</span>` : '';
    return `<span class="reaction-pill" title="${escapeHtml(names.filter(Boolean).join(', '))}">${escapeHtml(emoji)}${cnt}</span>`;
  }).join('')}</div>`;
}

function renderLoadBanners() {
  const topB = dom.msgContainer.querySelector('#topBanner');
  if (topB) topB.classList.toggle('hidden', !state.hasMoreBefore);
  const botB = dom.msgContainer.querySelector('#botBanner');
  if (botB) botB.classList.toggle('hidden', !state.hasMoreAfter);
}

function renderMessages({ scrollTo = null, focusSeq = null, focusMid = null, anchor = null, preserveScroll = false } = {}) {
  const activeAnchor = anchor || (preserveScroll ? getScrollAnchor() : null);
  const msgs = state.messages;
  const hasQuery = Boolean(state.filters.q.trim());
  const hitSet = (hasQuery && state.searchMatches.length)
    ? new Set(state.searchMatches.map((x) => String(x.mid)))
    : null;

  if (!msgs.length) {
    dom.msgContainer.innerHTML = `<div class="admin-row">Không có tin nhắn nào khớp với bộ lọc hiện tại.</div>`;
    return;
  }

  let html = `
    <div class="load-banner ${state.hasMoreBefore ? '' : 'hidden'}" id="topBanner">
      <span>Còn tin nhắn cũ hơn</span>
      <button type="button" data-action="load-before">Tải thêm ↑</button>
    </div>
  `;

  let lastYmd = '';
  const multiSender = (state.summary?.senders?.length || 0) > 2;

  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.ymd && m.ymd !== lastYmd) {
      lastYmd = m.ymd;
      html += `<div class="day-sep">${escapeHtml(formatDateFull(m.ymd))}</div>`;
    }

    const tn = m.content?.__typename || '';
    const isAdmin = tn === 'SlideMessageAdminText' || m.is_reaction_log;
    const text = getMessageText(m);

    if (isAdmin) {
      const label = text || m.content?.admin_text || 'Hoạt động hệ thống';
      html += `<div class="admin-row" data-seq="${m.seq_idx}" data-mid="${escapeHtml(m.mid)}">${formatMessageTextHtml(label)} · ${formatTime(m.ts)}</div>`;
      continue;
    }

    const me = isMyMessage(m);
    const prev = i > 0 ? msgs[i - 1] : null;
    const next = i < msgs.length - 1 ? msgs[i + 1] : null;

    const prevAdmin = prev && (prev.content?.__typename === 'SlideMessageAdminText' || prev.is_reaction_log);
    const nextAdmin = next && (next.content?.__typename === 'SlideMessageAdminText' || next.is_reaction_log);

    const samePrev = prev && !prevAdmin && prev.ymd === m.ymd && String(prev.sender_id) === String(m.sender_id) && (Number(m.ts) - Number(prev.ts) < 180000);
    const sameNext = next && !nextAdmin && next.ymd === m.ymd && String(next.sender_id) === String(m.sender_id) && (Number(next.ts) - Number(m.ts) < 180000);

    let gCls = 'g-single';
    if (samePrev && sameNext) gCls = 'g-mid';
    else if (!samePrev && sameNext) gCls = 'g-start';
    else if (samePrev && !sameNext) gCls = 'g-end';

    const newGroupCls = samePrev ? '' : 'new-group';
    const isHit = (hitSet && hitSet.has(String(m.mid))) ? 'is-hit' : '';
    const isActiveHit = (state.activeHighlightMid && String(m.mid) === String(state.activeHighlightMid)) ? 'is-active-hit' : '';

    const sInfo = state.senderMap.get(String(m.sender_id)) || m.sender || {};
    const sName = sInfo.name || m.sender?.name || 'Người dùng';
    const avatarHtml = (!me && !sameNext)
      ? `<div class="msg-avatar">${renderAvatarHtml(sName, sInfo.profile_pic_url, m.sender_id)}</div>`
      : '';

    const senderLabel = (!me && !samePrev && multiSender)
      ? `<div class="sender-label">${escapeHtml(sName)}</div>`
      : '';

    const replyHtml = renderReplyHtml(m);
    const mediaHtml = renderMediaCardsHtml(m);
    const textHtml = text
      ? `<div class="bubble ${(!mediaHtml && isEmojiOnly(text)) ? 'emoji-only' : ''}">${formatMessageTextHtml(text)}</div>`
      : '';
    const reactHtml = renderReactionsHtml(m);

    const tags = [];
    if (m.is_pinned) tags.push(`<span class="msg-tag">📌 Ghim</span>`);
    if (m.igd_is_forwarded) tags.push(`<span class="msg-tag">↪ Chuyển tiếp</span>`);
    if (Array.isArray(m.slide_edit_history) && m.slide_edit_history.length) tags.push(`<span class="msg-tag">Đã sửa</span>`);

    const showMeta = !sameNext || tags.length > 0;
    const metaHtml = showMeta
      ? `<div class="msg-meta"><span>${formatTime(m.ts)}</span>${tags.join('')}</div>`
      : '';

    const fallbackUnknown = (!textHtml && !mediaHtml)
      ? `<div class="expired-pill">[${escapeHtml(tn || m.content_type || 'Tin nhắn hệ thống')}]</div>`
      : '';

    html += `
      <div class="msg-row ${me ? 'me' : 'them'} ${gCls} ${newGroupCls} ${isHit} ${isActiveHit}" data-seq="${m.seq_idx}" data-mid="${escapeHtml(m.mid)}">
        <div class="msg-avatar-slot">${avatarHtml}</div>
        <div class="msg-stack">
          ${senderLabel}
          ${replyHtml}
          ${mediaHtml}
          ${textHtml}
          ${fallbackUnknown}
          ${reactHtml}
          ${metaHtml}
        </div>
      </div>
    `;
  }

  html += `
    <div class="load-banner ${state.hasMoreAfter ? '' : 'hidden'}" id="botBanner">
      <span>Còn tin nhắn mới hơn</span>
      <button type="button" data-action="load-after">Tải thêm ↓</button>
    </div>
  `;

  dom.msgContainer.innerHTML = html;

  if (scrollTo === 'bottom') {
    dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
  } else if (scrollTo === 'top') {
    dom.chatScroll.scrollTop = 0;
  } else if (focusMid || focusSeq !== null) {
    const el = focusMid
      ? dom.msgContainer.querySelector(`[data-mid="${CSS.escape(focusMid)}"]`)
      : dom.msgContainer.querySelector(`[data-seq="${focusSeq}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'auto', block: 'center' });
      el.classList.add('flash-focus');
      setTimeout(() => el.classList.remove('flash-focus'), 1500);
    }
  } else if (activeAnchor) {
    restoreScrollAnchor(activeAnchor);
  }

  updateScrubberFromScroll();
}

// =========================================================
// SEARCH & FILTERS (FTS5 HYBRID + UI SYNC)
// =========================================================
let searchDebounceTimer = null;

function hasActiveSecondaryFilters() {
  const f = state.filters;
  return f.mode !== 'norm' || f.caseSensitive || f.filterOnly || f.type !== 'all' || Boolean(f.sender) || Boolean(f.from) || Boolean(f.to) || !f.hideReactions;
}

function updateFilterDotsAndClearButtons() {
  const activeDot = hasActiveSecondaryFilters();
  dom.filterDotDesktop.classList.toggle('hidden', !activeDot);
  dom.filterDotMobile.classList.toggle('hidden', !activeDot);
  dom.btnMobileFilter.classList.toggle('active', activeDot);

  const hasQ = Boolean(state.filters.q.trim());
  dom.desktopClearSearch.classList.toggle('hidden', !hasQ);
  dom.mobileClearSearch.classList.toggle('hidden', !hasQ);
}

function syncSearchInputs(val) {
  if (dom.desktopSearchInput.value !== val) dom.desktopSearchInput.value = val;
  if (dom.mobileSearchInput.value !== val) dom.mobileSearchInput.value = val;
}

function resetFiltersState(triggerReload = true) {
  state.filters = {
    q: '',
    mode: 'norm',
    caseSensitive: false,
    filterOnly: false,
    type: 'all',
    sender: '',
    from: '',
    to: '',
    hideReactions: true,
  };
  state.searchMatches = [];
  state.searchTotal = 0;
  state.activeMatchIndex = -1;
  state.activeHighlightMid = null;
  syncSearchInputs('');
  updateMatchCounterUI();
  updateFilterDotsAndClearButtons();
  if (triggerReload) {
    renderFilterUI();
    if (state.activeKey) loadLatestMessages();
  }
}

function updateMatchCounterUI() {
  const hasQ = Boolean(state.filters.q.trim());
  dom.desktopMatchNav.classList.toggle('hidden', !hasQ);
  dom.mobileMatchBar.classList.toggle('hidden', !hasQ);
  if (!hasQ) return;

  const totalStr = state.searchCapped ? `${formatNum(state.searchTotal)}+` : formatNum(state.searchTotal);
  const idxStr = state.searchMatches.length && state.activeMatchIndex >= 0
    ? `${formatNum(state.activeMatchIndex + 1)} / ${totalStr}`
    : `0 / ${totalStr}`;
  dom.desktopMatchCount.textContent = idxStr;
  dom.mobileMatchCount.textContent = idxStr;
}

async function runSearchAndRefresh({ jumpToLatestMatch = true } = {}) {
  if (!state.activeKey) return;
  updateFilterDotsAndClearButtons();

  const q = state.filters.q.trim();
  if (!q) {
    state.searchMatches = [];
    state.searchTotal = 0;
    state.searchCapped = false;
    state.activeMatchIndex = -1;
    state.activeHighlightMid = null;
    updateMatchCounterUI();
    await loadLatestMessages();
    return;
  }

  if (state.searchController) state.searchController.abort();
  state.searchController = new AbortController();

  try {
    const res = await backend.search(state.activeKey, { limit: 10000 }, {
      signal: state.searchController.signal,
    });
    state.searchMatches = res.matches || [];
    state.searchTotal = res.total || 0;
    state.searchCapped = Boolean(res.capped);

    if (state.searchMatches.length > 0) {
      state.activeMatchIndex = jumpToLatestMatch ? state.searchMatches.length - 1 : 0;
      const target = state.searchMatches[state.activeMatchIndex];
      updateMatchCounterUI();
      await jumpToSeq(target.seq, target.mid);
    } else {
      state.activeMatchIndex = -1;
      state.activeHighlightMid = null;
      updateMatchCounterUI();
      if (state.filters.filterOnly) {
        await loadLatestMessages();
      } else {
        renderMessages({ preserveScroll: true });
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    dom.desktopMatchCount.textContent = err.message;
    dom.mobileMatchCount.textContent = err.message;
  }
}

async function stepSearchMatch(delta) {
  if (!state.searchMatches.length) return;
  const len = state.searchMatches.length;
  state.activeMatchIndex = ((state.activeMatchIndex + delta) % len + len) % len;
  const target = state.searchMatches[state.activeMatchIndex];
  updateMatchCounterUI();
  await jumpToSeq(target.seq, target.mid);
}

function buildFilterControlsMarkup(isSheet = false) {
  const f = state.filters;
  const senders = state.summary?.senders || [];
  const typeList = [
    ['all', 'Tất cả'],
    ['image', 'Ảnh'],
    ['video_gif', 'Video / GIF'],
    ['link', 'Link / Share'],
    ['reply', 'Trả lời'],
  ];

  if (!isSheet) {
    const typeChips = typeList.map(([k, lbl]) =>
      `<button class="chip ${f.type === k ? 'active' : ''}" data-ftype="${k}">${lbl}</button>`
    ).join('');
    const senderChips = senders.map((s) =>
      `<button class="chip ${f.sender === String(s.id) ? 'active' : ''}" data-fsender="${escapeHtml(s.id)}">${escapeHtml(s.name)}</button>`
    ).join('');

    return `
      <button class="chip ${f.mode === 'norm' ? 'active' : ''}" data-ftoggle="mode">${f.mode === 'norm' ? '✓ Bỏ dấu' : 'Chính xác dấu'}</button>
      <button class="chip ${f.caseSensitive ? 'active' : ''}" data-ftoggle="case">Aa</button>
      <button class="chip ${f.filterOnly ? 'active' : ''}" data-ftoggle="filterOnly">Chỉ hiện kết quả</button>
      <span class="filter-sep"></span>
      ${typeChips}
      ${senders.length ? `<span class="filter-sep"></span>${senderChips}` : ''}
      <span class="filter-sep"></span>
      <input type="date" class="date-input" data-fdate="from" value="${escapeHtml(f.from)}" title="Từ ngày" />
      <input type="date" class="date-input" data-fdate="to" value="${escapeHtml(f.to)}" title="Đến ngày" />
      <input type="date" class="date-input" id="desktopJumpDate" min="${escapeHtml(state.summary?.minYmd || '')}" max="${escapeHtml(state.summary?.maxYmd || '')}" title="Nhảy nhanh tới ngày" aria-label="Nhảy tới ngày" />
      <button class="chip ${f.hideReactions ? 'active' : ''}" data-ftoggle="hideReactions">Ẩn log reaction</button>
      <button class="chip" data-freset="1">Đặt lại</button>
    `;
  }

  return `
    <div class="sheet-section">
      <div class="sheet-section-title">Chế độ tìm kiếm</div>
      <div class="sheet-chips">
        <button class="chip ${f.mode === 'norm' ? 'active' : ''}" data-ftoggle="mode">${f.mode === 'norm' ? '✓ Tìm bỏ dấu (Fuzzy)' : 'Chính xác dấu'}</button>
        <button class="chip ${f.caseSensitive ? 'active' : ''}" data-ftoggle="case">Phân biệt HOA/thường (Aa)</button>
        <button class="chip ${f.filterOnly ? 'active' : ''}" data-ftoggle="filterOnly">Chỉ hiện tin khớp</button>
        <button class="chip ${f.hideReactions ? 'active' : ''}" data-ftoggle="hideReactions">Ẩn log thả cảm xúc</button>
      </div>
    </div>

    <div class="sheet-section">
      <div class="sheet-section-title">Loại tin nhắn</div>
      <div class="sheet-chips">
        ${typeList.map(([k, lbl]) => `<button class="chip ${f.type === k ? 'active' : ''}" data-ftype="${k}">${lbl}</button>`).join('')}
      </div>
    </div>

    ${senders.length ? `
      <div class="sheet-section">
        <div class="sheet-section-title">Người gửi</div>
        <div class="sheet-chips">
          <button class="chip ${!f.sender ? 'active' : ''}" data-fsender="">Mọi người</button>
          ${senders.map((s) => `<button class="chip ${f.sender === String(s.id) ? 'active' : ''}" data-fsender="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${formatNum(s.msg_count)})</button>`).join('')}
        </div>
      </div>
    ` : ''}

    <div class="sheet-section">
      <div class="sheet-section-title">Khoảng ngày / Nhảy mốc</div>
      <div class="sheet-dates">
        <input type="date" class="date-input" data-fdate="from" value="${escapeHtml(f.from)}" aria-label="Từ ngày" />
        <input type="date" class="date-input" data-fdate="to" value="${escapeHtml(f.to)}" aria-label="Đến ngày" />
      </div>
      <input type="date" class="date-input" id="sheetJumpDate" min="${escapeHtml(state.summary?.minYmd || '')}" max="${escapeHtml(state.summary?.maxYmd || '')}" aria-label="Nhảy tới ngày" />
    </div>
  `;
}

function renderFilterUI() {
  dom.filterChipsDesktop.innerHTML = buildFilterControlsMarkup(false);
  if (!dom.filterSheet.classList.contains('hidden')) {
    renderFilterSheetBody();
  }
  updateFilterDotsAndClearButtons();
}

function renderFilterSheetBody() {
  dom.filterSheetBody.innerHTML = buildFilterControlsMarkup(true);
}

async function handleFilterClick(e) {
  const toggleBtn = e.target.closest('[data-ftoggle]');
  if (toggleBtn) {
    const kind = toggleBtn.getAttribute('data-ftoggle');
    if (kind === 'mode') state.filters.mode = state.filters.mode === 'norm' ? 'exact' : 'norm';
    else if (kind === 'case') state.filters.caseSensitive = !state.filters.caseSensitive;
    else if (kind === 'filterOnly') state.filters.filterOnly = !state.filters.filterOnly;
    else if (kind === 'hideReactions') state.filters.hideReactions = !state.filters.hideReactions;
    renderFilterUI();
    await applyFilterReload();
    return;
  }

  const typeBtn = e.target.closest('[data-ftype]');
  if (typeBtn) {
    state.filters.type = typeBtn.getAttribute('data-ftype') || 'all';
    renderFilterUI();
    await applyFilterReload();
    return;
  }

  const senderBtn = e.target.closest('[data-fsender]');
  if (senderBtn) {
    const sid = senderBtn.getAttribute('data-fsender') || '';
    state.filters.sender = (state.filters.sender === sid && sid !== '') ? '' : sid;
    renderFilterUI();
    await applyFilterReload();
    return;
  }

  if (e.target.closest('[data-freset]')) {
    resetFiltersState(true);
  }
}

async function handleFilterChange(e) {
  const dateInp = e.target.closest('[data-fdate]');
  if (dateInp) {
    const key = dateInp.getAttribute('data-fdate');
    state.filters[key] = dateInp.value || '';
    renderFilterUI();
    await applyFilterReload();
    return;
  }

  if ((e.target.id === 'sheetJumpDate' || e.target.id === 'desktopJumpDate') && e.target.value) {
    closeFilterSheet();
    await jumpToDate(e.target.value);
  }
}

async function applyFilterReload() {
  if (!state.activeKey) return;
  if (state.filters.q.trim()) {
    await runSearchAndRefresh({ jumpToLatestMatch: true });
  } else {
    await loadLatestMessages();
  }
}

// =========================================================
// TIMELINE SCRUBBER
// =========================================================
let scrubberDragging = false;
let scrubberTargetSeq = 1;

function updateScrubberFromScroll() {
  if (scrubberDragging || !state.summary?.totalMessages || !state.messages.length) return;
  const rows = dom.msgContainer.querySelectorAll('.msg-row[data-seq], .admin-row[data-seq]');
  if (!rows.length) return;
  const topRect = dom.chatScroll.getBoundingClientRect().top + 80;
  let visibleSeq = Number(rows[rows.length - 1].getAttribute('data-seq'));
  for (const r of rows) {
    if (r.getBoundingClientRect().bottom >= topRect) {
      visibleSeq = Number(r.getAttribute('data-seq'));
      break;
    }
  }
  const ratio = Math.max(0, Math.min(1, visibleSeq / Math.max(1, state.summary.totalMessages)));
  dom.scrubberThumb.style.top = `${ratio * 100}%`;
}

function positionScrubberPointer(clientY) {
  const rect = dom.scrubberTrack.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
  const total = state.summary?.totalMessages || 1;
  scrubberTargetSeq = Math.max(1, Math.min(total, Math.round(ratio * (total - 1)) + 1));
  dom.scrubberThumb.style.top = `${ratio * 100}%`;
  dom.scrubberTooltip.style.top = `${ratio * 100}%`;
  dom.scrubberTooltip.textContent = `#${formatNum(scrubberTargetSeq)} / ${formatNum(total)}`;
}

// =========================================================
// INSPECTOR DRAWER (MEDIA GALLERY & STATS)
// =========================================================
async function openMediaDrawer() {
  if (!state.activeKey) return;
  state.drawerMode = 'media';
  dom.drawerTitle.textContent = 'Thư viện Media';
  dom.drawerTabs.classList.remove('hidden');
  dom.inspectorDrawer.classList.add('open');
  dom.drawerBackdrop.classList.remove('hidden');
  await loadGallery(true);
}

async function loadGallery(reset = false) {
  if (!state.activeKey || state.galleryLoading) return;
  if (reset) {
    state.galleryItems = [];
    state.galleryOffset = 0;
    dom.drawerBody.innerHTML = `<div style="padding:20px;text-align:center;color:var(--muted);">Đang tải...</div>`;
  }
  state.galleryLoading = true;
  try {
    const data = await backend.media(state.activeKey, {
      kind: state.mediaTab,
      offset: state.galleryOffset,
      limit: 60,
    });
    state.galleryTotal = data.total || 0;
    const incoming = data.items || [];
    state.galleryItems = [...state.galleryItems, ...incoming];
    state.galleryOffset += incoming.length;
    renderGallery();
  } catch (err) {
    dom.drawerBody.innerHTML = `<div style="padding:20px;color:var(--muted);">${escapeHtml(err.message)}</div>`;
  } finally {
    state.galleryLoading = false;
  }
}

function renderGallery() {
  if (!state.galleryItems.length) {
    dom.drawerBody.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);">Không có media nào trong mục này.</div>`;
    return;
  }
  const tiles = state.galleryItems.map((item, idx) => {
    const thumb = safeHttpUrl(item.thumb || item.url);
    const badge = item.kind === 'video' ? '▶ VIDEO' : (item.kind === 'gif' ? 'GIF' : (item.kind === 'sticker' ? 'STICKER' : ''));
    return `
      <button class="gallery-tile" data-gidx="${idx}" title="${escapeHtml(formatDateShort(item.ts))}">
        <img src="${escapeHtml(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
        ${badge ? `<span class="tile-tag">${badge}</span>` : ''}
      </button>
    `;
  }).join('');

  const remain = state.galleryTotal - state.galleryItems.length;
  const moreBtn = remain > 0
    ? `<button class="drawer-load-more" id="btnGalleryMore">Tải thêm (${formatNum(remain)} còn lại)</button>`
    : '';

  dom.drawerBody.innerHTML = `<div class="gallery-grid">${tiles}</div>${moreBtn}`;
}

async function openStatsDrawer() {
  if (!state.activeKey) return;
  state.drawerMode = 'stats';
  dom.drawerTitle.textContent = 'Thống kê hội thoại';
  dom.drawerTabs.classList.add('hidden');
  dom.inspectorDrawer.classList.add('open');
  dom.drawerBackdrop.classList.remove('hidden');
  dom.drawerBody.innerHTML = `<div style="padding:20px;text-align:center;color:var(--muted);">Đang tải thống kê...</div>`;

  try {
    const st = await backend.stats(state.activeKey);
    const t = st.totals || {};
    const maxSender = Math.max(1, ...(st.senders || []).map((s) => Number(s.msg_count || 0)));

    const sendersHtml = (st.senders || []).map((s) => {
      const pct = Math.round((Number(s.msg_count || 0) / maxSender) * 100);
      return `
        <div class="bar-row">
          <div class="bar-top">
            <span>${escapeHtml(s.name)}</span>
            <span style="font-family:var(--font-mono);color:var(--muted);">${formatNum(s.msg_count)}</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    }).join('');

    const daysHtml = (st.topDays || []).map((d) => `
      <button class="day-jump-row" data-stats-seq="${d.first_seq}">
        <span>${escapeHtml(formatDateFull(d.ymd))}</span>
        <span style="font-family:var(--font-mono);color:var(--accent-text);">${formatNum(d.cnt)} tin →</span>
      </button>
    `).join('');

    const reactsHtml = (st.topReactions || []).length
      ? `<div class="reaction-strip">${st.topReactions.map((r) => `<span class="reaction-pill">${escapeHtml(r.emoji)} <span>${formatNum(r.cnt)}</span></span>`).join('')}</div>`
      : `<div style="font-size:13px;color:var(--muted);">Chưa có dữ liệu cảm xúc.</div>`;

    dom.drawerBody.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-val">${formatNum(t.totalNonLog)}</div><div class="stat-lbl">Tin nhắn</div></div>
        <div class="stat-card"><div class="stat-val">${formatNum(st.totalDays)}</div><div class="stat-lbl">Ngày trò chuyện</div></div>
        <div class="stat-card"><div class="stat-val">${formatNum(t.imageMsgs)}</div><div class="stat-lbl">Tin có ảnh</div></div>
        <div class="stat-card"><div class="stat-val">${formatNum(t.videoGifMsgs)}</div><div class="stat-lbl">Video / GIF / Sticker</div></div>
        <div class="stat-card"><div class="stat-val">${formatNum(t.linkMsgs)}</div><div class="stat-lbl">Link / Share</div></div>
        <div class="stat-card"><div class="stat-val">${formatNum(t.replyMsgs)}</div><div class="stat-lbl">Tin trả lời</div></div>
      </div>
      <div class="stats-section">
        <h4>Đóng góp theo thành viên</h4>
        ${sendersHtml}
      </div>
      <div class="stats-section">
        <h4>Top ngày hoạt động</h4>
        ${daysHtml}
      </div>
      <div class="stats-section">
        <h4>Cảm xúc phổ biến</h4>
        ${reactsHtml}
      </div>
    `;
  } catch (err) {
    dom.drawerBody.innerHTML = `<div style="padding:20px;color:var(--muted);">${escapeHtml(err.message)}</div>`;
  }
}

// =========================================================
// LIGHTBOX WITH SWIPE NAVIGATION
// =========================================================
function collectChatMediaForLightbox() {
  const cards = dom.msgContainer.querySelectorAll('[data-lb-url]');
  const items = [];
  for (const el of cards) {
    const mid = el.getAttribute('data-lb-mid');
    const url = el.getAttribute('data-lb-url');
    const kind = el.getAttribute('data-lb-kind') || 'image';
    const m = state.messages.find((x) => String(x.mid) === String(mid));
    items.push({ url, kind, mid, ts: m?.ts || 0, seq_idx: m?.seq_idx || null });
  }
  return items;
}

function openLightbox(items, index) {
  if (!items.length) return;
  state.lbItems = items;
  state.lbIndex = Math.max(0, Math.min(items.length - 1, index));
  renderLightboxFrame();
  dom.lightbox.classList.remove('hidden');
}

function closeLightbox() {
  dom.lightbox.classList.add('hidden');
  dom.lbContent.innerHTML = '';
}

function renderLightboxFrame() {
  const item = state.lbItems[state.lbIndex];
  if (!item) return;
  const safeSrc = escapeHtml(item.url);
  dom.lbCaption.textContent = `${state.lbIndex + 1} / ${state.lbItems.length}${item.ts ? ' · ' + formatDateShort(item.ts) : ''}`;
  dom.lbOpenOrig.href = item.url;
  dom.lbJumpChat.classList.toggle('hidden', !item.mid);

  if (item.kind === 'video') {
    dom.lbContent.innerHTML = `<video src="${safeSrc}" controls autoplay playsinline referrerpolicy="no-referrer"></video>`;
  } else {
    dom.lbContent.innerHTML = `<img src="${safeSrc}" alt="" referrerpolicy="no-referrer" />`;
  }
}

function stepLightbox(delta) {
  if (!state.lbItems.length) return;
  const len = state.lbItems.length;
  state.lbIndex = ((state.lbIndex + delta) % len + len) % len;
  renderLightboxFrame();
}

// =========================================================
// EVENT WIRING
// =========================================================
function bindEvents() {
  dom.btnTheme.addEventListener('click', toggleTheme);
  dom.btnMenu.addEventListener('click', () => toggleSidebar());
  dom.btnCloseSidebar.addEventListener('click', () => toggleSidebar(false));
  dom.sidebarBackdrop.addEventListener('click', () => toggleSidebar(false));

  dom.btnToggleFilterDesktop.addEventListener('click', () => {
    const open = dom.desktopFilterTray.classList.toggle('hidden');
    dom.btnToggleFilterDesktop.classList.toggle('active', !open);
  });

  dom.btnMobileFilter.addEventListener('click', openFilterSheet);
  dom.btnCloseFilterSheet.addEventListener('click', closeFilterSheet);
  dom.filterSheetBackdrop.addEventListener('click', closeFilterSheet);
  dom.btnResetFilters.addEventListener('click', () => resetFiltersState(true));

  dom.btnMedia.addEventListener('click', openMediaDrawer);
  dom.btnStats.addEventListener('click', openStatsDrawer);
  dom.btnCloseDrawer.addEventListener('click', closeInspectorDrawer);
  dom.drawerBackdrop.addEventListener('click', closeInspectorDrawer);

  dom.drawerTabs.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-mtab]');
    if (!tab) return;
    state.mediaTab = tab.getAttribute('data-mtab') || 'all';
    for (const b of dom.drawerTabs.querySelectorAll('.pill')) b.classList.toggle('active', b === tab);
    await loadGallery(true);
  });

  dom.drawerBody.addEventListener('click', async (e) => {
    const tile = e.target.closest('[data-gidx]');
    if (tile) {
      openLightbox(state.galleryItems, Number(tile.getAttribute('data-gidx')));
      return;
    }
    if (e.target.id === 'btnGalleryMore') {
      await loadGallery(false);
      return;
    }
    const dayRow = e.target.closest('[data-stats-seq]');
    if (dayRow) {
      const seq = Number(dayRow.getAttribute('data-stats-seq'));
      closeInspectorDrawer();
      await jumpToSeq(seq);
    }
  });

  // File uploads & drag-and-drop
  const onFilePick = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) uploadJsonFile(f);
  };
  dom.fileUploadInput.addEventListener('change', onFilePick);
  dom.emptyFileInput.addEventListener('change', onFilePick);

  ['dragenter', 'dragover'].forEach((evName) => {
    document.body.addEventListener(evName, (e) => {
      e.preventDefault();
      dom.dropCard.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evName) => {
    document.body.addEventListener(evName, (e) => {
      e.preventDefault();
      dom.dropCard.classList.remove('dragover');
    });
  });
  document.body.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file && file.name.toLowerCase().endsWith('.json')) {
      uploadJsonFile(file);
    }
  });

  // Sidebar archive & timeline selection
  dom.archiveList.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-key]');
    if (delBtn) {
      e.stopPropagation();
      deleteBrowserThread(delBtn.getAttribute('data-delete-key'));
      return;
    }
    const btn = e.target.closest('[data-thread-key]');
    if (btn) openThread(btn.getAttribute('data-thread-key'));
  });
  dom.timelineList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ym-seq]');
    if (!btn) return;
    if (isMobileViewport()) toggleSidebar(false);
    jumpToSeq(Number(btn.getAttribute('data-ym-seq')));
  });

  // Search inputs (desktop + mobile synchronized)
  const onSearchInput = (e) => {
    const val = e.target.value;
    state.filters.q = val;
    syncSearchInputs(val);
    updateFilterDotsAndClearButtons();
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => runSearchAndRefresh({ jumpToLatestMatch: true }), 180);
  };
  const onSearchKeyDown = (e) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!e.shiftKey && state.searchMatches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      stepSearchMatch(e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (state.searchMatches.length) {
        stepSearchMatch(e.shiftKey ? -1 : 1);
      } else {
        runSearchAndRefresh({ jumpToLatestMatch: true });
      }
    }
  };
  dom.desktopSearchInput.addEventListener('input', onSearchInput);
  dom.mobileSearchInput.addEventListener('input', onSearchInput);
  dom.desktopSearchInput.addEventListener('keydown', onSearchKeyDown);
  dom.mobileSearchInput.addEventListener('keydown', onSearchKeyDown);

  const clearSearch = () => {
    state.filters.q = '';
    syncSearchInputs('');
    runSearchAndRefresh();
  };
  dom.desktopClearSearch.addEventListener('click', clearSearch);
  dom.mobileClearSearch.addEventListener('click', clearSearch);
  dom.mobileCloseMatch.addEventListener('click', clearSearch);

  dom.desktopPrevMatch.addEventListener('click', () => stepSearchMatch(-1));
  dom.desktopNextMatch.addEventListener('click', () => stepSearchMatch(1));
  dom.mobilePrevMatch.addEventListener('click', () => stepSearchMatch(-1));
  dom.mobileNextMatch.addEventListener('click', () => stepSearchMatch(1));

  // Filter delegates (desktop tray & mobile bottom sheet)
  dom.filterChipsDesktop.addEventListener('click', handleFilterClick);
  dom.filterChipsDesktop.addEventListener('change', handleFilterChange);
  dom.filterSheetBody.addEventListener('click', handleFilterClick);
  dom.filterSheetBody.addEventListener('change', handleFilterChange);

  // Message container delegation (replies, inline media lightbox, load banners)
  dom.msgContainer.addEventListener('click', (e) => {
    const jumpReply = e.target.closest('[data-jump-mid]');
    if (jumpReply) {
      jumpToMid(jumpReply.getAttribute('data-jump-mid'));
      return;
    }
    const lbCard = e.target.closest('[data-lb-url]');
    if (lbCard) {
      const all = collectChatMediaForLightbox();
      const targetUrl = lbCard.getAttribute('data-lb-url');
      const targetMid = lbCard.getAttribute('data-lb-mid');
      const idx = all.findIndex((x) => x.url === targetUrl && String(x.mid) === String(targetMid));
      openLightbox(all, idx >= 0 ? idx : 0);
      return;
    }
    const action = e.target.closest('[data-action]');
    if (action) {
      if (action.getAttribute('data-action') === 'load-before') loadMoreBefore();
      else if (action.getAttribute('data-action') === 'load-after') loadMoreAfter();
    }
  });

  // Infinite scroll via scroll position + IntersectionObserver
  let scrollRaf = null;
  dom.chatScroll.addEventListener('scroll', () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null;
      updateScrubberFromScroll();
      const el = dom.chatScroll;
      if (el.scrollTop < 280 && state.hasMoreBefore) loadMoreBefore();
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 280 && state.hasMoreAfter) loadMoreAfter();
    });
  }, { passive: true });

  // Jump FABs
  dom.btnJumpTop.addEventListener('click', () => {
    if (!state.activeKey) return;
    if (state.filters.filterOnly) {
      fetchWindow({ offset: 0 }).then((d) => {
        if (!d) return;
        state.messages = d.messages || [];
        state.filterStartOffset = 0;
        state.filterTotal = d.total || 0;
        state.hasMoreBefore = false;
        state.hasMoreAfter = d.hasMoreAfter;
        renderMessages({ scrollTo: 'top' });
      });
    } else {
      jumpToSeq(1);
    }
  });
  dom.btnJumpBottom.addEventListener('click', () => loadLatestMessages());

  // Timeline Scrubber pointer events
  dom.scrubber.addEventListener('pointerdown', (e) => {
    if (!state.summary?.totalMessages) return;
    scrubberDragging = true;
    dom.scrubber.classList.add('dragging');
    dom.scrubberTooltip.classList.remove('hidden');
    dom.scrubber.setPointerCapture(e.pointerId);
    positionScrubberPointer(e.clientY);
  });
  dom.scrubber.addEventListener('pointermove', (e) => {
    if (!scrubberDragging) return;
    positionScrubberPointer(e.clientY);
  });
  const finishScrubber = async (e) => {
    if (!scrubberDragging) return;
    scrubberDragging = false;
    dom.scrubber.classList.remove('dragging');
    dom.scrubberTooltip.classList.add('hidden');
    try { dom.scrubber.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    await jumpToSeq(scrubberTargetSeq);
  };
  dom.scrubber.addEventListener('pointerup', finishScrubber);
  dom.scrubber.addEventListener('pointercancel', finishScrubber);

  // Lightbox controls + touch swipe
  dom.lbClose.addEventListener('click', closeLightbox);
  dom.lbPrev.addEventListener('click', () => stepLightbox(-1));
  dom.lbNext.addEventListener('click', () => stepLightbox(1));
  dom.lbJumpChat.addEventListener('click', async () => {
    const item = state.lbItems[state.lbIndex];
    if (!item?.mid) return;
    closeLightbox();
    closeInspectorDrawer();
    await jumpToMid(item.mid);
  });

  let touchStartX = 0;
  dom.lbStage.addEventListener('touchstart', (e) => {
    touchStartX = e.changedTouches[0]?.clientX || 0;
  }, { passive: true });
  dom.lbStage.addEventListener('touchend', (e) => {
    const dx = (e.changedTouches[0]?.clientX || 0) - touchStartX;
    if (Math.abs(dx) > 48) {
      stepLightbox(dx > 0 ? -1 : 1);
    }
  }, { passive: true });

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (!dom.lightbox.classList.contains('hidden')) {
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') stepLightbox(-1);
      else if (e.key === 'ArrowRight') stepLightbox(1);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const target = isMobileViewport() ? dom.mobileSearchInput : dom.desktopSearchInput;
      target.focus();
      target.select();
    } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey
      && dom.filterSheet.classList.contains('hidden') && !dom.inspectorDrawer.classList.contains('open')) {
      const target = e.target;
      // Slash starts regex queries too. Do not claim it from any editable control.
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;
      const search = isMobileViewport() ? dom.mobileSearchInput : dom.desktopSearchInput;
      search.focus();
      if (document.activeElement === search) e.preventDefault();
    } else if (e.key === 'Escape') {
      closeFilterSheet();
      closeInspectorDrawer();
    }
  });
}

// =========================================================
// BOOTSTRAP
// =========================================================
initTheme();
bindEvents();
renderFilterUI();
loadThreads(true);
