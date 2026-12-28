import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { logout, me, restoreSession, setSessionExpiredHandler } from './src/api';
import { pendingCount } from './src/db';
import { registerForPush } from './src/push';
import { onSyncChange, startAutoSync, syncPending } from './src/sync';
import { Loading } from './src/components/ui';
import { colors } from './src/theme';
import LoginScreen from './src/screens/LoginScreen';
import DashboardScreen from './src/screens/DashboardScreen';
import ScanScreen from './src/screens/ScanScreen';
import SyncScreen from './src/screens/SyncScreen';
import HistoryScreen from './src/screens/HistoryScreen';
import LeaveScreen from './src/screens/LeaveScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import MoreScreen from './src/screens/MoreScreen';

// Simple state-based tab navigation (no react-navigation dependency).
const TEACHER_TABS = [
  { key: 'home', label: 'Home' },
  { key: 'scan', label: 'Scan' },
  { key: 'history', label: 'History' },
  { key: 'leave', label: 'Leave' },
  { key: 'more', label: 'More' },
];
const ADMIN_TABS = [
  { key: 'home', label: 'Overview' },
  { key: 'notifications', label: 'Alerts' },
  { key: 'profile', label: 'Profile' },
];
// Screens reachable from "More" keep the More tab highlighted.
const TAB_FOR_SCREEN = { sync: 'more', notifications: 'more', profile: 'more' };

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [screen, setScreen] = useState('home');
  const [pending, setPending] = useState(0);

  const handleLogout = useCallback(async () => {
    await logout().catch(() => {});
    setUser(null);
    setScreen('home');
  }, []);

  // Restore persistent session, then verify it against the API.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setUser(null);
      setScreen('home');
    });
    (async () => {
      const cached = await restoreSession();
      if (cached) {
        setUser(cached); // show app immediately, even offline
        try {
          const fresh = await me();
          if (fresh) setUser(fresh);
        } catch (e) {
          if (e.status === 401) {
            setUser(null); // refresh failed too; session is really gone
          }
          // Network error: keep cached user; offline scan still works.
        }
      }
      setBooting(false);
    })();
  }, []);

  // Auto-sync on reconnect + pending badge.
  useEffect(() => {
    if (!user) return undefined;
    const updatePending = () => {
      try {
        setPending(pendingCount());
      } catch (e) {}
    };
    updatePending();
    const off = onSyncChange(updatePending);
    const stopAutoSync = startAutoSync();
    syncPending().catch(() => {});
    registerForPush().catch(() => {}); // never blocks or crashes the app
    return () => {
      off();
      stopAutoSync();
    };
  }, [user && user.id]);

  if (booting) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.root}>
          <StatusBar style="dark" />
          <Loading label="Loading…" />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  if (!user) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.root}>
          <StatusBar style="dark" />
          <LoginScreen
            onLoggedIn={(u) => {
              setUser(u);
              setScreen('home');
            }}
          />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  const isAdmin = user.role === 'super_admin';
  const tabs = isAdmin ? ADMIN_TABS : TEACHER_TABS;
  const activeTab = TAB_FOR_SCREEN[screen] && !isAdmin ? TAB_FOR_SCREEN[screen] : screen;
  const navigate = (key) => setScreen(key);

  function renderScreen() {
    switch (screen) {
      case 'scan':
        return <ScanScreen navigate={navigate} />;
      case 'sync':
        return <SyncScreen />;
      case 'history':
        return <HistoryScreen />;
      case 'leave':
        return <LeaveScreen />;
      case 'notifications':
        return <NotificationsScreen />;
      case 'profile':
        return <ProfileScreen user={user} onLogout={handleLogout} />;
      case 'more':
        return <MoreScreen user={user} navigate={navigate} onLogout={handleLogout} />;
      case 'home':
      default:
        return <DashboardScreen user={user} navigate={navigate} />;
    }
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <StatusBar style="dark" />
        <View style={styles.body}>{renderScreen()}</View>
        <View style={styles.tabBar}>
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => setScreen(tab.key)}
                style={[styles.tab, active && styles.tabActive]}
              >
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                  {tab.label}
                  {tab.key === 'more' && pending > 0 ? ` (${pending})` : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  body: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingBottom: 8,
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  tab: {
    flex: 1,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  tabActive: { backgroundColor: colors.surfaceAlt },
  tabLabel: { fontSize: 14, fontWeight: '600', color: colors.muted },
  tabLabelActive: { color: colors.primaryDark, fontWeight: '800' },
});
