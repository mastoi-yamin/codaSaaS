import Constants from 'expo-constants';

/**
 * API base URL.
 *
 * Source of truth: app.json -> expo.extra.apiUrl
 * Default below is for the Android emulator, where 10.0.2.2 reaches the
 * host machine's localhost (backend on port 8000).
 *
 * - Physical phone on same Wi-Fi: use your computer's LAN IP,
 *   e.g. "http://192.168.1.10:8000/api/v1"
 * - Production: use your HTTPS domain, e.g. "https://api.yourschool.com/api/v1"
 * Change it in app.json (extra.apiUrl) and restart Expo / rebuild.
 */
const fromAppJson =
  (Constants.expoConfig && Constants.expoConfig.extra && Constants.expoConfig.extra.apiUrl) ||
  (Constants.manifest && Constants.manifest.extra && Constants.manifest.extra.apiUrl);

export const API_URL = (fromAppJson || 'http://10.0.2.2:8000/api/v1').replace(/\/+$/, '');

export const EAS_PROJECT_ID =
  Constants.expoConfig &&
  Constants.expoConfig.extra &&
  Constants.expoConfig.extra.eas &&
  Constants.expoConfig.extra.eas.projectId;
