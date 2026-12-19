import { useEffect, useLayoutEffect } from 'react';
import { useLocation } from 'react-router';

function resetViewportScroll() {
  try {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  } catch {
    window.scrollTo(0, 0);
  }
  document.documentElement.scrollTop = 0;
  document.documentElement.scrollLeft = 0;
  document.body.scrollTop = 0;
  document.body.scrollLeft = 0;
}

/**
 * Resets viewport scroll to (0, 0) on initial load and every pathname change,
 * and sets history.scrollRestoration to 'manual' so browser restoration does not override it.
 */
export function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (!('scrollRestoration' in window.history)) return;
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = previous;
    };
  }, []);

  useLayoutEffect(() => {
    resetViewportScroll();
  }, [pathname]);

  return null;
}
