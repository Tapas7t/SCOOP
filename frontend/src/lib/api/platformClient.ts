// Axios client for the platform owner. Separate token store, no refresh: a 401 for the current
// token ends the platform session and sends the owner back to /platform/login. The session cookie
// is HttpOnly and limited to /platform/auth: it only lets a page reload pick the session up again.
import axios, { isAxiosError } from 'axios';
import { env } from '../env';
import { platformSessionExpired } from '../auth/events';
import { platformTokenStore } from '../auth/tokenStore';
import { installWarmupGate } from './warmup';

export const PLATFORM_LOGIN_PATH = '/platform/auth/login';

export const platformClient = axios.create({
  baseURL: `${env.apiBaseUrl}/api/v1`,
  withCredentials: true, // send / receive the platform session cookie
  timeout: 10_000,
});
installWarmupGate(platformClient);

platformClient.interceptors.request.use((config) => {
  const token = platformTokenStore.get();
  // Not when the caller chose a token (logout sends the one it is ending).
  if (token !== null && !config.headers.has('Authorization')) {
    config.headers.set('Authorization', `Bearer ${token}`);
  }
  return config;
});

platformClient.interceptors.response.use(undefined, (error: unknown) => {
  // Only the session the request was made in: a late answer to a request from before a logout
  // must not end the sign-in made since. (A failed login carries no token.)
  const token = platformTokenStore.get();
  if (
    isAxiosError(error) &&
    error.response?.status === 401 &&
    error.config?.url !== PLATFORM_LOGIN_PATH &&
    token !== null &&
    error.config?.headers.get('Authorization') === `Bearer ${token}`
  ) {
    platformTokenStore.clear();
    platformSessionExpired.emit();
  }
  throw error;
});
