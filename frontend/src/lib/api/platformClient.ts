// Axios client for the platform owner. Separate token store, no refresh: any 401 (other than a
// failed login) ends the platform session and sends the owner back to /platform/login.
import axios, { isAxiosError } from 'axios';
import { env } from '../env';
import { platformSessionExpired } from '../auth/events';
import { platformTokenStore } from '../auth/tokenStore';
import { installWarmupGate } from './warmup';

export const PLATFORM_LOGIN_PATH = '/platform/auth/login';

export const platformClient = axios.create({
  baseURL: `${env.apiBaseUrl}/api/v1`,
  timeout: 10_000,
});
installWarmupGate(platformClient);

platformClient.interceptors.request.use((config) => {
  const token = platformTokenStore.get();
  if (token !== null) config.headers.set('Authorization', `Bearer ${token}`);
  return config;
});

platformClient.interceptors.response.use(undefined, (error: unknown) => {
  if (
    isAxiosError(error) &&
    error.response?.status === 401 &&
    error.config?.url !== PLATFORM_LOGIN_PATH
  ) {
    platformTokenStore.clear();
    platformSessionExpired.emit();
  }
  throw error;
});
