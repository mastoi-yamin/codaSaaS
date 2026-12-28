import NetInfo from '@react-native-community/netinfo';
import { syncAttendance } from './api';
import { listPending, pendingCount, pruneSynced, updateEventStatus } from './db';

let syncing = false;
const listeners = new Set();

export function onSyncChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch (e) {
      /* listener errors must not break sync */
    }
  });
}

export async function isOnline() {
  try {
    const state = await NetInfo.fetch();
    return !!(state.isConnected && state.isInternetReachable !== false);
  } catch (e) {
    return true; // if NetInfo fails, let the request itself decide
  }
}

/**
 * Push every pending event to POST /attendance/sync and record the
 * server's per-event verdict (synced / verification_required / rejected).
 * Safe to call repeatedly; concurrent calls are collapsed.
 */
export async function syncPending() {
  if (syncing) return { attempted: 0, synced: 0, pending: pendingCount() };
  const pending = listPending();
  if (!pending.length) return { attempted: 0, synced: 0, pending: 0 };
  if (!(await isOnline())) return { attempted: 0, synced: 0, pending: pending.length };

  syncing = true;
  try {
    const events = pending.map((e) => ({
      client_event_id: e.client_event_id,
      qr_token: e.qr_token,
      latitude: e.latitude,
      longitude: e.longitude,
      accuracy_m: e.accuracy_m,
      scanned_at: e.scanned_at,
      device_id: e.device_id || undefined,
    }));
    const data = await syncAttendance(events);
    const results = (data && data.results) || [];
    let synced = 0;
    results.forEach((r) => {
      if (!r || !r.client_event_id) return;
      const status = ['synced', 'verification_required', 'rejected'].includes(r.status)
        ? r.status
        : 'pending';
      updateEventStatus(r.client_event_id, status, r.message || null);
      if (status === 'synced') synced += 1;
    });
    pruneSynced();
    return { attempted: pending.length, synced, pending: pendingCount() };
  } catch (e) {
    // Network/auth failure: leave everything pending for the next attempt.
    return { attempted: pending.length, synced: 0, pending: pendingCount(), error: e };
  } finally {
    syncing = false;
    notify();
  }
}

/** Auto-sync whenever connectivity comes back. Returns an unsubscribe fn. */
export function startAutoSync() {
  let wasOffline = false;
  const unsubscribe = NetInfo.addEventListener((state) => {
    const online = !!(state.isConnected && state.isInternetReachable !== false);
    if (online && wasOffline) syncPending();
    wasOffline = !online;
    notify();
  });
  return unsubscribe;
}
