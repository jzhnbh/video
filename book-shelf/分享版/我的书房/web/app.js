/* ==========================================================
   我的书房 — 前端逻辑（原生 JS，无构建）
   契约：window.render 不适用；本页面是普通应用而非逐帧视频。
   ========================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------
     基础工具
  --------------------------------------------------------- */

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  function hashString(text) {
    var str = String(text == null ? '' : text);
    var hash = 0;
    for (var i = 0; i < str.length; i++) {
      hash = (hash * 31 + str.charCodeAt(i)) | 0;
    }
    return Math.abs(hash);
  }

  function firstChar(text) {
    var chars = Array.from(String(text == null ? '' : text).trim());
    return chars.length ? chars[0] : '书';
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function makeId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      }
    } catch (err) { /* 忽略，走兜底 */ }
    return (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).slice(0, 16);
  }

  function spineLength(spine) {
    if (!spine) return 0;
    if (typeof spine.length === 'number') return spine.length;
    if (spine.spineItems && typeof spine.spineItems.length === 'number') return spine.spineItems.length;
    return 0;
  }

  function debounce(fn, wait) {
    var timer = 0;
    return function () {
      var args = arguments;
      var self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(self, args); }, wait);
    };
  }

  function ApiError(message, status) {
    this.name = 'ApiError';
    this.message = message || '请求失败';
    this.status = status || 0;
    if (Error.captureStackTrace) Error.captureStackTrace(this, ApiError);
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  async function request(path, options) {
    var res;
    try {
      res = await fetch(path, options || {});
    } catch (err) {
      throw new ApiError('网络错误：无法连接本地服务，请确认 serve.py 仍在运行');
    }
    if (!res.ok) {
      var message = '请求失败（HTTP ' + res.status + '）';
      try {
        var type = res.headers.get('Content-Type') || '';
        if (type.indexOf('json') >= 0) {
          var data = await res.json();
          if (data && typeof data.error === 'string' && data.error) message = data.error;
        }
      } catch (err) { /* 保留默认文案 */ }
      throw new ApiError(message, res.status);
    }
    return res;
  }

  async function apiJSON(path, options) {
    var res = await request(path, options);
    var text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (err) {
      throw new ApiError('服务器返回了无法解析的数据', res.status);
    }
  }

  /* ---------------------------------------------------------
     Toast
  --------------------------------------------------------- */

  function toast(message, type) {
    var root = $('#toastRoot');
    if (!root) return;
    while (root.children.length >= 4) root.removeChild(root.firstChild);
    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' toast-' + type : '');
    el.textContent = message;
    root.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });
    setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, 2500);
  }

  /* ---------------------------------------------------------
     文案格式化
  --------------------------------------------------------- */

  function formatDuration(seconds) {
    var s = Math.max(0, Math.floor(Number(seconds) || 0));
    if (s <= 0) return '未开始';
    if (s < 60) return '不足 1 分钟';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟';
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    return m ? (h + ' 小时 ' + m + ' 分') : (h + ' 小时');
  }

  function formatWhen(iso) {
    if (!iso) return '尚未阅读';
    var t = Date.parse(iso);
    if (!isFinite(t)) return '尚未阅读';
    var diff = Date.now() - t;
    if (diff < 60 * 1000) return '刚刚读过';
    if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 2 * 86400 * 1000) return '昨天';
    if (diff < 30 * 86400 * 1000) return Math.floor(diff / 86400000) + ' 天前';
    var d = new Date(t);
    return d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate());
  }

  /* ---------------------------------------------------------
     设置（localStorage）
  --------------------------------------------------------- */

  var SETTINGS_KEY = 'bookshelf.settings';
  var FONT_SIZES = [90, 100, 115, 130];
  var LINE_HEIGHTS = [1.45, 1.7, 2];
  var READING_MODES = ['paged', 'scroll'];
  var THEMES = {
    light: { bg: '#faf6ef', ink: '#332c24' },
    sepia: { bg: '#f0e2c6', ink: '#43331f' },
    dark: { bg: '#15171b', ink: '#d9d3c7' }
  };

  function loadSettings() {
    var result = { fontSize: 100, lineHeight: 1.7, theme: 'light', mode: 'paged' };
    var raw = null;
    try { raw = window.localStorage.getItem(SETTINGS_KEY); } catch (err) { raw = null; }
    if (!raw) return result;
    try {
      var data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return result;
      var font = Number(data.fontSize);
      var line = Number(data.lineHeight);
      if (FONT_SIZES.indexOf(font) >= 0) result.fontSize = font;
      if (LINE_HEIGHTS.indexOf(line) >= 0) result.lineHeight = line;
      if (data.theme === 'light' || data.theme === 'sepia' || data.theme === 'dark') {
        result.theme = data.theme;
      }
      if (READING_MODES.indexOf(data.mode) >= 0) result.mode = data.mode;
    } catch (err) { /* 损坏的设置按默认值 */ }
    return result;
  }

  var settings = loadSettings();

  function persistSettings() {
    try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (err) { /* 隐私模式忽略 */ }
  }

  function applySettings() {
    var readerView = $('#readerView');
    if (readerView) {
      readerView.setAttribute('data-theme', settings.theme);
      readerView.setAttribute('data-mode', settings.mode);
    }
    $$('#modeGroup button').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.mode === settings.mode);
    });
    $$('#fontSizeGroup button').forEach(function (btn) {
      btn.classList.toggle('active', Number(btn.dataset.font) === settings.fontSize);
    });
    $$('#lineHeightGroup button').forEach(function (btn) {
      btn.classList.toggle('active', Number(btn.dataset.line) === settings.lineHeight);
    });
    $$('#themeGroup button').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.theme === settings.theme);
    });
    applyToRendition();
  }

  function applyToRendition() {
    if (!reader || !reader.rendition) return;
    var theme = THEMES[settings.theme] || THEMES.light;
    try {
      var themes = reader.rendition.themes;
      themes.register('bookshelf', {
        'html': { 'background': theme.bg },
        'body': { 'color': theme.ink, 'background': theme.bg },
        'a': { 'color': theme.ink },
        '::selection': { 'background': 'rgba(160, 110, 60, 0.28)' }
      });
      themes.select('bookshelf');
      themes.fontSize(settings.fontSize + '%');
      themes.override('line-height', String(settings.lineHeight), true);
    } catch (err) { /* 主题失败不影响阅读 */ }
  }

  /* ---------------------------------------------------------
     书架
  --------------------------------------------------------- */

  var shelfBooks = [];
  var shelfRequestId = 0;
  var importBusy = false;
  var importHideTimer = 0;

  function normalizeBook(raw) {
    if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
    return {
      id: raw.id,
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : '未命名书籍',
      author: typeof raw.author === 'string' ? raw.author : '',
      language: typeof raw.language === 'string' ? raw.language : '',
      hasCover: !!raw.hasCover,
      sizeBytes: Number(raw.sizeBytes) || 0,
      importedAt: typeof raw.importedAt === 'string' ? raw.importedAt : '',
      lastOpenedAt: typeof raw.lastOpenedAt === 'string' ? raw.lastOpenedAt : null,
      progress: clamp(Number(raw.progress) || 0, 0, 100),
      readSeconds: Math.max(0, Math.floor(Number(raw.readSeconds) || 0))
    };
  }

  function sortBooks() {
    shelfBooks.sort(function (a, b) {
      var aOpen = a.lastOpenedAt ? Date.parse(a.lastOpenedAt) : NaN;
      var bOpen = b.lastOpenedAt ? Date.parse(b.lastOpenedAt) : NaN;
      var aHas = isFinite(aOpen);
      var bHas = isFinite(bOpen);
      if (aHas && bHas && aOpen !== bOpen) return bOpen - aOpen;
      if (aHas !== bHas) return aHas ? -1 : 1;
      var aImport = Date.parse(a.importedAt) || 0;
      var bImport = Date.parse(b.importedAt) || 0;
      if (aImport !== bImport) return bImport - aImport;
      return a.title.localeCompare(b.title, 'zh-CN');
    });
  }

  async function loadShelf() {
    var requestId = ++shelfRequestId;
    try {
      var data = await apiJSON('/api/books');
      if (requestId !== shelfRequestId) return;
      var list = data && Array.isArray(data.books) ? data.books : [];
      shelfBooks = list.map(normalizeBook).filter(Boolean);
      sortBooks();
      renderShelf();
    } catch (err) {
      if (requestId !== shelfRequestId) return;
      toast('书架加载失败：' + err.message, 'error');
      renderShelf();
    }
  }

  function renderShelf() {
    var grid = $('#bookGrid');
    var empty = $('#emptyState');
    var count = $('#bookCount');
    if (!grid || !empty || !count) return;
    grid.textContent = '';
    count.textContent = shelfBooks.length + ' 本藏书';

    if (!shelfBooks.length) {
      grid.hidden = true;
      empty.hidden = false;
      return;
    }
    grid.hidden = false;
    empty.hidden = true;

    var frag = document.createDocumentFragment();
    shelfBooks.forEach(function (book) { frag.appendChild(buildCard(book)); });
    grid.appendChild(frag);
  }

  function buildPlaceholder(cover, title) {
    cover.classList.add('is-placeholder');
    // 取暖色区间（赭石—橄榄），与纸感界面保持同一色调
    var hue = 22 + (hashString(title) % 32);
    var hue2 = hue + 14;
    cover.style.background = 'linear-gradient(150deg, hsl(' + hue + ', 34%, 72%) 0%, hsl(' + hue2 + ', 32%, 52%) 100%)';
    var mark = document.createElement('span');
    mark.className = 'cover-mark';
    mark.textContent = firstChar(title);
    cover.appendChild(mark);
  }

  function buildCard(book) {
    var card = document.createElement('article');
    card.className = 'book-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', book.title + '，阅读进度 ' + Math.round(book.progress) + '%');

    var cover = document.createElement('div');
    cover.className = 'cover';

    if (book.hasCover) {
      var img = document.createElement('img');
      img.className = 'cover-img';
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = '/api/books/' + encodeURIComponent(book.id) + '/cover';
      img.addEventListener('error', function () {
        if (img.parentNode) img.parentNode.removeChild(img);
        buildPlaceholder(cover, book.title);
      });
      cover.appendChild(img);
    } else {
      buildPlaceholder(cover, book.title);
    }

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'delete-btn';
    del.textContent = '删除';
    del.setAttribute('aria-label', '删除《' + book.title + '》');
    del.addEventListener('click', function (event) {
      event.stopPropagation();
      confirmDelete(book);
    });
    cover.appendChild(del);

    var info = document.createElement('div');
    info.className = 'book-info';

    var title = document.createElement('h3');
    title.className = 'book-title';
    title.textContent = book.title;
    title.title = book.title;

    var author = document.createElement('p');
    author.className = 'book-author';
    author.textContent = book.author || '未知作者';

    var progressRow = document.createElement('div');
    progressRow.className = 'book-progress';
    var track = document.createElement('div');
    track.className = 'progress-track';
    var fill = document.createElement('span');
    fill.className = 'progress-fill';
    fill.style.width = book.progress + '%';
    track.appendChild(fill);
    var num = document.createElement('span');
    num.className = 'progress-num';
    num.textContent = Math.round(book.progress) + '%';
    progressRow.appendChild(track);
    progressRow.appendChild(num);

    var meta = document.createElement('div');
    meta.className = 'book-meta';
    if (book.lastOpenedAt) {
      var dur = document.createElement('span');
      dur.textContent = book.readSeconds >= 60 ? formatDuration(book.readSeconds) : '不足 1 分钟';
      var dot = document.createElement('span');
      dot.className = 'dot';
      dot.textContent = '·';
      var when = document.createElement('span');
      when.textContent = formatWhen(book.lastOpenedAt);
      meta.appendChild(dur);
      meta.appendChild(dot);
      meta.appendChild(when);
    } else {
      var never = document.createElement('span');
      never.textContent = '未开始';
      meta.appendChild(never);
    }

    info.appendChild(title);
    info.appendChild(author);
    info.appendChild(progressRow);
    info.appendChild(meta);

    card.appendChild(cover);
    card.appendChild(info);

    card.addEventListener('click', function () { openBook(book); });
    card.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openBook(book);
      }
    });
    return card;
  }

  async function confirmDelete(book) {
    var result = await showModal({
      title: '从书架移除这本书？',
      message: '《' + book.title + '》的阅读进度和书签会保留，重新导入同一文件即可恢复。',
      confirmLabel: '移除',
      danger: true
    });
    if (!result.confirmed) return;
    try {
      await request('/api/books/' + encodeURIComponent(book.id), { method: 'DELETE' });
      try { window.localStorage.removeItem('bookshelf.locations.v1.' + book.id); } catch (err) { /* 忽略 */ }
      toast('已移除《' + book.title + '》，书签与进度已保留', 'ok');
      await loadShelf();
    } catch (err) {
      toast('删除失败：' + err.message, 'error');
    }
  }

  /* ---------------------------------------------------------
     导入
  --------------------------------------------------------- */

  function setImportStatus(text, isError) {
    var box = $('#importStatus');
    var label = $('#importStatusText');
    if (!box || !label) return;
    clearTimeout(importHideTimer);
    if (!text) {
      box.hidden = true;
      label.textContent = '';
      box.classList.remove('is-error');
      return;
    }
    label.textContent = text;
    box.hidden = false;
    box.classList.toggle('is-error', !!isError);
  }

  async function importFiles(fileList) {
    if (importBusy) {
      toast('正在导入，请稍候');
      return;
    }
    var files = Array.prototype.slice.call(fileList || []).filter(function (file) {
      return file && (/\.epub$/i.test(file.name) || file.type === 'application/epub+zip');
    });
    if (!files.length) {
      toast('请选择 EPUB 文件', 'error');
      return;
    }

    importBusy = true;
    var importBtn = $('#importBtn');
    if (importBtn) importBtn.disabled = true;

    var failures = [];
    var okCount = 0;
    var existedCount = 0;

    for (var i = 0; i < files.length; i++) {
      setImportStatus('正在导入 ' + (i + 1) + '/' + files.length + '：' + files[i].name);
      try {
        var res = await request('/api/books', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/epub+zip',
            'X-Filename': encodeURIComponent(files[i].name)
          },
          body: files[i]
        });
        var data = {};
        try { data = await res.json(); } catch (err) { data = {}; }
        if (data && data.existed) existedCount += 1;
        else okCount += 1;
      } catch (err) {
        failures.push({ name: files[i].name, reason: err.message || '上传失败' });
      }
    }

    importBusy = false;
    if (importBtn) importBtn.disabled = false;

    var parts = [];
    if (okCount) parts.push('成功导入 ' + okCount + ' 本');
    if (existedCount) parts.push('已存在 ' + existedCount + ' 本');
    if (failures.length) parts.push('失败 ' + failures.length + ' 本');
    var summary = parts.length ? '导入完成：' + parts.join('，') : '导入完成';
    var detail = failures.map(function (item) { return '· ' + item.name + '：' + item.reason; }).join('\n');

    if (failures.length) {
      setImportStatus(summary + '\n' + detail, true);
      toast(summary + '\n' + detail, 'error');
    } else {
      setImportStatus(summary, false);
      importHideTimer = setTimeout(function () { setImportStatus(''); }, 5000);
      toast(summary, 'ok');
    }

    await loadShelf();
  }

  function hasFiles(event) {
    var dt = event.dataTransfer;
    if (!dt) return false;
    if (dt.types && Array.prototype.indexOf.call(dt.types, 'Files') >= 0) return true;
    return !!(dt.files && dt.files.length);
  }

  var dragDepth = 0;

  function bindDragAndDrop() {
    var overlay = $('#dropOverlay');
    if (!overlay) return;

    document.addEventListener('dragenter', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (reader) return;
      dragDepth += 1;
      overlay.hidden = false;
    });

    document.addEventListener('dragover', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      try { event.dataTransfer.dropEffect = 'copy'; } catch (err) { /* 忽略 */ }
    });

    document.addEventListener('dragleave', function (event) {
      if (!hasFiles(event)) return;
      if (reader) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) overlay.hidden = true;
    });

    document.addEventListener('drop', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      overlay.hidden = true;
      if (reader) {
        toast('请先返回书架再导入书籍');
        return;
      }
      if (event.dataTransfer && event.dataTransfer.files) {
        importFiles(event.dataTransfer.files);
      }
    });
  }

  /* ---------------------------------------------------------
     自定义弹窗
  --------------------------------------------------------- */

  function showModal(options) {
    var opts = options || {};
    return new Promise(function (resolve) {
      var root = $('#modalRoot');
      if (!root) {
        resolve({ confirmed: false, text: '' });
        return;
      }
      root.textContent = '';
      var settled = false;
      var textarea = null;

      function finish(result) {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKey, true);
        root.textContent = '';
        resolve(result);
      }

      function onKey(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish({ confirmed: false, text: '' });
          return;
        }
        if (event.key === 'Enter' && (!textarea || document.activeElement !== textarea)) {
          event.preventDefault();
          finish({ confirmed: true, text: textarea ? textarea.value : '' });
        }
      }

      var backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';

      var panel = document.createElement('div');
      panel.className = 'modal';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');

      var title = document.createElement('h3');
      title.className = 'modal-title';
      title.textContent = opts.title || '';
      panel.appendChild(title);

      if (opts.message) {
        var message = document.createElement('p');
        message.className = 'modal-message';
        message.textContent = opts.message;
        panel.appendChild(message);
      }

      if (opts.note) {
        textarea = document.createElement('textarea');
        textarea.className = 'modal-textarea';
        textarea.maxLength = 5000;
        textarea.rows = 5;
        textarea.placeholder = '写下想法，可留空（最多 5000 字）';
        panel.appendChild(textarea);
      }

      var actions = document.createElement('div');
      actions.className = 'modal-actions';

      var cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn';
      cancel.textContent = opts.cancelLabel || '取消';
      cancel.addEventListener('click', function () { finish({ confirmed: false, text: '' }); });

      var confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.className = 'btn btn-primary' + (opts.danger ? ' btn-danger' : '');
      confirm.textContent = opts.confirmLabel || '确定';
      confirm.addEventListener('click', function () {
        finish({ confirmed: true, text: textarea ? textarea.value : '' });
      });

      actions.appendChild(cancel);
      actions.appendChild(confirm);
      panel.appendChild(actions);
      backdrop.appendChild(panel);

      backdrop.addEventListener('mousedown', function (event) {
        if (event.target === backdrop) finish({ confirmed: false, text: '' });
      });

      root.appendChild(backdrop);
      document.addEventListener('keydown', onKey, true);
      setTimeout(function () {
        var focusTarget = textarea || confirm;
        if (focusTarget && focusTarget.focus) focusTarget.focus();
      }, 30);
    });
  }

  /* ---------------------------------------------------------
     阅读器
  --------------------------------------------------------- */

  var reader = null;
  var opening = false;

  function showView(name) {
    var shelfView = $('#shelfView');
    var readerView = $('#readerView');
    if (!shelfView || !readerView) return;
    var reading = name === 'reader';
    shelfView.hidden = reading;
    readerView.hidden = !reading;
    document.body.classList.toggle('reading', reading);
  }

  function setLoading(text) {
    var box = $('#readerLoading');
    var label = $('#readerLoadingText');
    if (!box || !label) return;
    if (text) {
      label.textContent = text;
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }

  function showReaderFatal(text) {
    setLoading(null);
    var box = $('#readerFatal');
    var label = $('#readerFatalText');
    if (!box || !label) return;
    label.textContent = text;
    box.hidden = false;
  }

  function resetReaderUI(book) {
    $('#readerTitle').textContent = book.title || '未命名书籍';
    $('#readerTitle').title = book.title || '';
    $('#readerMeta').textContent = '';
    $('#readerPercent').textContent = '0%';
    $('#footerPercent').textContent = '0%';
    $('#pageInfo').textContent = '正文';
    $('#progressSlider').value = '0';
    $('#tocList').textContent = '';
    $('#bookmarkList').textContent = '';
    $('#searchResults').textContent = '';
    $('#searchInput').value = '';
    $('#searchStatus').hidden = true;
    $('#searchStatus').textContent = '';
    $('#readerFatal').hidden = true;
    $('#viewer').textContent = '';
    $('#ttsBar').hidden = true;
    $('#ttsStatus').textContent = '准备中…';
    $('#ttsHint').hidden = true;
    setLoading(null);
  }

  async function openBook(book) {
    if (reader || opening) return;

    if (!window.ePub || !window.JSZip) {
      toast('阅读组件加载失败（epub.js / JSZip），请确认 vendor 文件可访问后刷新页面。', 'error');
      return;
    }

    opening = true;
    var s = {
      bookMeta: book,
      book: null,
      rendition: null,
      state: {},
      cfi: null,
      percent: clamp(Number(book.progress) || 0, 0, 100),
      readSeconds: Math.max(0, Math.floor(Number(book.readSeconds) || 0)),
      lastOpenedAt: new Date().toISOString(),
      lastInteraction: Date.now(),
      saveTimer: 0,
      heartbeatTimer: 0,
      destroyed: false,
      locationsReady: false,
      currentLocation: null,
      chapterHref: '',
      chapterLabel: '正文',
      toc: [],
      bookmarks: [],
      sliderDragging: false,
      searchToken: 0,
      searchHighlight: null,
      audio: null,
      audioUrl: '',
      tts: { state: 'idle', token: 0, truncated: false },
      handlers: {}
    };

    reader = s;
    showView('reader');
    resetReaderUI(book);
    closeDrawers();
    toggleSettings(false);
    applySettings();
    setLoading('正在打开…');

    try {
      var state = {};
      try {
        state = await apiJSON('/api/books/' + encodeURIComponent(book.id) + '/state');
      } catch (err) {
        state = {};
      }
      if (s.destroyed) return;

      s.state = state && typeof state === 'object' ? state : {};
      s.cfi = typeof s.state.cfi === 'string' && s.state.cfi ? s.state.cfi : null;
      if (typeof s.state.percent === 'number' && isFinite(s.state.percent)) {
        s.percent = clamp(s.state.percent, 0, 100);
      }
      s.readSeconds = Math.max(0, Math.floor(Number(s.state.readSeconds) || s.readSeconds));
      s.bookmarks = Array.isArray(s.state.bookmarks) ? s.state.bookmarks.slice() : [];
      s.hasSavedPercent = typeof s.state.percent === 'number' && s.state.percent > 0;
      updateProgressUI(s);
      updateReaderMeta(s);
      renderBookmarks();

      // 接口路径没有 .epub 后缀，需显式告诉 epub.js 按压缩包打开
      var epubBook = window.ePub('/api/books/' + encodeURIComponent(book.id) + '/file', { openAs: 'epub' });
      s.book = epubBook;

      try {
        await epubBook.ready;
      } catch (err) {
        if (s.destroyed) return;
        var reason = err && err.message ? '（' + err.message + '）' : '';
        showReaderFatal('无法打开《' + book.title + '》：文件可能损坏或不是有效的 EPUB。' + reason);
        return;
      }
      if (s.destroyed) return;

      var viewer = $('#viewer');
      var rendition = epubBook.renderTo(viewer, {
        width: '100%',
        height: '100%',
        flow: 'paginated',
        spread: 'none'
      });
      s.rendition = rendition;
      applyToRendition();
      bindReaderEvents(s, rendition);

      // 先直接出图：不再等全书 locations 生成完毕
      try {
        if (s.cfi) await rendition.display(s.cfi);
        else await rendition.display();
      } catch (err) {
        if (s.destroyed) return;
        try {
          await rendition.display();
        } catch (err2) {
          if (s.destroyed) return;
          showReaderFatal('无法渲染这本书的内容：' + (err2 && err2.message ? err2.message : '格式不受支持'));
          return;
        }
      }
      if (s.destroyed) return;

      try {
        var nav = await epubBook.loaded.navigation;
        s.toc = nav && Array.isArray(nav.toc) ? nav.toc : [];
      } catch (err) {
        s.toc = [];
      }
      renderToc();
      highlightToc(s);

      setLoading(null);
      startHeartbeat(s);
      saveSoon(s);

      // locations 在后台读取缓存或生成，不阻塞阅读；完成后进度更精确
      ensureLocations(s, epubBook);
    } catch (err) {
      if (s.destroyed) return;
      showReaderFatal('无法打开《' + book.title + '》：' + (err && err.message ? err.message : '未知错误'));
    } finally {
      opening = false;
    }
  }

  // 后台准备全书位置索引：优先读本地缓存，没有才生成，生成后写回缓存
  function ensureLocations(s, epubBook) {
    var key = 'bookshelf.locations.v1.' + s.bookMeta.id;
    var cached = null;
    try { cached = window.localStorage.getItem(key); } catch (err) { cached = null; }

    if (cached) {
      try {
        epubBook.locations.load(cached);
        if (epubBook.locations.length() > 1) {
          finishLocations(s);
          return;
        }
      } catch (err) { /* 缓存损坏，继续重新生成 */ }
    }

    var task = epubBook.locations.generate(1600);
    if (!task || typeof task.then !== 'function') return;
    task.then(function () {
      if (!reader || reader !== s || s.destroyed) return;
      try { window.localStorage.setItem(key, epubBook.locations.save()); } catch (err) { /* 超出存储配额则跳过缓存 */ }
      finishLocations(s);
    }).catch(function () { /* 生成失败时保留粗略进度 */ });
  }

  function finishLocations(s) {
    if (!reader || reader !== s || s.destroyed || !s.rendition) return;
    if (!s.book || !s.book.locations || s.book.locations.length() <= 1) return;
    s.locationsReady = true;
    var apply = function (location) {
      if (!reader || reader !== s || s.destroyed) return;
      if (location) s.currentLocation = location;
      if (s.currentLocation) s.percent = computePercent(s, s.currentLocation);
      updateProgressUI(s);
      saveSoon(s);
    };
    try {
      var pending = s.rendition.currentLocation();
      if (pending && typeof pending.then === 'function') {
        pending.then(apply).catch(function () { apply(null); });
      } else {
        apply(pending);
      }
    } catch (err) {
      apply(null);
    }
  }

  async function closeReader() {
    var s = reader;
    if (!s) return;
    reader = null;
    s.destroyed = true;
    s.searchToken += 1;

    clearTimeout(s.saveTimer);
    clearInterval(s.heartbeatTimer);
    closeTtsBar(s, true);
    unbindReaderEvents(s);
    closeDrawers();
    toggleSettings(false);

    var saved = persistState(s, true);
    try { if (s.rendition) s.rendition.destroy(); } catch (err) { /* 忽略 */ }
    try { if (s.book) s.book.destroy(); } catch (err) { /* 忽略 */ }
    $('#viewer').textContent = '';
    showView('shelf');

    try { await saved; } catch (err) { /* persistState 内部已吞掉异常 */ }
    await loadShelf();
  }

  function statePayload(s) {
    return {
      cfi: s.cfi || null,
      percent: clamp(Number(s.percent) || 0, 0, 100),
      lastOpenedAt: s.lastOpenedAt,
      readSeconds: Math.max(0, Math.floor(Number(s.readSeconds) || 0))
    };
  }

  async function persistState(s, keepalive) {
    if (!s || !s.bookMeta) return;
    try {
      await request('/api/books/' + encodeURIComponent(s.bookMeta.id) + '/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(statePayload(s)),
        keepalive: !!keepalive
      });
    } catch (err) { /* 离开页面时静默失败 */ }
  }

  function saveSoon(s) {
    if (!s || s.destroyed) return;
    clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(function () { persistState(s, false); }, 1000);
  }

  function bindReaderEvents(s, rendition) {
    var handlers = s.handlers;

    handlers.relocated = function (location) { handleRelocated(s, location); };
    rendition.on('relocated', handlers.relocated);

    handlers.resize = debounce(function () {
      if (s.destroyed || !s.rendition) return;
      var viewer = $('#viewer');
      try { s.rendition.resize(viewer.clientWidth, viewer.clientHeight); } catch (err) { /* 忽略 */ }
    }, 200);
    window.addEventListener('resize', handlers.resize);

    handlers.keydown = function (event) { handleReaderKey(s, event); };
    document.addEventListener('keydown', handlers.keydown);

    handlers.pointer = function () { s.lastInteraction = Date.now(); };
    document.addEventListener('pointerdown', handlers.pointer, true);

    handlers.touch = function () { s.lastInteraction = Date.now(); };
    document.addEventListener('touchstart', handlers.touch, { capture: true, passive: true });

    handlers.visibility = function () {
      if (s.destroyed) return;
      if (document.visibilityState === 'hidden') persistState(s, true);
    };
    document.addEventListener('visibilitychange', handlers.visibility);

    handlers.pagehide = function () {
      if (s.destroyed) return;
      persistState(s, true);
    };
    window.addEventListener('pagehide', handlers.pagehide);
    window.addEventListener('beforeunload', handlers.pagehide);

    handlers.contentHook = function (contents) {
      try {
        var doc = contents.document;
        doc.addEventListener('pointerdown', function () { s.lastInteraction = Date.now(); }, true);
        doc.addEventListener('keydown', function (event) { handleReaderKey(s, event); });

        // 滚动翻页：滚轮/触控板滚动一下翻一页（iframe 内的滚动不会冒泡到外层）
        doc.addEventListener('wheel', function (event) {
          wheelPage(s, event);
        }, { passive: false });

        // 滚动翻页：上/下滑动或左/右滑动整页切换
        var touchStart = null;
        doc.addEventListener('touchstart', function (event) {
          if (settings.mode !== 'scroll' || event.touches.length !== 1) { touchStart = null; return; }
          touchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        }, { passive: true });
        doc.addEventListener('touchend', function (event) {
          var start = touchStart;
          touchStart = null;
          if (settings.mode !== 'scroll' || !start) return;
          var touch = event.changedTouches && event.changedTouches[0];
          if (!touch) return;
          var dx = touch.clientX - start.x;
          var dy = touch.clientY - start.y;
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 48) return; // 视为点按，交给翻页热区
          var forward = Math.abs(dy) >= Math.abs(dx) ? dy < 0 : dx < 0;
          turnPage(s, forward ? 1 : -1);
        }, { passive: true });
      } catch (err) { /* 忽略 */ }
    };
    if (rendition.hooks && rendition.hooks.content) {
      rendition.hooks.content.register(handlers.contentHook);
    }

    // 正文以外区域（留白）滚轮同样翻页
    var viewer = $('#viewer');
    if (viewer) {
      handlers.viewerWheel = function (event) { wheelPage(s, event); };
      viewer.addEventListener('wheel', handlers.viewerWheel, { passive: false });
    }
  }

  // 滚动翻页：滚轮方向决定上一页/下一页，带节流避免一次滚动连翻多页
  function wheelPage(s, event) {
    if (!s || s.destroyed || settings.mode !== 'scroll') return;
    var delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (!delta) return;
    event.preventDefault();
    s.lastInteraction = Date.now();
    var now = Date.now();
    if (now - (s.lastWheelTurn || 0) < 450) return;
    s.lastWheelTurn = now;
    turnPage(s, delta > 0 ? 1 : -1);
  }

  function unbindReaderEvents(s) {
    var handlers = s.handlers || {};
    try {
      if (s.rendition && handlers.relocated) s.rendition.off('relocated', handlers.relocated);
    } catch (err) { /* 忽略 */ }
    if (handlers.resize) window.removeEventListener('resize', handlers.resize);
    if (handlers.keydown) document.removeEventListener('keydown', handlers.keydown);
    if (handlers.pointer) document.removeEventListener('pointerdown', handlers.pointer, true);
    if (handlers.touch) document.removeEventListener('touchstart', handlers.touch, true);
    if (handlers.visibility) document.removeEventListener('visibilitychange', handlers.visibility);
    if (handlers.pagehide) {
      window.removeEventListener('pagehide', handlers.pagehide);
      window.removeEventListener('beforeunload', handlers.pagehide);
    }
    try {
      if (s.rendition && s.rendition.hooks && handlers.contentHook) {
        s.rendition.hooks.content.deregister(handlers.contentHook);
      }
    } catch (err) { /* 忽略 */ }
    var viewer = $('#viewer');
    if (viewer && handlers.viewerWheel) {
      viewer.removeEventListener('wheel', handlers.viewerWheel);
    }
    s.handlers = {};
  }

  function handleReaderKey(s, event) {
    if (!s || s.destroyed) return;
    var modalRoot = $('#modalRoot');
    if (modalRoot && modalRoot.firstElementChild) return;

    var target = event.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;

    if (event.key === 'Escape') {
      if (document.querySelector('.drawer.is-open')) { closeDrawers(); event.preventDefault(); }
      else if (!$('#settingsPop').hidden) { toggleSettings(false); event.preventDefault(); }
      return;
    }

    if (settings.mode === 'scroll') {
      // 滚动翻页：方向键与滚轮一致，滚一下翻一页
      var scrollDir = 0;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight'
        || event.key === 'PageDown' || event.key === ' ') scrollDir = 1;
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft'
        || event.key === 'PageUp') scrollDir = -1;
      if (!scrollDir) return;
      event.preventDefault();
      turnPage(s, scrollDir);
      return;
    }

    var direction = 0;
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') direction = -1;
    else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') direction = 1;
    if (!direction) return;

    event.preventDefault();
    turnPage(s, direction);
  }

  function turnPage(s, direction) {
    if (!s || !s.rendition) return;
    s.lastInteraction = Date.now();
    try {
      var result = direction < 0 ? s.rendition.prev() : s.rendition.next();
      if (result && typeof result.catch === 'function') result.catch(function () { /* 首尾页忽略 */ });
    } catch (err) { /* 忽略 */ }
  }

  function handleRelocated(s, location) {
    if (!s || s.destroyed || !location || !location.start) return;

    s.lastInteraction = Date.now();
    var previousHref = s.chapterHref;
    s.currentLocation = location;
    s.chapterHref = location.start.href || '';
    if (location.start.cfi) s.cfi = location.start.cfi;
    // locations 未就绪时不要用粗略百分比覆盖已保存的进度
    if (s.locationsReady || !s.hasSavedPercent) {
      s.percent = computePercent(s, location);
    }
    s.chapterLabel = currentChapterLabel(s);

    if (previousHref && s.chapterHref && previousHref !== s.chapterHref) {
      if (s.tts.state !== 'idle') closeTtsBar(s, true);
    }

    if (!s.sliderDragging) updateProgressUI(s);
    updateReaderMeta(s);
    highlightToc(s);
    saveSoon(s);
  }

  function computePercent(s, location) {
    try {
      if (s.locationsReady && s.book && s.book.locations && s.book.locations.length()) {
        var p = s.book.locations.percentageFromCfi(location.start.cfi);
        if (typeof p === 'number' && isFinite(p)) return clamp(p * 100, 0, 100);
      }
    } catch (err) { /* 继续尝试其他方式 */ }

    if (typeof location.start.percentage === 'number' && isFinite(location.start.percentage)) {
      return clamp(location.start.percentage * 100, 0, 100);
    }

    try {
      var spine = s.book && s.book.spine;
      var total = spineLength(spine);
      if (total > 0 && typeof location.start.index === 'number') {
        return clamp(((location.start.index + 1) / total) * 100, 0, 100);
      }
    } catch (err) { /* 忽略 */ }

    return clamp(Number(s.percent) || 0, 0, 100);
  }

  function updateProgressUI(s) {
    var percent = clamp(Number(s.percent) || 0, 0, 100);
    $('#readerPercent').textContent = Math.round(percent) + '%';
    $('#footerPercent').textContent = Math.round(percent) + '%';
    var slider = $('#progressSlider');
    if (!s.sliderDragging) slider.value = String(percent);
    $('#pageInfo').textContent = s.chapterLabel || '正文';
  }

  function updateReaderMeta(s) {
    var meta = $('#readerMeta');
    if (!meta) return;
    var minutes = Math.floor((s.readSeconds || 0) / 60);
    meta.textContent = minutes > 0 ? '已读 ' + minutes + ' 分钟' : '';
  }

  function startHeartbeat(s) {
    clearInterval(s.heartbeatTimer);
    s.heartbeatTimer = setInterval(function () {
      if (!reader || reader !== s || s.destroyed) return;
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - s.lastInteraction > 2 * 60 * 1000) return;
      s.readSeconds += 15;
      updateReaderMeta(s);
      saveSoon(s);
    }, 15000);
  }

  function jumpToPercent(s, percent) {
    if (!s || !s.rendition) return;
    var pct = clamp(Number(percent) || 0, 0, 100);
    var target = null;
    try {
      if (s.locationsReady && s.book.locations && s.book.locations.length()) {
        target = s.book.locations.cfiFromPercentage(pct / 100);
      }
    } catch (err) { target = null; }

    if (target) {
      var job = s.rendition.display(target);
      if (job && typeof job.catch === 'function') job.catch(function () { /* 忽略 */ });
      return;
    }

    try {
      var spine = s.book.spine;
      var total = spineLength(spine);
      if (!total) {
        toast('正在排版，请稍候再拖动进度');
        return;
      }
      var index = clamp(Math.round((pct / 100) * (total - 1)), 0, total - 1);
      var section = spine.get ? spine.get(index) : null;
      if (section && section.href) {
        var result = s.rendition.display(section.href);
        if (result && typeof result.catch === 'function') result.catch(function () { /* 忽略 */ });
      } else {
        toast('无法跳转到该位置', 'error');
      }
    } catch (err) {
      toast('无法跳转到该位置', 'error');
    }
  }

  /* ---------------------------------------------------------
     目录
  --------------------------------------------------------- */

  function normalizeHref(href) {
    if (!href) return '';
    try { return decodeURIComponent(href); } catch (err) { return href; }
  }

  function stripHash(href) {
    return String(href || '').split('#')[0];
  }

  // 把嵌套目录整理成扁平列表，并标注每项对应的书脊序号（对应不上则为 -1）
  function flattenToc(s) {
    var spineItems = s && s.book && s.book.spine ? (s.book.spine.spineItems || []) : [];
    var hrefIndex = {};
    spineItems.forEach(function (it, i) {
      hrefIndex[stripHash(normalizeHref(it.href || ''))] = i;
    });
    var flat = [];
    function walk(items) {
      (items || []).forEach(function (item) {
        if (!item) return;
        var href = stripHash(normalizeHref(item.href || ''));
        flat.push({
          href: href,
          label: item.label ? String(item.label).trim() : '',
          index: typeof hrefIndex[href] === 'number' ? hrefIndex[href] : -1
        });
        if (item.subitems && item.subitems.length) walk(item.subitems);
      });
    }
    walk(s && s.toc);
    return flat;
  }

  // 找到当前阅读位置对应的目录项：先精确匹配文件，再按书脊序号找最近的上一章
  function resolveTocEntry(s) {
    if (!s) return null;
    var entries = flattenToc(s);
    if (!entries.length) return null;

    var href = stripHash(normalizeHref(s.chapterHref));
    if (href) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].href === href) return entries[i];
      }
    }

    var loc = s.currentLocation;
    var index = loc && loc.start ? loc.start.index : null;
    if (typeof index !== 'number') return null;

    var best = null;
    entries.forEach(function (entry) {
      if (entry.index < 0 || entry.index > index) return;
      if (!best || entry.index >= best.index) best = entry;
    });
    return best;
  }

  function currentChapterLabel(s) {
    var entry = resolveTocEntry(s);
    if (entry && entry.label) return entry.label;
    if (s.chapterHref && /cover/i.test(s.chapterHref)) return '封面';
    var loc = s.currentLocation;
    if (loc && loc.start && typeof loc.start.index === 'number') {
      return '第 ' + (loc.start.index + 1) + ' 章';
    }
    return '位置 ' + Math.round(clamp(Number(s.percent) || 0, 0, 100)) + '%';
  }

  function setTocGroupOpen(children, toggle, open) {
    if (!children) return;
    children.hidden = !open;
    if (toggle && !toggle.classList.contains('is-leaf')) {
      toggle.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }

  function updateTocToggleAll() {
    var btn = $('#tocToggleAll');
    if (!btn) return;
    var groups = $$('#tocList .toc-children');
    btn.hidden = !groups.length;
    if (!groups.length) return;
    var anyOpen = groups.some(function (el) { return !el.hidden; });
    btn.textContent = anyOpen ? '收起全部' : '展开全部';
  }

  function renderToc() {
    var s = reader;
    var list = $('#tocList');
    if (!list) return;
    list.textContent = '';
    if (!s) return;

    if (!s.toc || !s.toc.length) {
      var empty = document.createElement('p');
      empty.className = 'drawer-empty';
      empty.textContent = '这本书没有提供目录。';
      list.appendChild(empty);
      updateTocToggleAll();
      return;
    }

    function jumpTo(item) {
      if (!reader || !reader.rendition || !item.href) return;
      try {
        var result = reader.rendition.display(item.href);
        if (result && typeof result.catch === 'function') {
          result.catch(function () { toast('无法跳转到该章节', 'error'); });
        }
      } catch (err) {
        toast('无法跳转到该章节', 'error');
      }
      closeDrawers();
    }

    function walk(items, depth, parent) {
      items.forEach(function (item) {
        if (!item) return;
        var hasChildren = !!(item.subitems && item.subitems.length);
        var label = (item.label && String(item.label).trim()) || '未命名章节';

        var row = document.createElement('div');
        row.className = 'toc-row';
        row.style.paddingLeft = (10 + depth * 16) + 'px';

        var toggle;
        if (hasChildren) {
          toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'toc-toggle';
          toggle.setAttribute('aria-expanded', 'false');
          toggle.setAttribute('aria-label', '展开或收起子目录');
        } else {
          toggle = document.createElement('span');
          toggle.className = 'toc-toggle is-leaf';
          toggle.setAttribute('aria-hidden', 'true');
        }
        row.appendChild(toggle);

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toc-item';
        btn.textContent = label;
        var flag = document.createElement('span');
        flag.className = 'toc-flag';
        flag.textContent = '在读';
        btn.appendChild(flag);
        btn.dataset.href = stripHash(normalizeHref(item.href || ''));
        row.appendChild(btn);
        parent.appendChild(row);

        if (hasChildren) {
          var children = document.createElement('div');
          children.className = 'toc-children';
          children.hidden = true;
          toggle.addEventListener('click', function (event) {
            event.stopPropagation();
            setTocGroupOpen(children, toggle, children.hidden);
            updateTocToggleAll();
          });
          btn.addEventListener('click', function () {
            // 没有链接的分组标题：点击整行也能展开/收起
            if (!item.href) {
              setTocGroupOpen(children, toggle, children.hidden);
              updateTocToggleAll();
              return;
            }
            jumpTo(item);
          });
          parent.appendChild(children);
          walk(item.subitems, depth + 1, children);
        } else {
          btn.addEventListener('click', function () { jumpTo(item); });
        }
      });
    }

    walk(s.toc, 0, list);
    highlightToc(s);
    updateTocToggleAll();
  }

  // 展开当前章节所在的所有上级目录
  function expandTocAncestors(node) {
    var list = $('#tocList');
    var p = node.parentElement;
    while (p && p !== list) {
      if (p.classList && p.classList.contains('toc-children')) {
        var row = p.previousElementSibling;
        var toggle = row ? row.querySelector('.toc-toggle') : null;
        setTocGroupOpen(p, toggle, true);
      }
      p = p.parentElement;
    }
  }

  function highlightToc(s, reveal) {
    if (!s) return;
    var entry = resolveTocEntry(s);
    var target = entry ? entry.href : stripHash(normalizeHref(s.chapterHref));
    var activeBtn = null;
    $$('#tocList .toc-item').forEach(function (btn) {
      // 同一文件下有多个锚点条目时，只标注第一个命中项
      var mark = !!target && btn.dataset.href === target && !activeBtn;
      btn.classList.toggle('active', mark);
      if (mark) {
        activeBtn = btn;
        btn.setAttribute('aria-current', 'location');
      } else {
        btn.removeAttribute('aria-current');
      }
    });
    if (activeBtn && reveal) {
      expandTocAncestors(activeBtn);
      try { activeBtn.scrollIntoView({ block: 'center' }); }
      catch (err) { activeBtn.scrollIntoView(); }
    }
    updateTocToggleAll();
  }

  /* ---------------------------------------------------------
     抽屉 / 设置弹层
  --------------------------------------------------------- */

  function openDrawer(name) {
    toggleSettings(false);
    var tocDrawer = $('#tocDrawer');
    var bookmarksDrawer = $('#bookmarksDrawer');
    var searchDrawer = $('#searchDrawer');
    var backdrop = $('#drawerBackdrop');
    if (!tocDrawer || !bookmarksDrawer || !backdrop) return;

    tocDrawer.classList.toggle('is-open', name === 'toc');
    bookmarksDrawer.classList.toggle('is-open', name === 'bookmarks');
    if (searchDrawer) searchDrawer.classList.toggle('is-open', name === 'search');

    if (name) {
      backdrop.hidden = false;
      if (name === 'bookmarks') renderBookmarks();
      if (name === 'toc') highlightToc(reader, true);
      if (name === 'search') {
        var input = $('#searchInput');
        if (input) {
          setTimeout(function () {
            try { input.focus(); input.select(); } catch (err) { /* 忽略 */ }
          }, 80);
        }
      }
    } else {
      backdrop.hidden = true;
    }
  }

  function closeDrawers() {
    var tocDrawer = $('#tocDrawer');
    var bookmarksDrawer = $('#bookmarksDrawer');
    var searchDrawer = $('#searchDrawer');
    var backdrop = $('#drawerBackdrop');
    if (tocDrawer) tocDrawer.classList.remove('is-open');
    if (bookmarksDrawer) bookmarksDrawer.classList.remove('is-open');
    if (searchDrawer) searchDrawer.classList.remove('is-open');
    if (backdrop) backdrop.hidden = true;
  }

  function toggleSettings(force) {
    var pop = $('#settingsPop');
    var btn = $('[data-tool="settings"]');
    if (!pop) return;
    var open = typeof force === 'boolean' ? force : pop.hidden;
    pop.hidden = !open;
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* ---------------------------------------------------------
     书签
  --------------------------------------------------------- */

  function renderBookmarks() {
    var s = reader;
    var list = $('#bookmarkList');
    if (!list) return;
    list.textContent = '';
    if (!s) return;

    // 抽屉顶部显示“当前读到哪一章”，方便定位
    var current = $('#bookmarkCurrent');
    if (current) {
      var currentLabel = String(s.chapterLabel || '').trim();
      if (currentLabel) {
        current.hidden = false;
        current.textContent = '正在读 · ' + currentLabel + ' · ' + Math.round(clamp(Number(s.percent) || 0, 0, 100)) + '%';
      } else {
        current.hidden = true;
      }
    }

    var items = s.bookmarks.slice().sort(function (a, b) {
      return (Number(a.percent) || 0) - (Number(b.percent) || 0);
    });

    if (!items.length) {
      var empty = document.createElement('p');
      empty.className = 'drawer-empty';
      empty.textContent = '还没有书签。\n读到想记住的地方，点「添加书签」。';
      list.appendChild(empty);
      return;
    }

    items.forEach(function (bookmark) {
      var item = document.createElement('div');
      item.className = 'bookmark-item';
      item.tabIndex = 0;
      item.setAttribute('role', 'button');

      var top = document.createElement('div');
      top.className = 'bookmark-top';
      var chapter = document.createElement('span');
      chapter.className = 'bookmark-chapter';
      chapter.textContent = bookmark.chapter || ('位置 ' + Math.round(Number(bookmark.percent) || 0) + '%');
      var percent = document.createElement('span');
      percent.className = 'bookmark-percent';
      percent.textContent = Math.round(Number(bookmark.percent) || 0) + '%';
      top.appendChild(chapter);

      // 当前所在的章节：高亮并加“当前”标记
      var activeLabel = String(s.chapterLabel || '').trim();
      if (activeLabel && String(bookmark.chapter || '').trim() === activeLabel) {
        item.classList.add('is-current');
        var flag = document.createElement('span');
        flag.className = 'bookmark-flag';
        flag.textContent = '当前';
        top.appendChild(flag);
      }

      top.appendChild(percent);

      var time = document.createElement('span');
      time.className = 'bookmark-time';
      time.textContent = formatWhen(bookmark.createdAt);

      item.appendChild(top);
      item.appendChild(time);

      if (bookmark.note) {
        var note = document.createElement('p');
        note.className = 'bookmark-note';
        note.textContent = bookmark.note;
        item.appendChild(note);
      }

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'bookmark-del';
      del.textContent = '×';
      del.setAttribute('aria-label', '删除书签');
      del.addEventListener('click', function (event) {
        event.stopPropagation();
        removeBookmark(s, bookmark.id);
      });
      item.appendChild(del);

      item.addEventListener('click', function () { jumpToBookmark(bookmark); });
      item.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          jumpToBookmark(bookmark);
        }
      });

      list.appendChild(item);
    });
  }

  function jumpToBookmark(bookmark) {
    var s = reader;
    if (!s || !s.rendition) return;
    var target = bookmark.cfi;
    if (!target && s.locationsReady && s.book.locations) {
      try { target = s.book.locations.cfiFromPercentage((Number(bookmark.percent) || 0) / 100); } catch (err) { target = null; }
    }
    if (!target) {
      toast('这条书签无法定位', 'error');
      return;
    }
    try {
      var result = s.rendition.display(target);
      if (result && typeof result.then === 'function') {
        result.then(function () {
          var label = (reader === s && s.chapterLabel) ? s.chapterLabel : (bookmark.chapter || '');
          if (label) toast('已跳转到 · ' + label);
        }, function () { toast('无法跳转到书签位置', 'error'); });
      }
    } catch (err) {
      toast('无法跳转到书签位置', 'error');
    }
    closeDrawers();
  }

  async function persistBookmarks(s) {
    await request('/api/books/' + encodeURIComponent(s.bookMeta.id) + '/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookmarks: s.bookmarks })
    });
  }

  async function addBookmark() {
    var s = reader;
    if (!s) return;
    if (!s.cfi) {
      toast('页面还未排版完成，请稍候再试');
      return;
    }
    var duplicated = s.bookmarks.some(function (item) { return item.cfi === s.cfi; });
    if (duplicated) {
      toast('该位置已有书签');
      return;
    }

    var result = await showModal({
      title: '添加书签',
      message: s.chapterLabel + ' · 位置 ' + Math.round(clamp(Number(s.percent) || 0, 0, 100)) + '%',
      note: true,
      confirmLabel: '保存'
    });
    if (!result.confirmed) return;

    var bookmark = {
      id: makeId(),
      cfi: s.cfi,
      percent: clamp(Number(s.percent) || 0, 0, 100),
      chapter: s.chapterLabel || currentChapterLabel(s),
      note: (result.text || '').trim().slice(0, 5000),
      createdAt: new Date().toISOString()
    };
    s.bookmarks.push(bookmark);
    renderBookmarks();

    try {
      await persistBookmarks(s);
      toast('已添加书签', 'ok');
    } catch (err) {
      toast('书签保存失败：' + err.message, 'error');
    }
  }

  async function removeBookmark(s, bookmarkId) {
    var index = -1;
    for (var i = 0; i < s.bookmarks.length; i++) {
      if (s.bookmarks[i].id === bookmarkId) { index = i; break; }
    }
    if (index < 0) return;
    s.bookmarks.splice(index, 1);
    renderBookmarks();
    try {
      await persistBookmarks(s);
    } catch (err) {
      toast('书签删除失败：' + err.message, 'error');
    }
  }

  /* ---------------------------------------------------------
     全书搜索
  --------------------------------------------------------- */

  var SEARCH_RESULT_LIMIT = 200;

  function buildSpineLabels(s) {
    var entries = flattenToc(s);
    var byHref = {};
    entries.forEach(function (entry) {
      if (entry.href && !byHref[entry.href]) byHref[entry.href] = entry.label;
    });
    return { entries: entries, byHref: byHref };
  }

  function spineChapterLabel(labels, index, href) {
    var key = stripHash(normalizeHref(href || ''));
    if (labels.byHref[key]) return labels.byHref[key];
    var best = null;
    labels.entries.forEach(function (entry) {
      if (entry.index < 0 || entry.index > index) return;
      if (!best || entry.index >= best.index) best = entry;
    });
    if (best && best.label) return best.label;
    return '第 ' + (index + 1) + ' 章';
  }

  function appendHighlightedText(container, text, query) {
    var source = String(text || '');
    var q = String(query || '');
    if (!q) {
      container.appendChild(document.createTextNode(source));
      return;
    }
    var lower = source.toLowerCase();
    var needle = q.toLowerCase();
    var from = 0;
    var at = lower.indexOf(needle, from);
    while (at >= 0) {
      if (at > from) container.appendChild(document.createTextNode(source.slice(from, at)));
      var mark = document.createElement('mark');
      mark.textContent = source.slice(at, at + q.length);
      container.appendChild(mark);
      from = at + q.length;
      at = lower.indexOf(needle, from);
    }
    if (from < source.length) container.appendChild(document.createTextNode(source.slice(from)));
  }

  function renderSearchResults(hits, query) {
    var list = $('#searchResults');
    if (!list) return;
    list.textContent = '';
    if (!hits || !hits.length) {
      var empty = document.createElement('p');
      empty.className = 'drawer-empty';
      empty.textContent = '没有找到「' + query + '」。\n换个更短的词试试。';
      list.appendChild(empty);
      return;
    }

    var frag = document.createDocumentFragment();
    hits.slice(0, SEARCH_RESULT_LIMIT).forEach(function (hit) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'search-item';

      var chapter = document.createElement('span');
      chapter.className = 'search-chapter';
      chapter.textContent = hit.chapter || '正文';

      var excerpt = document.createElement('span');
      excerpt.className = 'search-excerpt';
      appendHighlightedText(excerpt, hit.excerpt || '', query);

      item.appendChild(chapter);
      item.appendChild(excerpt);
      item.addEventListener('click', function () { jumpToSearchHit(hit); });
      frag.appendChild(item);
    });
    list.appendChild(frag);
  }

  function markSearchHit(s, cfi) {
    try {
      if (s.rendition && s.rendition.annotations && typeof s.rendition.annotations.highlight === 'function') {
        s.rendition.annotations.highlight(cfi);
        s.searchHighlight = cfi;
      }
    } catch (err) { /* 高亮失败不影响定位 */ }
  }

  function clearSearchHighlight(s) {
    if (!s || !s.rendition || !s.searchHighlight) return;
    var cfi = s.searchHighlight;
    s.searchHighlight = null;
    try {
      if (s.rendition.annotations && typeof s.rendition.annotations.remove === 'function') {
        s.rendition.annotations.remove(cfi, 'highlight');
      }
    } catch (err) { /* 忽略 */ }
  }

  function jumpToSearchHit(hit) {
    var s = reader;
    if (!s || !s.rendition || !hit || !hit.cfi) {
      toast('无法定位到这一处', 'error');
      return;
    }
    clearSearchHighlight(s);
    closeDrawers();
    var result;
    try {
      result = s.rendition.display(hit.cfi);
    } catch (err) {
      toast('无法定位到这一处', 'error');
      return;
    }
    if (result && typeof result.then === 'function') {
      result.then(function () {
        if (!reader || reader !== s) return;
        markSearchHit(s, hit.cfi);
      }, function () {
        toast('无法定位到这一处', 'error');
      });
    } else {
      markSearchHit(s, hit.cfi);
    }
  }

  function runSearch(rawQuery) {
    var s = reader;
    if (!s || !s.book) return;
    var query = String(rawQuery == null ? '' : rawQuery).trim();
    var status = $('#searchStatus');
    var list = $('#searchResults');
    if (!list) return;

    var token = ++s.searchToken;
    list.textContent = '';

    if (!query) {
      if (status) { status.hidden = true; status.textContent = ''; }
      return;
    }

    var labels = null;
    var hits = [];
    var shown = -1;

    if (status) { status.hidden = false; status.textContent = '正在搜索…'; }

    function flush() {
      if (token !== s.searchToken || s.destroyed) return;
      if (shown === hits.length) return;
      shown = hits.length;
      renderSearchResults(hits, query);
    }

    (async function walkSections() {
      // 书还在打开时 spine 可能尚未解析，等它就绪
      var spineItems = (s.book.spine && s.book.spine.spineItems) ? s.book.spine.spineItems : [];
      if (!spineItems.length && s.book.loaded && s.book.loaded.spine) {
        try { await s.book.loaded.spine; } catch (err) { /* 保持空列表 */ }
        if (token !== s.searchToken || s.destroyed) return;
        spineItems = (s.book.spine && s.book.spine.spineItems) ? s.book.spine.spineItems : [];
      }
      if (!spineItems.length) {
        if (status) status.textContent = '这本书还没有可搜索的正文。';
        return;
      }

      labels = buildSpineLabels(s);

      for (var i = 0; i < spineItems.length; i++) {
        if (token !== s.searchToken || s.destroyed) return;
        var section = spineItems[i];
        try {
          await section.load(s.book.load.bind(s.book));
        } catch (err) {
          continue;
        }
        if (token !== s.searchToken || s.destroyed) return;

        var found = [];
        try {
          found = typeof section.find === 'function' ? section.find(query) : [];
        } catch (err) {
          found = [];
        }
        (found || []).forEach(function (hit) {
          if (!hit || !hit.cfi) return;
          hits.push({
            cfi: hit.cfi,
            excerpt: String(hit.excerpt || '').replace(/\s+/g, ' ').trim(),
            chapter: spineChapterLabel(labels, i, section.href)
          });
        });
        try { if (typeof section.unload === 'function') section.unload(); } catch (err) { /* 忽略 */ }

        flush();
        if (status && token === s.searchToken) {
          status.textContent = '正在搜索 ' + (i + 1) + '/' + spineItems.length + ' 章 · 已找到 ' + hits.length + ' 处';
        }

        if (hits.length >= SEARCH_RESULT_LIMIT) {
          if (status) status.textContent = '结果较多，仅显示前 ' + SEARCH_RESULT_LIMIT + ' 处';
          return;
        }
        // 让出主线程，边搜边显示
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
      if (token !== s.searchToken || s.destroyed) return;
      flush();
      if (status) {
        status.textContent = hits.length
          ? '共找到 ' + hits.length + ' 处 · 点击跳转'
          : '没有找到「' + query + '」';
      }
    })();
  }

  /* ---------------------------------------------------------
     朗读
  --------------------------------------------------------- */

  function extractChapterText(s) {
    try {
      var contents = s.rendition ? s.rendition.getContents() : [];
      if (!contents || !contents.length) return '';
      var doc = contents[0] && contents[0].document;
      if (!doc || !doc.body) return '';
      return String(doc.body.innerText || '').replace(/\s+/g, ' ').trim();
    } catch (err) {
      return '';
    }
  }

  function releaseAudio(s) {
    if (!s) return;
    if (s.audio) {
      try { s.audio.pause(); } catch (err) { /* 忽略 */ }
      try { s.audio.removeAttribute('src'); } catch (err) { /* 忽略 */ }
      try { s.audio.load(); } catch (err) { /* 忽略 */ }
      s.audio = null;
    }
    if (s.audioUrl) {
      try { URL.revokeObjectURL(s.audioUrl); } catch (err) { /* 忽略 */ }
      s.audioUrl = '';
    }
  }

  function updateTtsUI(s) {
    var btn = $('#ttsToggle');
    var status = $('#ttsStatus');
    var hint = $('#ttsHint');
    if (!btn || !status || !hint) return;
    var state = s && s.tts ? s.tts.state : 'idle';
    btn.disabled = false;

    switch (state) {
      case 'loading':
        btn.textContent = '合成中';
        btn.disabled = true;
        status.textContent = '正在合成语音…';
        break;
      case 'playing':
        btn.textContent = '暂停';
        status.textContent = '正在朗读本章';
        break;
      case 'paused':
        btn.textContent = '播放';
        status.textContent = '已暂停';
        break;
      case 'stopped':
        btn.textContent = '重新朗读';
        status.textContent = '已停止';
        break;
      case 'ended':
        btn.textContent = '重听';
        status.textContent = '本章朗读完毕';
        break;
      case 'error':
        btn.textContent = '重试';
        break;
      default:
        btn.textContent = '播放';
        status.textContent = '准备中…';
    }

    var truncated = !!(s && s.tts && s.tts.truncated);
    hint.hidden = !(truncated && state !== 'idle');
    if (truncated) hint.textContent = '章节过长，已朗读前 10000 字';
  }

  function closeTtsBar(s, release) {
    if (!s) return;
    s.tts.token += 1;
    releaseAudio(s);
    s.tts.state = 'idle';
    s.tts.truncated = false;
    var bar = $('#ttsBar');
    if (bar) bar.hidden = true;
    if (release) {
      var hint = $('#ttsHint');
      if (hint) hint.hidden = true;
    }
  }

  function playAudio(s) {
    if (!s || !s.audio) return;
    var result;
    try { result = s.audio.play(); } catch (err) { result = null; }
    if (result && typeof result.catch === 'function') {
      result.catch(function () {
        if (!reader || reader !== s) return;
        s.tts.state = 'paused';
        var status = $('#ttsStatus');
        if (status) status.textContent = '浏览器阻止了自动播放，请点击播放';
        updateTtsUI(s);
      });
    }
  }

  async function startTts(s) {
    if (!s || !reader || reader !== s || s.destroyed) return;
    if (s.tts.state === 'loading') return;

    var text = extractChapterText(s);
    if (!text) {
      toast('当前章节没有可朗读的文字', 'error');
      return;
    }

    releaseAudio(s);
    var token = ++s.tts.token;
    s.tts.state = 'loading';
    s.tts.truncated = false;
    var bar = $('#ttsBar');
    if (bar) bar.hidden = false;
    updateTtsUI(s);

    try {
      var res = await request('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text, voice: 'zh-CN-YunjianNeural' })
      });
      if (token !== s.tts.token || s.destroyed) return;

      var blob = await res.blob();
      if (token !== s.tts.token || s.destroyed) return;
      if (!blob || !blob.size) throw new ApiError('语音合成返回空音频', 502);

      s.tts.truncated = (res.headers.get('X-Truncated') || '').toLowerCase() === 'true';
      s.audioUrl = URL.createObjectURL(blob);
      var audio = new Audio(s.audioUrl);
      s.audio = audio;
      audio.addEventListener('ended', function () {
        if (!reader || reader !== s) return;
        s.tts.state = 'ended';
        updateTtsUI(s);
      });
      audio.addEventListener('error', function () {
        if (!reader || reader !== s) return;
        s.tts.state = 'error';
        var status = $('#ttsStatus');
        if (status) status.textContent = '音频播放失败';
        updateTtsUI(s);
      });

      s.tts.state = 'playing';
      updateTtsUI(s);
      playAudio(s);
    } catch (err) {
      if (token !== s.tts.token || s.destroyed) return;
      s.tts.state = 'error';
      var box = $('#ttsBar');
      if (box) box.hidden = false;
      var label = $('#ttsStatus');
      if (label) label.textContent = err && err.message ? err.message : '语音合成失败';
      var hint = $('#ttsHint');
      if (hint) hint.hidden = true;
      var toggle = $('#ttsToggle');
      if (toggle) { toggle.textContent = '重试'; toggle.disabled = false; }
    }
  }

  function stopTtsPlayback(s) {
    if (!s) return;
    s.tts.token += 1;
    releaseAudio(s);
    s.tts.state = 'stopped';
    updateTtsUI(s);
  }

  function onTtsToggle() {
    var s = reader;
    if (!s) return;
    var state = s.tts.state;

    if (state === 'playing' && s.audio) {
      try { s.audio.pause(); } catch (err) { /* 忽略 */ }
      s.tts.state = 'paused';
      updateTtsUI(s);
      return;
    }
    if (state === 'paused' && s.audio) {
      s.tts.state = 'playing';
      updateTtsUI(s);
      playAudio(s);
      return;
    }
    if (state === 'ended' && s.audio) {
      try { s.audio.currentTime = 0; } catch (err) { /* 忽略 */ }
      s.tts.state = 'playing';
      updateTtsUI(s);
      playAudio(s);
      return;
    }
    if (state === 'loading') return;
    startTts(s);
  }

  /* ---------------------------------------------------------
     事件绑定
  --------------------------------------------------------- */

  function bindShelfUI() {
    var fileInput = $('#fileInput');
    var importBtn = $('#importBtn');
    var emptyImportBtn = $('#emptyImportBtn');

    function pickFiles() { if (fileInput) fileInput.click(); }
    if (importBtn) importBtn.addEventListener('click', pickFiles);
    if (emptyImportBtn) emptyImportBtn.addEventListener('click', pickFiles);

    if (fileInput) {
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length) importFiles(fileInput.files);
        fileInput.value = '';
      });
    }

    var statusClose = $('#importStatusClose');
    if (statusClose) {
      statusClose.addEventListener('click', function () { setImportStatus(''); });
    }

    bindDragAndDrop();
  }

  function bindReaderUI() {
    var backBtn = $('#backBtn');
    if (backBtn) backBtn.addEventListener('click', function () { closeReader(); });

    var fatalBack = $('#readerFatalBack');
    if (fatalBack) fatalBack.addEventListener('click', function () { closeReader(); });

    var tapPrev = $('#tapPrev');
    var tapNext = $('#tapNext');
    if (tapPrev) tapPrev.addEventListener('click', function () { if (reader) turnPage(reader, -1); });
    if (tapNext) tapNext.addEventListener('click', function () { if (reader) turnPage(reader, 1); });

    var slider = $('#progressSlider');
    if (slider) {
      slider.addEventListener('input', function () {
        if (!reader) return;
        reader.sliderDragging = true;
        $('#footerPercent').textContent = Math.round(Number(slider.value) || 0) + '%';
      });
      slider.addEventListener('change', function () {
        if (!reader) return;
        reader.sliderDragging = false;
        jumpToPercent(reader, Number(slider.value) || 0);
      });
    }

    $$('.tool-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!reader) return;
        var tool = btn.dataset.tool;
        if (tool === 'toc') openDrawer('toc');
        else if (tool === 'search') openDrawer('search');
        else if (tool === 'bookmarks') openDrawer('bookmarks');
        else if (tool === 'tts') onTtsToggle();
        else if (tool === 'settings') {
          var pop = $('#settingsPop');
          closeDrawers();
          toggleSettings(pop ? pop.hidden : true);
        }
      });
    });

    var backdrop = $('#drawerBackdrop');
    if (backdrop) backdrop.addEventListener('click', closeDrawers);

    $$('[data-close-drawer]').forEach(function (btn) {
      btn.addEventListener('click', closeDrawers);
    });

    var tocToBookmarks = $('#tocToBookmarks');
    if (tocToBookmarks) {
      tocToBookmarks.addEventListener('click', function () { openDrawer('bookmarks'); });
    }

    var tocToggleAll = $('#tocToggleAll');
    if (tocToggleAll) {
      tocToggleAll.addEventListener('click', function () {
        var groups = $$('#tocList .toc-children');
        if (!groups.length) return;
        var anyOpen = groups.some(function (el) { return !el.hidden; });
        groups.forEach(function (el) {
          var row = el.previousElementSibling;
          var toggle = row ? row.querySelector('.toc-toggle') : null;
          setTocGroupOpen(el, toggle, !anyOpen);
        });
        updateTocToggleAll();
      });
    }

    var addBookmarkBtn = $('#addBookmarkBtn');
    if (addBookmarkBtn) addBookmarkBtn.addEventListener('click', addBookmark);

    var searchInput = $('#searchInput');
    if (searchInput) {
      searchInput.addEventListener('input', debounce(function () {
        if (reader) runSearch(searchInput.value);
      }, 350));
      searchInput.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (reader) runSearch(searchInput.value);
        }
      });
    }

    var modeGroup = $('#modeGroup');
    if (modeGroup) {
      modeGroup.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('button[data-mode]') : null;
        if (!btn) return;
        settings.mode = READING_MODES.indexOf(btn.dataset.mode) >= 0 ? btn.dataset.mode : 'paged';
        persistSettings();
        applySettings();
      });
    }

    var fontSizeGroup = $('#fontSizeGroup');
    if (fontSizeGroup) {
      fontSizeGroup.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('button[data-font]') : null;
        if (!btn) return;
        settings.fontSize = Number(btn.dataset.font);
        persistSettings();
        applySettings();
      });
    }

    var lineHeightGroup = $('#lineHeightGroup');
    if (lineHeightGroup) {
      lineHeightGroup.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('button[data-line]') : null;
        if (!btn) return;
        settings.lineHeight = Number(btn.dataset.line);
        persistSettings();
        applySettings();
      });
    }

    var themeGroup = $('#themeGroup');
    if (themeGroup) {
      themeGroup.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('button[data-theme]') : null;
        if (!btn) return;
        settings.theme = btn.dataset.theme;
        persistSettings();
        applySettings();
      });
    }

    var ttsToggle = $('#ttsToggle');
    if (ttsToggle) ttsToggle.addEventListener('click', onTtsToggle);

    var ttsStop = $('#ttsStop');
    if (ttsStop) ttsStop.addEventListener('click', function () { stopTtsPlayback(reader); });

    var ttsClose = $('#ttsClose');
    if (ttsClose) ttsClose.addEventListener('click', function () { closeTtsBar(reader, true); });

    document.addEventListener('click', function (event) {
      var pop = $('#settingsPop');
      if (!pop || pop.hidden) return;
      if (pop.contains(event.target)) return;
      if (event.target.closest && event.target.closest('[data-tool="settings"]')) return;
      toggleSettings(false);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      var modalRoot = $('#modalRoot');
      if (modalRoot && modalRoot.firstElementChild) return;
      if (document.querySelector('.drawer.is-open')) {
        closeDrawers();
        event.preventDefault();
      } else if (!$('#settingsPop').hidden) {
        toggleSettings(false);
        event.preventDefault();
      }
    });
  }

  function init() {
    bindShelfUI();
    bindReaderUI();
    applySettings();
    loadShelf();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
