/* ================================================================
   My Tab — Dashboard App (Pure Extension Edition)

   This file is the brain of the dashboard. Now that the dashboard
   IS the extension page (not inside an iframe), it can call
   chrome.tabs and chrome.storage directly — no postMessage bridge needed.

   What this file does:
   1. Reads open browser tabs directly via chrome.tabs.query()
   2. Groups tabs by domain with a landing pages category
   3. Renders domain cards, banners, and stats
   4. Handles all user actions (close tabs, save for later, focus tab)
   5. Stores "Saved for Later" tabs in chrome.storage.local (no server)
   ================================================================ */

'use strict';

// 标签标题、收藏标题与 URL 都来自外部网页，必须在 HTML 模板插值前转义。
// 扩展页同时持有设备会话，不能允许标题伪造按钮、链接或任意页面元素。
function escapeMarkup(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function safeSavedLink(value) {
  try { const url = new URL(value); return ['http:', 'https:', 'file:'].includes(url.protocol) ? escapeMarkup(url.href) : '#'; }
  catch { return '#'; }
}
// MV3 禁止内联事件；捕获 favicon 加载失败后隐藏图片。
document.addEventListener('error', event => {
  if (event.target instanceof HTMLImageElement) event.target.hidden = true;
}, true);



/* ----------------------------------------------------------------
   CHROME TABS — Direct API Access

   Since this page IS the extension's new tab page, it has full
   access to chrome.tabs and chrome.storage. No middleman needed.
   ---------------------------------------------------------------- */

// 窗口范围只对当前 My Tab 页面有效，新打开的工作台始终展示全部窗口。
const tabWindowScope = document.getElementById('tabWindowScope');
let openTabs = [];
let dashboardTab;
let tabRequest = 0;

async function fetchOpenTabs() {
  const request = ++tabRequest;
  const currentOnly = tabWindowScope.value === 'current';
  try {
    // 当前窗口指承载本页的窗口。即使用户切走焦点，也不能把另一个窗口当成操作目标。
    const [owner, tabs] = await Promise.all([
      chrome.tabs.getCurrent(), chrome.tabs.query(currentOnly ? { currentWindow: true } : {})
    ]);
    if (request !== tabRequest) return false;
    dashboardTab = owner;
    const newtabUrl = chrome.runtime.getURL('index.html');
    openTabs = tabs.map(t => ({
      id: t.id, url: t.url, title: t.title, windowId: t.windowId, active: t.active,
      pinned: t.pinned, audible: t.audible,
      isTabOut: t.url === newtabUrl || t.url === 'chrome://newtab/',
    }));
  } catch {
    if (request !== tabRequest) return false;
    openTabs = [];
    dashboardTab = null;
  }
  return true;
}

function isProtected(tab) {
  return tab.pinned || tab.audible;
}

// 展示数量和真正关闭都使用同一套规则。只要同网址有受保护副本，去重就保留
// 所有受保护副本。普通网址仍优先留下正在使用的那一页。
function batchTargets(tabs, deduplicate = false) {
  if (!deduplicate) return tabs.filter(t => !isProtected(t));
  const keep = new Map();
  for (const t of tabs) {
    const prev = keep.get(t.url);
    if (!prev || isProtected(t) || (t.active && !isProtected(prev))) keep.set(t.url, t);
  }
  return tabs.filter(t => !isProtected(t) && keep.get(t.url).id !== t.id);
}

async function closeTabSnapshot(snapshot, { single = false, deduplicate = false } = {}) {
  // 首先固定点击时允许关闭的 ID。确认期间解除了固定或停止发声的标签也不扩大到本次范围。
  const original = new Map(snapshot.map(t => [t.id, t]));
  const approved = new Set((single ? snapshot : batchTargets(snapshot, deduplicate)).map(t => t.id));
  if (!approved.size) return [];
  const currentOnly = tabWindowScope.value === 'current';
  const live = await chrome.tabs.query(currentOnly ? { currentWindow: true } : {});
  const matching = live.filter(t => {
    const old = original.get(t.id);
    return old && old.windowId === t.windowId && t.url && old.url === t.url &&
      (!t.pendingUrl || t.pendingUrl === t.url);
  });
  // 关闭前再次核对固定、播放、跳转和移动状态。保留页在此期间消失时，去重仍须留下至少一页。
  const targets = (single ? matching : batchTargets(matching, deduplicate)).filter(t => approved.has(t.id));
  if (!targets.length) return [];
  // 每个 ID 单独记录结果。一项失败时，其余已关闭页面仍可恢复；已自行消失的标签不应被重开。
  const results = await Promise.allSettled(targets.map(t => chrome.tabs.remove(t.id)));
  const remaining = new Set((await chrome.tabs.query({})).map(t => t.id));
  return targets.filter((t, i) => results[i].status === 'fulfilled' && !remaining.has(t.id));
}

async function focusTab(tab) {
  const current = (await chrome.tabs.query({})).find(t => t.id === tab.id && t.url === tab.url);
  if (!current) {
    await renderDashboard();
    showToast('原标签页已关闭或已跳转，列表已更新');
    return;
  }
  await chrome.tabs.update(current.id, { active: true });
  await chrome.windows.update(current.windowId, { focused: true });
}

// 去掉多余的新标签页时沿用窗口范围和批量保护规则，并始终保留发起操作的这一页。
function extraDashboards() {
  return dashboardTab ? openTabs.filter(t => t.isTabOut && t.id !== dashboardTab.id) : [];
}

/* ----------------------------------------------------------------
   SAVED FOR LATER — chrome.storage.local

   Replaces the old server-side SQLite + REST API with Chrome's
   built-in key-value storage. Data persists across browser sessions
   and doesn't require a running server.

   Data shape stored under the "deferred" key:
   [
     {
       id: "1712345678901",          // timestamp-based unique ID
       url: "https://example.com",
       title: "Example Page",
       savedAt: "2026-04-04T10:00:00.000Z",  // ISO date string
       completed: false,             // true = checked off (archived)
       dismissed: false              // true = dismissed without reading
     },
     ...
   ]
   ---------------------------------------------------------------- */

// 同一浏览器里的多个工作台可能同时保存、归档或删除。每次在共享锁内重读后一次性写入，
// 保留旧版的时间戳 ID，新条目使用独立 ID，避免同毫秒保存整组时误勾相邻条目。
async function editDeferred(change) {
  return navigator.locks.request('my-tab-deferred', async () => {
    const { deferred = [] } = await chrome.storage.local.get('deferred');
    const result = change(deferred);
    await chrome.storage.local.set({deferred});
    return result;
  });
}
async function saveForLater(tabs, unique=false) {
  return editDeferred(deferred => {
    const existing = new Set(deferred.filter(t => !t.completed && !t.dismissed).map(t => t.url));
    let added = 0;
    for (const {url,title} of tabs) {
      if (unique && existing.has(url)) continue;
      deferred.push({id:crypto.randomUUID(),url,title,savedAt:new Date().toISOString(),completed:false,dismissed:false});
      existing.add(url);
      added++;
    }
    return added;
  });
}

/**
 * getSavedTabs()
 *
 * Returns all saved tabs from chrome.storage.local.
 * Filters out dismissed items (those are gone for good).
 * Splits into active (not completed) and archived (completed).
 */
async function getSavedTabs() {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const visible = deferred.filter(t => !t.dismissed);
  return {
    active:   visible.filter(t => !t.completed),
    archived: visible.filter(t => t.completed),
  };
}

function checkOffSavedTab(id) {
  return editDeferred(deferred => {
    const tab = deferred.find(t => t.id === id);
    if (tab) {
      tab.completed = true;
      tab.completedAt = new Date().toISOString();
    }
  });
}
function dismissSavedTab(id) {
  return editDeferred(deferred => {
    const tab = deferred.find(t => t.id === id);
    if (tab) tab.dismissed = true;
  });
}

/* ----------------------------------------------------------------
   UI HELPERS
   ---------------------------------------------------------------- */

/**
 * playCloseSound()
 *
 * Plays a clean "swoosh" sound when tabs are closed.
 * Built entirely with the Web Audio API — no sound files needed.
 * A filtered noise sweep that descends in pitch, like air moving.
 */
function playCloseSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const t = ctx.currentTime;

    // Swoosh: shaped white noise through a sweeping bandpass filter
    const duration = 0.25;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * duration, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Generate noise with a natural envelope (quick attack, smooth decay)
    for (let i = 0; i < data.length; i++) {
      const pos = i / data.length;
      // Envelope: ramps up fast in first 10%, then fades out smoothly
      const env = pos < 0.1 ? pos / 0.1 : Math.pow(1 - (pos - 0.1) / 0.9, 1.5);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    // Bandpass filter sweeps from high to low — creates the "swoosh" character
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.0;
    filter.frequency.setValueAtTime(4000, t);
    filter.frequency.exponentialRampToValueAtTime(400, t + duration);

    // Volume
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(t);

    setTimeout(() => ctx.close(), 500);
  } catch {
    // Audio not supported — fail silently
  }
}

