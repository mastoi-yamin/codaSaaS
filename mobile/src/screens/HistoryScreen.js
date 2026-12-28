import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { monthAttendance } from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Loading,
  Message,
  Row,
  Screen,
  SectionTitle,
  Title,
  statusTone,
} from '../components/ui';
import { colors, radius, spacing } from '../theme';
import {
  currentMonth,
  formatHours,
  formatTime,
  monthLabel,
  shiftMonth,
  titleCase,
  toISODate,
  todayISO,
} from '../utils';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function HistoryScreen() {
  const [month, setMonth] = useState(currentMonth());
  const [records, setRecords] = useState([]);
  const [selected, setSelected] = useState(todayISO());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const data = await monthAttendance(month);
      setRecords(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e.isNetworkError ? 'Offline — history needs internet to load.' : e.message);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const byDate = useMemo(() => {
    const map = {};
    records.forEach((r) => {
      if (!map[r.date]) map[r.date] = [];
      map[r.date].push(r);
    });
    return map;
  }, [records]);

  const cells = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    const first = new Date(y, m - 1, 1);
    const daysInMonth = new Date(y, m, 0).getDate();
    // Monday-first offset
    const offset = (first.getDay() + 6) % 7;
    const out = [];
    for (let i = 0; i < offset; i += 1) out.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) out.push(toISODate(new Date(y, m - 1, d)));
    return out;
  }, [month]);

  const selectedRecords = byDate[selected] || [];

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
    >
      <Title>Attendance history</Title>
      <View style={styles.monthBar}>
        <Button label="‹ Prev" variant="secondary" style={styles.monthBtn} onPress={() => setMonth(shiftMonth(month, -1))} />
        <Text style={styles.monthLabel}>{monthLabel(month)}</Text>
        <Button
          label="Next ›"
          variant="secondary"
          style={styles.monthBtn}
          disabled={month >= currentMonth()}
          onPress={() => setMonth(shiftMonth(month, 1))}
        />
      </View>

      <Message text={error} tone="warn" />
      {loading ? <Loading label="Loading history…" /> : null}

      <Card>
        <View style={styles.weekRow}>
          {WEEKDAYS.map((d) => (
            <Text key={d} style={styles.weekday}>
              {d}
            </Text>
          ))}
        </View>
        <View style={styles.grid}>
          {cells.map((date, i) => {
            if (!date) return <View key={`blank-${i}`} style={styles.cell} />;
            const dayRecords = byDate[date] || [];
            const isLate = dayRecords.some((r) => r.is_late || r.status === 'late');
            const isPresent = dayRecords.some((r) =>
              ['present', 'late', 'half_day'].includes(r.status)
            );
            const isLeave = dayRecords.some((r) => r.status === 'on_leave');
            const isAbsent = dayRecords.some((r) => r.status === 'absent');
            const isSelected = date === selected;
            return (
              <Pressable
                key={date}
                onPress={() => setSelected(date)}
                style={[
                  styles.cell,
                  styles.dayCell,
                  isPresent && styles.dayPresent,
                  isLate && styles.dayLate,
                  isLeave && styles.dayLeave,
                  isAbsent && styles.dayAbsent,
                  isSelected && styles.daySelected,
                ]}
              >
                <Text style={[styles.dayText, isLate && styles.dayTextLate]}>
                  {Number(date.slice(8, 10))}
                </Text>
                {dayRecords.length ? <View style={[styles.dot, isLate && styles.dotLate]} /> : null}
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.legend}>
          Sage = present · amber outline = late · tap a day for details.
        </Text>
      </Card>

      <SectionTitle>{selected}</SectionTitle>
      {selectedRecords.length === 0 ? (
        <Empty text="No attendance record for this day." />
      ) : (
        selectedRecords.map((r) => (
          <Card key={String(r.id)}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{titleCase(r.status)}</Text>
              <Badge label={titleCase(r.status)} tone={statusTone(r.status)} />
            </View>
            <Row label="Check-in" value={formatTime(r.check_in)} />
            <Row label="Check-out" value={formatTime(r.check_out)} />
            <Row label="Working hours" value={formatHours(r.working_hours)} />
            {r.branch_name ? <Row label="Branch" value={r.branch_name} /> : null}
            {r.is_late ? <Text style={styles.lateNote}>Marked late.</Text> : null}
            {r.early_departure ? <Text style={styles.lateNote}>Early departure.</Text> : null}
          </Card>
        ))
      )}

      <SectionTitle>All records this month</SectionTitle>
      {records.length === 0 && !loading ? (
        <Empty text="No records this month yet." />
      ) : (
        [...records]
          .sort((a, b) => String(b.date).localeCompare(String(a.date)))
          .map((r) => (
            <Pressable key={String(r.id)} onPress={() => setSelected(r.date)}>
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{r.date}</Text>
                  <Badge label={titleCase(r.status)} tone={statusTone(r.status)} />
                </View>
                <Text style={styles.meta}>
                  In {formatTime(r.check_in)} · Out {formatTime(r.check_out)} ·{' '}
                  {formatHours(r.working_hours)}
                  {r.is_late ? ' · Late' : ''}
                </Text>
              </Card>
            </Pressable>
          ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  monthBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  monthBtn: { flex: 1 },
  monthLabel: {
    flex: 2,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  weekRow: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '700', color: colors.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, aspectRatio: 1, padding: 2 },
  dayCell: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    gap: 2,
  },
  dayPresent: { backgroundColor: colors.surfaceAlt },
  dayLate: { borderWidth: 2, borderColor: colors.warn, backgroundColor: colors.warnBg },
  dayLeave: { backgroundColor: colors.surfaceAlt, opacity: 0.75 },
  dayAbsent: { backgroundColor: colors.dangerBg },
  daySelected: { borderWidth: 2, borderColor: colors.primaryDark },
  dayText: { fontSize: 15, fontWeight: '600', color: colors.text },
  dayTextLate: { color: colors.warn, fontWeight: '800' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.primary },
  dotLate: { backgroundColor: colors.warn },
  legend: { fontSize: 13, color: colors.muted },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.primaryDark },
  meta: { fontSize: 14, color: colors.muted },
  lateNote: { fontSize: 14, fontWeight: '600', color: colors.warn },
});
