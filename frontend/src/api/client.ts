import axios from 'axios';

const DEFAULT_DEV_API = 'http://localhost:5000/api';
export const API_BASE_URL =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? DEFAULT_DEV_API : '/api');

export const SOCKET_BASE_URL =
  import.meta.env.VITE_SOCKET_URL ||
  (import.meta.env.DEV ? 'http://localhost:5000' : window.location.origin);

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json'
  }
});

let accessTokenMemory: string | null = sessionStorage.getItem('ms_access_token');
let refreshTokenMemory: string | null = sessionStorage.getItem('ms_refresh_token');

export function setTokens(accessToken: string | null, refreshToken?: string | null) {
  accessTokenMemory = accessToken;
  if (accessToken) {
    sessionStorage.setItem('ms_access_token', accessToken);
  } else {
    sessionStorage.removeItem('ms_access_token');
  }
  if (refreshToken !== undefined) {
    refreshTokenMemory = refreshToken;
    if (refreshToken) {
      sessionStorage.setItem('ms_refresh_token', refreshToken);
    } else {
      sessionStorage.removeItem('ms_refresh_token');
    }
  }
}

export function getAccessToken(): string | null {
  return accessTokenMemory;
}

export function getRefreshToken(): string | null {
  return refreshTokenMemory;
}

api.interceptors.request.use((config) => {
  if (accessTokenMemory) {
    config.headers.Authorization = `Bearer ${accessTokenMemory}`;
  }
  return config;
});

let refreshingPromise: Promise<string | null> | null = null;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    if (
      error.response?.status === 401 &&
      !original?._retry &&
      refreshTokenMemory &&
      !original?.url?.includes('/auth/login') &&
      !original?.url?.includes('/auth/refresh')
    ) {
      original._retry = true;
      if (!refreshingPromise) {
        refreshingPromise = axios
          .post(`${API_BASE_URL}/auth/refresh`, { refreshToken: refreshTokenMemory })
          .then((res) => {
            setTokens(res.data.accessToken, res.data.refreshToken);
            return res.data.accessToken as string;
          })
          .catch(() => {
            setTokens(null, null);
            return null;
          })
          .finally(() => {
            refreshingPromise = null;
          });
      }
      const nextToken = await refreshingPromise;
      if (nextToken) {
        original.headers.Authorization = `Bearer ${nextToken}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  }
);

export function getErrorMessage(err: unknown, fallback = 'Operation failed'): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: string; details?: Array<{ message: string }> } | undefined;
    if (data?.details?.length) {
      return `${data.error}: ${data.details.map((d) => d.message).join(', ')}`;
    }
    if (data?.error) return data.error;
  }
  if (err instanceof Error) return err.message;
  return fallback;
}