/**
 * shootConfetti(x, y)
 *
 * Shoots a burst of colorful confetti particles from the given screen
 * coordinates (typically the center of a card being closed).
 * Pure CSS + JS, no libraries.
 */
function shootConfetti(x, y) {
  const colors = [
    '#c8713a', // amber
    '#e8a070', // amber light
    '#5a7a62', // sage
    '#8aaa92', // sage light
    '#5a6b7a', // slate
    '#8a9baa', // slate light
    '#d4b896', // warm paper
    '#b35a5a', // rose
  ];

  const particleCount = 17;

  for (let i = 0; i < particleCount; i++) {
    const el = document.createElement('div');

    const isCircle = Math.random() > 0.5;
    const size = 5 + Math.random() * 6; // 5–11px
    const color = colors[Math.floor(Math.random() * colors.length)];

    el.style.cssText = `
      position: fixed;
      left: ${x}px;
      top: ${y}px;
      width: ${size}px;
      height: ${size}px;
      background: ${color};
      border-radius: ${isCircle ? '50%' : '2px'};
      pointer-events: none;
      z-index: 9999;
      transform: translate(-50%, -50%);
      opacity: 1;
    `;
    document.body.appendChild(el);

    // Physics: random angle and speed for the outward burst
    const angle   = Math.random() * Math.PI * 2;
    const speed   = 60 + Math.random() * 120;
    const vx      = Math.cos(angle) * speed;
    const vy      = Math.sin(angle) * speed - 80; // bias upward
    const gravity = 200;

    const startTime = performance.now();
    const duration  = 700 + Math.random() * 200; // 700–900ms

    function frame(now) {
      const elapsed  = (now - startTime) / 1000;
      const progress = elapsed / (duration / 1000);

      if (progress >= 1) { el.remove(); return; }

      const px = vx * elapsed;
      const py = vy * elapsed + 0.5 * gravity * elapsed * elapsed;
      const opacity = progress < 0.5 ? 1 : 1 - (progress - 0.5) * 2;
      const rotate  = elapsed * 200 * (isCircle ? 0 : 1);

      el.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px)) rotate(${rotate}deg)`;
      el.style.opacity = opacity;

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }
}

// 连续操作时只让最新反馈计时，避免上一条消息的计时器提前关闭新提示。
let tabToastTimer;
function showToast(message) {
  const toast = document.getElementById('toast');
  document.getElementById('toastText').textContent = message;
  toast.classList.add('visible');
  clearTimeout(tabToastTimer);
  tabToastTimer = setTimeout(() => toast.classList.remove('visible'), 2500);
}

// 只用内存保留网址、位置和窗口属性。每次关闭独立计时，刷新列表或下一次操作
// 不会覆盖上一条提示；重新打开只还原网址，不能还原网页表单和播放进度。
const REOPEN_MS = 10000;
const restoringTabIds = new Set();

function watchReopenedTab(tab) {
  if (!tab || tab.status === 'complete') return;
  // 新页可能只创建了占位符，等网页提交网址后再更新标题。仅记录 ID，不保存浏览内容。
  const id = tab.id;
  restoringTabIds.add(id);
  setTimeout(() => restoringTabIds.delete(id), 30000);
}
function offerReopen(closed, message) {
  const pages = closed.map(({url, index, windowId, pinned, incognito}) => ({
    url: url === 'chrome://newtab/' ? chrome.runtime.getURL('index.html') : url,
    index, windowId, pinned, incognito
  }));
  const expires = Date.now() + REOPEN_MS;
  const row = document.createElement('div');
  row.className = 'reopen-notice';
  const text = document.createElement('span');
  text.textContent = message;
  const reopen = document.createElement('button');
  reopen.type = 'button';
  reopen.textContent = '重新打开';
  reopen.title = '10 秒内可重新打开网址，无法恢复表单或播放进度';
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'dismiss-reopen';
  dismiss.setAttribute('aria-label', '关闭此提示');
  dismiss.textContent = '×';
  row.append(text, reopen, dismiss);
  const stack = document.getElementById('reopenTabs');
  stack.append(row);
  stack.scrollTop = stack.scrollHeight;

  const timer = setTimeout(() => row.remove(), REOPEN_MS);
  dismiss.addEventListener('click', () => {
    clearTimeout(timer);
    row.remove();
  });
  reopen.addEventListener('click', async () => {
    clearTimeout(timer);
    row.remove();
    // 后台页的定时器可能被 Chrome 暂停，执行前还要核对实际截止时间。
    if (Date.now() >= expires) return;
    try {
      const count = await reopenPages(pages);
      await renderDashboard();
      showToast(count === pages.length ? `已重新打开 ${count} 个标签页` : `已打开 ${count} 页，${pages.length - count} 页未能打开`);
    } catch {
      showToast('重新打开未完成，请检查浏览器窗口');
    }
  }, { once: true });
}

async function reopenPages(pages) {
  // 不借用浏览器最近关闭的记录，以免恢复其他窗口后来手动关闭的私密页面。
  // 原窗口还在时按索引从前往后插入；原窗口已随最后一个标签关闭时，按原窗口各建一扇。
  const windows = new Set((await chrome.windows.getAll()).map(w => w.id));
  const destinations = new Map();
  let count = 0;
  for (const page of pages.sort((a, b) => a.index - b.index)) {
    try {
      const { url, windowId, index, pinned, incognito } = page;
      const target = destinations.get(windowId) ?? windowId;
      if (!windows.has(target)) {
        const created = await chrome.windows.create({ url, focused: false, incognito });
        watchReopenedTab(created.tabs?.[0]);
        destinations.set(windowId, created.id);
        windows.add(created.id);
        count++;
        if (pinned && created.tabs?.length) await chrome.tabs.update(created.tabs[0].id, { pinned: true });
      } else {
        const created = await chrome.tabs.create({ url, windowId: target, index, pinned, active: false });
        watchReopenedTab(created);
        count++;
      }
    } catch {
      // 某个本地文件无权打开或目标窗口又被关闭，不中断其余网址的恢复。
    }
  }
  return count;
}

// 归档和稍后查看共用相对时间，近期条目保持分钟精度。
function timeAgo(dateStr) {
  if (!dateStr) return '';
  const then = new Date(dateStr);
  const now  = new Date();
  const diffMins  = Math.floor((now - then) / 60000);
  const diffHours = Math.floor((now - then) / 3600000);
  const diffDays  = Math.floor((now - then) / 86400000);

  if (diffMins < 1)   return '刚刚';
  if (diffMins < 60)  return diffMins + ' 分钟前';
  if (diffHours < 24) return diffHours + ' 小时前';
  if (diffDays === 1) return '昨天';
  return diffDays + ' 天前';
}

/**
 * getGreeting() — "Good morning / afternoon / evening"
 */
function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return '上午好';
  if (hour < 17) return '下午好';
  return '晚上好';
}

/**
 * getDateDisplay() — "Friday, April 4, 2026"
 */
function getDateDisplay() {
  return new Date().toLocaleDateString('zh-CN', {
    weekday: 'long',
    year:    'numeric',
    month:   'long',
    day:     'numeric',
  });
}


/* ----------------------------------------------------------------
   DOMAIN & TITLE CLEANUP HELPERS
   ---------------------------------------------------------------- */

// Map of known hostnames → friendly display names.
const FRIENDLY_DOMAINS = {
  'github.com':           'GitHub',
  'www.github.com':       'GitHub',
  'gist.github.com':      'GitHub Gist',
  'youtube.com':          'YouTube',
  'www.youtube.com':      'YouTube',
  'music.youtube.com':    'YouTube Music',
  'x.com':                'X',
  'www.x.com':            'X',
  'twitter.com':          'X',
  'www.twitter.com':      'X',
  'reddit.com':           'Reddit',
  'www.reddit.com':       'Reddit',
  'old.reddit.com':       'Reddit',
  'substack.com':         'Substack',
  'www.substack.com':     'Substack',
  'medium.com':           'Medium',
  'www.medium.com':       'Medium',
  'linkedin.com':         'LinkedIn',
  'www.linkedin.com':     'LinkedIn',
  'stackoverflow.com':    'Stack Overflow',
  'www.stackoverflow.com':'Stack Overflow',
  'news.ycombinator.com': 'Hacker News',
  'google.com':           'Google',
  'www.google.com':       'Google',
  'mail.google.com':      'Gmail',
  'docs.google.com':      'Google Docs',
  'drive.google.com':     'Google Drive',
  'calendar.google.com':  'Google Calendar',
  'meet.google.com':      'Google Meet',
  'gemini.google.com':    'Gemini',
  'chatgpt.com':          'ChatGPT',
  'www.chatgpt.com':      'ChatGPT',
  'chat.openai.com':      'ChatGPT',
  'claude.ai':            'Claude',
  'www.claude.ai':        'Claude',
  'code.claude.com':      'Claude Code',
  'notion.so':            'Notion',
  'www.notion.so':        'Notion',
  'figma.com':            'Figma',
  'www.figma.com':        'Figma',
  'slack.com':            'Slack',
  'app.slack.com':        'Slack',
  'discord.com':          'Discord',
  'www.discord.com':      'Discord',
  'wikipedia.org':        'Wikipedia',
  'en.wikipedia.org':     'Wikipedia',
  'amazon.com':           'Amazon',
  'www.amazon.com':       'Amazon',
  'netflix.com':          'Netflix',
  'www.netflix.com':      'Netflix',
  'spotify.com':          'Spotify',
  'open.spotify.com':     'Spotify',
  'vercel.com':           'Vercel',
  'www.vercel.com':       'Vercel',
  'npmjs.com':            'npm',
  'www.npmjs.com':        'npm',
  'developer.mozilla.org':'MDN',
  'arxiv.org':            'arXiv',
  'www.arxiv.org':        'arXiv',
  'huggingface.co':       'Hugging Face',
  'www.huggingface.co':   'Hugging Face',
  'producthunt.com':      'Product Hunt',
  'www.producthunt.com':  'Product Hunt',
  'xiaohongshu.com':      'RedNote',
  'www.xiaohongshu.com':  'RedNote',
  'local-files':          '本地文件',
};

function friendlyDomain(hostname) {
  if (!hostname) return '';
  if (Object.hasOwn(FRIENDLY_DOMAINS, hostname)) return FRIENDLY_DOMAINS[hostname];

  if (hostname.endsWith('.substack.com') && hostname !== 'substack.com') {
    return capitalize(hostname.replace('.substack.com', '')) + "'s Substack";
  }
  if (hostname.endsWith('.github.io')) {
    return capitalize(hostname.replace('.github.io', '')) + ' (GitHub Pages)';
  }

  let clean = hostname
    .replace(/^www\./, '')
    .replace(/\.(com|org|net|io|co|ai|dev|app|so|me|xyz|info|us|uk|co\.uk|co\.jp)$/, '');

  return clean.split('.').map(part => capitalize(part)).join(' ');
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function stripTitleNoise(title) {
  if (!title) return '';
  // Strip leading notification count: "(2) Title"
  title = title.replace(/^\(\d+\+?\)\s*/, '');
  // Strip inline counts like "Inbox (16,359)"
  title = title.replace(/\s*\([\d,]+\+?\)\s*/g, ' ');
  // Strip email addresses (privacy + cleaner display)
  title = title.replace(/\s*[\-\u2010-\u2015]\s*[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  title = title.replace(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  // Clean X/Twitter format
  title = title.replace(/\s+on X:\s*/, ': ');
  title = title.replace(/\s*\/\s*X\s*$/, '');
  return title.trim();
}

function cleanTitle(title, hostname) {
  if (!title || !hostname) return title || '';

  const friendly = friendlyDomain(hostname);
  const domain   = hostname.replace(/^www\./, '');
  const seps     = [' - ', ' | ', ' — ', ' · ', ' – '];

  for (const sep of seps) {
    const idx = title.lastIndexOf(sep);
    if (idx === -1) continue;
    const suffix     = title.slice(idx + sep.length).trim();
    const suffixLow  = suffix.toLowerCase();
    if (
      suffixLow === domain.toLowerCase() ||
      suffixLow === friendly.toLowerCase() ||
      suffixLow === domain.replace(/\.\w+$/, '').toLowerCase() ||
      domain.toLowerCase().includes(suffixLow) ||
      friendly.toLowerCase().includes(suffixLow)
    ) {
      const cleaned = title.slice(0, idx).trim();
      if (cleaned.length >= 5) return cleaned;
    }
  }
  return title;
}

function smartTitle(title, url) {
  if (!url) return title || '';
  let pathname = '', hostname = '';
  try { const u = new URL(url); pathname = u.pathname; hostname = u.hostname; }
  catch { return title || ''; }

  const titleIsUrl = !title || title === url || title.startsWith(hostname) || title.startsWith('http');

  if ((hostname === 'x.com' || hostname === 'twitter.com' || hostname === 'www.x.com') && pathname.includes('/status/')) {
    const username = pathname.split('/')[1];
    if (username) return titleIsUrl ? `@${username} 的帖子` : title;
  }

  if (hostname === 'github.com' || hostname === 'www.github.com') {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const [owner, repo, ...rest] = parts;
      if (rest[0] === 'issues' && rest[1]) return `${owner}/${repo} Issue #${rest[1]}`;
      if (rest[0] === 'pull'   && rest[1]) return `${owner}/${repo} PR #${rest[1]}`;
      if (rest[0] === 'blob' || rest[0] === 'tree') return `${owner}/${repo} — ${rest.slice(2).join('/')}`;
      if (titleIsUrl) return `${owner}/${repo}`;
    }
  }

  if ((hostname === 'www.youtube.com' || hostname === 'youtube.com') && pathname === '/watch') {
    if (titleIsUrl) return 'YouTube 视频';
  }

  if ((hostname === 'www.reddit.com' || hostname === 'reddit.com' || hostname === 'old.reddit.com') && pathname.includes('/comments/')) {
    const parts  = pathname.split('/').filter(Boolean);
    const subIdx = parts.indexOf('r');
    if (subIdx !== -1 && parts[subIdx + 1]) {
      if (titleIsUrl) return `r/${parts[subIdx + 1]} 的帖子`;
    }
  }

  return title || url;
}


