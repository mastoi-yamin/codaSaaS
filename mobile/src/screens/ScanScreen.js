import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { getDeviceId, scanAttendance } from '../api';
import { insertEvent, updateEventStatus } from '../db';
import { isOnline, syncPending } from '../sync';
import {
  Button,
  Card,
  Field,
  Message,
  Screen,
  SectionTitle,
  Subtitle,
  Title,
} from '../components/ui';
import { colors, radius, spacing } from '../theme';
import { uuid } from '../utils';

const COOLDOWN_MS = 3000; // ignore all scans briefly after one is handled
const SAME_TOKEN_GUARD_MS = 30000; // same QR again within 30s = accidental double scan

export default function ScanScreen({ navigate }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // {tone, text}
  const [manualToken, setManualToken] = useState('');
  const [cameraOn, setCameraOn] = useState(true);
  const lastScanRef = useRef({ token: null, at: 0 });
  const busyRef = useRef(false);

  useEffect(() => {
    // Ask for location up front so the scan itself is fast.
    Location.requestForegroundPermissionsAsync().catch(() => {});
  }, []);

  const handleToken = useCallback(async (rawToken) => {
    const qrToken = String(rawToken || '').trim();
    if (!qrToken || busyRef.current) return;

    const now = Date.now();
    const last = lastScanRef.current;
    if (now - last.at < COOLDOWN_MS) return;
    if (last.token === qrToken && now - last.at < SAME_TOKEN_GUARD_MS) {
      setResult({
        tone: 'warn',
        text: 'That QR code was just scanned. If you need to scan again, wait a few seconds.',
      });
      return;
    }
    lastScanRef.current = { token: qrToken, at: now };
    busyRef.current = true;
    setBusy(true);
    setResult(null);

    try {
      // 1) GPS
      const locPerm = await Location.requestForegroundPermissionsAsync();
      if (locPerm.status !== 'granted') {
        setResult({
          tone: 'danger',
          text: 'Location permission is required to mark attendance. Please allow location access in your phone settings and try again.',
        });
        return;
      }
      let position;
      try {
        position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
      } catch (e) {
        setResult({
          tone: 'danger',
          text: 'Could not get your GPS location. Move to an open area, make sure location is on, and try again.',
        });
        return;
      }
      const { latitude, longitude, accuracy } = position.coords;

      // 2) Record locally first, so nothing is lost if the app/network dies.
      const event = {
        client_event_id: uuid(),
        qr_token: qrToken,
        latitude,
        longitude,
        accuracy_m: accuracy,
        scanned_at: new Date().toISOString(),
        device_id: await getDeviceId(),
      };
      insertEvent(event);

      // 3) Online? Send now. Offline / network failure? Stay queued.
      if (!(await isOnline())) {
        setResult({
          tone: 'warn',
          text: 'You are offline. Attendance saved on this phone as Pending Sync and will be sent automatically when internet returns.',
        });
        return;
      }
      try {
        const data = await scanAttendance(event);
        updateEventStatus(event.client_event_id, 'synced', data && data.message);
        setResult({
          tone: 'ok',
          text: (data && data.message) || 'Attendance marked successfully.',
        });
      } catch (e) {
        if (e.isNetworkError) {
          setResult({
            tone: 'warn',
            text: 'Could not reach the server. Attendance saved on this phone as Pending Sync and will be sent automatically.',
          });
        } else {
          // Server gave a real answer (invalid QR, outside location,
          // low GPS accuracy, duplicate…) — show it verbatim, don't queue.
          updateEventStatus(event.client_event_id, 'rejected', e.message);
          setResult({ tone: 'danger', text: e.message });
        }
      }
    } catch (e) {
      setResult({ tone: 'danger', text: e.message || 'Something went wrong. Please try again.' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  function onBarcodeScanned({ data }) {
    handleToken(data);
  }

  if (!permission) {
    return (
      <Screen>
        <Title>Scan QR</Title>
        <Subtitle>Checking camera permission…</Subtitle>
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>Scan attendance QR</Title>
      <Subtitle>
        Point the camera at the check-in or check-out QR code displayed at your school. Your GPS
        location is checked against the school location.
      </Subtitle>

      {permission.granted && cameraOn ? (
        <View style={styles.cameraWrap}>
          <CameraView
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={busy ? undefined : onBarcodeScanned}
          />
          <View style={styles.frame} pointerEvents="none" />
        </View>
      ) : (
        <Card>
          <Text style={styles.cardText}>
            {permission.granted
              ? 'Camera is paused.'
              : 'Camera permission is needed to scan the attendance QR code.'}
          </Text>
          <Button
            label={permission.granted ? 'Turn camera on' : 'Allow camera'}
            onPress={async () => {
              if (!permission.granted) await requestPermission();
              setCameraOn(true);
            }}
          />
        </Card>
      )}

      {busy ? <Message text="Getting your location and marking attendance…" /> : null}
      {result ? <Message text={result.text} tone={result.tone === 'ok' ? 'neutral' : result.tone} /> : null}

      {permission.granted && cameraOn ? (
        <Button label="Pause camera" variant="secondary" onPress={() => setCameraOn(false)} />
      ) : null}

      <SectionTitle>Camera not working?</SectionTitle>
      <Card>
        <Text style={styles.cardText}>
          If your school gave you the QR token as text, paste it here instead. GPS is still checked.
        </Text>
        <Field
          label="QR token"
          value={manualToken}
          onChangeText={setManualToken}
          placeholder="qr_…"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Button
          label="Submit token"
          loading={busy}
          onPress={() => {
            const t = manualToken;
            setManualToken('');
            // Manual entry bypasses the same-token guard only after cooldown;
            // reset guard so a deliberate retry is possible.
            lastScanRef.current = { token: null, at: 0 };
            handleToken(t);
          }}
        />
      </Card>

      <Button
        label="View sync queue"
        variant="secondary"
        onPress={async () => {
          await syncPending().catch(() => {});
          navigate('sync');
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  cameraWrap: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.primaryDark,
  },
  camera: { width: '100%', aspectRatio: 1 },
  frame: {
    position: 'absolute',
    top: '18%',
    left: '18%',
    right: '18%',
    bottom: '18%',
    borderWidth: 3,
    borderColor: '#F2F3EC',
    borderRadius: radius.md,
  },
  cardText: { fontSize: 15, color: colors.text, lineHeight: 21 },
});
