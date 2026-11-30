import { lazy } from 'react';
import type { ComponentType } from 'react';

// After a deploy, a stale cached index.html can reference hashed chunks that no
// longer exist — the lazy import then fails with a MIME-type error and the page
// renders blank. Recover by hard-reloading once so the browser fetches fresh
// HTML pointing at the current chunks. Reloads at most once per session.
const RELOAD_KEY = 'lazy-chunk-reload';

export function lazyRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(() =>
    factory()
      .then((mod) => {
        sessionStorage.removeItem(RELOAD_KEY);
        return mod;
      })
      .catch((err) => {
        if (typeof window !== 'undefined' && !sessionStorage.getItem(RELOAD_KEY)) {
          sessionStorage.setItem(RELOAD_KEY, '1');
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
        sessionStorage.removeItem(RELOAD_KEY);
        throw err;
      })
  );
}
