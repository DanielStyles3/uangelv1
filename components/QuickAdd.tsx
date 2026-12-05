import { useEffect, useRef } from "react";
import { StyleSheet, Text, TouchableOpacity } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, { FadeIn, FadeOut, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";

import { getProductsNeedingChoices } from "@/lib/api";
import { isExportProduct } from "@/lib/catalog";
import { effectivePrice } from "@/lib/pricing";
import { C, F, orangeGlow, useTheme } from "@/lib/theme";
import { useCartStore } from "@/store/cart.store";

type Product = {
    id: string; name: string; price: number; image_url?: string | null; emoji?: string | null; category_id?: string | null;
    sale_price?: number | string | null; sale_ends_at?: string | null; stock_qty?: number | null;
};

const NONE: never[] = [];
const appear = FadeIn.duration(160).reduceMotion(ReduceMotion.System);
const leave = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

/**
 * The add button on product cards: an orange "+" that turns into  −  n  +  once the plain
 * product is in the cart, with a little pop on every change. Products that need choices
 * first (cake size, flavour…) open their page instead.
 */
export default function QuickAdd({ item, size = 38 }: { item: Product; size?: number }) {
    const qty = useCartStore((s) => s.items.find((i) => i.id === item.id && !(i.customizations?.length))?.quantity ?? 0);
    const addItem = useCartStore((s) => s.addItem);
    const decreaseQty = useCartStore((s) => s.decreaseQty);

    const p = useTheme();
    const reduce = useReducedMotion();
    const scale = useSharedValue(1);
    const prev = useRef(qty);
    useEffect(() => {
        if (qty !== prev.current && !reduce) {
            scale.set(withSequence(withTiming(1.14, { duration: 90 }), withSpring(1, { duration: 320, dampingRatio: 0.55 })));
        }
        prev.current = qty;
    }, [qty, reduce, scale]);
    const pop = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
    const atStockLimit = typeof item.stock_qty === "number" && qty >= item.stock_qty;

    const add = async () => {
        // Export products go on the export list from their page, never straight into the cart.
        if (isExportProduct(item)) return router.push({ pathname: "/menu/[id]", params: { id: item.id, export: "1" } });
        if ((await getProductsNeedingChoices()).has(item.id)) {
            return router.push({ pathname: "/menu/[id]", params: { id: item.id } });
        }
        // Counted stock: never more than what's left (the server would refuse the order).
        if (atStockLimit) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        // The sale price when there is one, so the cart matches what checkout charges.
        addItem({ id: item.id, name: item.name, price: effectivePrice(item), image_url: item.image_url ?? null, emoji: item.emoji ?? null, customizations: NONE });
    };
    const less = () => {
        Haptics.selectionAsync().catch(() => {});
        decreaseQty(item.id, NONE);
    };

    const r = Math.round(size * 0.37);
    return (
        <Animated.View style={pop}>
            {qty === 0 ? (
                <Animated.View key="add" entering={appear} exiting={leave}>
                    <TouchableOpacity onPress={add} hitSlop={8} activeOpacity={0.85}
                        style={[styles.add, orangeGlow, { width: size, height: size, borderRadius: r }]}
                        accessibilityRole="button" accessibilityLabel={`Add ${item.name} to cart`}>
                        <Ionicons name="add" size={size * 0.5} color="#fff" />
                    </TouchableOpacity>
                </Animated.View>
            ) : (
                <Animated.View key="pill" entering={appear} exiting={leave} style={[styles.pill, { height: size, borderRadius: r, backgroundColor: p.strong }]}>
                    <TouchableOpacity onPress={less} hitSlop={6} style={[styles.btn, { height: size }]} accessibilityRole="button"
                        accessibilityLabel={qty === 1 ? `Remove ${item.name}` : `One less ${item.name}`}>
                        <Ionicons name={qty === 1 ? "trash-outline" : "remove"} size={15} color="#fff" />
                    </TouchableOpacity>
                    <Text style={styles.num} accessibilityLiveRegion="polite">{qty}</Text>
                    <TouchableOpacity onPress={add} hitSlop={6} style={[styles.btn, { height: size }, atStockLimit && styles.off]} accessibilityRole="button"
                        disabled={atStockLimit} accessibilityState={{ disabled: atStockLimit }}
                        accessibilityLabel={atStockLimit ? `No more ${item.name} left` : `One more ${item.name}`}>
                        <Ionicons name="add" size={16} color="#fff" />
                    </TouchableOpacity>
                </Animated.View>
            )}
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    add: { backgroundColor: C.orange, alignItems: "center", justifyContent: "center" },
    pill: { flexDirection: "row", alignItems: "center", backgroundColor: C.ink },
    btn: { width: 30, alignItems: "center", justifyContent: "center" },
    off: { opacity: 0.35 },
    num: { minWidth: 14, textAlign: "center", fontFamily: F.bold, fontSize: 14, color: "#fff" },
});
