import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.wzelek.secondbrain",
  appName: "SecondBrain",
  webDir: "dist",
  android: {
    allowMixedContent: false,
  },
};

export default config;
