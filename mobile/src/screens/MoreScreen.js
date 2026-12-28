import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { pendingCount } from '../db';
import { onSyncChange } from '../sync';
import { Badge, Button, Card, Screen, Subtitle, Title } from '../components/ui';
import { colors } from '../theme';
import { titleCase } from '../utils';

export default function MoreScreen({ user, navigate, onLogout }) {
  const [pending, setPending] = useState(0);

  useEffect(() => {
    const update = () => {
      try {
        setPending(pendingCount());
      } catch (e) {}
    };
    update();
    return onSyncChange(update);
  }, []);

  const items = [
    { key: 'sync', label: 'Sync queue', hint: 'Offline scans waiting to send', badge: pending },
    { key: 'notifications', label: 'Notifications', hint: 'Leave decisions and announcements' },
    { key: 'profile', label: 'Profile', hint: 'Your details and password' },
  ];

  return (
    <Screen>
      <Title>More</Title>
      <Subtitle>
        {user ? `${user.full_name} · ${titleCase(user.role)}` : ''}
        {user && user.organization_name ? `\n${user.organization_name}` : ''}
      </Subtitle>
      {items.map((item) => (
        <Pressable key={item.key} onPress={() => navigate(item.key)}>
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.label}>{item.label}</Text>
              {item.badge ? <Badge label={`${item.badge} pending`} tone="warn" /> : null}
            </View>
            <Text style={styles.hint}>{item.hint}</Text>
          </Card>
        </Pressable>
      ))}
      <Button label="Log out" variant="secondary" onPress={onLogout} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { fontSize: 17, fontWeight: '700', color: colors.primaryDark },
  hint: { fontSize: 14, color: colors.muted },
});
