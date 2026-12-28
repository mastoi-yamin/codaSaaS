import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { applyLeave, myLeave } from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Message,
  Row,
  Screen,
  SectionTitle,
  Title,
  statusTone,
} from '../components/ui';
import { colors, radius, spacing } from '../theme';
import { formatDateTime, isValidISODate, titleCase, todayISO } from '../utils';

const LEAVE_TYPES = ['sick', 'casual', 'annual', 'emergency', 'other'];

export default function LeaveScreen() {
  const [type, setType] = useState('sick');
  const [startDate, setStartDate] = useState(todayISO());
  const [endDate, setEndDate] = useState(todayISO());
  const [reason, setReason] = useState('');
  const [document, setDocument] = useState(null);
  const [applications, setApplications] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await myLeave();
      setApplications(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e.isNetworkError ? 'Offline — leave applications need internet to load.' : e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function pickDocument() {
    setError('');
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/png', 'image/jpeg'],
        copyToCacheDirectory: true,
      });
      if (res.canceled) return;
      const asset = res.assets && res.assets[0];
      if (!asset) return;
      if (asset.size && asset.size > 5 * 1024 * 1024) {
        setError('Document is larger than 5 MB. Please choose a smaller file.');
        return;
      }
      setDocument(asset);
    } catch (e) {
      setError('Could not open the document picker on this phone.');
    }
  }

  async function submit() {
    setError('');
    setSuccess('');
    if (!isValidISODate(startDate) || !isValidISODate(endDate)) {
      setError('Dates must be in YYYY-MM-DD format, for example 2026-01-15.');
      return;
    }
    if (endDate < startDate) {
      setError('End date cannot be before start date.');
      return;
    }
    if (!reason.trim()) {
      setError('Please write a reason for your leave.');
      return;
    }
    setBusy(true);
    try {
      await applyLeave({
        leave_type: type,
        start_date: startDate,
        end_date: endDate,
        reason: reason.trim(),
        document,
      });
      setSuccess('Leave application submitted. Your admin will review it.');
      setReason('');
      setDocument(null);
      await load();
    } catch (e) {
      setError(e.message || 'Could not submit leave application.');
    } finally {
      setBusy(false);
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
      <Title>Leave</Title>

      <SectionTitle>Apply for leave</SectionTitle>
      <Card>
        <Text style={styles.label}>Leave type</Text>
        <View style={styles.chips}>
          {LEAVE_TYPES.map((t) => (
            <Pressable
              key={t}
              onPress={() => setType(t)}
              style={[styles.chip, type === t && styles.chipActive]}
            >
              <Text style={[styles.chipText, type === t && styles.chipTextActive]}>
                {titleCase(t)}
              </Text>
            </Pressable>
          ))}
        </View>
        <Field
          label="Start date (YYYY-MM-DD)"
          value={startDate}
          onChangeText={setStartDate}
          placeholder="2026-01-15"
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
        />
        <Field
          label="End date (YYYY-MM-DD)"
          value={endDate}
          onChangeText={setEndDate}
          placeholder="2026-01-16"
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
        />
        <Field
          label="Reason"
          value={reason}
          onChangeText={setReason}
          placeholder="Why do you need leave?"
          multiline
        />
        <Button
          label={document ? `Document: ${document.name}` : 'Attach document (optional, PDF/PNG/JPG, max 5 MB)'}
          variant="secondary"
          onPress={pickDocument}
        />
        {document ? (
          <Button label="Remove document" variant="secondary" onPress={() => setDocument(null)} />
        ) : null}
        <Message text={error} tone="danger" />
        <Message text={success} />
        <Button label="Submit application" onPress={submit} loading={busy} />
      </Card>

      <SectionTitle>My applications</SectionTitle>
      {applications.length === 0 ? (
        <Empty text="You have not applied for leave yet." />
      ) : (
        applications.map((a) => (
          <Card key={String(a.id)}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{titleCase(a.leave_type)} leave</Text>
              <Badge label={titleCase(a.status)} tone={statusTone(a.status)} />
            </View>
            <Row label="From" value={a.start_date} />
            <Row label="To" value={a.end_date} />
            <Row label="Reason" value={a.reason} />
            {a.document_filename ? <Row label="Document" value={a.document_filename} /> : null}
            {a.admin_comment ? <Row label="Admin comment" value={a.admin_comment} /> : null}
            <Text style={styles.meta}>Applied {formatDateTime(a.created_at)}</Text>
          </Card>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '600', color: colors.primaryDark },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  chipText: { fontSize: 15, fontWeight: '600', color: colors.primaryDark },
  chipTextActive: { color: '#FFFFFF' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.primaryDark },
  meta: { fontSize: 13, color: colors.muted },
});