/* ----------------------------------------------------------------
   SVG ICON STRINGS
   ---------------------------------------------------------------- */
const ICONS = {
  tabs:    `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M3 8.25V18a2.25 2.25 0 0 0 2.25 2.25h13.5A2.25 2.25 0 0 0 21 18V8.25m-18 0V6a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 6v2.25m-18 0h18" /></svg>`,
  close:   `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>`,
};


/* ----------------------------------------------------------------
   IN-MEMORY STORE FOR OPEN-TAB GROUPS
   ---------------------------------------------------------------- */
let domainGroups = [];


/* ----------------------------------------------------------------
   HELPER: filter out browser-internal pages
   ---------------------------------------------------------------- */

/**
 * getRealTabs()
 *
 * Returns tabs that are real web pages — no chrome://, extension
 * pages, about:blank, etc.
 */
function getRealTabs() {
  return openTabs.filter(t => {
    const url = t.url || '';
    return (
      !url.startsWith('chrome://') &&
      !url.startsWith('chrome-extension://') &&
      !url.startsWith('about:') &&
      !url.startsWith('edge://') &&
      !url.startsWith('brave://')
    );
  });
}

/**
 * checkTabOutDupes()
 *
 * Counts how many My Tab pages are open. If more than 1,
 * shows a banner offering to close the extras.
 */
