import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

// jsdom does not implement scrolling; components call it after step changes.
Element.prototype.scrollIntoView = function scrollIntoView() {
  // no-op in tests
};
