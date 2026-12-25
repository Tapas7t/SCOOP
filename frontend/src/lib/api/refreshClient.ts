// Plain axios instance with NO refresh interceptor (blueprint §7): used for /auth/refresh and the
// other anonymous auth calls, so a failing refresh can never trigger another refresh. It does have
// the cold-start gate (C7): a refresh is never sent to an API that is still waking up.
import axios from 'axios';
import { env } from '../env';
import { installWarmupGate } from './warmup';

export const refreshClient = axios.create({
  baseURL: `${env.apiBaseUrl}/api/v1`,
  withCredentials: true, // send / receive the HttpOnly refresh cookie
  timeout: 10_000,
});
installWarmupGate(refreshClient);
