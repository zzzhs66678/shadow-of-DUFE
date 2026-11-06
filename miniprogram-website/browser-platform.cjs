'use strict';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- The mini-program webpack runtime is CommonJS.
const clone = require('core-js-pure/features/structured-clone');
const WEBSITE = 'https://dufesh.cn/';
const detailsDispatchers = new WeakMap();

function installDetailsDefaultAction(window, document, activate) {
  // Both native kbone clicks and dispatchEvent pass through this real dispatch
  // function. Run activation after propagation, including React's delegated
  // handlers, so preventDefault anywhere in that dispatch is respected.
  const target = window.Node && Object.getPrototypeOf(window.Node);
  if (!target || typeof target.$$process !== 'function') throw new TypeError('Details require the real kbone event dispatcher.');
  let state = detailsDispatchers.get(target);
  if (!state) {
    const descriptor = Object.getOwnPropertyDescriptor(target, '$$process');
    const original = target.$$process;
    state = { hooks: new Map(), descriptor, process: null };
    state.process = function (...args) {
      const event = original.apply(this, args);
      state.hooks.get(args[0]?.ownerDocument)?.(event);
      return event;
    };
    Object.defineProperty(target, '$$process', { ...descriptor, value: state.process });
    detailsDispatchers.set(target, state);
  }
  state.hooks.set(document, activate);
  return () => {
    if (state.hooks.get(document) === activate) state.hooks.delete(document);
    if (!state.hooks.size) {
      if (target.$$process === state.process) Object.defineProperty(target, '$$process', state.descriptor);
      detailsDispatchers.delete(target);
    }
  };
}