function checkTabOutDupes() {
  const extra = extraDashboards();
  const count = batchTargets(extra).length;
  const banner = document.getElementById('tabOutDupeBanner');
  banner.style.display = count ? 'flex' : 'none';
  document.getElementById('tabOutDupeCount').textContent = extra.length + 1;
  banner.querySelector('button').textContent = extra.length === count
    ? '仅保留当前页' : `清理未保护的页面 (${count})`;
}

// 原始分组始终保留，界面渲染和关闭操作共用筛选结果，清空输入后即可恢复全部。
const tabsSearch = document.getElementById('tabsSearch');
const clearTabsSearch = document.getElementById('clearTabsSearch');
let visibleTabGroups = [];
const expandedTabGroups = new Set();

function tabLabel(tab, domain) {
  let label = cleanTitle(smartTitle(stripTitleNoise(tab.title || ''), tab.url), domain);
  const parsed = new URL(tab.url);
  if (parsed.hostname === 'localhost' && parsed.port) label = parsed.port + ' ' + label;
  return label || tab.url;
}

function renderTabRow(tab, copies, domain) {
  const count = copies.length;
  const pinned = copies.some(t => t.pinned);
  const audible = copies.some(t => t.audible);
  const protection = [pinned && '固定', audible && '有声'].filter(Boolean).join(' · ');
  const title = escapeMarkup(tabLabel(tab, domain));
  const url = escapeMarkup(tab.url);
  // 标题本身是原生按钮，可 Tab 聚焦、回车切换。关闭和稍后查看是平级控件，互不触发。
  return `<div class="page-chip" data-tab-id="${tab.id}">
    <button class="chip-focus" data-action="focus-tab" data-tab-url="${url}" title="${title}">
      <span class="chip-text">${title}</span>
      ${protection ? `<span class="chip-protection" title="批量操作跳过此网址中固定或有声的标签页">${protection}</span>` : ''}
      ${count > 1 ? `<span class="chip-dupe-badge">×${count}</span>` : ''}
    </button>
    <div class="chip-actions">
      <button class="chip-action chip-save" data-action="defer-single-tab" data-tab-url="${url}" aria-label="保存到稍后查看并关闭 · ${title}" title="保存到稍后查看并关闭">
        <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z"/></svg>
      </button>
      <button class="chip-action chip-close" data-action="close-single-tab" data-tab-url="${url}" aria-label="关闭一个标签页 · ${title}" title="关闭一个标签页">${ICONS.close}</button>
    </div>
  </div>`;
}

