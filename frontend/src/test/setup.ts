import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

// jsdom does not implement scrolling; components call it after step changes.
Element.prototype.scrollIntoView = function scrollIntoView() {
  // no-op in tests
};

// Browser APIs jsdom lacks, used by the React Bits components (src/components/bits).
class Observer {
  unobserve() {
    // no-op in tests
  }
  disconnect() {
    // no-op in tests
  }
  takeRecords() {
    return [];
  }
}
class NoopResizeObserver extends Observer {
  observe() {
    // no-op in tests
  }
}
// Everything counts as on screen, so entrance animations run (and, with reduced motion, finish).
class InViewObserver extends Observer {
  constructor(private readonly callback: IntersectionObserverCallback) {
    super();
  }
  // Like the real API, the callback runs after observe() returns.
  observe(target: Element) {
    queueMicrotask(() => {
      this.callback(
        [{ isIntersecting: true, intersectionRatio: 1, target } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    });
  }
}
window.IntersectionObserver = InViewObserver as unknown as typeof IntersectionObserver;
window.ResizeObserver = NoopResizeObserver;
// Tests run with reduced motion, so animated numbers show their final value at once.
window.matchMedia = (query: string) =>
  ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

// Live updates: no real connection in tests. A test that needs events mocks lib/realtime/socket.
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: () => undefined,
    off: () => undefined,
    connect: () => undefined,
    disconnect: () => undefined,
    removeAllListeners: () => undefined,
  }),
}));
