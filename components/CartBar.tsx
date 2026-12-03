import { useEffect, useRef } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";

import { formatNaira } from "@/lib/format";
import { C, F } from "@/lib/theme";
import { useCartStore } from "@/store/cart.store";

const enter = FadeInDown.springify(420).dampingRatio(0.8).reduceMotion(ReduceMotion.System);
const leave = FadeOutDown.duration(180).reduceMotion(ReduceMotion.System);

/**
 * Floating "View cart" bar over the bottom of a shopping screen. Slides up when the first item
 * goes in, bounces whenever something is added, slides away when the cart is empty.
 */
export default function CartBar({ bottom = 12 }: { bottom?: number }) {
    const count = useCartStore((s) => s.items.reduce((n, i) => n + i.quantity, 0));
    const total = useCartStore((s) => s.getTotalPrice());

    const reduce = useReducedMotion();
    const scale = useSharedValue(1);
    const prev = useRef(count);
    useEffect(() => {
        if (count > prev.current && !reduce) {
            scale.set(withSequence(withTiming(1.05, { duration: 110 }), withSpring(1, { duration: 380, dampingRatio: 0.5 })));
        }
        prev.current = count;
    }, [count, reduce, scale]);
    const bounce = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

    if (count === 0) return null;
    return (
        <Animated.View entering={enter} exiting={leave} style={[styles.wrap, { bottom }]} pointerEvents="box-none">
            <Animated.View style={bounce}>
                <TouchableOpacity style={styles.bar} activeOpacity={0.9} onPress={() => router.push("/bag")}
                    accessibilityRole="button" accessibilityLabel={`View cart, ${count} items, ${formatNaira(total)}`}>
                    <View style={styles.count}><Text style={styles.countText}>{count > 99 ? "99+" : count}</Text></View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.label}>View cart</Text>
                        <Text style={styles.sub}>{count} item{count === 1 ? "" : "s"}</Text>
                    </View>
                    <Text style={styles.total}>{formatNaira(total)}</Text>
                    <Ionicons name="arrow-forward" size={18} color="#fff" />
                </TouchableOpacity>
            </Animated.View>
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    wrap: { position: "absolute", left: 16, right: 16 },
    bar: {
        flexDirection: "row", alignItems: "center", gap: 12, height: 62, borderRadius: 22, paddingHorizontal: 12, paddingRight: 18,
        backgroundColor: C.orange, shadowColor: C.orange, shadowOpacity: 0.4, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 8,
    },
    count: { minWidth: 38, height: 38, borderRadius: 13, paddingHorizontal: 6, backgroundColor: C.ink, alignItems: "center", justifyContent: "center" },
    countText: { fontFamily: F.bold, fontSize: 14, color: "#fff" },
    label: { fontFamily: F.hBold, fontSize: 16, color: "#fff" },
    sub: { fontFamily: F.semi, fontSize: 12, color: "rgba(255,255,255,0.85)" },
    total: { fontFamily: F.h, fontSize: 16, color: "#fff" },
});