// 批量保存只处理稍后查看可以重新访问的网址，无法重开的页面必须留在浏览器中。
function savable(tabs) {
  return batchTargets(tabs).filter(t => safeSavedLink(t.url) !== '#');
}

function renderDomainCard(group, index) {
  const {domain, tabs} = group;
  const name = domain === '__landing-pages__' ? '网站首页' : (group.label || friendlyDomain(domain) || domain);
  const stableId = 'domain-' + domain.replace(/[^a-z0-9]/g, '-');
  const copies = new Map();
  for (const tab of tabs) {
    if (!copies.has(tab.url)) copies.set(tab.url, []);
    copies.get(tab.url).push(tab);
  }
  // 重复行优先代表未保护的副本，避免单击行尾叉号时意外关掉同网址的固定页。
  const unique = [...copies.values()].map(items => items.find(t => !isProtected(t)) || items[0]);
  const extras = batchTargets(tabs, true).length;
  const closable = batchTargets(tabs).length;
  const later = savable(tabs).length;
  const expanded = expandedTabGroups.has(domain);
  const display = expanded ? unique : unique.slice(0, 8);
  const more = unique.length - 8;
  const descriptor = group.label || ['__landing-pages__','local-files'].includes(domain) ? '' : domain;
  // 组图标本地生成，不将用户正在浏览的域名发送给外部图标服务。
  const mark = descriptor ? escapeMarkup(Array.from(name)[0].toUpperCase()) : ICONS.tabs;
  return `<article class="mission-card domain-card" data-domain-id="${stableId}" data-group-index="${index}">
    <div class="mission-top">
      <span class="domain-mark" aria-hidden="true">${mark}</span>
      <div class="mission-heading"><h3 class="mission-name">${escapeMarkup(name)}</h3>
        ${descriptor ? `<small>${escapeMarkup(descriptor)}</small>` : ''}
      </div>
      <span class="open-tabs-badge">${tabs.length} 页</span>
    </div>
    <div class="mission-pages">
      ${display.map(tab => renderTabRow(tab, copies.get(tab.url), domain)).join('')}
      ${more > 0 ? `<button class="page-chip-overflow" data-action="expand-chips" aria-expanded="${expanded}">${expanded ? '收起' : '展开其余 ' + more + ' 项'}</button>` : ''}
    </div>
    ${tabs.length > 1 || tabsSearch.value.trim() ? `<div class="actions">
      ${extras ? `<button class="action-btn" data-action="dedup-keep-one" title="每个网址保留一页，所有固定或有声副本均保留">去除 ${extras} 个重复页</button>` : ''}
      <button class="action-btn" data-action="defer-domain-tabs" title="先保存到稍后查看，再关闭未受保护的标签页" ${later ? '' : 'disabled'}>${tabsSearch.value.trim() ? '匹配项稍后看' : '整组稍后看'}</button>
      <button class="action-btn close-tabs" data-action="close-domain-tabs" data-domain-id="${stableId}" ${closable ? '' : 'disabled'}>${tabsSearch.value.trim() ? '关闭本组匹配项' : '关闭本组'} (${closable})</button>
    </div>` : ''}
  </article>`;
}

function drawOpenTabs() {
  const query = tabsSearch.value.trim().toLowerCase();
  clearTabsSearch.hidden = !tabsSearch.value;
  visibleTabGroups = !query ? domainGroups : domainGroups.map(group => ({
    ...group,
    tabs: group.tabs.filter(tab => [tab.title, new URL(tab.url).hostname, tabLabel(tab, group.domain), group.label, friendlyDomain(group.domain)]
      .some(value => value && value.toLowerCase().includes(query)))
  })).filter(group => group.tabs.length);
  const count = visibleTabGroups.reduce((sum, group) => sum + group.tabs.length, 0);
  const closable = batchTargets(visibleTabGroups.flatMap(group => group.tabs)).length;
  const protectedCount = count - closable;
  document.getElementById('openTabsSectionCount').textContent =
    `${query ? '匹配 ' : ''}${count} 页 · ${visibleTabGroups.length} 组` +
    (protectedCount ? ` · 已保护 ${protectedCount} 页` : '');
  const batch = document.querySelector('[data-action="close-all-open-tabs"]');
  batch.hidden = !count;
  batch.disabled = !closable;
  batch.textContent = `${query ? '关闭匹配项' : '全部关闭'} (${closable})`;
  const list = document.getElementById('openTabsMissions');
  list.innerHTML = visibleTabGroups.map(renderDomainCard).join('') ||
    `<div class="missions-empty-state">${ICONS.tabs}
       <strong>${query ? '没有匹配的标签页' : '暂无打开的网页'}</strong>
       <span>${query ? '试试其他标题或域名，或清空搜索查看全部。' : '打开网页后，这里会按站点自动分组。'}</span>
    </div>`;
}

