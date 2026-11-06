import URLPolyfill from 'core-js-pure/features/url';
import URLSearchParamsPolyfill from 'core-js-pure/features/url-search-params';
import queueMicrotaskPolyfill from 'core-js-pure/features/queue-microtask';
import { AbortController as Controller, AbortSignal as Signal } from 'abort-controller';
import { installRuntime } from './runtime.cjs';
import { createNativeAccountClient } from './native-account.cjs';
import { installBrowserPlatform } from './browser-platform.cjs';
import { installSelectorCompat } from './selector-runtime.cjs';
import '../app/globals.css';
import '../app/product-system.css';
import '../app/red-access-system.css';
import './platform.css';

export default async function createApp() {
  Object.assign(window, { URL: URLPolyfill, URLSearchParams: URLSearchParamsPolyfill, AbortController: Controller, AbortSignal: Signal, queueMicrotask: queueMicrotaskPolyfill });
  // Modern web APIs absent from kbone are installed before importing the website.
  Signal.timeout = ms => {
    const controller = new Controller();
    const timer = setTimeout(() => controller.abort(), ms);
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    return controller.signal;
  };
  const auth = createNativeAccountClient(window, wx);
  installRuntime(window, document, wx, { auth });
  window.__dufeshNativeAuth = auth.publicApi;
  // Use the browser's normal 16px rem base rather than kbone's screenWidth / 16.
  document.documentElement.style.fontSize = '16px';
  const disposePlatform = await installBrowserPlatform(window, document, wx);
  const selectors = installSelectorCompat(window, document, window.__dufeshSelectorRules || []);
  // kbone declares these in its page wrapper before this async bootstrap runs.
  // Update that lexical binding before importing shared website modules.
  URL = window.URL;
  URLSearchParams = window.URLSearchParams;
  AbortController = window.AbortController;
  AbortSignal = window.AbortSignal;
  fetch = window.fetch;
  Event = window.Event;
  IntersectionObserver = window.IntersectionObserver;
  structuredClone = window.structuredClone;
  crypto = window.crypto;
  queueMicrotask = window.queueMicrotask;
  matchMedia = window.matchMedia;
  let root, container;
  const unmount = () => {
    try { root?.unmount(); }
    finally {
      selectors.dispose();
      disposePlatform();
      auth.dispose();
      delete window.__dufeshNativeAuth;
      container?.remove();
    }
  };
  try {
    const [{ createRoot }, { DufeHubV2 }] = await Promise.all([
      import('react-dom/client'), import('../app/DufeHubV2'),
    ]);
    container = document.createElement('div');
    container.id = 'app';
    document.body.appendChild(container);
    root = createRoot(container);
    root.render(<DufeHubV2 />);
    return { unmount };
  } catch (error) {
    unmount();
    throw error;
  }
}
