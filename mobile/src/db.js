import * as SQLite from 'expo-sqlite';

/**
 * Offline queue (expo-sqlite).
 *
 * NOTE on encryption: Expo's SQLite database is NOT encrypted by default.
 * This table only holds attendance scan events (QR token + GPS + time) —
 * no passwords and no auth tokens (those are in SecureStore). See README.
 */
let db = null;

export function getDb() {
  if (!db) {
    db = SQLite.openDatabaseSync('attendance.db');
    db.execSync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS pending_events (
        client_event_id TEXT PRIMARY KEY,
        qr_token TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        accuracy_m REAL,
        scanned_at TEXT NOT NULL,
        device_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }
  return db;
}

// status values: pending | synced | verification_required | rejected
export const STATUS_LABELS = {
  pending: 'Pending Sync',
  synced: 'Synced',
  verification_required: 'Verification Required',
  rejected: 'Rejected',
};

export function insertEvent(event) {
  const now = new Date().toISOString();
  getDb().runSync(
    `INSERT OR REPLACE INTO pending_events
       (client_event_id, qr_token, latitude, longitude, accuracy_m,
        scanned_at, device_id, status, message, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [
      event.client_event_id,
      event.qr_token,
      event.latitude,
      event.longitude,
      event.accuracy_m,
      event.scanned_at,
      event.device_id || null,
      event.message || null,
      now,
      now,
    ]
  );
}

export function updateEventStatus(clientEventId, status, message) {
  getDb().runSync(
    `UPDATE pending_events SET status = ?, message = ?, updated_at = ?
     WHERE client_event_id = ?`,
    [status, message || null, new Date().toISOString(), clientEventId]
  );
}

export function listEvents(limit = 100) {
  return getDb().getAllSync(
    `SELECT * FROM pending_events ORDER BY scanned_at DESC LIMIT ?`,
    [limit]
  );
}

export function listPending() {
  return getDb().getAllSync(
    `SELECT * FROM pending_events WHERE status = 'pending' ORDER BY scanned_at ASC`
  );
}

export function pendingCount() {
  const row = getDb().getFirstSync(
    `SELECT COUNT(*) AS c FROM pending_events WHERE status = 'pending'`
  );
  return row ? row.c : 0;
}

/** Remove old synced rows so the queue screen stays readable. */
export function pruneSynced(keepDays = 30) {
  const cutoff = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000).toISOString();
  getDb().runSync(
    `DELETE FROM pending_events WHERE status = 'synced' AND updated_at < ?`,
    [cutoff]
  );
}
