import { createContext, createElement, ReactNode, useCallback, useContext, useMemo } from "react";
import { StatusBar, StyleSheet, useColorScheme } from "react-native";
import { useFocusEffect } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * The "Bold & juicy" look shared by the shopping screens (Home, category, product, cart, checkout).
 * Headings use Outfit, everything else stays Quicksand.
 *
 * Light: cream background, white cards, ink text.
 * Dark: warm near-black taken from the logo's orange (not a cold grey), slightly lifted cards,
 * the same orange as the accent.
 *
 * Only the shopping screens go dark (they wrap themselves in <ThemeScope>); every other screen,
 * and any shared component used outside a scope, stays light.
 */

export type Palette = {
    dark: boolean;
    bg: string;
    card: string;
    /** Inputs, chips and inner panels on a card. */
    field: string;
    text: string;
    muted: string;
    faint: string;
    line: string;
    orange: string;
    orangeDeep: string;
    /** Orange used for text and small icons (darker on light, lighter on dark, for contrast). */
    orangeText: string;
    orangeSoft: string;
    /** Strong blocks: steppers, the dark search icon, the catering card. */
    strong: string;
    onStrong: string;
    green: string;
    greenSoft: string;
    danger: string;
    dangerSoft: string;
    yellow: string;
    /** Placeholder behind photos and skeleton shapes. */
    skeleton: string;
    skeletonHi: string;
    shadow: string;
};

export const LIGHT: Palette = {
    dark: false,
    bg: "#FFF8F3",
    card: "#FFFFFF",
    field: "#F7F1EC",
    text: "#181C2E",
    muted: "#5B5F6E",
    faint: "#9A9AA3",
    line: "#F1E7DF",
    orange: "#FD652A",
    orangeDeep: "#E8541B",
    orangeText: "#C2410C",
    orangeSoft: "#FFF0E7",
    strong: "#181C2E",
    onStrong: "#FFFFFF",
    green: "#1F7A4D",
    greenSoft: "#E3F4EA",
    danger: "#B91C1C",
    dangerSoft: "#FDECEC",
    yellow: "#FFC83D",
    skeleton: "#F1E7DF",
    skeletonHi: "#F9F2EC",
    shadow: "#181C2E",
};

export const DARK: Palette = {
    dark: true,
    bg: "#14100E",
    card: "#221A16",
    field: "#2C231E",
    text: "#FFF4EC",
    muted: "#BCA99C",
    faint: "#8A7A70",
    line: "#3A2E27",
    orange: "#FF6B2C",
    orangeDeep: "#FF7A40",
    orangeText: "#FF925F",
    orangeSoft: "rgba(255,107,44,0.16)",
    strong: "#FF6B2C",
    onStrong: "#FFFFFF",
    green: "#5BD69A",
    greenSoft: "rgba(91,214,154,0.14)",
    danger: "#FF8A80",
    dangerSoft: "rgba(255,138,128,0.14)",
    yellow: "#FFC83D",
    skeleton: "#2A211C",
    skeletonHi: "#3A2E27",
    shadow: "#000000",
};

/** Kept for code written against the first version of this file (always the light colours). */
export const C = {
    cream: LIGHT.bg,
    card: LIGHT.card,
    orange: LIGHT.orange,
    orangeDeep: LIGHT.orangeDeep,
    orangeText: LIGHT.orangeText,
    orangeSoft: LIGHT.orangeSoft,
    ink: LIGHT.text,
    muted: LIGHT.muted,
    faint: LIGHT.faint,
    line: LIGHT.line,
    green: LIGHT.green,
    greenSoft: LIGHT.greenSoft,
    yellow: LIGHT.yellow,
} as const;

export const F = {
    h: "Outfit-ExtraBold",
    hBold: "Outfit-Bold",
    bold: "Quicksand-Bold",
    semi: "Quicksand-SemiBold",
    medium: "Quicksand-Medium",
} as const;

/** Soft drop shadow for cards (barely visible on dark, where the lifted card colour does the work). */
export const shadowFor = (p: Palette) => ({
    shadowColor: p.shadow, shadowOpacity: p.dark ? 0.35 : 0.07, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: p.dark ? 0 : 3,
});
export const cardShadow = shadowFor(LIGHT);

/** Orange glow under primary buttons. */
export const orangeGlow = {
    shadowColor: LIGHT.orange, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 5,
} as const;

export const T = StyleSheet.create({
    h1: { fontFamily: F.h, fontSize: 28, lineHeight: 32, color: LIGHT.text },
    h2: { fontFamily: F.h, fontSize: 21, lineHeight: 26, color: LIGHT.text },
    h3: { fontFamily: F.hBold, fontSize: 17, lineHeight: 22, color: LIGHT.text },
    price: { fontFamily: F.h, fontSize: 16, color: LIGHT.text },
    body: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: LIGHT.muted },
});

/* ---------------- Light / Dark / Auto choice (Profile → Appearance) ---------------- */

export type ThemeMode = "auto" | "light" | "dark";

export const useThemeMode = create<{ mode: ThemeMode; setMode: (m: ThemeMode) => void }>()(persist(
    (set) => ({ mode: "auto", setMode: (mode) => set({ mode }) }),
    { name: "uangel-theme", storage: createJSONStorage(() => AsyncStorage) },
));

/** The palette the shopping screens should use right now (the customer's choice, or the phone's setting). */
export const useAppPalette = (): Palette => {
    const mode = useThemeMode((s) => s.mode);
    const system = useColorScheme();
    const dark = mode === "dark" || (mode === "auto" && system === "dark");
    return dark ? DARK : LIGHT;
};

/* ---------------- Scope: shopping screens provide it, shared components read it ---------------- */

const ThemeCtx = createContext<Palette>(LIGHT);

/** Wrap a shopping screen: everything inside uses the customer's light/dark palette. */
export function ThemeScope({ children }: { children: ReactNode }) {
    const p = useAppPalette();
    // Light clock/battery icons on dark screens; back to dark icons when the customer leaves.
    useFocusEffect(useCallback(() => {
        StatusBar.setBarStyle(p.dark ? "light-content" : "dark-content", true);
        return () => StatusBar.setBarStyle("dark-content", true);
    }, [p.dark]));
    return createElement(ThemeCtx.Provider, { value: p }, children);
}

/** The palette of the surrounding screen (light outside a <ThemeScope>). */
export const useTheme = () => useContext(ThemeCtx);

/**
 * Styles that depend on the palette, built once per palette:
 *   const makeStyles = (p: Palette) => StyleSheet.create({ … });
 *   const s = useThemedStyles(makeStyles);
 */
const styleCache = new WeakMap<object, { light?: unknown; dark?: unknown }>();
export function useThemedStyles<S>(factory: (p: Palette) => S): S {
    const p = useTheme();
    return useMemo(() => {
        let entry = styleCache.get(factory);
        if (!entry) { entry = {}; styleCache.set(factory, entry); }
        const key = p.dark ? "dark" : "light";
        if (!entry[key]) entry[key] = factory(p);
        return entry[key] as S;
    }, [factory, p]);
}
