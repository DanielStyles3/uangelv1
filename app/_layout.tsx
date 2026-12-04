import {Stack} from "expo-router";
import {StatusBar} from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from 'expo-font';
import { Outfit_700Bold, Outfit_800ExtraBold } from '@expo-google-fonts/outfit';
import { useCallback, useEffect, useState } from "react";

import './globals.css';
import * as Sentry from '@sentry/react-native';
import useAuthStore from "@/store/auth.store";
import AnimatedSplash from "@/components/AnimatedSplash";
import { NoticeHost } from "@/lib/notice";
import { listenForShopChanges, warmCatalog } from "@/lib/catalog";
import { warmAppConfig } from "@/lib/appConfig";
import { hydrateDataCache } from "@/lib/dataCache";
import { ThemeScope, useAppPalette, useThemeMode } from "@/lib/theme";
import { colorScheme } from "nativewind";

// Keep the native splash up until <AnimatedSplash> has drawn its first frame.
SplashScreen.preventAutoHideAsync().catch(() => {});

// Set EXPO_PUBLIC_SENTRY_DSN in .env to your own Sentry project's DSN. Without it Sentry stays off.
const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;

Sentry.init({
  dsn: SENTRY_DSN,
  enabled: !!SENTRY_DSN,

  sendDefaultPii: false,
  replaysSessionSampleRate: __DEV__ ? 1 : 0,
  replaysOnErrorSampleRate: __DEV__ ? 1 : 0,
  integrations: __DEV__ ? [Sentry.mobileReplayIntegration(), Sentry.feedbackIntegration()] : [],

  // uncomment the line below to enable Spotlight (https://spotlightjs.com)
  // spotlight: __DEV__,
});

export default Sentry.wrap(function RootLayout() {
  const { isLoading, fetchAuthenticatedUser } = useAuthStore();
  // Light / Dark / Auto (Profile → Look): drives the palette and NativeWind's dark: classes.
  const p = useAppPalette();
  const mode = useThemeMode((s) => s.mode);
  useEffect(() => { colorScheme.set(mode === 'auto' ? 'system' : mode); }, [mode]);

  const [fontsLoaded, error] = useFonts({
    // Names must match the fontFamily entries in tailwind.config.js exactly.
    "Quicksand-Bold": require('../assets/fonts/Quicksand-Bold.ttf'),
    "Quicksand-Medium": require('../assets/fonts/Quicksand-Medium.ttf'),
    "Quicksand-Regular": require('../assets/fonts/Quicksand-Regular.ttf'),
    "Quicksand-SemiBold": require('../assets/fonts/Quicksand-SemiBold.ttf'),
    "Quicksand-Light": require('../assets/fonts/Quicksand-Light.ttf'),
    // Headings (see lib/theme.ts).
    "Outfit-Bold": Outfit_700Bold,
    "Outfit-ExtraBold": Outfit_800ExtraBold,
  });

  useEffect(() => {
    if(error) throw error;
  }, [error]);

  // The native splash is hidden by <AnimatedSplash> once it has drawn its first frame.
  const [splashDone, setSplashDone] = useState(false);
  const finishSplash = useCallback(() => setSplashDone(true), []);

  useEffect(() => {
    fetchAuthenticatedUser()
  }, [fetchAuthenticatedUser]);

  // While the splash plays: load the shop saved on the phone (so screens open with content, no
  // spinners), then fetch the latest shop and its photos in the background.
  const [cacheReady, setCacheReady] = useState(false);
  useEffect(() => {
    hydrateDataCache().finally(() => {
      setCacheReady(true);
      warmCatalog();
      warmAppConfig();
      listenForShopChanges();
    });
  }, []);

  // The feedback widget needs the Sentry.wrap() provider to be mounted first,
  // so show it from an effect (after mount) rather than at module load.
  const ready = fontsLoaded && !isLoading && cacheReady;
  useEffect(() => {
    // Developer builds only: customers shouldn't see a floating "Report a bug" button.
    if (ready && SENTRY_DSN && __DEV__) Sentry.showFeedbackWidget();
  }, [ready]);

  return (
    <>
      {/* Clock/battery icons follow the theme (auth + splash set "light" while they're shown). */}
      <StatusBar style={p.dark ? "light" : "dark"} />
      <ThemeScope>
        {ready && <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg } }} />}
      {!splashDone && <AnimatedSplash ready={ready} onFinish={finishSplash} />}
      <NoticeHost />
      </ThemeScope>
    </>
  );
});
