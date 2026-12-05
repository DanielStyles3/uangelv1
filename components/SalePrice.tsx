import { StyleProp, StyleSheet, Text, TextStyle, View } from "react-native";

import { formatNaira } from "@/lib/format";
import { effectivePrice, isOnSale, salePercent } from "@/lib/pricing";
import { F, Palette, useThemedStyles } from "@/lib/theme";
import { MenuItem } from "@/type";

type Props = {
    item: Pick<MenuItem, "price"> & Partial<Pick<MenuItem, "sale_price" | "sale_ends_at">>;
    /** The screen's own price text style (used for the price the customer pays). */
    style?: StyleProp<TextStyle>;
    /** e.g. "From " when choices can add to the price. */
    prefix?: string;
    /** Small cards: the old price and "-20%" go on a second line under the price. */
    stacked?: boolean;
    /** The product page: a bigger old price and badge. */
    large?: boolean;
};

/**
 * A product's price. On sale: the sale price, the old price struck through, and a small "-20%" badge.
 * Callers handle "Price on request" themselves (no price at all).
 */
export default function SalePrice({ item, style, prefix = "", stacked, large }: Props) {
    const styles = useThemedStyles(makeStyles);
    const now = <Text style={style} numberOfLines={1}>{prefix}{formatNaira(effectivePrice(item))}</Text>;
    if (!isOnSale(item)) return now;
    const was = (
        <View style={styles.row}>
            <Text style={[styles.was, large && styles.wasLarge]} numberOfLines={1}>{formatNaira(item.price)}</Text>
            <View style={[styles.off, large && styles.offLarge]}>
                <Text style={[styles.offText, large && styles.offTextLarge]}>-{salePercent(item)}%</Text>
            </View>
        </View>
    );
    return (
        <View style={stacked ? styles.stack : [styles.row, styles.inline]}
            accessible accessibilityLabel={`${prefix}${formatNaira(effectivePrice(item))}, was ${formatNaira(item.price)}, ${salePercent(item)}% off`}>
            {now}
            {was}
        </View>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    stack: { flexShrink: 1 },
    row: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
    inline: { flexWrap: "wrap", gap: 8 },
    was: { flexShrink: 1, fontFamily: F.semi, fontSize: 12, color: p.faint, textDecorationLine: "line-through" },
    wasLarge: { fontSize: 16 },
    off: { backgroundColor: p.danger, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
    offLarge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
    offText: { fontFamily: F.bold, fontSize: 10.5, color: p.dark ? "#14100E" : "#fff" },
    offTextLarge: { fontSize: 13 },
});
