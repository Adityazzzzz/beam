import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.beam.drop",
  appName: "Beam",
  webDir: "dist",
  server: {
    androidScheme: "https",
    allowNavigation: ["https://*.supabase.co"],
  },
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
    },
  },
};

export default config;