// Browser-only code stays shared. These adapters consume actual platform
// measurements/events; they never fabricate DOM rectangles or user approval.
async function installBrowserPlatform(window, document, wxApi) {
  if (!window || !document || !wxApi) throw new TypeError('The mini-program browser platform is unavailable.');
  let disposed = false;
  const undo = [], mediaQueries = new Set(), observers = new Set(), confirmations = new Set(), previews = new Set(), scrolls = new Set();
  const details = new Set(), detailTasks = new Map();
  const schedule = typeof window.setTimeout === 'function' ? window.setTimeout.bind(window) : setTimeout;
  const cancelTimer = typeof window.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout;
  let removeDetailsDefaultAction;
  function replace(object, key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { value, configurable: true, writable: true });
    undo.push(() => { if (descriptor) Object.defineProperty(object, key, descriptor); else delete object[key]; });
  }
  function dimensions(value) {
    const size = value?.size || value;
    const width = Number(size?.windowWidth), height = Number(size?.windowHeight);
    return width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null;
  }
  function readDimensions() {
    for (const name of ['getWindowInfo', 'getSystemInfoSync']) {
      if (typeof wxApi[name] === 'function') {
        try { const result = dimensions(wxApi[name]()); if (result) return result; } catch { /* Try the real window snapshot next. */ }
      }
    }
    const result = dimensions({ windowWidth: window.innerWidth, windowHeight: window.innerHeight });
    if (!result) throw new Error('The real mini-program window size is unavailable.');
    return result;
  }
  let viewport = readDimensions();
  function evaluate(query) {
    const clauses = query.trim().toLowerCase().replace(/^screen\s+and\s+/, '').split(/\s+and\s+/);
    return clauses.every(clause => {
      // This is a deliberate mini-program policy, not a claimed OS preference.
      if (/^\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)$/.test(clause)) return true;
      if (/^\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)$/.test(clause)) return false;
      const match = /^\(\s*(min|max)-(width|height)\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/.exec(clause);
      if (!match) throw new TypeError('This website media query has not been adapted.');
      return match[1] === 'min' ? viewport[match[2]] >= Number(match[3]) : viewport[match[2]] <= Number(match[3]);
    });
  }
  replace(window, 'matchMedia', query => {
    if (typeof query !== 'string') throw new TypeError('A media query string is required.');
    let matches = evaluate(query);
    const listeners = new Map();
    const media = {
      media: query, onchange: null,
      get matches() { return matches; },
      addEventListener(type, callback, options) { if (type === 'change' && typeof callback === 'function') listeners.set(callback, options?.once === true); },
      removeEventListener(type, callback) { if (type === 'change') listeners.delete(callback); },
      addListener(callback) { this.addEventListener('change', callback); },
      removeListener(callback) { this.removeEventListener('change', callback); },
    };
    const update = () => {
      const next = evaluate(query);
      if (next === matches) return;
      matches = next;
      const event = { type: 'change', matches, media: query, target: media, currentTarget: media };
      for (const [callback, once] of [...listeners]) { if (once) listeners.delete(callback); callback.call(media, event); }
      if (typeof media.onchange === 'function') media.onchange.call(media, event);
    };
    mediaQueries.add(update);
    return media;
  });
  replace(window, '__dufeshReducedMotionPolicy', 'mini-program-reduce-motion');
  const resize = event => {
    if (disposed) return;
    viewport = dimensions(event) || readDimensions();
    mediaQueries.forEach(update => update());
  };
  window.addEventListener?.('resize', resize);
  if (typeof wxApi.onWindowResize === 'function') wxApi.onWindowResize(resize);

  function selector(node) {
    if (!node || typeof node.$$nodeId !== 'string' || !/^[\w-]+$/.test(node.$$nodeId)) {
      throw new TypeError('IntersectionObserver requires a real kbone element.');
    }
    return `.miniprogram-root >>> .node-${node.$$nodeId}`;
  }
  class IntersectionObserver {
    constructor(callback, options = {}) {
      if (typeof callback !== 'function' || typeof window.$$createIntersectionObserver !== 'function') {
        throw new TypeError('The real mini-program intersection observer is unavailable.');
      }
      const values = String(options.rootMargin ?? '0px').trim().split(/\s+/);
      if (!values.length || values.length > 4 || !values.every(value => /^-?(?:\d+(?:\.\d+)?|\.\d+)px$/.test(value))) {
        throw new TypeError('This observer requires pixel root margins.');
      }
      const numbers = values.map(Number.parseFloat);
      const [top, right = top, bottom = top, left = right] = numbers;
      const thresholds = options.threshold == null ? [0] : Array.isArray(options.threshold) ? options.threshold : [options.threshold];
      if (!thresholds.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)) throw new RangeError('Invalid observer threshold.');
      this.root = options.root ?? null;
      if (this.root) selector(this.root);
      this.rootMargin = `${top}px ${right}px ${bottom}px ${left}px`;
      this.thresholds = Object.freeze([...new Set(thresholds)].sort((a, b) => a - b));
      this._callback = callback; this._margins = { top, right, bottom, left }; this._targets = new Map(); this._records = []; this._queued = false;
      observers.add(this);
    }
    observe(target) {
      const targetSelector = selector(target);
      if (disposed || this._targets.has(target)) return;
      const record = { native: null };
      this._targets.set(target, record);
      const start = () => {
        if (disposed || this._targets.get(target) !== record) return;
        const native = window.$$createIntersectionObserver({ thresholds: this.thresholds });
        record.native = native;
        if (this.root) native.relativeTo(selector(this.root), this._margins);
        else native.relativeToViewport(this._margins);
        native.observe(targetSelector, value => {
          if (disposed || this._targets.get(target) !== record) return;
          const ratio = value?.intersectionRatio;
          if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) return;
          this._records.push({ target, time: typeof value.time === 'number' ? value.time : Date.now(),
            isIntersecting: ratio > 0, intersectionRatio: ratio, boundingClientRect: value.boundingClientRect,
            intersectionRect: value.intersectionRect, rootBounds: value.relativeRect ?? null });
          if (!this._queued) {
            this._queued = true;
            Promise.resolve().then(() => {
              this._queued = false;
              const entries = this.takeRecords();
              if (!disposed && entries.length) this._callback(entries, this);
            });
          }
        });
      };
      window.$$forceRender?.();
      if (typeof wxApi.nextTick === 'function') wxApi.nextTick(start); else start();
    }
    unobserve(target) { const record = this._targets.get(target); this._targets.delete(target); record?.native?.disconnect(); this._records = this._records.filter(value => value.target !== target); }
    disconnect() { for (const target of [...this._targets.keys()]) this.unobserve(target); this._records = []; }
    takeRecords() { return this._records.splice(0); }
  }
  replace(window, 'IntersectionObserver', IntersectionObserver);

  if (window.history && typeof window.history.replaceState === 'function') {
    const original = window.history.replaceState;
    replace(window.history, 'replaceState', function (state, title, url) {
      return original.call(this, state, title, url == null || url === '' ? window.location.href : url);
    });
  }
  function actualScrollTop() {
    // MpPlugin's windowScroll/onPageScroll writes this exact kbone field.
    // API requests and their success callbacks never update this measurement.
    const element = document.documentElement;
    const value = typeof element?.$$scrollTop === 'number' ? element.$$scrollTop : element?.scrollTop;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('The real mini-program page scroll position is unavailable.');
    return value;
  }
  for (const key of ['scrollY', 'pageYOffset']) {
    const descriptor = Object.getOwnPropertyDescriptor(window, key);
    Object.defineProperty(window, key, { get: actualScrollTop, configurable: true });
    undo.push(() => { if (descriptor) Object.defineProperty(window, key, descriptor); else delete window[key]; });
  }
  function scroll(relative, first, second) {
    if (disposed) return Promise.resolve(false);
    if (typeof wxApi.pageScrollTo !== 'function') throw new Error('Vertical page scrolling is unavailable in this mini-program environment.');
    let left, top, behavior;
    if (first == null || typeof first === 'object') {
      left = first?.left ?? 0; top = first?.top ?? (relative ? 0 : actualScrollTop()); behavior = first?.behavior ?? 'auto';
    } else { left = first; top = second; behavior = 'auto'; }
    if (typeof left !== 'number' || !Number.isFinite(left) || left !== 0) throw new TypeError('Mini-program pages only support zero horizontal scrolling.');
    if (typeof top !== 'number' || !Number.isFinite(top)) throw new TypeError('A finite vertical scroll position is required.');
    if (!['auto', 'instant', 'smooth'].includes(behavior)) throw new TypeError('This page scroll behavior is unsupported.');
    const scrollTop = Math.max(0, relative ? actualScrollTop() + top : top);
    return new Promise(resolve => {
      let settled = false;
      const finish = value => { if (!settled) { settled = true; scrolls.delete(cancel); resolve(!disposed && value === true); } };
      const cancel = () => finish(false);
      scrolls.add(cancel);
      try {
        const result = wxApi.pageScrollTo({ scrollTop, duration: behavior === 'smooth' ? 300 : 0,
          success: value => finish(value?.cancel !== true), fail: cancel });
        if (result && typeof result.then === 'function') result.then(value => finish(value?.cancel !== true), cancel);
      } catch { cancel(); }
    });
  }
  replace(window, 'scrollTo', (first, second) => scroll(false, first, second));
  replace(window, 'scrollBy', (first, second) => scroll(true, first, second));
  function imageSource(value) {
    if (typeof value !== 'string' || !value) return value;
    // Data and native temporary files are used for generated images. Relative
    // website assets always use the fixed site, never a launch/location URL.
    if (/^(?:data:image\/|wxfile:\/\/|https?:\/\/)/i.test(value)) return value;
    const URLClass = window.URL;
    if (typeof URLClass !== 'function') throw new TypeError('The website URL adapter is unavailable.');
    const result = new URLClass(value, WEBSITE);
    if (result.origin !== 'https://dufesh.cn') throw new TypeError('Relative website image assets must use the fixed website origin.');
    return result.href;
  }
  function patchImage(image) {
    const setAttribute = image.setAttribute;
    const source = value => {
      const resolved = imageSource(value);
      // kbone forwards this flag to the real wx image component. Website
      // WebP photographs require its decoder instead of the default false.
      setAttribute.call(image, 'webp', typeof resolved === 'string' && /\.webp(?:[?#]|$)/i.test(resolved));
      return resolved;
    };
    if (typeof setAttribute === 'function') replace(image, 'setAttribute', function (name, value) {
      return setAttribute.call(this, name, typeof name === 'string' && name.toLowerCase() === 'src' ? source(value) : value);
    });
    let prototype = image, sourceDescriptor;
    while (prototype && !sourceDescriptor) { sourceDescriptor = Object.getOwnPropertyDescriptor(prototype, 'src'); prototype = Object.getPrototypeOf(prototype); }
    if (sourceDescriptor?.get && sourceDescriptor?.set) {
      const own = Object.getOwnPropertyDescriptor(image, 'src');
      Object.defineProperty(image, 'src', { configurable: true,
        get() { return sourceDescriptor.get.call(this); },
        set(value) { sourceDescriptor.set.call(this, source(value)); },
      });
      undo.push(() => { if (own) Object.defineProperty(image, 'src', own); else delete image.src; });
    }
    return image;
  }
  function queueDetailsToggle(node, wasOpen) {
    if (disposed || node.open === wasOpen) return;
    const previous = detailTasks.get(node);
    if (previous) cancelTimer(previous.timer);
    const task = { oldState: previous?.oldState ?? (wasOpen ? 'open' : 'closed'), newState: node.open ? 'open' : 'closed', timer: null };
    detailTasks.set(node, task);
    task.timer = schedule(() => {
      if (disposed || detailTasks.get(node) !== task) return;
      detailTasks.delete(node);
      // kbone has real Event/CustomEvent dispatch but no ToggleEvent class.
      // Keep the standard state fields on that genuine, non-bubbling event.
      const event = new window.CustomEvent('toggle', { bubbles: false });
      Object.defineProperties(event, { oldState: { value: task.oldState }, newState: { value: task.newState }, cancelable: { value: false } });
      node.dispatchEvent(event);
    }, 0);
  }
  const tagName = node => String(node?.tagName || '').toLowerCase();
  function interactive(node) {
    const tag = tagName(node);
    if (['button', 'select', 'textarea', 'label', 'iframe', 'embed', 'details', 'summary'].includes(tag)) return true;
    if (tag === 'input') return String(node.getAttribute('type') || '').toLowerCase() !== 'hidden';
    if (['a', 'area'].includes(tag)) return node.hasAttribute('href');
    if (['audio', 'video'].includes(tag)) return node.hasAttribute('controls');
    if (['img', 'object'].includes(tag)) return node.hasAttribute('usemap');
    return node.hasAttribute?.('contenteditable') && String(node.getAttribute('contenteditable')).toLowerCase() !== 'false';
  }
  function activateDetails(event) {
    if (disposed || event?.type !== 'click' || event.defaultPrevented || event.$$preventDefault || event.returnValue === false || event.button != null && event.button !== 0) return;
    let summary = event.target;
    while (summary && tagName(summary) !== 'summary') {
      if (interactive(summary)) return;
      summary = summary.parentNode;
    }
    const parent = summary?.parentNode;
    if (!details.has(parent) || Array.from(parent.children).find(node => tagName(node) === 'summary') !== summary) return;
    parent.open = !parent.open;
  }
  function activateDefaultAction(event) {
    if (!disposed && event?.type === 'click' && !event.defaultPrevented && !event.$$preventDefault && event.returnValue !== false && (event.button == null || event.button === 0)) {
      let button = event.target;
      while (button && tagName(button) !== 'button') button = button.parentNode;
      if (button && !button.hasAttribute('disabled')) {
        const type = button.getAttribute('type');
        // kbone already handles explicit lowercase submit/reset. HTML's
        // implicit/invalid submit type is missing; keep attributes untouched.
        if (type !== 'submit' && !['button', 'reset'].includes(String(type || '').toLowerCase())) {
          const formId = button.getAttribute('form');
          let form = formId ? document.getElementById(formId) : button.parentNode;
          while (form && tagName(form) !== 'form') form = form.parentNode;
          if (form?.ownerDocument === document) {
            const submit = new window.CustomEvent('submit', { bubbles: true, cancelable: true });
            Object.defineProperty(submit, 'submitter', { value: button });
            form.dispatchEvent(submit);
          }
        }
      }
    }
    activateDetails(event);
  }
  function ensureDefaultActions() {
    if (!removeDetailsDefaultAction) removeDetailsDefaultAction = installDetailsDefaultAction(window, document, activateDefaultAction);
  }
  function patchDetails(node) {
    ensureDefaultActions();
    details.add(node);
    const descriptor = Object.getOwnPropertyDescriptor(node, 'open');
    Object.defineProperty(node, 'open', { configurable: true,
      get() { return this.hasAttribute('open'); },
      set(value) { if (value) this.setAttribute('open', ''); else this.removeAttribute('open'); },
    });
    undo.push(() => { if (descriptor) Object.defineProperty(node, 'open', descriptor); else delete node.open; });
    const setAttribute = node.setAttribute, removeAttribute = node.removeAttribute;
    replace(node, 'setAttribute', function (name, value) {
      if (typeof name !== 'string' || name.toLowerCase() !== 'open') return setAttribute.call(this, name, value);
      const wasOpen = this.open;
      const result = setAttribute.call(this, 'open', String(value));
      queueDetailsToggle(this, wasOpen);
      return result;
    });
    replace(node, 'removeAttribute', function (name) {
      if (typeof name !== 'string' || name.toLowerCase() !== 'open') return removeAttribute.call(this, name);
      const wasOpen = this.open;
      const result = removeAttribute.call(this, 'open');
      queueDetailsToggle(this, wasOpen);
      return result;
    });
    return node;
  }
  const createElement = document.createElement;
  replace(document, 'createElement', function (tag, ...args) {
    const node = createElement.call(this, tag, ...args);
    if (typeof tag === 'string' && tag.toLowerCase() === 'form') ensureDefaultActions();
    if (typeof tag === 'string' && tag.toLowerCase() === 'img') return patchImage(node);
    return typeof tag === 'string' && tag.toLowerCase() === 'details' ? patchDetails(node) : node;
  });
  replace(window, 'structuredClone', (value, options) => clone(value, options));
  replace(window, '__dufeshConfirm', content => new Promise((resolve, reject) => {
    if (disposed) { resolve(false); return; }
    if (typeof wxApi.showModal !== 'function') { reject(new Error('小程序确认对话框不可用。')); return; }
    let settled = false;
    const finish = value => { if (!settled) { settled = true; confirmations.delete(cancel); resolve(!disposed && value === true); } };
    const cancel = () => finish(false);
    confirmations.add(cancel);
    try {
      const result = wxApi.showModal({ title: '请确认', content: String(content), showCancel: true,
        success: value => finish(value?.confirm === true), fail: cancel });
      if (result && typeof result.then === 'function') result.then(value => finish(value?.confirm === true), cancel);
    } catch { cancel(); }
  }));
  replace(window, '__dufeshPreviewCampus', (photos, journey) => new Promise(resolve => {
    if (disposed) { resolve(false); return; }
    const toast = title => { if (!disposed) { try { wxApi.showToast?.({ title, icon: 'none' }); } catch { /* Preview failure remains a failure. */ } } };
    let settled = false;
    const finish = value => { if (!settled) { settled = true; previews.delete(cancel); resolve(!disposed && value === true); } };
    const cancel = () => finish(false);
    const failed = error => {
      if (settled) return;
      toast(/cancel/i.test(String(error?.errMsg || '')) ? '已取消查看照片' : '照片暂时无法打开，请稍后重试。');
      finish(false);
    };
    const success = value => value?.cancel === true ? failed({ errMsg: 'cancel' }) : finish(true);
    previews.add(cancel);
    try {
      if (typeof wxApi.previewImage !== 'function' || !Array.isArray(photos) || !Array.isArray(journey) || !journey.length) throw new TypeError('Campus preview is unavailable.');
      const urls = journey.map(index => {
        if (!Number.isInteger(index) || index < 0 || index >= photos.length || typeof photos[index]?.src !== 'string') throw new TypeError('Invalid campus photo.');
        const url = new window.URL(photos[index].src, WEBSITE);
        if (url.origin !== 'https://dufesh.cn' || url.username || url.password || !/^\/images\//.test(url.pathname)) throw new TypeError('Invalid campus photo origin.');
        return url.href;
      });
      // Keep the original website's journey and photo assets. The native image
      // viewer replaces the browser geometry/animation dialog in this build.
      const result = wxApi.previewImage({ current: urls[0], urls, success, fail: failed });
      if (result && typeof result.then === 'function') result.then(success, failed);
    } catch { failed(); }
  }));
  // wx.getRandomValues is asynchronous. Preload a per-window pool so the web
  // application's synchronous UUID calls consume genuine native entropy.
  // Exhaustion fails explicitly; it never falls back to Math.random.
  let randomPool = null, randomOffset = 0, randomEnd = 0, refilling = null;
  const RANDOM_CAPACITY = 65536;
  function randomError(name, message) { const error = new Error(message); error.name = name; return error; }
  function nativeRandom(length) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      const fail = () => { if (!settled) { settled = true; cancelTimer(timer); reject(randomError('OperationError', 'Secure native randomness is unavailable.')); } };
      const success = result => {
        const buffer = result?.randomValues;
        if (settled) { if (Object.prototype.toString.call(buffer) === '[object ArrayBuffer]') new Uint8Array(buffer).fill(0); return; }
        if (Object.prototype.toString.call(buffer) !== '[object ArrayBuffer]' || buffer.byteLength !== length) {
          if (Object.prototype.toString.call(buffer) === '[object ArrayBuffer]') new Uint8Array(buffer).fill(0);
          fail(); return;
        }
        settled = true;
        cancelTimer(timer);
        resolve(new Uint8Array(buffer));
      };
      timer = schedule(fail, 10000);
      try {
        const result = wxApi.getRandomValues({ length, success, fail });
        if (result && typeof result.then === 'function') result.then(success, fail);
      } catch { fail(); }
    });
  }
  function appendRandom(bytes) {
    if (disposed) { bytes.fill(0); return; }
    const remaining = randomEnd - randomOffset, next = new Uint8Array(RANDOM_CAPACITY);
    if (randomPool) next.set(randomPool.subarray(randomOffset, randomEnd));
    const take = Math.min(bytes.length, RANDOM_CAPACITY - remaining);
    next.set(bytes.subarray(0, take), remaining);
    randomPool?.fill(0); bytes.fill(0);
    randomPool = next; randomOffset = 0; randomEnd = remaining + take;
  }
  function replenish() {
    if (disposed || refilling || typeof wxApi.getRandomValues !== 'function') return;
    const length = RANDOM_CAPACITY - (randomEnd - randomOffset);
    if (length <= 0) return;
    refilling = nativeRandom(length).then(appendRandom, () => { /* Existing unused entropy remains valid. Exhaustion still throws. */ })
      .finally(() => { refilling = null; });
  }
  if (typeof wxApi.getRandomValues === 'function') {
    try {
      appendRandom(await nativeRandom(RANDOM_CAPACITY));
      const crypto = {
        getRandomValues(view) {
          if (disposed) throw randomError('InvalidStateError', 'This browser platform has been disposed.');
          const kind = Object.prototype.toString.call(view);
          if (!ArrayBuffer.isView(view) || !/^\[(?:object )?(?:(?:Uint|Int)(?:8|16|32)Array|Uint8ClampedArray|BigUint64Array|BigInt64Array)\]$/.test(kind)) {
            throw new TypeError('getRandomValues requires an integer typed array.');
          }
          if (view.byteLength > RANDOM_CAPACITY) throw randomError('QuotaExceededError', 'getRandomValues accepts at most 65536 bytes.');
          if (view.byteLength > randomEnd - randomOffset) {
            replenish(); throw randomError('OperationError', 'The secure randomness pool is temporarily exhausted. Retry after the native refill.');
          }
          const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength), end = randomOffset + bytes.length;
          bytes.set(randomPool.subarray(randomOffset, end)); randomPool.fill(0, randomOffset, end); randomOffset = end;
          if (randomEnd - randomOffset < RANDOM_CAPACITY / 2) replenish();
          return view;
        },
        randomUUID() {
          const bytes = this.getRandomValues(new Uint8Array(16));
          bytes[6] = bytes[6] & 15 | 64; bytes[8] = bytes[8] & 63 | 128;
          const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join(''); bytes.fill(0);
          return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        },
      };
      replace(window, 'crypto', crypto);
    } catch { /* Do not expose a fabricated crypto API if the native source failed. */ }
  }
  return function dispose() {
    if (disposed) return;
    disposed = true;
    window.removeEventListener?.('resize', resize);
    wxApi.offWindowResize?.(resize);
    observers.forEach(observer => observer.disconnect());
    confirmations.forEach(cancel => cancel());
    previews.forEach(cancel => cancel());
    scrolls.forEach(cancel => cancel());
    detailTasks.forEach(task => cancelTimer(task.timer)); detailTasks.clear(); details.clear();
    removeDetailsDefaultAction?.();
    randomPool?.fill(0); randomPool = null; randomOffset = 0; randomEnd = 0;
    mediaQueries.clear(); observers.clear();
    undo.reverse().forEach(restore => restore());
  };
}

module.exports = { installBrowserPlatform };
