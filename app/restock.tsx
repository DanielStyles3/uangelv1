import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, { FadeInDown } from "react-native-reanimated";

import EventCalendar from "@/components/EventCalendar";
import ProductImage from "@/components/ProductImage";
import { warmCatalog } from "@/lib/catalog";
import { formatNaira } from "@/lib/format";
import {
    addDays, cachedRestockPlans, daysUntil, deleteRestockPlan, dueLabel, fromISO, getRestockPlans, MAX_RESTOCK_PLANS, RESTOCK_FREQUENCIES,
    RestockItem, restockEstimate, restockItemState, RestockPlan, restockToCart, todayISO, toISO, updateRestockPlan,
} from "@/lib/growth";
import { notify } from "@/lib/notice";
import { F, Palette, shadowFor, useTheme, useThemedStyles } from "@/lib/theme";
import useAuthStore from "@/store/auth.store";
import { useCartStore } from "@/store/cart.store";

const freqLabel = (days: number) => RESTOCK_FREQUENCIES.find((f) => f.days === days)?.label ?? `Every ${days} days`;

/**
 * My restock baskets: saved carts that come round every week / 2 weeks / month. Nothing is charged
 * automatically: "Order now" loads the basket into the cart at today's prices and they pay as usual.
 */
export default function RestockScreen() {
    const { isAuthenticated } = useAuthStore();
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const [plans, setPlans] = useState<RestockPlan[] | null>(() => cachedRestockPlans() ?? null);
    const [unavailable, setUnavailable] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    // Re-render once the fresh shop copy (today's prices, sold-out items) has arrived.
    const [, setPricesAt] = useState(0);

    const load = useCallback(async () => {
        try {
            setPlans(await getRestockPlans());
            setUnavailable(false);
        } catch {
            setUnavailable(true);
            setPlans((cur) => cur ?? []);
        }
    }, []);

    useEffect(() => {
        // Fetching on mount is what this effect is for; state is only set after the await.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        load();
        warmCatalog().then(() => setPricesAt(Date.now()));
    }, [load]);

    if (!isAuthenticated) return <Redirect href="/sign-in" />;

    const replace = (plan: RestockPlan) => setPlans((cur) => (cur ?? []).map((x) => (x.id === plan.id ? plan : x)));
    const remove = (id: string) => setPlans((cur) => (cur ?? []).filter((x) => x.id !== id));

    return (
        <SafeAreaView style={styles.screen} edges={["top"]}>
            <View style={styles.head}>
                <TouchableOpacity style={styles.back} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityLabel="Back">
                    <Ionicons name="chevron-back" size={20} color={p.text} />
                </TouchableOpacity>
                <Text style={styles.headTitle}>My restock baskets</Text>
            </View>

            <ScrollView
                contentContainerStyle={styles.body}
                showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={p.orange} colors={[p.orange]} />}
            >
                <View style={styles.intro}>
                    <Ionicons name="information-circle" size={18} color={p.dark ? "#8FC8F0" : "#0F3B5F"} />
                    <Text style={styles.introText}>
                        We remind you when a basket is due. Nothing is charged automatically: tap Order now, check your cart and pay as usual.
                    </Text>
                </View>

                {plans === null ? (
                    <View style={{ paddingVertical: 60, alignItems: "center" }}><ActivityIndicator color={p.orange} /></View>
                ) : plans.length === 0 ? (
                    <View style={styles.empty}>
                        <View style={styles.emptyIcon}><Ionicons name="repeat" size={34} color={p.orangeText} /></View>
                        <Text style={styles.emptyTitle}>{unavailable ? "Restock baskets are coming soon" : "No restock baskets yet"}</Text>
                        <Text style={styles.emptyText}>
                            {unavailable
                                ? "We couldn’t load your baskets. Check your connection and pull down to try again."
                                : "Fill your cart with things you buy often, then tap “Buy these often?” in your cart to save it as a basket."}
                        </Text>
                        <TouchableOpacity style={styles.primary} onPress={() => router.push("/search")} activeOpacity={0.85}>
                            <Ionicons name="storefront-outline" size={18} color="#fff" />
                            <Text style={styles.primaryText}>Start shopping</Text>
                        </TouchableOpacity>
                    </View>
                ) : (
                    <>
                        {plans.map((plan, i) => (
                            <Animated.View key={plan.id} entering={FadeInDown.delay(Math.min(i, 5) * 60).duration(320)}>
                                <PlanCard plan={plan} onChanged={replace} onDeleted={remove} />
                            </Animated.View>
                        ))}
                        <Text style={styles.footNote}>
                            {plans.length >= MAX_RESTOCK_PLANS
                                ? `You have the most baskets you can keep (${MAX_RESTOCK_PLANS}).`
                                : "To add another basket, fill your cart and tap “Buy these often?”."}
                        </Text>
                    </>
                )}
            </ScrollView>
        </SafeAreaView>
    );
}

