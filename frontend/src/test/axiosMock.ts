// Fake axios adapter: answers each request from a handler, rejecting non-2xx like real axios.
import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';

export interface FakeReply {
  status: number;
  data: unknown;
  headers?: Record<string, string>;
}

export function fakeAdapter(
  handler: (config: InternalAxiosRequestConfig) => FakeReply | Promise<FakeReply>,
) {
  return async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
    const reply = await handler(config);
    const response: AxiosResponse = {
      data: reply.data,
      status: reply.status,
      statusText: String(reply.status),
      headers: reply.headers ?? {},
      config,
    };
    if (reply.status >= 200 && reply.status < 300) return response;
    throw new AxiosError(
      `Request failed with status code ${String(reply.status)}`,
      AxiosError.ERR_BAD_REQUEST,
      config,
      null,
      response,
    );
  };
}

export function apiError(
  status: number,
  code: string,
  message = code,
  fields?: Record<string, string[]>,
) {
  const config: InternalAxiosRequestConfig = { headers: new AxiosHeaders() };
  return new AxiosError(message, AxiosError.ERR_BAD_REQUEST, config, null, {
    data: { success: false, error: { code, message, ...(fields ? { fields } : {}) } },
    status,
    statusText: String(status),
    headers: {},
    config,
  });
}
