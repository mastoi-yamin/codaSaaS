const base = require('./app.json');

module.exports = ({ config }) => ({
  ...base.expo,
  ...config,
  extra: {
    ...base.expo.extra,
    ...(config.extra || {}),
    apiUrl: process.env.EXPO_PUBLIC_API_URL || base.expo.extra.apiUrl,
  },
});
