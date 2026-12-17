// Response shapes from the API (blueprint §4).
export interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface Paginated<T> {
  success: true;
  data: T[];
  pagination: { total: number; page: number; limit: number; totalPages: number };
}

export type FieldErrors = Record<string, string[]>;

export interface ApiErrorBody {
  success: false;
  error: {
    code: string;
    message: string;
    fields?: FieldErrors;
    details?: Record<string, unknown>;
  };
}

export interface TokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}
