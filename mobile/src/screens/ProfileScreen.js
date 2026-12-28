import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { changePassword } from '../api';
import { Button, Card, Field, Message, Row, Screen, SectionTitle, Title } from '../components/ui';
import { colors } from '../theme';
import { titleCase } from '../utils';

export default function ProfileScreen({ user, onLogout }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError('');
    setSuccess('');
    if (!currentPassword || !newPassword) {
      setError('Enter your current password and a new password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      setSuccess('Password changed successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (e) {
      setError(e.message || 'Could not change password.');
    } finally {
      setBusy(false);
    }
  }

  const schedule = user && user.schedule;

  return (
    <Screen>
      <Title>Profile</Title>
      <Card>
        <Text style={styles.name}>{user ? user.full_name : ''}</Text>
        <Row label="Email" value={user && user.email} />
        <Row label="Phone" value={user && user.phone} />
        <Row label="Role" value={user ? titleCase(user.role) : ''} />
        <Row
          label="Organization"
          value={
            user
              ? `${user.organization_name || ''}${user.organization_code ? ` (${user.organization_code})` : ''}`
              : ''
          }
        />
        <Row label="Branch" value={user && user.branch_name} />
        {schedule ? (
          <>
            <Row label="Reporting time" value={schedule.reporting_time} />
            <Row label="Closing time" value={schedule.closing_time} />
          </>
        ) : null}
      </Card>

      <SectionTitle>Change password</SectionTitle>
      <Card>
        <Field
          label="Current password"
          value={currentPassword}
          onChangeText={setCurrentPassword}
          secureTextEntry
        />
        <Field
          label="New password"
          value={newPassword}
          onChangeText={setNewPassword}
          secureTextEntry
        />
        <Field
          label="Confirm new password"
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          secureTextEntry
        />
        <Message text={error} tone="danger" />
        <Message text={success} />
        <Button label="Change password" onPress={submit} loading={busy} />
      </Card>

      <Button label="Log out" variant="secondary" onPress={onLogout} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 20, fontWeight: '700', color: colors.primaryDark },
});
