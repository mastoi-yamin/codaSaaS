import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { login } from '../api';
import { Button, Card, Field, Message, Screen, Subtitle, Title } from '../components/ui';
import { colors, spacing } from '../theme';

export default function LoginScreen({ onLoggedIn }) {
  const [organizationCode, setOrganizationCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError('');
    if (!organizationCode.trim() || !email.trim() || !password) {
      setError('Please enter your Organization ID, email and password.');
      return;
    }
    setBusy(true);
    try {
      const user = await login(organizationCode, email, password);
      onLoggedIn(user);
    } catch (e) {
      setError(e.message || 'Login failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={styles.header}>
        <View style={styles.mark}>
          <Text style={styles.markText}>SA</Text>
        </View>
        <Title>CodaSaaS</Title>
        <Subtitle>Sign in with the Organization ID your school gave you (for example SCH-1234).</Subtitle>
      </View>
      <Card>
        <Field
          label="Organization ID"
          value={organizationCode}
          onChangeText={setOrganizationCode}
          placeholder="SCH-XXXX"
          autoCapitalize="characters"
          autoCorrect={false}
        />
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@school.edu"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder="Your password"
          secureTextEntry
          onSubmitEditing={submit}
          returnKeyType="go"
        />
        <Message text={error} tone="danger" />
        <Button label="Log in" onPress={submit} loading={busy} />
      </Card>
      <Text style={styles.note}>
        Forgot your password? Ask your school admin to reset it, or use the password reset on the
        web portal.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing.sm, marginTop: spacing.xl, marginBottom: spacing.sm },
  mark: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: colors.primaryDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: { color: '#F2F3EC', fontSize: 20, fontWeight: '800' },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20 },
});
