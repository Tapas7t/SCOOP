// The admin sidebar's collapsed state, remembered per browser. Storage can be unavailable
// (private mode, blocked cookies): then it simply isn't remembered.
import { useCallback, useState } from 'react';

export const SIDEBAR_KEY = 'scoop.sidebar.collapsed';

export function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_KEY, value ? '1' : '0');
  } catch {
    // Not remembered; the toggle still works for this visit.
  }
}

export function useSidebarCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = useCallback(() => {
    setCollapsed((c) => {
      writeCollapsed(!c);
      return !c;
    });
  }, []);
  return [collapsed, toggle];
}
