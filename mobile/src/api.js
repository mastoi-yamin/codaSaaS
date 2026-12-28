import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { API_URL } from './config';
import { uuid } from './utils';

// Tokens live in SecureStore (iOS Keychain / Android Keystore-backed),
// never in SQLite or plain storage.
const ACCESS_KEY = 'access_token';
const REFRESH_KEY = 'refresh_token';
const USER_KEY = 'cached_user';
const DEVICE_KEY = 'device_id';

let accessToken = null;
let refreshToken = null;
let refreshInFlight = null;
let onSessionExpired = null;

export function setSessionExpiredHandler(fn) {
  onSessionExpired = fn;
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status; // 0 = network failure (offline / unreachable)
    this.isNetworkError = status === 0;
  }
}

async function storeTokens(data) {
  accessToken = data.access_token || accessToken;
  refreshToken = data.refresh_token || refreshToken;
  if (data.access_token) await SecureStore.setItemAsync(ACCESS_KEY, data.access_token);
  if (data.refresh_token) await SecureStore.setItemAsync(REFRESH_KEY, data.refresh_token);
  if (data.user) await SecureStore.setItemAsync(USER_KEY, JSON.stringify(data.user));
}

export async function clearSession() {
  accessToken = null;
  refreshToken = null;
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_KEY),
    SecureStore.deleteItemAsync(REFRESH_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
  ]).catch(() => {});
}

export async function restoreSession() {
  try {
    accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
    refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
    const rawUser = await SecureStore.getItemAsync(USER_KEY);
    if (!accessToken && !refreshToken) return null;
    return rawUser ? JSON.parse(rawUser) : null;
  } catch (e) {
    return null;
  }
}

export async function getDeviceId() {
  let id = await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null);
  if (!id) {
    id = uuid();
    await SecureStore.setItemAsync(DEVICE_KEY, id).catch(() => {});
  }
  return id;
}

function parseError(data, status) {
  // FastAPI errors: {"detail": "..."} (422 may be a list).
  if (data && typeof data.detail === 'string') return data.detail;
  if (data && Array.isArray(data.detail) && data.detail.length) {
    return data.detail.map((d) => d.msg || JSON.stringify(d)).join('\n');
  }
  if (data && data.message) return data.message;
  return `Request failed (${status}).`;
}

async function rawRequest(path, { method = 'GET', body, formData, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let payload;
  if (formData) {
    payload = formData; // let fetch set multipart boundary itself
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers, body: payload });
  } catch (e) {
    throw new ApiError(
      'Could not reach the server. Check your internet connection.',
      0
    );
  }

  let data = null;
  const text = await res.text().catch(() => '');
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (e) {
      data = null;
    }
  }
  if (!res.ok) throw new ApiError(parseError(data, res.status), res.status);
  return data;
}

async function refreshSession() {
  if (!refreshToken) throw new ApiError('Session expired. Please log in again.', 401);
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const data = await rawRequest('/auth/refresh', {
          method: 'POST',
          body: { refresh_token: refreshToken },
          auth: false,
        });
        await storeTokens(data); // rotation: old refresh token is revoked server-side
        return data;
      } catch (e) {
        await clearSession();
        if (onSessionExpired) onSessionExpired();
        throw e;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

/** Authenticated request with one automatic refresh-and-retry on 401. */
export async function request(path, options = {}) {
  try {
    return await rawRequest(path, options);
  } catch (e) {
    if (e.status === 401 && options.auth !== false && refreshToken) {
      await refreshSession();
      return rawRequest(path, options);
    }
    throw e;
  }
}

// ---- Auth ----
export async function login(organizationCode, email, password) {
  const data = await rawRequest('/auth/login', {
    method: 'POST',
    body: { organization_code: organizationCode.trim(), email: email.trim(), password },
    auth: false,
  });
  await storeTokens(data);
  return data.user;
}

export async function logout() {
  const rt = refreshToken;
  await clearSession();
  if (rt) {
    // Best effort: revoke server-side; local session is already gone.
    rawRequest('/auth/logout', {
      method: 'POST',
      body: { refresh_token: rt },
      auth: false,
    }).catch(() => {});
  }
}

export const me = () => request('/auth/me');
export const changePassword = (current_password, new_password) =>
  request('/auth/change-password', {
    method: 'POST',
    body: { current_password, new_password },
  });

// ---- Attendance ----
export const scanAttendance = (payload) =>
  request('/attendance/scan', { method: 'POST', body: payload });
export const syncAttendance = (events) =>
  request('/attendance/sync', { method: 'POST', body: { events } });
export const todayAttendance = () => request('/attendance/me/today');
export const monthAttendance = (month) =>
  request(`/attendance/me?month=${encodeURIComponent(month)}`);
export const monthSummary = (month) =>
  request(`/attendance/me/summary?month=${encodeURIComponent(month)}`);

// ---- Leave ----
export const myLeave = () => request('/leave/me');
export function applyLeave({ leave_type, start_date, end_date, reason, document }) {
  const form = new FormData();
  form.append('leave_type', leave_type);
  form.append('start_date', start_date);
  form.append('end_date', end_date);
  form.append('reason', reason);
  if (document) {
    form.append('document', {
      uri: document.uri,
      name: document.name || 'document',
      type: document.mimeType || 'application/octet-stream',
    });
  }
  return request('/leave', { method: 'POST', formData: form });
}

// ---- Notifications / devices ----
export const notifications = () => request('/notifications');
export const markNotificationRead = (id) =>
  request(`/notifications/${id}/read`, { method: 'PATCH' });
export const markAllNotificationsRead = () =>
  request('/notifications/read-all', { method: 'POST' });
export const registerDevice = (payload) =>
  request('/devices/register', { method: 'POST', body: payload });

// ---- Admin (basic overview only; admin is primarily web) ----
export const dashboardOverview = () => request('/dashboard/overview');

export const platformName = Platform.OS;
