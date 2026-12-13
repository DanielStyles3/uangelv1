import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeIn } from "react-native-reanimated";

import { cachedRestockPlans, daysUntil, getImpactStats, getRestockPlansCached, RestockPlan, useImpactSettings } from "@/lib/growth";
import { F, Palette, useTheme, useThemedStyles } from "@/lib/theme";
import useFetch from "@/lib/useFetch";
import useAuthStore from "@/store/auth.store";

/** True once Home has drawn and settled, so these extras never slow the first paint. */
const useAfterFirstPaint = () => {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        // A moment after the first frame (Home's own data and photos go first).
        const t = setTimeout(() => setReady(true), 800);
        return () => clearTimeout(t);
    }, []);
    return ready;
};

/** "Your restock basket is due today · Order now" (signed-in customers with a basket due by tomorrow). */
export function RestockDueBanner() {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const user = useAuthStore((s) => s.user);
    const ready = useAfterFirstPaint();
    const [plans, setPlans] = useState<RestockPlan[] | undefined>(() => cachedRestockPlans());

    // Lightly cached (5 minutes): checked after Home has drawn and whenever Home comes back into view.
    useFocusEffect(useCallback(() => {
        if (!ready || !user) return;
        let alive = true;
        getRestockPlansCached().then((list) => { if (alive) setPlans(list); });
        return () => { alive = false; };
    }, [ready, user]));

    if (!user || !plans?.length) return null;
    const due = plans.filter((x) => !x.paused && daysUntil(x.next_date) <= 1).sort((a, b) => a.next_date.localeCompare(b.next_date))[0];
    if (!due) return null;
    const when = daysUntil(due.next_date) >= 1 ? "tomorrow" : "today";

    return (
        <Animated.View entering={FadeIn.duration(300)}>
            <TouchableOpacity style={styles.due} onPress={() => router.push("/restock")} activeOpacity={0.85} accessibilityRole="button">
                <View style={styles.dueIcon}><Ionicons name="repeat" size={18} color="#fff" /></View>
                <Text style={styles.dueText} numberOfLines={2}>
                    {due.name ? `“${due.name}”` : "Your restock basket"} is due {when}
                    <Text style={styles.dueCta}>  ·  Order now</Text>
                </Text>
                <Ionicons name="chevron-forward" size={16} color={p.orangeText} />
            </TouchableOpacity>
        </Animated.View>
    );
}

/** "Together we've given N meals · See impact" (hidden when the impact page is off). */
export function ImpactLine() {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const settings = useImpactSettings();
    const ready = useAfterFirstPaint();
    const { data: stats } = useFetch({ fn: getImpactStats, key: "me:impact", skip: !ready || !settings });
    if (!settings) return null;
    const meals = stats?.all_meals ?? 0;

    return (
        <TouchableOpacity style={styles.impact} onPress={() => router.push("/impact")} activeOpacity={0.85} accessibilityRole="link">
            <Ionicons name="heart" size={16} color={p.orange} />
            <Text style={styles.impactText} numberOfLines={1}>
                {meals > 0 ? `Together we've given ${meals.toLocaleString("en-NG")} meals` : "Every order helps feed someone in need"}
            </Text>
            <Text style={styles.impactCta}>See impact</Text>
        </TouchableOpacity>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    due: {
        flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14, padding: 10, paddingRight: 14, borderRadius: 18,
        backgroundColor: p.orangeSoft, borderWidth: 1.5, borderColor: p.dark ? "rgba(255,107,44,0.4)" : "#FFD9C8",
    },
    dueIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: p.orange, alignItems: "center", justifyContent: "center" },
    dueText: { flex: 1, fontFamily: F.bold, fontSize: 13.5, lineHeight: 18, color: p.text },
    dueCta: { color: p.orangeText },

    impact: {
        flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16,
        backgroundColor: p.card, borderWidth: 1, borderColor: p.line,
    },
    impactText: { flex: 1, fontFamily: F.bold, fontSize: 13.5, color: p.text },
    impactCta: { fontFamily: F.bold, fontSize: 13, color: p.orangeText },
});
