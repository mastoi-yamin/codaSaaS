import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { dashboardOverview, monthSummary, todayAttendance } from '../api';
import { pendingCount } from '../db';
import { onSyncChange, syncPending } from '../sync';
import {
  Badge,
  Button,
  Card,
  Message,
  Row,
  Screen,
  SectionTitle,
  Subtitle,
  Title,
  statusTone,
} from '../components/ui';
import { colors, spacing } from '../theme';
import { currentMonth, formatHours, formatTime, monthLabel, titleCase } from '../utils';

export default function DashboardScreen({ user, navigate }) {
  const isAdmin = user && user.role === 'super_admin';
  const [today, setToday] = useState(null);
  const [summary, setSummary] = useState(null);
  const [overview, setOverview] = useState(null);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setPending(pendingCount());
    } catch (e) {
      /* queue unreadable — banner just stays hidden */
    }
    try {
      if (isAdmin) {
        setOverview(await dashboardOverview());
      } else {
        const [t, s] = await Promise.all([
          todayAttendance(),
          monthSummary(currentMonth()),
        ]);
        setToday(t);
        setSummary(s);
      }
    } catch (e) {
      setError(
        e.isNetworkError
          ? 'You appear to be offline. Showing what we have; attendance scans will queue and sync later.'
          : e.message
      );
    }
  }, [isAdmin]);

  useEffect(() => {
    load();
    const off = onSyncChange(() => {
      try {
        setPending(pendingCount());
      } catch (e) {}
    });
    return off;
  }, [load]);

  async function refresh() {
    setRefreshing(true);
    await syncPending().catch(() => {});
    await load();
    setRefreshing(false);
  }

  const sessions = (today && today.sessions) || [];

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <View style={styles.header}>
        <Title>Hello, {user ? user.full_name : ''}</Title>
        <Subtitle>
          {user && user.organization_name ? user.organization_name : ''}
          {user && user.branch_name ? ` · ${user.branch_name}` : ''}
        </Subtitle>
      </View>

      {pending > 0 ? (
        <Card style={styles.syncBanner}>
          <Text style={styles.syncText}>
            {pending} attendance {pending === 1 ? 'event is' : 'events are'} waiting to sync.
          </Text>
          <Button label="Sync now" variant="secondary" onPress={refresh} />
          <Button label="View sync queue" variant="secondary" onPress={() => navigate('sync')} />
        </Card>
      ) : null}

      <Message text={error} tone="warn" />

      {isAdmin ? (
        <>
          <Message
            text="You are signed in as a school admin. The mobile app shows a basic overview — full management (branches, teachers, QR codes, reports) is on the web portal."
          />
          <SectionTitle>Today at your school</SectionTitle>
          <View style={styles.grid}>
            <Stat label="Teachers" value={overview?.total_teachers} />
            <Stat label="Present" value={overview?.present_today} />
            <Stat label="Absent" value={overview?.absent_today} />
            <Stat label="Late" value={overview?.late_today} />
            <Stat label="On leave" value={overview?.on_leave_today} />
            <Stat label="Missing check-outs" value={overview?.missing_checkouts} />
          </View>
          {overview && overview.attendance_percentage !== undefined ? (
            <Card>
              <Row label="Attendance today" value={`${overview.attendance_percentage}%`} />
            </Card>
          ) : null}
          {overview && Array.isArray(overview.branches) && overview.branches.length ? (
            <>
              <SectionTitle>Branches</SectionTitle>
              {overview.branches.map((b) => (
                <Card key={String(b.branch_id)}>
                  <Text style={styles.cardTitle}>{b.branch_name}</Text>
                  <Row label="Teachers" value={b.total} />
                  <Row label="Present" value={b.present} />
                  <Row label="Late" value={b.late} />
                  <Row label="Absent" value={b.absent} />
                  <Row label="On leave" value={b.on_leave} />
                </Card>
              ))}
            </>
          ) : null}
        </>
      ) : (
        <>
          <SectionTitle>Today</SectionTitle>
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>
                {today && today.status ? titleCase(today.status) : 'Not marked yet'}
              </Text>
              {today && today.status ? (
                <Badge label={titleCase(today.status)} tone={statusTone(today.status)} />
              ) : null}
            </View>
            <Row label="Check-in" value={formatTime(today && today.check_in)} />
            <Row label="Check-out" value={formatTime(today && today.check_out)} />
            <Row label="Working hours" value={formatHours(today && today.working_hours)} />
            {sessions.length > 1 ? (
              <Text style={styles.note}>{sessions.length} sessions today.</Text>
            ) : null}
          </Card>
          <Button label="Scan attendance QR" onPress={() => navigate('scan')} />

          <SectionTitle>{monthLabel(currentMonth())}</SectionTitle>
          <View style={styles.grid}>
            <Stat label="Present days" value={summary?.present_days} />
            <Stat label="Absent days" value={summary?.absent_days} />
            <Stat label="Late days" value={summary?.late_days} />
            <Stat label="Attendance" value={summary ? `${summary.attendance_percentage ?? '—'}%` : '—'} />
            <Stat label="Working hours" value={summary ? formatHours(summary.total_working_hours) : '—'} />
            <Stat label="Missing check-outs" value={summary?.missing_checkouts} />
          </View>
        </>
      )}
    </Screen>
  );
}

function Stat({ label, value }) {
  return (
    <Card style={styles.stat}>
      <Text style={styles.statValue}>{value === undefined || value === null ? '—' : value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { gap: 4, marginTop: spacing.sm },
  syncBanner: { backgroundColor: colors.warnBg, borderColor: colors.border },
  syncText: { fontSize: 15, fontWeight: '600', color: colors.primaryDark, lineHeight: 21 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: colors.primaryDark },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  note: { fontSize: 14, color: colors.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stat: { flexGrow: 1, flexBasis: '30%', minWidth: 100, alignItems: 'flex-start' },
  statValue: { fontSize: 24, fontWeight: '800', color: colors.primaryDark },
  statLabel: { fontSize: 13, color: colors.muted },
});