function resetTabSearch() {
  tabsSearch.value = '';
  drawOpenTabs();
  tabsSearch.focus();
}
tabWindowScope.addEventListener('change', () => {
  // 保留搜索内容。切换范围到新查询返回之间先清空可操作列表，避免误用上一个窗口范围。
  domainGroups = [];
  openTabs = [];
  drawOpenTabs();
  checkTabOutDupes();
  renderDashboard();
});
tabsSearch.addEventListener('input', drawOpenTabs);
clearTabsSearch.addEventListener('click', resetTabSearch);
tabsSearch.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.isComposing) {
    event.preventDefault();
    resetTabSearch();
  }
});

/* ----------------------------------------------------------------
   SAVED FOR LATER — Render Checklist Column
   ---------------------------------------------------------------- */

/**
 * renderDeferredColumn()
 *
 * Reads saved tabs from chrome.storage.local and renders the right-side
 * "Saved for Later" checklist column. Shows active items as a checklist
 * and completed items in a collapsible archive.
 */
async function renderDeferredColumn() {
  const column         = document.getElementById('deferredColumn');
  const list           = document.getElementById('deferredList');
  const empty          = document.getElementById('deferredEmpty');
  const countEl        = document.getElementById('deferredCount');
  const archiveEl      = document.getElementById('deferredArchive');
  const archiveCountEl = document.getElementById('archiveCount');

  if (!column) return;

  try {
    const { active, archived } = await getSavedTabs();

    // Hide the entire column if there's nothing to show
    if (active.length === 0 && archived.length === 0) {
      column.style.display = 'none';
      return;
    }

    column.style.display = 'block';

    // Render active checklist items
    if (active.length > 0) {
      countEl.textContent = `${active.length} 项`;
      list.innerHTML = active.map(item => renderDeferredItem(item)).join('');
      list.style.display = 'block';
      empty.style.display = 'none';
    } else {
      list.style.display = 'none';
      countEl.textContent = '';
      empty.style.display = 'block';
    }

    // Render archive section
    if (archived.length > 0) {
      archiveCountEl.textContent = `(${archived.length})`;
      drawArchive(archived);
      archiveEl.style.display = 'block';
    } else {
      archiveEl.style.display = 'none';
    }

  } catch (err) {
    console.warn('[tab-out] Could not load saved tabs:', err);
    column.style.display = 'none';
  }
}

/**
 * renderDeferredItem(item)
 *
 * Builds HTML for one active checklist item: checkbox, title link,
 * domain, time ago, dismiss button.
 */
function renderDeferredItem(item) {
  let domain = '';
  try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}
  const ago = timeAgo(item.savedAt);

  return `
    <div class="deferred-item" data-deferred-id="${escapeMarkup(item.id)}">
      <input type="checkbox" class="deferred-checkbox" title="标为已读并归档" aria-label="标为已读并归档 · ${escapeMarkup(item.title || item.url)}" data-action="check-deferred" data-deferred-id="${escapeMarkup(item.id)}">
      <div class="deferred-info">
        <a href="${safeSavedLink(item.url)}" target="_blank" rel="noopener" class="deferred-title" title="${escapeMarkup(item.title || '')}">
          ${escapeMarkup(item.title || item.url)}
        </a>
        <div class="deferred-meta">
          <span>${escapeMarkup(domain)}</span>
          <span>${ago}</span>
        </div>
      </div>
      <button class="deferred-dismiss" data-action="dismiss-deferred" data-deferred-id="${escapeMarkup(item.id)}" title="移除" aria-label="移除 · ${escapeMarkup(item.title || item.url)}">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
      </button>
    </div>`;
}

/**
 * renderArchiveItem(item)
 *
 * Builds HTML for one completed/archived item (simpler: just title + date).
 */
function renderArchiveItem(item) {
  const ago = item.completedAt ? timeAgo(item.completedAt) : timeAgo(item.savedAt);
  return `
    <div class="archive-item">
      <a href="${safeSavedLink(item.url)}" target="_blank" rel="noopener" class="archive-item-title" title="${escapeMarkup(item.title || '')}">
        ${escapeMarkup(item.title || item.url)}
      </a>
      <span class="archive-item-date">${ago}</span>
    </div>`;
}


/* ----------------------------------------------------------------
   MAIN DASHBOARD RENDERER
   ---------------------------------------------------------------- */

/**
 * renderStaticDashboard()
 *
 * The main render function:
 * 1. Paints greeting + date
 * 2. Fetches open tabs via chrome.tabs.query()
 * 3. Groups tabs by domain (with landing pages pulled out to their own group)
 * 4. Renders domain cards
 * 5. Renders the "Saved for Later" checklist
 */
