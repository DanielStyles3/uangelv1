import { StyleSheet, Text, View } from "react-native";
import cn from "clsx";
import { PaymentInfoStripeProps } from "@/type";
import { useTheme } from "@/lib/theme";

/**
 * One label/value row in a payment summary. The label takes the remaining width and
 * wraps (up to 2 lines) so long product names never push the amount off the card;
 * the amount keeps its own space on the right.
 */
const PaymentInfoStripe = ({ label, value, labelStyle, valueStyle }: PaymentInfoStripeProps) => {
    const p = useTheme();
    // Light screens: the nativewind classes exactly as before. Inside a dark <ThemeScope> the
    // `!text-dark-100` override (an !important class, which would beat `style`) becomes the palette text colour.
    const inkOn = (cls?: string) => !!cls && cls.includes("!text-dark-100");
    const strip = (cls?: string) => (p.dark && cls ? cls.replace("!text-dark-100", "") : cls);
    return (
        <View style={styles.row}>
            <Text
                style={[styles.label, p.dark && { color: inkOn(labelStyle) ? p.text : p.muted }]}
                numberOfLines={2}
                className={cn("paragraph-medium text-gray-200", strip(labelStyle))}
            >
                {label}
            </Text>
            <Text
                style={[styles.value, p.dark && { color: p.text }]}
                numberOfLines={1}
                className={cn("paragraph-bold text-dark-100", strip(valueStyle))}
            >
                {value}
            </Text>
        </View>
    );
};

const styles = StyleSheet.create({
    row: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginVertical: 4 },
    label: { flex: 1, flexShrink: 1 },
    value: { flexShrink: 0, textAlign: "right" },
});

export default PaymentInfoStripe;
