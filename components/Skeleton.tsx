import { useEffect } from "react";
import { DimensionValue, StyleProp, View, ViewStyle } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { useTheme } from "@/lib/theme";

/**
 * A soft "loading" shape that gently breathes (a calm pulse, still with "reduce motion" on).
 * Use it where content is about to appear: photos, cards, text lines.
 */
export default function Skeleton({ width, height, radius = 12, style }: {
    width?: DimensionValue; height?: DimensionValue; radius?: number; style?: StyleProp<ViewStyle>;
}) {
    const p = useTheme();
    const reduce = useReducedMotion();
    const glow = useSharedValue(0);
    useEffect(() => {
        if (reduce) return;
        glow.set(withRepeat(withTiming(1, { duration: 750, easing: Easing.inOut(Easing.quad) }), -1, true));
        return () => cancelAnimation(glow);
    }, [reduce, glow]);
    const hi = useAnimatedStyle(() => ({ opacity: glow.value }));

    return (
        <View style={[{ width, height, borderRadius: radius, backgroundColor: p.skeleton, overflow: "hidden" }, style]}>
            <Animated.View style={[{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: p.skeletonHi }, hi]} />
        </View>
    );
}

/** Skeleton of a product card (photo, two text lines, price + button), matching the real card's size. */
export function ProductCardSkeleton({ width = 160 }: { width?: DimensionValue }) {
    const p = useTheme();
    return (
        <View style={{ width, padding: 6, paddingBottom: 10, borderRadius: 24, backgroundColor: p.card, gap: 8 }}>
            <Skeleton height={138} radius={19} />
            <Skeleton height={12} width="85%" radius={6} style={{ marginHorizontal: 4 }} />
            <Skeleton height={12} width="55%" radius={6} style={{ marginHorizontal: 4 }} />
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginHorizontal: 4 }}>
                <Skeleton height={16} width={64} radius={6} />
                <Skeleton height={36} width={36} radius={13} />
            </View>
        </View>
    );
}