async function renderStaticDashboard() {
  // 保留原有日期更新，查询按进入标签页时的实际窗口状态执行。
  const greetingEl = document.getElementById('greeting');
  const dateEl     = document.getElementById('dateDisplay');
  if (greetingEl) greetingEl.textContent = getGreeting();
  if (dateEl)     dateEl.textContent     = getDateDisplay();

  // --- Fetch tabs ---
  if (!await fetchOpenTabs()) return;
  const realTabs = getRealTabs();

  // --- Group tabs by domain ---
  // Landing pages (Gmail inbox, Twitter home, etc.) get their own special group
  // so they can be closed together without affecting content tabs on the same domain.
  const LANDING_PAGE_PATTERNS = [
    { hostname: 'mail.google.com', test: (p, h) =>
        !h.includes('#inbox/') && !h.includes('#sent/') && !h.includes('#search/') },
    { hostname: 'x.com',               pathExact: ['/home'] },
    { hostname: 'www.linkedin.com',    pathExact: ['/'] },
    { hostname: 'github.com',          pathExact: ['/'] },
    { hostname: 'www.youtube.com',     pathExact: ['/'] },
    // Merge personal patterns from config.local.js (if it exists)
    ...(typeof LOCAL_LANDING_PAGE_PATTERNS !== 'undefined' ? LOCAL_LANDING_PAGE_PATTERNS : []),
  ];

  function isLandingPage(url) {
    try {
      const parsed = new URL(url);
      return LANDING_PAGE_PATTERNS.some(p => {
        // Support both exact hostname and suffix matching (for wildcard subdomains)
        const hostnameMatch = p.hostname
          ? parsed.hostname === p.hostname
          : p.hostnameEndsWith
            ? parsed.hostname.endsWith(p.hostnameEndsWith)
            : false;
        if (!hostnameMatch) return false;
        if (p.test)       return p.test(parsed.pathname, url);
        if (p.pathPrefix) return parsed.pathname.startsWith(p.pathPrefix);
        if (p.pathExact)  return p.pathExact.includes(parsed.pathname);
        return parsed.pathname === '/';
      });
    } catch { return false; }
  }

  domainGroups = [];
  const groupMap    = Object.create(null);
  const landingTabs = [];

  // Custom group rules from config.local.js (if any)
  const customGroups = typeof LOCAL_CUSTOM_GROUPS !== 'undefined' ? LOCAL_CUSTOM_GROUPS : [];

  // Check if a URL matches a custom group rule; returns the rule or null
  function matchCustomGroup(url) {
    try {
      const parsed = new URL(url);
      return customGroups.find(r => {
        const hostMatch = r.hostname
          ? parsed.hostname === r.hostname
          : r.hostnameEndsWith
            ? parsed.hostname.endsWith(r.hostnameEndsWith)
            : false;
        if (!hostMatch) return false;
        if (r.pathPrefix) return parsed.pathname.startsWith(r.pathPrefix);
        return true; // hostname matched, no path filter
      }) || null;
    } catch { return null; }
  }

  for (const tab of realTabs) {
    try {
      if (isLandingPage(tab.url)) {
        landingTabs.push(tab);
        continue;
      }

      // Check custom group rules first (e.g. merge subdomains, split by path)
      const customRule = matchCustomGroup(tab.url);
      if (customRule) {
        const key = customRule.groupKey;
        if (!groupMap[key]) groupMap[key] = { domain: key, label: customRule.groupLabel, tabs: [] };
        groupMap[key].tabs.push(tab);
        continue;
      }

      let hostname;
      if (tab.url && tab.url.startsWith('file://')) {
        hostname = 'local-files';
      } else {
        hostname = new URL(tab.url).hostname;
      }
      if (!hostname) continue;

      if (!groupMap[hostname]) groupMap[hostname] = { domain: hostname, tabs: [] };
      groupMap[hostname].tabs.push(tab);
    } catch {
      // Skip malformed URLs
    }
  }

  if (landingTabs.length > 0) {
    groupMap['__landing-pages__'] = { domain: '__landing-pages__', tabs: landingTabs };
  }

  // Sort: landing pages first, then domains from landing page sites, then by tab count
  // Collect exact hostnames and suffix patterns for priority sorting
  const landingHostnames = new Set(LANDING_PAGE_PATTERNS.map(p => p.hostname).filter(Boolean));
  const landingSuffixes = LANDING_PAGE_PATTERNS.map(p => p.hostnameEndsWith).filter(Boolean);
  function isLandingDomain(domain) {
    if (landingHostnames.has(domain)) return true;
    return landingSuffixes.some(s => domain.endsWith(s));
  }
  domainGroups = Object.values(groupMap).sort((a, b) => {
    const aIsLanding = a.domain === '__landing-pages__';
    const bIsLanding = b.domain === '__landing-pages__';
    if (aIsLanding !== bIsLanding) return aIsLanding ? -1 : 1;

    const aIsPriority = isLandingDomain(a.domain);
    const bIsPriority = isLandingDomain(b.domain);
    if (aIsPriority !== bIsPriority) return aIsPriority ? -1 : 1;

    return b.tabs.length - a.tabs.length;
  });

  drawOpenTabs();
  // --- Check for duplicate My Tab tabs ---
  checkTabOutDupes();

  // --- Render "Saved for Later" column ---
  await renderDeferredColumn();
}

async function renderDashboard() {
  await renderStaticDashboard();
}


// 已展开的归档也保留检索条件。单个汉字即可查找，新增归档时不会重置当前查询。
function drawArchive(archived) {
  const q = document.getElementById('archiveSearch').value.trim().toLowerCase();
  const results = archived.filter(item => [item.title, item.url].some(v => (v || '').toLowerCase().includes(q)));
  document.getElementById('archiveList').innerHTML = results.map(renderArchiveItem).join('')
    || '<div class="deferred-empty">没有匹配的归档</div>';
}
document.getElementById('archiveSearch').addEventListener('input', async () => {
  drawArchive((await getSavedTabs()).archived);
});
document.getElementById('archiveToggle').addEventListener('click', e => {
  const open = e.currentTarget.classList.toggle('open');
  e.currentTarget.setAttribute('aria-expanded',String(open));
  document.getElementById('archiveBody').style.display = open ? 'block' : 'none';
});

