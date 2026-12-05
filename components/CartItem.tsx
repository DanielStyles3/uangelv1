import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, { FadeInDown, FadeOutLeft, LinearTransition } from "react-native-reanimated";
import { router } from "expo-router";

import { useCartStore } from "@/store/cart.store";
import { CartItemType } from "@/type";
import { extraLabel, formatNaira } from "@/lib/format";
import ProductImage from "@/components/ProductImage";
import { F, Palette, useTheme, useThemedStyles } from "@/lib/theme";

const tap = () => Haptics.selectionAsync().catch(() => {});

/** One cart line: photo, name + add-ons, unit price, − qty + stepper, line total, remove. */
const CartItem = ({ item, index = 0 }: { item: CartItemType; index?: number }) => {
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const { increaseQty, decreaseQty, removeItem } = useCartStore();
    const customizations = item.customizations ?? [];

    const unitPrice = item.price + customizations.reduce((sum, c) => sum + c.price, 0);
    const lineTotal = unitPrice * item.quantity;
    // Tap the photo, the name or Edit: the product page opens with this line's choices filled in.
    const edit = () => { tap(); router.push({ pathname: "/menu/[id]", params: { id: item.id, edit: String(index) } }); };

    return (
        <Animated.View
            entering={FadeInDown.delay(index * 60).springify().damping(16)}
            exiting={FadeOutLeft.duration(220)}
            layout={LinearTransition.springify().damping(18)}
            style={styles.card}
        >
            <Pressable style={styles.photo} onPress={edit} accessibilityRole="button" accessibilityLabel={`Edit ${item.name}`}>
                <ProductImage imageUrl={item.image_url} className="size-full" resizeMode="cover" />
            </Pressable>

            <View style={styles.body}>
                <View style={styles.topRow}>
                    <Text style={styles.name} numberOfLines={2} onPress={edit}>{item.name}</Text>
                    <Pressable
                        hitSlop={10}
                        onPress={() => { tap(); removeItem(item.id, customizations); }}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${item.name}`}
                        style={styles.remove}
                    >
                        <Ionicons name="close" size={16} color={p.dark ? p.muted : "#8A8A94"} />
                    </Pressable>
                </View>

                {customizations.length > 0 && (
                    <Text style={styles.addons} numberOfLines={2}>+ {customizations.map(extraLabel).join(", ")}</Text>
                )}
                <View style={styles.unitRow}>
                    <Text style={styles.unit}>{formatNaira(unitPrice)} each</Text>
                    <Pressable onPress={edit} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Edit ${item.name}`} style={styles.editBtn}>
                        <Ionicons name="create-outline" size={13} color={p.orangeText} />
                        <Text style={styles.editText}>Edit</Text>
                    </Pressable>
                </View>

                <View style={styles.bottomRow}>
                    <View style={styles.stepper}>
                        <Pressable
                            style={styles.stepBtn}
                            onPress={() => { tap(); decreaseQty(item.id, customizations); }}
                            accessibilityRole="button"
                            accessibilityLabel={item.quantity === 1 ? `Remove ${item.name}` : `Decrease ${item.name}`}
                        >
                            <Ionicons name={item.quantity === 1 ? "trash-outline" : "remove"} size={16} color="#fff" />
                        </Pressable>
                        <Text style={styles.qty}>{item.quantity}</Text>
                        <Pressable
                            style={[styles.stepBtn, styles.stepBtnPlus]}
                            onPress={() => { tap(); increaseQty(item.id, customizations); }}
                            accessibilityRole="button"
                            accessibilityLabel={`Increase ${item.name}`}
                        >
                            <Ionicons name="add" size={16} color="#fff" />
                        </Pressable>
                    </View>
                    <Text style={styles.total}>{formatNaira(lineTotal)}</Text>
                </View>
            </View>
        </Animated.View>
    );
};

// Light values are kept exactly as they were; dark swaps in palette tokens.
const makeStyles = (p: Palette) => {
    const grey = p.dark ? p.muted : "#878787";
    return StyleSheet.create({
        card: {
            flexDirection: "row",
            gap: 14,
            padding: 12,
            marginBottom: 12,
            borderRadius: 24,
            backgroundColor: p.card,
            shadowColor: p.shadow,
            shadowOpacity: p.dark ? 0.35 : 0.07,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
            elevation: p.dark ? 0 : 3,
        },
        photo: { width: 92, height: 92, borderRadius: 18, overflow: "hidden", backgroundColor: p.dark ? p.skeleton : "#FFF3E6" },
        body: { flex: 1, justifyContent: "space-between" },
        topRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
        name: { flex: 1, fontFamily: F.hBold, fontSize: 16, color: p.text, lineHeight: 19 },
        remove: { width: 26, height: 26, borderRadius: 13, backgroundColor: p.dark ? p.field : "#F3F3F6", alignItems: "center", justifyContent: "center" },
        addons: { fontFamily: "Quicksand-Medium", fontSize: 12, color: grey, marginTop: 2 },
        unit: { fontFamily: "Quicksand-Medium", fontSize: 12, color: grey },
        unitRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 },
        editBtn: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: p.orangeSoft },
        editText: { fontFamily: F.bold, fontSize: 12, color: p.orangeText },
        bottomRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 },
        // Ink stepper on light; on dark a raised field so the orange + still stands out.
        stepper: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: p.dark ? p.field : p.strong, borderRadius: 14, padding: 3 },
        stepBtn: { width: 30, height: 30, borderRadius: 11, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" },
        stepBtnPlus: { backgroundColor: p.orange },
        qty: { minWidth: 16, textAlign: "center", fontFamily: F.bold, fontSize: 15, color: p.dark ? p.text : "#fff" },
        total: { fontFamily: F.h, fontSize: 17, color: p.text },
    });
};

export default CartItem;
