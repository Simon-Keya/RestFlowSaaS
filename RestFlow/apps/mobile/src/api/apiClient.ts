// apps/mobile/src/api/apiClient.ts
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { API_BASE_URL } from '../lib/constants';
import { getAuthToken, setAuthToken } from '../lib/tokenStorage';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    // Background jobs may pin a credential captured for their queue scope.
    // Preserve it, but still attach the queue's explicit shop scope below.
    try {
      // 1) Fast path: token already in Zustand (set right after login)
      let token: string | null = null;
      try {
        const { useAuthStore } = require('../features/auth/authStore') as {
          useAuthStore: { getState: () => { token: string | null } };
        };
        token = useAuthStore.getState().token;
      } catch {
        // store not ready
      }

      // 2) Fallback: SecureStore (app restart / cold start)
      if (!token) {
        token = await getAuthToken();
      }

      if (token && !config.headers.Authorization) {
        config.headers.Authorization = `Bearer ${token}`;
      } else if (!config.headers.Authorization && __DEV__) {
        console.warn(
          '[apiClient] No auth token for',
          config.method?.toUpperCase(),
          config.url,
        );
      }
      if (!config.headers['X-Shop-ID']) {
        try {
          const { useAuthStore } = require('../features/auth/authStore') as {
            useAuthStore: { getState: () => { activeShopId: string | null; user: { shopId?: string; shop_id?: string } | null } };
          };
          const state = useAuthStore.getState();
          const shopId = state.activeShopId || state.user?.shopId || state.user?.shop_id;
          if (shopId) config.headers['X-Shop-ID'] = shopId;
        } catch {
          // If app state is not hydrated, backend token scope remains the fallback.
        }
      }
    } catch (err) {
      console.warn('Failed to attach auth context', err);
    }
    return config;
  },
  (error) => Promise.reject(error),
);

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ message?: string | string[] }>) => {
    const status = error.response?.status;
    const raw =
      error.response?.data?.message || error.message || 'Network error';
    const message = Array.isArray(raw) ? raw.join(', ') : raw;

    console.error('API Error:', message, {
      url: error.config?.url,
      status,
      hadAuthHeader: !!error.config?.headers?.Authorization,
    });

    // Only invalidate the session that actually made this request. A delayed
    // 401 from a previously queued request must not log out a newer account.
    const requestAuthorization = error.config?.headers?.Authorization;
    if (status === 401 && requestAuthorization) {
      let requestBelongsToCurrentSession = false;
      try {
        const { useAuthStore } = require('../features/auth/authStore') as {
          useAuthStore: { getState: () => { token: string | null } };
        };
        const currentToken = useAuthStore.getState().token;
        requestBelongsToCurrentSession =
          !!currentToken && requestAuthorization === `Bearer ${currentToken}`;
      } catch {
        // If the current session cannot be established, do not invalidate it.
      }

      if (requestBelongsToCurrentSession) {
        await setAuthToken(null);

        try {
          const { disconnectAllSockets } = require('../lib/socket') as {
            disconnectAllSockets: () => void;
          };
          disconnectAllSockets();
        } catch {
          // ignore
        }

        try {
          const { useAuthStore } = require('../features/auth/authStore') as {
            useAuthStore: {
              setState: (partial: Record<string, unknown>) => void;
            };
          };
          useAuthStore.setState({
            user: null,
            token: null,
            isAuthenticated: false,
            activeShopId: null,
            error: 'Session expired. Please log in again.',
          });
        } catch {
          // ignore
        }
      }
    }

    return Promise.reject(error);
  },
);

export default apiClient;