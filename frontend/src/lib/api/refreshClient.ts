// Plain axios instance with NO interceptors (blueprint §7): used for /auth/refresh and the other
// anonymous auth calls, so a failing refresh can never trigger another refresh.
import axios from 'axios';
import { env } from '../env';

export const refreshClient = axios.create({
  baseURL: `${env.apiBaseUrl}/api/v1`,
  withCredentials: true, // send / receive the HttpOnly refresh cookie
  timeout: 10_000,
});