async function handleTabAction(button) {
  const action = button.dataset.action;
  if (action === 'refresh-open-tabs' || action === 'close-tabout-dupes') {
    const removed = action === 'close-tabout-dupes' ? await closeTabSnapshot(extraDashboards()) : [];
    if (removed.length) offerReopen(removed, `已关闭 ${removed.length} 个 My Tab 页面`);
    else showToast('标签页已刷新');
    await renderDashboard();
    return;
  }
  if (action === 'check-deferred' || action === 'dismiss-deferred') {
    const archive = action === 'check-deferred';
    await (archive ? checkOffSavedTab : dismissSavedTab)(button.dataset.deferredId);
    await renderDeferredColumn();
    showToast(archive ? '已移到归档' : '已从稍后查看移除');
    return;
  }

  const card = button.closest('.mission-card');
  const index = Number(card?.dataset.groupIndex);
  const group = visibleTabGroups[index];
  if (action === 'expand-chips' && group) {
    if (expandedTabGroups.has(group.domain)) expandedTabGroups.delete(group.domain);
    else expandedTabGroups.add(group.domain);
    drawOpenTabs();
    document.querySelector(`[data-group-index="${index}"] [data-action="expand-chips"]`)?.focus({preventScroll:true});
    return;
  }

  // 以当前匹配项的快照决定操作范围。显示数量与确认框数量共用同一个数组。
  let selection;
  const save = action === 'defer-single-tab';
  const saveGroup = action === 'defer-domain-tabs';
  let added = 0;
  const deduplicate = action === 'dedup-keep-one';
  if (action === 'close-all-open-tabs') {
    selection = visibleTabGroups.flatMap(g => g.tabs);
    const scope = tabWindowScope.value === 'current' ? '当前窗口' : '所有窗口';
    const count = batchTargets(selection).length;
    const skip = selection.length - count;
    const extra = skip ? `将跳过 ${skip} 个固定或有声的标签页。` : '';
    if (!count || !confirm(`确定关闭${scope}中${tabsSearch.value.trim() ? '匹配的' : '列出的'} ${count} 个标签页？${extra}`)) return;
  } else if (saveGroup && group) {
    selection = savable(group.tabs);
    if (!selection.length) return;
    const total = new Set(selection.map(tab => tab.url)).size;
    const skipped = group.tabs.length - selection.length;
    const label = tabsSearch.value.trim() ? '本组匹配项' : '本组';
    const warning = skipped ? '跳过 '+skipped+' 个固定、有声或无法重新打开的标签页。' : '';
    if (!confirm('将'+label+'的 '+total+' 个网址保存到稍后查看，并关闭 '+selection.length+' 个标签页？已有网址不重复添加。'+warning)) return;
    // 必须等存储确认后再关闭。即使磁盘或配额不足，也不让用户丢失尚未收好的页面。
    try {
      added = await saveForLater(selection.map(t => ({url:t.url,title:tabLabel(t,group.domain)})),true);
    } catch {
      showToast('保存失败，未关闭任何标签页');
      return;
    }
  } else if ((action === 'close-domain-tabs' || deduplicate) && group) {
    selection = group.tabs;
  } else {
    const id = Number(button.closest('.page-chip')?.dataset.tabId);
    const tab = group?.tabs.find(t => t.id === id);
    if (!tab) return;
    if (action === 'focus-tab') return focusTab(tab);
    if (!save && action !== 'close-single-tab') return;
    if (save) await saveForLater([{url:tab.url,title:tabLabel(tab,group.domain)}]);
    selection = [tab];
  }

  // 单页关闭和「稍后查看」都是明确的逐页选择，允许用户主动关闭固定或有声的页面。
  const single = save || action === 'close-single-tab';
  const removed = await closeTabSnapshot(selection, { single, deduplicate });
  const closed = removed.length;
  if (closed && !save) {
    const note = saveGroup ? '稍后查看新增 '+added+' 项 · 已关闭 '+closed+' 页' : '';
    offerReopen(removed, note || (deduplicate ? `已去除 ${closed} 个重复页` : `已关闭 ${closed} 个标签页`));
    playCloseSound();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const rect = button.getBoundingClientRect();
      shootConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
  }
  await renderDashboard();
  if (save) showToast(closed ? '已保存到稍后查看并关闭' : '已保存，原标签页已变化');
  else if (!closed) showToast(saveGroup ? '已保存，原标签页已变化' : '标签页已变化，列表已更新');
}

// 同一个按钮在异步操作期间禁用，防止连点时重复保存和关闭。
document.addEventListener('click', async e => {
  const button = e.target.closest('#dashboardColumns [data-action], #tabOutDupeBanner [data-action]');
  if (!button || button.disabled) return;
  const keyboard = e.detail === 0;
  const controls = () => [...document.querySelectorAll('#openTabsMissions button, #deferredColumn :is(button,input,a)')]
    .filter(el => el.getClientRects().length);
  const position = keyboard ? controls().indexOf(button) : -1;
  button.disabled = true;
  try {
    await handleTabAction(button);
  } catch {
    await renderDashboard();
    showToast('操作未完成，请核对列表后重试');
  } finally {
    // 总按钮复用同一个 DOM 节点，重绘已经算出禁用态，不能在 finally 中无条件解锁。
    if (button.dataset.action === 'close-all-open-tabs') {
      button.disabled = !visibleTabGroups.some(group => group.tabs.some(t => !isProtected(t)));
    } else button.disabled = false;
    if (keyboard && !document.hidden && document.activeElement === document.body && document.body.dataset.view === 'tabs') {
      // 重绘列表后把键盘焦点交给同位置控件。窗口失焦或鼠标操作不主动抢焦点。
      const target = button.isConnected && button.getClientRects().length ? button : controls()[position] || tabsSearch;
      target.focus();
    }
  }
});

// 在新标签页打开与实际查看列表之间，其他窗口可能已关闭或新建网页。切回时保留原搜索条件。
new MutationObserver(() => {
  if (document.body.dataset.view === 'tabs') renderDashboard();
}).observe(document.body, {attributes:true,attributeFilter:['data-view']});
// 有声和固定状态会在其他窗口改变。只在正在查看标签管理页时更新，不轮询后台页面。
let protectionRefresh;
chrome.tabs.onUpdated.addListener((id, changes, tab) => {
  // 工作台自己的关闭音效不应触发卡片重绘。其他窗口事件也不能干扰当前窗口的筛选。
  if (id === dashboardTab?.id || document.hidden || document.body.dataset.view !== 'tabs') return;
  if (tabWindowScope.value === 'current' && tab.windowId !== dashboardTab?.windowId) return;
  const restored = restoringTabIds.has(id) && (changes.url || changes.title || changes.status === 'complete');
  if (changes.status === 'complete') restoringTabIds.delete(id);
  if (!restored && !('pinned' in changes || 'audible' in changes)) return;
  clearTimeout(protectionRefresh);
  protectionRefresh = setTimeout(async () => {
    if (document.hidden || document.body.dataset.view !== 'tabs') return;
    const focused = document.activeElement;
    const row = focused?.closest('.page-chip');
    await renderDashboard();
    // 其他标签的状态变化不应抢走当前的键盘操作位置。
    if (row && document.activeElement === document.body) {
      document.querySelector(`[data-tab-id="${row.dataset.tabId}"] [data-action="${focused.dataset.action}"]`)?.focus({ preventScroll: true });
    }
  }, 100);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && document.body.dataset.view === 'tabs') renderDashboard();
});
renderDashboard();

// 另一张工作台中进行的保存或归档只更新右栏，不影响当前搜索、窗口范围和展开状态。
chrome.storage.onChanged.addListener((changes,area) => {
  if (area === 'local' && changes.deferred && !document.hidden && document.body.dataset.view === 'tabs') {
    renderDeferredColumn();
  }
});
