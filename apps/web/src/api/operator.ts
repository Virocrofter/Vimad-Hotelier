import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { apiClient } from './client';
import { useOperatorAuthStore, type OperatorUser } from '../stores/operatorAuthStore';

const baseURL = apiClient.defaults.baseURL || '/v1';
const publicClient = axios.create({ baseURL, timeout: 30_000 });
const operatorClient: AxiosInstance = axios.create({ baseURL, timeout: 30_000 });

type RetriableConfig = InternalAxiosRequestConfig & { _operatorRetry?: boolean };
let refreshPromise: Promise<string | null> | null = null;

async function refreshOperatorToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const refreshToken = useOperatorAuthStore.getState().refreshToken;
    if (!refreshToken) return null;
    try {
      const response = await publicClient.post('/auth/refresh', { refreshToken });
      const payload = (response.data?.data ?? response.data) as {
        token?: string;
        refreshToken?: string;
      };
      if (!payload.token) return null;
      useOperatorAuthStore
        .getState()
        .setTokens(payload.token, payload.refreshToken ?? refreshToken);
      return payload.token;
    } catch {
      useOperatorAuthStore.getState().clearSession();
      return null;
    }
  })();
  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

operatorClient.interceptors.request.use((config) => {
  const token = useOperatorAuthStore.getState().token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

operatorClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error) || !error.config) return Promise.reject(error);
    const original = error.config as RetriableConfig;
    if (error.response?.status !== 401 || original._operatorRetry) {
      return Promise.reject(error);
    }
    original._operatorRetry = true;
    const token = await refreshOperatorToken();
    if (!token) return Promise.reject(error);
    original.headers.Authorization = `Bearer ${token}`;
    return operatorClient(original);
  }
);

export interface OperatorLoginResponse {
  token?: string;
  refreshToken?: string;
  user?: OperatorUser;
  twoFactorRequired?: boolean;
  message?: string;
}

export async function loginOperator(input: {
  tenantSlug: string;
  email: string;
  password: string;
}): Promise<OperatorLoginResponse> {
  const response = await publicClient.post('/auth/login', input);
  return (response.data?.data ?? response.data) as OperatorLoginResponse;
}

export interface OperatorOverview {
  account?: {
    name?: string;
    currency?: string;
  };
  stats?: Record<string, unknown>;
}

export async function getOperatorOverview(): Promise<OperatorOverview> {
  const response = await operatorClient.get('/agents/portal/overview');
  return (response.data?.data ?? response.data) as OperatorOverview;
}
