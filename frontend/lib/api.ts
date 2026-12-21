import axios from 'axios';
import Cookies from 'js-cookie';
import { socketManager } from './socket';
import { isProtectedPath } from './auth-routes';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export const getTokenCookieOptions = (days?: number) => {
  const remembered = Cookies.get('auth_remember');
  const resolvedDays =
    typeof days === 'number' ? days : remembered === '0' ? 1 : remembered === '1' ? 30 : 7;
  return {
    expires: resolvedDays,
    sameSite: 'lax' as const,
    secure: typeof window !== 'undefined' && window.location.protocol === 'https:',
  };
};

export const clearClientSession = () => {
  Cookies.remove('token');
  Cookies.remove('auth_session');
  Cookies.remove('auth_remember');
  delete api.defaults.headers.common['Authorization'];
  try {
    localStorage.removeItem('auth_session');
  } catch {}
};

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor to add the auth token to headers
api.interceptors.request.use(
  (config) => {
    const token = Cookies.get('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value?: unknown) => void;
  reject: (reason?: any) => void;
}> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

// Response interceptor to handle 401 errors and refresh token
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    
    const isAuthEndpoint =
      originalRequest.url?.includes('/auth/login') ||
      originalRequest.url?.includes('/auth/verify-otp') ||
      originalRequest.url?.includes('/auth/refresh') ||
      originalRequest.url?.includes('/auth/logout') ||
      originalRequest.url?.includes('/auth/register') ||
      originalRequest.url?.includes('/auth/forgot-password') ||
      originalRequest.url?.includes('/auth/reset-password') ||
      originalRequest.url?.includes('/auth/google/exchange');

    if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
      if (isRefreshing) {
        return new Promise(function(resolve, reject) {
          failedQueue.push({ resolve, reject });
        }).then(token => {
          originalRequest.headers.Authorization = 'Bearer ' + token;
          return api(originalRequest);
        }).catch(err => {
          return Promise.reject(err);
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        // Use standard axios with HttpOnly refresh cookie to avoid interceptor loop
        const res = await axios.post(`${API_URL}/auth/refresh`, {}, { withCredentials: true });
        
        const { token } = res.data;

        Cookies.set('token', token, getTokenCookieOptions());

        api.defaults.headers.common['Authorization'] = 'Bearer ' + token;
        originalRequest.headers.Authorization = 'Bearer ' + token;

        if (typeof window !== 'undefined') {
          socketManager.reconnectAll();
        }

        processQueue(null, token);
        return api(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        clearClientSession();
        if (typeof window !== 'undefined' && isProtectedPath(window.location.pathname)) {
          const redirectTarget = `${window.location.pathname}${window.location.search}`;
          window.location.href = `/login?redirect=${encodeURIComponent(redirectTarget)}`;
        }
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export const getApiErrorMessage = (err: unknown, fallback: string): string => {
  const msg = (err as any)?.response?.data?.message;
  if (Array.isArray(msg)) {
    const first = msg.find((item) => typeof item === 'string' && item.trim().length > 0);
    return first || fallback;
  }
  if (typeof msg === 'string' && msg.trim().length > 0) {
    return msg;
  }
  return fallback;
};
