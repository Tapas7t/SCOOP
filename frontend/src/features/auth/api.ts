// Tenant-user auth endpoints (backend/src/modules/auth/auth.routes.ts).
import { client } from '../../lib/api/client';
import { refreshClient } from '../../lib/api/refreshClient';
import type { ApiSuccess, TokenResponse } from '../../lib/api/types';
import type { CurrentUser, Industry } from './types';

/** `identifier` is an email or a phone number (AUTH-11). */
export async function login(identifier: string, password: string): Promise<TokenResponse> {
  const res = await refreshClient.post<ApiSuccess<TokenResponse>>('/auth/login', {
    identifier,
    password,
  });
  return res.data.data;
}

export interface SignupOptions {
  open: boolean;
  needsApproval: boolean;
  industries: { value: Industry; label: string; dealValueLabel: string }[];
}

export async function fetchSignupOptions(): Promise<SignupOptions> {
  const res = await refreshClient.get<ApiSuccess<SignupOptions>>('/auth/signup-options');
  return res.data.data;
}

export interface SignupInput {
  businessName: string;
  industry: Industry;
  name: string;
  email: string;
  phone: string;
  password: string;
  /** Honeypot: people never see or fill it. */
  website: string;
}

export async function signup(input: SignupInput): Promise<string> {
  const res = await refreshClient.post<ApiSuccess<{ message: string }>>('/auth/signup', input);
  return res.data.data.message;
}

export async function verifyEmail(token: string): Promise<{ status: 'pending' | 'active' }> {
  const res = await refreshClient.post<ApiSuccess<{ status: 'pending' | 'active' }>>(
    '/auth/verify-email',
    { token },
  );
  return res.data.data;
}

export async function resendVerification(email: string): Promise<string> {
  const res = await refreshClient.post<ApiSuccess<{ message: string }>>(
    '/auth/resend-verification',
    { email },
  );
  return res.data.data.message;
}

/** Signed in: uses the access token, so it goes through `client`. */
export async function changePassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  await client.post('/auth/change-password', input);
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
