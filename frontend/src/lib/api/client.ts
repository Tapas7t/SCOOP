// Axios client for tenant-user API calls (blueprint §7).
import axios from 'axios';
import { env } from '../env';
import { tenantSessionExpired } from '../auth/events';
import { refreshAccessToken } from '../auth/session';
import { tenantTokenStore } from '../auth/tokenStore';
import { installRefreshInterceptor } from './refreshInterceptor';
import { installWarmupGate } from './warmup';

export const client = axios.create({
  baseURL: `${env.apiBaseUrl}/api/v1`,
  withCredentials: true,
  timeout: 10_000,
});

installWarmupGate(client);
installRefreshInterceptor(client, {
  tokenStore: tenantTokenStore,
  refresh: refreshAccessToken,
  onRefreshFailed: () => {
    tenantSessionExpired.emit();
  },
});
