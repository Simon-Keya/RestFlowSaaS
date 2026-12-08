// apps/mobile/src/lib/socket.ts
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from './constants';
import { getAuthToken } from './tokenStorage';

const sockets: Record<string, Socket> = {};

/**
 * Sync helper for reconnect hooks — uses cached token when available.
 * Prefer getSocketAsync when opening a new connection.
 */
let cachedToken: string | null = null;

export function setSocketTokenCache(token: string | null) {
  cachedToken = token;
  Object.values(sockets).forEach((socket) => {
    socket.auth = { token, shopId: currentShopId() };
  });
}

function currentToken(): string | null {
  return cachedToken;
}

function currentShopId(): string | null {
  try {
    const { useAuthStore } = require('../features/auth/authStore') as {
      useAuthStore: { getState: () => { activeShopId: string | null; user: { shopId?: string; shop_id?: string } | null } };
    };
    const state = useAuthStore.getState();
    return state.activeShopId || state.user?.shopId || state.user?.shop_id || null;
  } catch {
    return null;
  }
}

function currentSocketAuth() {
  return { token: currentToken(), shopId: currentShopId() };
}

/**
 * Get or create a socket for a namespace (e.g. '/pos', '/waste').
 * Call after login via refreshSocketAuth() so auth is attached.
 */
export function getSocket(namespace: string = ''): Socket {
  const key = namespace || 'root';
  const existing = sockets[key];
  const token = currentToken();

  if (existing) {
    const nextAuth = { token, shopId: currentShopId() };
    const previousShop = (existing.auth as { shopId?: string } | undefined)?.shopId;
    existing.auth = nextAuth;
    if (previousShop !== nextAuth.shopId && token) {
      existing.disconnect();
      existing.connect();
    } else if (!existing.connected && token) {
      existing.connect();
    }
    return existing;
  }

  // Don't connect to placeholder hosts
  if (
    !API_BASE_URL ||
    API_BASE_URL.includes('your-api-url') ||
    API_BASE_URL.includes('example.com')
  ) {
    console.warn(
      'Socket skipped: set EXPO_PUBLIC_API_URL to your API host',
      API_BASE_URL,
    );
  }

  const socket = io(`${API_BASE_URL}${namespace}`, {
    auth: currentSocketAuth(),
    transports: ['websocket'],
    reconnection: true,
    reconnectionAttempts: 15,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000,
    timeout: 20000,
    autoConnect: !!token, // only auto-connect when we have a token
  });

  socket.io.on('reconnect_attempt', () => {
    socket.auth = currentSocketAuth();
  });

  socket.on('connect', () => {
    console.log(`✅ Socket connected: ${namespace || '/'}`);
  });

  socket.on('disconnect', (reason) => {
    console.log(`❌ Socket disconnected (${namespace || '/'}):`, reason);
  });

  socket.on('connect_error', (err) => {
    console.warn(`Socket connect error (${namespace || '/'}):`, err.message);
  });

  sockets[key] = socket;
  return socket;
}

export async function getSocketAsync(namespace: string = ''): Promise<Socket> {
  const token = await getAuthToken();
  setSocketTokenCache(token);
  return getSocket(namespace);
}

export function disconnectSocket(namespace?: string) {
  if (namespace !== undefined) {
    const key = namespace || 'root';
    if (sockets[key]) {
      sockets[key].removeAllListeners();
      sockets[key].disconnect();
      delete sockets[key];
    }
    return;
  }
  disconnectAllSockets();
}

export function disconnectAllSockets() {
  Object.keys(sockets).forEach((key) => {
    sockets[key].removeAllListeners();
    sockets[key].disconnect();
    delete sockets[key];
  });
}

/** Call after login / bootstrap so sockets use the latest JWT */
export async function refreshSocketAuth() {
  const token = await getAuthToken();
  cachedToken = token;
  const nextAuth = { token, shopId: currentShopId() };
  Object.values(sockets).forEach((socket) => {
    const previousShop = (socket.auth as { shopId?: string } | undefined)?.shopId;
    socket.auth = nextAuth;
    if (!token && socket.connected) {
      socket.disconnect();
      return;
    }
    if (token && previousShop !== nextAuth.shopId) {
      socket.disconnect();
      socket.connect();
      return;
    }
    if (token && !socket.connected) socket.connect();
  });
}