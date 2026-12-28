import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { markAllNotificationsRead, markNotificationRead, notifications } from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Message,
  Screen,
  Title,
} from '../components/ui';
import { colors } from '../theme';
import { formatDateTime } from '../utils';

export default function NotificationsScreen() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const data = await notifications();
      setItems(Array.isArray(data) ? data : data?.items || []);
    } catch (e) {
      setError(e.isNetworkError ? 'Offline — notifications need internet to load.' : e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const unread = items.filter((n) => !n.is_read && !n.read_at).length;

  async function markRead(item) {
    if (item.is_read || item.read_at) return;
    setItems((prev) =>
      prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
    );
    try {
      await markNotificationRead(item.id);
    } catch (e) {
      load();
    }
  }

  async function markAll() {
    try {
      await markAllNotificationsRead();
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
    >
      <Title>Notifications</Title>
      <Message text={error} tone="warn" />
      {unread > 0 ? (
        <Button label={`Mark all read (${unread} unread)`} variant="secondary" onPress={markAll} />
      ) : null}
      {items.length === 0 ? (
        <Empty text="No notifications yet. Leave decisions and school announcements will appear here." />
      ) : (
        items.map((n) => {
          const isRead = n.is_read || n.read_at;
          return (
            <Pressable key={String(n.id)} onPress={() => markRead(n)}>
              <Card style={!isRead ? styles.unread : undefined}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{n.title || 'Notification'}</Text>
                  {!isRead ? <Badge label="New" tone="ok" /> : null}
                </View>
                {n.body ? <Text style={styles.body}>{n.body}</Text> : null}
                <Text style={styles.meta}>{formatDateTime(n.created_at)}</Text>
              </Card>
            </Pressable>
          );
        })
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  unread: { backgroundColor: colors.surfaceAlt },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.primaryDark, flexShrink: 1 },
  body: { fontSize: 15, color: colors.text, lineHeight: 21 },
  meta: { fontSize: 13, color: colors.muted },
});
