import { describe, expect, it } from 'vitest';
import { apiBaseUrlFor } from './env';

describe('apiBaseUrlFor', () => {
  const VITE_API_BASE_URL = 'https://scoop-a.example';

  it('zero-cost deployment: the address the app was opened at, so the login cookie is first-party', () => {
    const config = { VITE_API_BASE_URL, VITE_REALTIME_URL: 'https://api-host.example' };
    expect(apiBaseUrlFor(config, 'https://scoop-a.example')).toBe('https://scoop-a.example');
    expect(apiBaseUrlFor(config, 'https://scoop-b.example')).toBe('https://scoop-b.example');
  });

  it('an API on a host of its own (local development, api. subdomain): as configured', () => {
    expect(apiBaseUrlFor({ VITE_API_BASE_URL }, 'http://localhost:5173')).toBe(VITE_API_BASE_URL);
  });
});
