import { StyleProp, StyleSheet, Text, View, ViewStyle } from "react-native";

import { lowStock } from "@/lib/pricing";
import { F, Palette, useThemedStyles } from "@/lib/theme";
import { MenuItem } from "@/type";

type Props = {
    item: Partial<Pick<MenuItem, "badges" | "stock_qty" | "is_available">>;
    /** Cards show at most 2 so the photo stays visible; the product page shows them all. */
    max?: number;
    /** "photo" = small chips over a card's photo; "page" = chips under the name on the product page. */
    variant?: "photo" | "page";
    /** Add an "Only N left" chip when stock is low (cards). */
    showLowStock?: boolean;
    style?: StyleProp<ViewStyle>;
};

/** The admin's labels ("New", "Best seller", "Spicy") as small chips. Nothing when there are none. */
export default function ProductBadges({ item, max, variant = "photo", showLowStock, style }: Props) {
    const styles = useThemedStyles(makeStyles);
    const labels = (item.badges ?? []).map((b) => b?.trim()).filter((b): b is string => !!b);
    const shown = max ? labels.slice(0, max) : labels;
    const low = showLowStock && item.is_available !== false ? lowStock(item) : null;
    if (!shown.length && !low) return null;
    const onPhoto = variant === "photo";
    return (
        <View style={[styles.wrap, onPhoto && styles.wrapPhoto, style]} pointerEvents="none">
            {shown.map((b) => (
                <View key={b} style={onPhoto ? styles.chipPhoto : styles.chip}>
                    <Text style={onPhoto ? styles.textPhoto : styles.text} numberOfLines={1}>{b}</Text>
                </View>
            ))}
            {low ? (
                <View style={onPhoto ? [styles.chipPhoto, styles.lowPhoto] : [styles.chip, styles.low]}>
                    <Text style={onPhoto ? styles.textPhoto : [styles.text, styles.lowText]} numberOfLines={1}>Only {low} left</Text>
                </View>
            ) : null}
        </View>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    wrapPhoto: { position: "absolute", left: 8, right: 8, bottom: 8, gap: 4 },
    chip: { backgroundColor: p.orangeSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
    text: { fontFamily: F.bold, fontSize: 12, color: p.orangeText },
    chipPhoto: { maxWidth: "100%", backgroundColor: "rgba(24,28,46,0.82)", borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
    textPhoto: { fontFamily: F.bold, fontSize: 10.5, color: "#fff" },
    low: { backgroundColor: p.dangerSoft },
    lowPhoto: { backgroundColor: "#B91C1C" },
    lowText: { color: p.danger },
});
