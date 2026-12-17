// Tenant-user auth endpoints (backend/src/modules/auth/auth.routes.ts).
import { client } from '../../lib/api/client';
import { refreshClient } from '../../lib/api/refreshClient';
import type { ApiSuccess, TokenResponse } from '../../lib/api/types';
import type { CurrentUser } from './types';

export async function login(email: string, password: string): Promise<TokenResponse> {
  const res = await refreshClient.post<ApiSuccess<TokenResponse>>('/auth/login', {
    email,
    password,
  });
  return res.data.data;
}

export async function fetchCurrentUser(): Promise<CurrentUser> {
  const res = await client.get<ApiSuccess<CurrentUser>>('/users/me');
  return res.data.data;
}

export async function logout(): Promise<void> {
  await refreshClient.post('/auth/logout');
}

export interface InvitePreview {
  name: string;
  email: string;
  role: 'admin' | 'agent';
  businessName: string;
}

/** Who the invite is for, so the form can greet them and pre-fill the name. */
export async function previewInvite(token: string): Promise<InvitePreview> {
  const res = await refreshClient.post<ApiSuccess<InvitePreview>>('/auth/invite-preview', {
    token,
  });
  return res.data.data;
}

export async function acceptInvite(input: {
  token: string;
  name: string;
  password: string;
}): Promise<void> {
  await refreshClient.post('/auth/accept-invite', input);
}

export async function forgotPassword(email: string): Promise<string> {
  const res = await refreshClient.post<ApiSuccess<{ message: string }>>('/auth/forgot-password', {
    email,
  });
  return res.data.data.message;
}

export async function resetPassword(input: { token: string; password: string }): Promise<void> {
  await refreshClient.post('/auth/reset-password', input);
}
