import { useState } from "react";
import { Image, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeInDown } from "react-native-reanimated";

import useFetch from "@/lib/useFetch";
import { fromISO, daysUntil, getImpactStats, useImpactSettings } from "@/lib/growth";
import { F, Palette, shadowFor, useTheme, useThemedStyles } from "@/lib/theme";

const n = (v: number) => v.toLocaleString("en-NG");

/**
 * Impact: how many people the customer's orders have fed, everyone's meals together, this month's
 * goal, the next giveaway and photos from the last one (Admin › App settings › Impact).
 */
export default function ImpactScreen() {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const insets = useSafeAreaInsets();
    const settings = useImpactSettings();
    const { data: stats, loading } = useFetch({ fn: getImpactStats, key: "me:impact" });
    const [photo, setPhoto] = useState<string | null>(null);

    const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

    const myMeals = stats?.my_meals ?? 0;
    const myOrders = stats?.my_orders ?? 0;
    const since = stats?.my_since ? new Date(stats.my_since).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : null;
    const goal = settings?.goal ?? 0;
    const month = stats?.month_meals ?? 0;
    const pct = goal > 0 ? Math.min(100, Math.round((month / goal) * 100)) : 0;
    const giveaway = settings?.next_giveaway && /^\d{4}-\d{2}-\d{2}/.test(settings.next_giveaway) && daysUntil(settings.next_giveaway) >= 0
        ? fromISO(settings.next_giveaway).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
        : null;

    const share = () => {
        const message = myMeals > 0
            ? `My orders from U Angel Foods have helped feed ${n(myMeals)} ${myMeals === 1 ? "person" : "people"} in need. Together we've given ${n(stats?.all_meals ?? 0)} meals. Every order helps feed someone: uangelfoods.com`
            : `Every order from U Angel Foods helps feed someone in need. Together we've given ${n(stats?.all_meals ?? 0)} meals so far: uangelfoods.com`;
        Share.share({ message }).catch(() => {});
    };

    // Switched off by the admin (or not set up yet).
    if (settings === null) {
        return (
            <View style={[styles.screen, { paddingTop: insets.top + 12, paddingHorizontal: 20 }]}>
                <TouchableOpacity style={styles.backDark} onPress={back} accessibilityLabel="Back">
                    <Ionicons name="chevron-back" size={20} color={p.text} />
                </TouchableOpacity>
                <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
                    <Ionicons name="heart-outline" size={46} color={p.orangeText} />
                    <Text style={styles.cardTitle}>Every order helps feed someone in need</Text>
                    <Text style={[styles.body, { textAlign: "center" }]}>Our impact page isn’t available right now. Please check back soon.</Text>
                </View>
            </View>
        );
    }

    return (
        <View style={styles.screen}>
            <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
                {/* Big orange header: what YOUR orders did */}
                <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
                    <View style={[styles.glow, { width: 260, height: 260, top: -120, right: -90 }]} />
                    <View style={[styles.glow, { width: 160, height: 160, bottom: -60, left: -50 }]} />
                    <TouchableOpacity style={styles.back} onPress={back} accessibilityLabel="Back">
                        <Ionicons name="chevron-back" size={20} color="#fff" />
                    </TouchableOpacity>
                    {myMeals > 0 ? (
                        <View style={{ marginTop: 18 }}>
                            <Text style={styles.eyebrow}>YOUR ORDERS HAVE FED</Text>
                            <Text style={styles.big}>{n(myMeals)}</Text>
                            <Text style={styles.bigLabel}>{myMeals === 1 ? "person" : "people"}</Text>
                            <Text style={styles.headSub}>
                                from {n(myOrders)} order{myOrders === 1 ? "" : "s"}{since ? ` since ${since}` : ""}
                            </Text>
                        </View>
                    ) : (
                        <View style={{ marginTop: 18, gap: 8 }}>
                            <Ionicons name="heart" size={34} color="#fff" />
                            <Text style={styles.headTitle}>{loading ? "Loading your impact…" : "Every order helps feed someone in need"}</Text>
                            {!loading && (
                                <>
                                    <Text style={styles.headSub}>When you order from U Angel Foods, part of it goes to feeding people who need it most.</Text>
                                    <TouchableOpacity style={styles.headBtn} onPress={() => router.push("/search")} activeOpacity={0.85}>
                                        <Text style={styles.headBtnText}>Start shopping</Text>
                                        <Ionicons name="arrow-forward" size={16} color="#FD652A" />
                                    </TouchableOpacity>
                                </>
                            )}
                        </View>
                    )}
                </View>

                <View style={{ paddingHorizontal: 20, gap: 16, marginTop: 20 }}>
                    {/* Everyone together */}
                    <Animated.View entering={FadeInDown.delay(80)} style={styles.card}>
                        <View style={styles.statRow}>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.label}>EVERYONE TOGETHER</Text>
                                <Text style={styles.stat}>{stats ? n(stats.all_meals) : "…"} <Text style={styles.statUnit}>meals</Text></Text>
                            </View>
                            {giveaway && (
                                <View style={{ alignItems: "flex-end" }}>
                                    <Text style={styles.label}>NEXT GIVEAWAY</Text>
                                    <Text style={styles.giveaway}>{giveaway}</Text>
                                </View>
                            )}
                        </View>
                        {goal > 0 && (
                            <View style={{ gap: 8 }}>
                                <View style={styles.track}><View style={[styles.fill, { width: `${Math.max(pct, 2)}%` }]} /></View>
                                <Text style={styles.body}>
                                    {pct}% of {settings?.goal_label ?? "this month"}’s goal: {n(goal)} meals{settings?.place ? ` for ${settings.place}` : ""}
                                </Text>
                            </View>
                        )}
                    </Animated.View>

                    {/* Photos from the last giveaway */}
                    {!!settings?.photos.length && (
                        <Animated.View entering={FadeInDown.delay(160)} style={styles.card}>
                            <Text style={styles.cardTitle}>From our last giveaway</Text>
                            <View style={styles.grid}>
                                {settings.photos.slice(0, 9).map((url) => (
                                    <Pressable key={url} style={styles.gridItem} onPress={() => setPhoto(url)} accessibilityRole="imagebutton" accessibilityLabel="View photo">
                                        <Image source={{ uri: url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                                    </Pressable>
                                ))}
                            </View>
                        </Animated.View>
                    )}

                    {!!settings?.quote && (
                        <Animated.View entering={FadeInDown.delay(220)} style={styles.quote}>
                            <Ionicons name="chatbox-ellipses" size={20} color={p.orangeText} />
                            <Text style={styles.quoteText}>“{settings.quote}”</Text>
                        </Animated.View>
                    )}

                    <TouchableOpacity style={styles.share} onPress={share} activeOpacity={0.85} accessibilityRole="button">
                        <Ionicons name="share-social" size={18} color="#fff" />
                        <Text style={styles.shareText}>Share my impact</Text>
                    </TouchableOpacity>
                    <Text style={styles.foot}>U Are An Angel. Thank you for every order.</Text>
                </View>
            </ScrollView>

            <Modal visible={!!photo} transparent animationType="fade" onRequestClose={() => setPhoto(null)} statusBarTranslucent>
                <Pressable style={styles.photoBackdrop} onPress={() => setPhoto(null)} accessibilityLabel="Close photo">
                    {photo && <Image source={{ uri: photo }} style={{ width: "100%", height: "80%" }} resizeMode="contain" />}
                </Pressable>
            </Modal>
        </View>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    screen: { flex: 1, backgroundColor: p.dark ? p.bg : "#F7F7F9" },
    header: { backgroundColor: "#FD652A", paddingHorizontal: 20, paddingBottom: 30, borderBottomLeftRadius: 32, borderBottomRightRadius: 32, overflow: "hidden" },
    glow: { position: "absolute", borderRadius: 999, backgroundColor: "rgba(255,255,255,0.10)" },
    back: { width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(255,255,255,0.22)", alignItems: "center", justifyContent: "center" },
    backDark: { width: 38, height: 38, borderRadius: 19, backgroundColor: p.field, alignItems: "center", justifyContent: "center" },
    eyebrow: { fontFamily: F.bold, fontSize: 12, letterSpacing: 1.6, color: "rgba(255,255,255,0.85)" },
    big: { fontFamily: F.h, fontSize: 64, lineHeight: 70, color: "#fff", marginTop: 4 },
    bigLabel: { fontFamily: F.hBold, fontSize: 24, color: "#fff", marginTop: -6 },
    headTitle: { fontFamily: F.h, fontSize: 26, lineHeight: 31, color: "#fff" },
    headSub: { fontFamily: F.semi, fontSize: 14, lineHeight: 20, color: "rgba(255,255,255,0.9)", marginTop: 6 },
    headBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: "#fff", borderRadius: 999, paddingHorizontal: 18, paddingVertical: 11, marginTop: 8 },
    headBtnText: { fontFamily: F.bold, fontSize: 14.5, color: "#FD652A" },

    card: { backgroundColor: p.card, borderRadius: 24, padding: 18, gap: 14, ...shadowFor(p) },
    cardTitle: { fontFamily: F.hBold, fontSize: 18, color: p.text, textAlign: "left" },
    statRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
    label: { fontFamily: F.bold, fontSize: 11, letterSpacing: 1.3, color: p.muted },
    stat: { fontFamily: F.h, fontSize: 30, color: p.text, marginTop: 2 },
    statUnit: { fontFamily: F.hBold, fontSize: 16, color: p.muted },
    giveaway: { fontFamily: F.hBold, fontSize: 18, color: p.orangeText, marginTop: 4 },
    track: { height: 10, borderRadius: 5, backgroundColor: p.dark ? p.field : "#F1E7DF", overflow: "hidden" },
    fill: { height: 10, borderRadius: 5, backgroundColor: p.orange },
    body: { fontFamily: F.semi, fontSize: 13.5, lineHeight: 19, color: p.muted },

    grid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    gridItem: { width: "32%", aspectRatio: 1, borderRadius: 14, overflow: "hidden", backgroundColor: p.skeleton },
    quote: { flexDirection: "row", gap: 10, padding: 16, borderRadius: 20, backgroundColor: p.orangeSoft },
    quoteText: { flex: 1, fontFamily: F.semi, fontSize: 15, lineHeight: 22, fontStyle: "italic", color: p.text },

    share: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", height: 54, borderRadius: 999, backgroundColor: p.dark ? p.orange : "#181C2E" },
    shareText: { fontFamily: F.bold, fontSize: 16, color: "#fff" },
    foot: { fontFamily: F.medium, fontSize: 12.5, color: p.faint, textAlign: "center" },
    photoBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", alignItems: "center", justifyContent: "center" },
});
