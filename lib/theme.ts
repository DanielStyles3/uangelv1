import { StyleSheet } from "react-native";

/**
 * The "Bold & juicy" look shared by the shopping screens (Home, category, product, cart, checkout).
 * Headings use Outfit, everything else stays Quicksand.
 */
export const C = {
    cream: "#FFF8F3",
    card: "#FFFFFF",
    orange: "#FD652A",
    orangeDeep: "#E8541B",
    orangeText: "#C2410C",
    orangeSoft: "#FFF0E7",
    ink: "#181C2E",
    muted: "#5B5F6E",
    faint: "#9A9AA3",
    line: "#F1E7DF",
    green: "#1F7A4D",
    greenSoft: "#E3F4EA",
    yellow: "#FFC83D",
} as const;

export const F = {
    h: "Outfit-ExtraBold",
    hBold: "Outfit-Bold",
    bold: "Quicksand-Bold",
    semi: "Quicksand-SemiBold",
    medium: "Quicksand-Medium",
} as const;

/** Soft drop shadow for white cards on the cream background. */
export const cardShadow = {
    shadowColor: C.ink, shadowOpacity: 0.07, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 3,
} as const;

/** Orange glow under primary buttons. */
export const orangeGlow = {
    shadowColor: C.orange, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 5,
} as const;

export const T = StyleSheet.create({
    h1: { fontFamily: F.h, fontSize: 28, lineHeight: 32, color: C.ink },
    h2: { fontFamily: F.h, fontSize: 21, lineHeight: 26, color: C.ink },
    h3: { fontFamily: F.hBold, fontSize: 17, lineHeight: 22, color: C.ink },
    price: { fontFamily: F.h, fontSize: 16, color: C.ink },
    body: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: C.muted },
});
