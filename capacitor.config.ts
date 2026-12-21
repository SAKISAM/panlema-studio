import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'cn.panlema.studio',
  appName: '盘了嘛工作台',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorHttp: {
      enabled: false,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#f7f8fc',
    },
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#f7f8fc',
  },
};

export default config;
