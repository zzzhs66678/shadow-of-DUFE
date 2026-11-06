'use strict';

// This prototype reads public website data. Website Cookie sessions and the
// native mini-program Bearer session stay outside this adapter.
const WEBSITE = 'https://dufesh.cn';
const REQUEST_TIMEOUT_MS = 15_000;
const UUID = '[0-9a-f-]{36}';
let installedFetch = null;
let originalEvent = null;
let originalCustomEvent = null;
let usesKboneEvents = false;
const publicPaths = [
  /^\/api\/catalog\/current$/,
  /^\/api\/catalog\/releases\/[0-9a-f]{64}\/(?:core|full|materials)$/,
  /^\/data\/[A-Za-z0-9_-]+\.json$/,
  /^\/api\/teachers(?:\/colleges|\/by-schedule)?$/,
  new RegExp(`^/api/teachers/${UUID}(?:/reviews(?:/${UUID}/comments)?)?$`, 'i'),
  /^\/api\/materials$/,
  /^\/api\/community\/whiteboard$/,
];

function namedError(name, message) {
  const error = new Error(message);
  error.name = name;
  return error;
}

function installRuntime(window, document, wxApi, { auth = null } = {}) {
  if (!window || typeof window.URL !== 'function' || !wxApi || typeof wxApi.request !== 'function') {
    throw new TypeError('The website prototype runtime is unavailable.');
  }
  const schedule = typeof window.setTimeout === 'function' ? window.setTimeout.bind(window) : setTimeout;
  const cancel = typeof window.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout;
  if (typeof window.Event === 'function' && window.Event !== BrowserEvent) {
    originalEvent = window.Event;
    originalCustomEvent = typeof window.CustomEvent === 'function' ? window.CustomEvent : null;
    usesKboneEvents = typeof originalEvent.prototype.$$setTarget === 'function';
    BrowserEvent.prototype = originalEvent.prototype;
    Object.setPrototypeOf(BrowserEvent, originalEvent);
    // kbone exposes Event through a getter without a setter. An own property
    // leaves its library prototype and other windows untouched.
    Object.defineProperty(window, 'Event', { value: BrowserEvent, writable: true, configurable: true });
  }

  window.fetch = function publicFetch(input, init = {}) {
    return new Promise((resolve, reject) => {
      let url;
      try {
        const raw = typeof input === 'string' || input instanceof window.URL ? String(input) : input?.url;
        if (typeof raw !== 'string') throw new TypeError('Invalid URL');
        url = new window.URL(raw, `${WEBSITE}/`);
      } catch {
        reject(new TypeError('The website prototype requires a valid public URL.'));
        return;
      }
      const method = String(init.method ?? input?.method ?? 'GET').toUpperCase();
      if (auth && url.origin === WEBSITE && !url.username && !url.password && auth.handles(url.pathname)) {
        resolve(auth.fetch(url, { ...init, method, signal: init.signal ?? input?.signal }));
        return;
      }
      if (url.origin !== WEBSITE || url.username || url.password || method !== 'GET' ||
          init.body != null || !publicPaths.some(pattern => pattern.test(url.pathname))) {
        reject(new TypeError('This prototype permits public website reads only.'));
        return;
      }
      const signal = init.signal ?? input?.signal;
      const abortError = () => namedError('AbortError', 'The request was aborted.');
      if (signal?.aborted) {
        reject(abortError());
        return;
      }

      let task;
      let settled = false;
      let shouldAbort = false;
      let timer;
      const cleanup = () => {
        if (timer !== undefined) cancel(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback(value);
      };
      const abortTask = () => {
        shouldAbort = true;
        try { task?.abort(); } catch { /* Cancellation still rejects the fetch. */ }
      };
      function onAbort() {
        finish(reject, abortError());
        abortTask();
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = schedule(() => {
        finish(reject, namedError('TimeoutError', 'The public data request timed out.'));
        abortTask();
      }, REQUEST_TIMEOUT_MS);

      try {
        task = wxApi.request({
          url: url.href.split('#')[0],
          method: 'GET',
          // Never forward headers from the caller, including credentials or
          // Origin. The original site consumes this response as public JSON.
          header: { Accept: 'application/json' },
          timeout: REQUEST_TIMEOUT_MS,
          dataType: 'text',
          responseType: 'text',
          enableCache: false,
          success(result) {
            const status = Number(result.statusCode);
            if (!Number.isInteger(status) || status < 100 || status > 599) {
              finish(reject, new TypeError('The public data response was invalid.'));
              return;
            }
            let body;
            try {
              body = typeof result.data === 'string' ? result.data :
                result.data == null ? '' : JSON.stringify(result.data);
            } catch {
              finish(reject, new TypeError('The public data response was invalid.'));
              return;
            }
            finish(resolve, {
              ok: status >= 200 && status < 300,
              status,
              json: async () => JSON.parse(body),
              text: async () => body,
            });
          },
          fail() {
            // Platform errors may contain a URL. Do not copy them into errors
            // or logs; a failed request must remain a failure to the website.
            finish(reject, new TypeError('The public data request failed.'));
          },
        });
        if (shouldAbort) abortTask();
      } catch {
        finish(reject, new TypeError('The public data request failed.'));
      }
    });
  };
  // Webpack's ProvidePlugin imports this module before page initialization.
  // Save the actual adapter after installation; never point at the wrapper.
  installedFetch = window.fetch;
  return window.fetch;
}

function fetch(...args) {
  if (!installedFetch) return Promise.reject(new TypeError('The website prototype runtime is not installed.'));
  return installedFetch(...args);
}

function BrowserEvent(type, init = {}) {
  if (!new.target) throw new TypeError('Event must be constructed with new.');
  if (!originalEvent) throw new TypeError('The website prototype event runtime is not installed.');
  const options = typeof type === 'string' ? { ...init, name: type } : { ...type };
  if (typeof options.name !== 'string') throw new TypeError('An event type is required.');
  if (usesKboneEvents) {
    // kbone's EventTarget.dispatchEvent accepts CustomEvent instances only.
    // CustomEvent inherits its original Event, so dispatch, target assignment,
    // preventDefault and instanceof Event keep using kbone's real implementation.
    return originalCustomEvent ? new originalCustomEvent(options.name, options) : new originalEvent(options);
  }
  return new originalEvent(options.name, options);
}

module.exports = { installRuntime, fetch, BrowserEvent };