function PlanCard({ plan, onChanged, onDeleted }: { plan: RestockPlan; onChanged: (p: RestockPlan) => void; onDeleted: (id: string) => void }) {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const [busy, setBusy] = useState<string | null>(null);
    const [picking, setPicking] = useState(false);
    const [draft, setDraft] = useState<RestockItem[] | null>(null);   // editing items
    const cartCount = useCartStore((s) => s.items.length);

    const n = daysUntil(plan.next_date);
    const due = !plan.paused && n <= 0;
    const items = draft ?? plan.items;
    const estimate = restockEstimate(items);

    const run = async (what: string, fn: () => Promise<void>) => {
        if (busy) return;
        setBusy(what);
        try { await fn(); } catch (e: any) { notify("Couldn’t update the basket", e.message); } finally { setBusy(null); }
    };
    const save = (changes: Parameters<typeof updateRestockPlan>[1]) => run(Object.keys(changes)[0], async () => onChanged(await updateRestockPlan(plan.id, changes)));

    const orderNow = () => {
        const { lines, skipped } = restockToCart(plan.items);
        if (!lines.length) return notify("Nothing to order right now", "Everything in this basket is sold out or no longer in the shop. Edit the basket or try again later.");
        const go = (mode: "replace" | "add") => run("order", async () => {
            const cart = useCartStore.getState();
            if (mode === "replace") cart.clearCart();
            for (const l of lines) cart.addItem(l.item, l.quantity);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            // The next one comes round from today. Best effort: the cart is already filled.
            try {
                onChanged(await updateRestockPlan(plan.id, { next_date: addDays(todayISO(), plan.frequency_days), last_ordered_at: new Date().toISOString() }));
            } catch (e) { console.log("restock next date", e); }
            router.push("/bag");
            if (skipped.length) {
                setTimeout(() => notify("Some items were left out", `${skipped.join(", ")} ${skipped.length === 1 ? "is" : "are"} sold out or no longer in the shop, so we didn’t add ${skipped.length === 1 ? "it" : "them"}.`), 500);
            }
        });
        if (!cartCount) return go("replace");
        notify("Your cart already has items", "Add this basket to them, or replace your cart with it?", [
            { text: "Add to my cart", onPress: () => go("add") },
            { text: "Replace my cart", onPress: () => go("replace") },
            { text: "Cancel", style: "cancel" },
        ]);
    };

    const skip = () => {
        let next = addDays(plan.next_date, plan.frequency_days);
        while (daysUntil(next) < 0) next = addDays(next, plan.frequency_days);
        notify("Skip this one?", `The next one will be ${dueLabel(next).replace(/^Due /, "")}.`, [
            { text: "Cancel", style: "cancel" },
            { text: "Skip", onPress: () => save({ next_date: next }) },
        ]);
    };

    const confirmDelete = () => notify("Delete this basket?", `“${plan.name}” will be removed. You can’t undo this.`, [
        { text: "Keep it", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => run("delete", async () => { await deleteRestockPlan(plan.id); onDeleted(plan.id); }) },
    ]);

    const setQty = (index: number, qty: number) => setDraft((cur) => {
        const list = [...(cur ?? plan.items)];
        if (qty < 1) list.splice(index, 1); else list[index] = { ...list[index], quantity: Math.min(qty, 999) };
        return list;
    });
    const saveDraft = () => {
        if (!draft) return;
        if (!draft.length) {
            return notify("Basket is empty", "Delete the whole basket instead?", [
                { text: "Keep editing", style: "cancel" },
                { text: "Delete basket", style: "destructive", onPress: () => run("delete", async () => { await deleteRestockPlan(plan.id); onDeleted(plan.id); }) },
            ]);
        }
        run("items", async () => { onChanged(await updateRestockPlan(plan.id, { items: draft })); setDraft(null); });
    };

    return (
        <View style={[styles.card, due && styles.cardDue, plan.paused && { opacity: 0.85 }]}>
            {/* Top: name, frequency, next date */}
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
                <View style={[styles.planIcon, plan.paused && { backgroundColor: p.faint }]}>
                    <Ionicons name={plan.paused ? "pause" : "repeat"} size={20} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={styles.planName} numberOfLines={2}>{plan.name}</Text>
                    <Text style={styles.planMeta}>{freqLabel(plan.frequency_days)}</Text>
                </View>
                <View style={[styles.duePill, due ? { backgroundColor: p.orange } : plan.paused ? { backgroundColor: p.field } : null]}>
                    <Text style={[styles.duePillText, due && { color: "#fff" }]} numberOfLines={1}>
                        {plan.paused ? "Paused" : n === 0 ? "Due today" : n < 0 ? "Due now" : n === 1 ? "Tomorrow" : `In ${n} days`}
                    </Text>
                </View>
            </View>

            {!plan.paused && (
                <View style={styles.nextRow}>
                    <Ionicons name="calendar-outline" size={15} color={p.orangeText} />
                    <Text style={styles.nextText}>Next: {dueLabel(plan.next_date)}</Text>
                </View>
            )}

            {/* Items */}
            <View style={styles.items}>
                {items.map((it, i) => {
                    const state = restockItemState(it);
                    return (
                        <View key={`${it.menu_id}-${i}`} style={[styles.itemRow, i < items.length - 1 && styles.itemDivider]}>
                            <View style={styles.thumb}><ProductImage imageUrl={it.image_url} className="size-full" resizeMode="cover" /></View>
                            <View style={{ flex: 1 }}>
                                <Text style={[styles.itemName, state !== "ok" && { color: p.faint }]} numberOfLines={2}>{it.name}</Text>
                                {state !== "ok" ? (
                                    <Text style={styles.itemWarn}>{state === "removed" ? "No longer in the shop" : "Sold out right now"}</Text>
                                ) : (it.customizations ?? []).length > 0 ? (
                                    <Text style={styles.itemSub} numberOfLines={1}>+ {(it.customizations ?? []).map((c) => c.name).join(", ")}</Text>
                                ) : null}
                            </View>
                            {draft ? (
                                <View style={styles.stepper}>
                                    <TouchableOpacity style={styles.stepBtn} onPress={() => setQty(i, it.quantity - 1)} accessibilityLabel={it.quantity === 1 ? `Remove ${it.name}` : `One less ${it.name}`}>
                                        <Ionicons name={it.quantity === 1 ? "trash-outline" : "remove"} size={15} color={p.text} />
                                    </TouchableOpacity>
                                    <Text style={styles.stepNum}>{it.quantity}</Text>
                                    <TouchableOpacity style={styles.stepBtn} onPress={() => setQty(i, it.quantity + 1)} accessibilityLabel={`One more ${it.name}`}>
                                        <Ionicons name="add" size={15} color={p.text} />
                                    </TouchableOpacity>
                                </View>
                            ) : (
                                <Text style={styles.itemQty}>× {it.quantity}</Text>
                            )}
                        </View>
                    );
                })}
                {!items.length && <Text style={[styles.itemSub, { padding: 12 }]}>No items left in this basket.</Text>}
            </View>

            <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Estimated at today’s prices</Text>
                <Text style={styles.totalValue}>{formatNaira(estimate)}</Text>
            </View>
            <Text style={styles.totalHint}>Plus delivery. You see the final amount in your cart.</Text>

            {draft ? (
                <View style={styles.btnRow}>
                    <TouchableOpacity style={[styles.ghost, { flex: 1 }]} onPress={() => setDraft(null)} disabled={!!busy}>
                        <Text style={styles.ghostText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.primary, { flex: 1, marginTop: 0 }]} onPress={saveDraft} disabled={!!busy}>
                        {busy === "items" ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Save changes</Text>}
                    </TouchableOpacity>
                </View>
            ) : (
                <>
                    <TouchableOpacity style={[styles.primary, { marginTop: 4 }]} onPress={orderNow} disabled={!!busy} activeOpacity={0.85}>
                        {busy === "order" ? <ActivityIndicator color="#fff" /> : <>
                            <Ionicons name="bag-add" size={18} color="#fff" />
                            <Text style={styles.primaryText}>Order now</Text>
                        </>}
                    </TouchableOpacity>
                    <View style={styles.actions}>
                        {!plan.paused && <Action icon="play-skip-forward-outline" label="Skip this one" onPress={skip} busy={busy === "next_date"} />}
                        {!plan.paused && <Action icon="calendar-outline" label={picking ? "Close" : "Change date"} onPress={() => setPicking((v) => !v)} />}
                        <Action icon="create-outline" label="Edit items" onPress={() => { setPicking(false); setDraft(plan.items); }} />
                        <Action icon={plan.paused ? "play-outline" : "pause-outline"} label={plan.paused ? "Resume" : "Pause"} busy={busy === "paused"}
                            onPress={() => save(plan.paused && daysUntil(plan.next_date) < 0 ? { paused: false, next_date: todayISO() } : { paused: !plan.paused })} />
                        <Action icon="trash-outline" label="Delete" danger onPress={confirmDelete} busy={busy === "delete"} />
                    </View>
                    {picking && (
                        <View style={{ marginTop: 6, gap: 8 }}>
                            <EventCalendar
                                start={daysUntil(plan.next_date) >= 0 ? fromISO(plan.next_date) : null}
                                onChange={(d) => { if (d) { setPicking(false); save({ next_date: toISO(d) }); } }}
                                emptyText="Pick the next delivery date"
                            />
                        </View>
                    )}
                </>
            )}
        </View>
    );
}

