import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { STATUS_LABELS, listEvents, pendingCount } from '../db';
import { onSyncChange, syncPending } from '../sync';
import {
  Badge,
  Button,
  Card,
  Empty,
  Message,
  Screen,
  Subtitle,
  Title,
  statusTone,
} from '../components/ui';
import { colors } from '../theme';
import { formatDateTime } from '../utils';

export default function SyncScreen() {
  const [events, setEvents] = useState([]);
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => {
    try {
      setEvents(listEvents());
      setPending(pendingCount());
    } catch (e) {
      setNote('Could not read the offline queue on this phone.');
    }
  }, []);

  useEffect(() => {
    load();
    return onSyncChange(load);
  }, [load]);

  async function retry() {
    setBusy(true);
    setNote('');
    const res = await syncPending();
    load();
    if (res.error) {
      setNote('Sync failed — still offline or server unreachable. Events remain Pending Sync.');
    } else if (res.attempted === 0) {
      setNote(pending > 0 ? 'No internet connection yet. Sync will run automatically when you reconnect.' : 'Nothing waiting to sync.');
    } else {
      setNote(`Sync finished: ${res.synced} synced, ${res.pending} still pending.`);
    }
    setBusy(false);
  }

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await retry();
        setRefreshing(false);
      }}
    >
      <Title>Sync queue</Title>
      <Subtitle>
        Attendance scanned without internet is stored on this phone and sent automatically when
        connection returns. {pending} pending.
      </Subtitle>
      <Button label="Retry sync now" onPress={retry} loading={busy} />
      <Message text={note} tone="warn" />

      {events.length === 0 ? (
        <Empty text="No scans recorded on this phone yet. Scans you make will appear here with their sync status." />
      ) : (
        events.map((e) => (
          <Card key={e.client_event_id}>
            <View style={styles.rowBetween}>
              <Text style={styles.when}>{formatDateTime(e.scanned_at)}</Text>
              <Badge label={STATUS_LABELS[e.status] || e.status} tone={statusTone(e.status)} />
            </View>
            {e.message ? <Text style={styles.message}>{e.message}</Text> : null}
            <Text style={styles.meta}>
              GPS {e.latitude != null ? Number(e.latitude).toFixed(5) : '—'},{' '}
              {e.longitude != null ? Number(e.longitude).toFixed(5) : '—'}
              {e.accuracy_m != null ? ` · accuracy ±${Math.round(e.accuracy_m)}m` : ''}
            </Text>
            {e.status === 'verification_required' ? (
              <Text style={styles.message}>
                Your school admin needs to verify this scan. No action needed from you.
              </Text>
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  when: { fontSize: 16, fontWeight: '700', color: colors.primaryDark, flexShrink: 1 },
  message: { fontSize: 14, color: colors.text, lineHeight: 20 },
  meta: { fontSize: 13, color: colors.muted },
});
