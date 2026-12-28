import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { getDeviceId, registerDevice } from './api';
import { EAS_PROJECT_ID } from './config';

/**
 * Register this device for push notifications.
 *
 * Everything is wrapped in try/catch: without Firebase (google-services.json)
 * / an EAS project id, push simply doesn't activate — the app must never
 * crash because of it. In-app notifications (Notifications screen) work
 * regardless. See README "Push notifications (FCM)".
 */
export async function registerForPush() {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Default',
        importance: Notifications.AndroidImportance.DEFAULT,
      }).catch(() => {});
    }

    let pushToken = null;
    if (Device.isDevice) {
      const existing = await Notifications.getPermissionsAsync();
      let status = existing.status;
      if (status !== 'granted') {
        const asked = await Notifications.requestPermissionsAsync();
        status = asked.status;
      }
      if (status === 'granted') {
        try {
          const opts =
            EAS_PROJECT_ID && EAS_PROJECT_ID !== 'REPLACE_WITH_EAS_PROJECT_ID'
              ? { projectId: EAS_PROJECT_ID }
              : undefined;
          const tokenData = await Notifications.getExpoPushTokenAsync(opts);
          pushToken = tokenData && tokenData.data;
        } catch (e) {
          // No Firebase / no EAS project yet — expected until configured.
          pushToken = null;
        }
      }
    }

    const deviceId = await getDeviceId();
    await registerDevice({
      device_id: deviceId,
      platform: Platform.OS,
      // Backend field is fcm_token; we send the Expo push token here.
      // If the backend later sends via FCM directly, switch this to
      // Notifications.getDevicePushTokenAsync() (raw FCM/APNs token).
      fcm_token: pushToken || undefined,
      device_name: Device.deviceName || Device.modelName || undefined,
    });
    return { registered: true, pushToken };
  } catch (e) {
    return { registered: false, pushToken: null, error: e };
  }
}