function Action({ icon, label, onPress, danger, busy }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; danger?: boolean; busy?: boolean }) {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const color = danger ? p.danger : p.text;
    return (
        <TouchableOpacity style={[styles.action, danger && { backgroundColor: p.dangerSoft }]} onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={label}>
            {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={icon} size={15} color={color} />}
            <Text style={[styles.actionText, { color }]}>{label}</Text>
        </TouchableOpacity>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    screen: { flex: 1, backgroundColor: p.bg },
    head: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
    back: { width: 38, height: 38, borderRadius: 19, backgroundColor: p.field, alignItems: "center", justifyContent: "center" },
    headTitle: { fontFamily: F.bold, fontSize: 18, color: p.text },
    body: { paddingHorizontal: 16, paddingBottom: 40, gap: 16 },

    intro: { flexDirection: "row", gap: 10, alignItems: "flex-start", padding: 14, borderRadius: 16, backgroundColor: p.dark ? "rgba(143,200,240,0.12)" : "#EAF3FA" },
    introText: { flex: 1, fontFamily: F.semi, fontSize: 13, lineHeight: 18, color: p.dark ? "#8FC8F0" : "#0F3B5F" },

    empty: { alignItems: "center", gap: 10, padding: 24, borderRadius: 24, backgroundColor: p.dark ? p.card : "#FBF7F4", marginTop: 10 },
    emptyIcon: { width: 76, height: 76, borderRadius: 38, backgroundColor: p.orangeSoft, alignItems: "center", justifyContent: "center", marginBottom: 4 },
    emptyTitle: { fontFamily: F.bold, fontSize: 18, color: p.text, textAlign: "center" },
    emptyText: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: p.muted, textAlign: "center" },
    footNote: { fontFamily: F.medium, fontSize: 12.5, color: p.faint, textAlign: "center" },

    card: { backgroundColor: p.card, borderRadius: 24, padding: 16, gap: 12, ...shadowFor(p), borderWidth: 1, borderColor: p.dark ? p.line : "transparent" },
    cardDue: { borderWidth: 2, borderColor: p.orange },
    planIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: p.orange, alignItems: "center", justifyContent: "center" },
    planName: { fontFamily: F.hBold, fontSize: 17, color: p.text },
    planMeta: { fontFamily: F.semi, fontSize: 13, color: p.muted, marginTop: 2 },
    duePill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: p.orangeSoft, maxWidth: 110 },
    duePillText: { fontFamily: F.bold, fontSize: 12, color: p.orangeText },
    nextRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    nextText: { fontFamily: F.bold, fontSize: 13.5, color: p.text },

    items: { borderRadius: 16, borderWidth: 1, borderColor: p.line, overflow: "hidden" },
    itemRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10 },
    itemDivider: { borderBottomWidth: 1, borderBottomColor: p.line },
    thumb: { width: 44, height: 44, borderRadius: 12, overflow: "hidden", backgroundColor: p.skeleton },
    itemName: { fontFamily: F.bold, fontSize: 14, color: p.text },
    itemSub: { fontFamily: F.medium, fontSize: 12, color: p.muted, marginTop: 1 },
    itemWarn: { fontFamily: F.bold, fontSize: 12, color: p.danger, marginTop: 1 },
    itemQty: { fontFamily: F.bold, fontSize: 14, color: p.text },
    stepper: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: p.field, borderRadius: 999, padding: 3 },
    stepBtn: { width: 30, height: 30, borderRadius: 15, backgroundColor: p.card, alignItems: "center", justifyContent: "center" },
    stepNum: { minWidth: 22, textAlign: "center", fontFamily: F.bold, fontSize: 14, color: p.text },

    totalRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    totalLabel: { fontFamily: F.semi, fontSize: 13.5, color: p.muted },
    totalValue: { fontFamily: F.h, fontSize: 19, color: p.text },
    totalHint: { fontFamily: F.medium, fontSize: 12, color: p.faint, marginTop: -8 },

    primary: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", height: 50, borderRadius: 999, backgroundColor: p.orange, paddingHorizontal: 22, marginTop: 8 },
    primaryText: { fontFamily: F.bold, fontSize: 15.5, color: "#fff" },
    ghost: { height: 50, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: p.field },
    ghostText: { fontFamily: F.bold, fontSize: 15, color: p.text },
    btnRow: { flexDirection: "row", gap: 10 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    action: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, height: 36, borderRadius: 999, backgroundColor: p.field },
    actionText: { fontFamily: F.bold, fontSize: 12.5 },
});
