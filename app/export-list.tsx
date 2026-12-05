import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Redirect, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, { FadeInDown, ZoomIn } from "react-native-reanimated";

import EventCalendar, { toISODate } from "@/components/EventCalendar";
import ProductImage from "@/components/ProductImage";
import { createServiceRequest } from "@/lib/api";
import { snapExportCategory } from "@/lib/catalog";
import { formatNaira } from "@/lib/format";
import { notify } from "@/lib/notice";
import useAuthStore from "@/store/auth.store";
import { exportCount, useExportStore } from "@/store/export.store";
import { Palette, useTheme, useThemedStyles } from "@/lib/theme";

type IconName = keyof typeof Ionicons.glyphMap;

const ORANGE = "#FD652A";
const INK = "#181C2E";
const GREY = "#5B5B66";
const LINE = "#E8E8EE";
const BG = "#F6F6F8";
const SHIPPING: [string, string, IconName][] = [
    ["Air", "Faster", "airplane-outline"],
    ["Sea", "Cheaper, slower", "boat-outline"],
    ["Not sure", "Advise me", "help-circle-outline"],
];
const digitsOnly = (s: string) => s.replace(/[^\d]/g, "");
// guest_count in the database must be 1–100,000: it holds the number of packs.
const MAX_COUNT = 100000;

/**
 * The export list: products picked in the Export category (with their pack sizes), sent as one
 * quote request (Admin › Requests, service "Export"). No payment here; the business replies with
 * the full price (food, packing, shipping) on WhatsApp or email.
 */
export default function ExportList() {
    const { user, isAuthenticated } = useAuthStore();
    const insets = useSafeAreaInsets();
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const accent = p.dark ? p.orangeText : ORANGE;
    const ink = p.dark ? p.text : INK;

    const items = useExportStore((s) => s.items);
    const setQty = useExportStore((s) => s.setQty);
    const clear = useExportStore((s) => s.clear);

    const [country, setCountry] = useState("");
    const [city, setCity] = useState("");
    const [shipping, setShipping] = useState("Not sure");
    const [date, setDate] = useState<Date | null>(null);
    const [name, setName] = useState(user?.name ?? "");
    const [phone, setPhone] = useState("");
    const [email, setEmail] = useState(user?.email ?? "");
    const [notes, setNotes] = useState("");
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState<{ count: number; country: string } | null>(null);

    if (!isAuthenticated) return <Redirect href="/sign-in" />;

    const tap = () => Haptics.selectionAsync().catch(() => {});
    const count = exportCount(items);
    const priced = items.filter((i) => !i.price_on_request);
    const subtotal = priced.reduce((s, i) => s + i.unit_price * i.quantity, 0);
    const someUnpriced = priced.length < items.length;
    const exportCategory = snapExportCategory();
    const backToShop = () => (exportCategory
        ? router.push({ pathname: "/category/[id]", params: { id: exportCategory.id } })
        : router.replace("/"));

    const send = async () => {
        if (busy) return;
        // Customers abroad: any number with 7+ digits (country code allowed).
        const tel = digitsOnly(phone).length >= 7 ? phone.trim().replace(/\s+/g, " ") : null;
        const mail = email.trim();
        const dest = country.trim();
        const missing = !items.length ? "Your export list is empty. Add products from the Export category first."
            : !dest ? "Which country should we ship to?"
            : !name.trim() ? "Please enter your name."
            : !tel ? "Please enter your WhatsApp or phone number, with the country code."
            : mail && !/^\S+@\S+\.\S+$/.test(mail) ? "Please check your email address, or leave it empty."
            : null;
        if (missing) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
            return notify("A few details missing", missing);
        }
        const place = [city.trim(), dest].filter(Boolean).join(", ");
        const lines = [
            ...items.map((i) => ({
                question: `${i.name}${i.choices.length ? ` (${i.choices.join("; ")})` : ""}`,
                answer: `× ${i.quantity.toLocaleString("en-NG")}${i.price_on_request ? " · price on request" : ` · ${formatNaira(i.unit_price * i.quantity)}`}`,
            })),
            { question: "Ship to", answer: place },
            { question: "Shipping", answer: shipping },
            ...(priced.length ? [{ question: "Food subtotal", answer: `${formatNaira(subtotal)}${someUnpriced ? " + items priced on request" : ""}` }] : []),
        ];
        setBusy(true);
        try {
            await createServiceRequest({
                category_id: exportCategory?.id ?? null,
                subcategory_id: null,
                service: "Export",
                event_type: `Export to ${dest}: ${items.length} product${items.length === 1 ? "" : "s"}`,
                full_name: name.trim(),
                phone: tel!,
                email: mail || null,
                // Needed-by date stands in for the event date (today when they didn't pick one).
                event_date: toISODate(date ?? new Date()),
                end_date: null,
                guest_count: Math.max(1, Math.min(count, MAX_COUNT)),
                budget: 0,
                // address/city/state can't be empty: the destination fills them.
                address: `Ship abroad to ${place}`,
                city: city.trim() || dest,
                state: dest,
                details: notes.trim() || null,
                event_time: null,
                venue_type: null,
                needs: [],
                answers: lines,
            });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            setSent({ count, country: dest });
            clear();
        } catch (e: any) {
            notify("Couldn’t send your request", e.message);
        } finally {
            setBusy(false);
        }
    };

    /* ---------------- Sent ---------------- */
    if (sent) {
        return (
            <SafeAreaView style={[styles.screen, styles.doneBg]}>
                <ScrollView contentContainerStyle={styles.done}>
                    <Animated.View entering={ZoomIn.springify().damping(12)} style={styles.doneBadge}>
                        <Ionicons name="checkmark" size={46} color="#fff" />
                    </Animated.View>
                    <Animated.View entering={FadeInDown.delay(150)} style={{ alignItems: "center", gap: 6 }}>
                        <Text style={styles.doneTitle}>Quote request sent</Text>
                        <Text style={styles.doneText}>Thank you{name.trim() ? `, ${name.trim().split(" ")[0]}` : ""}. We’ll reply with your export quote soon.</Text>
                    </Animated.View>
                    <Animated.View entering={FadeInDown.delay(260)} style={styles.card}>
                        <Text style={styles.eyebrow}>WHAT HAPPENS NEXT</Text>
                        {([
                            ["calculator", "We work out your quote", `${sent.count.toLocaleString("en-NG")} pack${sent.count === 1 ? "" : "s"}, shipped to ${sent.country}`],
                            ["logo-whatsapp", "We send it to you", `On WhatsApp or email (${phone.trim()})`],
                            ["checkmark-done", "You confirm and pay", "Then we pack and ship your order"],
                        ] as [IconName, string, string][]).map(([icon, t, s], i, all) => (
                            <View key={t} style={styles.tlRow}>
                                <View style={{ alignItems: "center" }}>
                                    <View style={styles.tlIcon}><Ionicons name={icon} size={16} color={accent} /></View>
                                    {i < all.length - 1 && <View style={styles.tlLine} />}
                                </View>
                                <View style={{ flex: 1, paddingBottom: i < all.length - 1 ? 14 : 0 }}>
                                    <Text style={styles.tlTitle}>{t}</Text>
                                    <Text style={styles.tlText}>{s}</Text>
                                </View>
                            </View>
                        ))}
                    </Animated.View>
                    <TouchableOpacity style={[styles.btn, { backgroundColor: ORANGE }]} onPress={() => router.replace("/")}>
                        <Ionicons name="storefront-outline" size={18} color="#fff" />
                        <Text style={[styles.btnText, { color: "#fff" }]}>Back to shop</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.btn, styles.btnPlain]} onPress={() => router.replace("/requests")}>
                        <Text style={styles.btnText}>See my requests</Text>
                    </TouchableOpacity>
                </ScrollView>
            </SafeAreaView>
        );
    }

    /* ---------------- List + form ---------------- */
    return (
        <SafeAreaView style={styles.screen} edges={["top"]}>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <View style={styles.head}>
                    <TouchableOpacity style={styles.back} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityLabel="Back">
                        <Ionicons name="chevron-back" size={20} color={ink} />
                    </TouchableOpacity>
                    <Text style={styles.headTitle}>Request export quote</Text>
                </View>

                <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 40 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                    <Field title="Your export list" action={items.length ? { label: "Add more", onPress: backToShop } : undefined}>
                        {items.length ? (
                            <View style={styles.list}>
                                {items.map((i) => (
                                    <View key={i.key} style={styles.line}>
                                        <View style={styles.lineImg}>
                                            <ProductImage imageUrl={i.image_url} className="size-full" resizeMode="cover" />
                                        </View>
                                        <View style={{ flex: 1, gap: 2 }}>
                                            <Text style={styles.lineName} numberOfLines={2}>{i.name}</Text>
                                            {i.choices.length ? <Text style={styles.lineChoices} numberOfLines={3}>{i.choices.join(" · ")}</Text> : null}
                                            <Text style={styles.linePrice}>{i.price_on_request ? "Price on request" : formatNaira(i.unit_price * i.quantity)}</Text>
                                        </View>
                                        <View style={styles.stepper}>
                                            <TouchableOpacity style={styles.stepBtn} onPress={() => { tap(); setQty(i.key, i.quantity - 1); }}
                                                accessibilityLabel={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`}>
                                                <Ionicons name={i.quantity === 1 ? "trash-outline" : "remove"} size={16} color={ink} />
                                            </TouchableOpacity>
                                            <Text style={styles.stepNum}>{i.quantity}</Text>
                                            <TouchableOpacity style={styles.stepBtn} onPress={() => { tap(); setQty(i.key, i.quantity + 1); }} accessibilityLabel={`One more ${i.name}`}>
                                                <Ionicons name="add" size={16} color={ink} />
                                            </TouchableOpacity>
                                        </View>
                                    </View>
                                ))}
                                {priced.length > 0 && (
                                    <View style={styles.subtotal}>
                                        <Text style={styles.subtotalText}>Food subtotal</Text>
                                        <Text style={styles.subtotalText}>{formatNaira(subtotal)}{someUnpriced ? " +" : ""}</Text>
                                    </View>
                                )}
                            </View>
                        ) : (
                            <View style={styles.empty}>
                                <Ionicons name="globe-outline" size={34} color={accent} />
                                <Text style={styles.emptyTitle}>Your export list is empty</Text>
                                <Text style={styles.emptyText}>Pick products and pack sizes in the Export category, then come back here to send your list.</Text>
                                <TouchableOpacity style={[styles.btn, { backgroundColor: ORANGE, marginTop: 6 }]} onPress={backToShop}>
                                    <Text style={[styles.btnText, { color: "#fff" }]}>Browse Export</Text>
                                </TouchableOpacity>
                            </View>
                        )}
                    </Field>

                    {items.length > 0 && (
                        <>
                            <Field title="Ship to which country?">
                                <Input icon="globe-outline" value={country} onChangeText={setCountry} autoCapitalize="words" placeholder="Country, e.g. United Kingdom" maxLength={60} />
                                <Input icon="map-outline" value={city} onChangeText={setCity} autoCapitalize="words" placeholder="City and postcode (optional)" maxLength={80} />
                            </Field>

                            <Field title="How should we ship it?">
                                <View style={styles.shipRow}>
                                    {SHIPPING.map(([label, hint, icon]) => {
                                        const on = shipping === label;
                                        return (
                                            <TouchableOpacity key={label} style={[styles.ship, on && styles.shipOn]} onPress={() => { tap(); setShipping(label); }}
                                                accessibilityRole="radio" accessibilityState={{ checked: on }}>
                                                <Ionicons name={icon} size={20} color={on ? accent : "#9A9AA3"} />
                                                <Text style={styles.shipLabel}>{label}</Text>
                                                <Text style={styles.shipHint}>{hint}</Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            </Field>

                            <Field title="Needed by (optional)">
                                <EventCalendar start={date} onChange={(s) => setDate(s)} emptyText="Pick a date, or leave it empty" />
                            </Field>

                            <Field title="How can we reach you?">
                                <Input icon="person-outline" value={name} onChangeText={setName} autoCapitalize="words" placeholder="Your full name" />
                                <Input icon="logo-whatsapp" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="WhatsApp / phone with country code, e.g. +44 7700 900123" />
                                <Input icon="mail-outline" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" placeholder="Email (optional)" />
                            </Field>

                            <Field title="Notes (optional)" hint="Packaging, labels, delivery address abroad, anything else.">
                                <TextInput
                                    value={notes}
                                    onChangeText={setNotes}
                                    multiline
                                    maxLength={1000}
                                    textAlignVertical="top"
                                    placeholder="e.g. Vacuum-packed, deliver to my door in London"
                                    placeholderTextColor={p.dark ? p.faint : "#A0A0AB"}
                                    style={styles.area}
                                />
                            </Field>

                            <View style={styles.payNote}>
                                <Ionicons name="information-circle" size={18} color={p.dark ? "#8FC8F0" : "#0F3B5F"} />
                                <Text style={styles.payNoteText}>Nothing is paid now. We reply with the full price: food, packing and shipping to your country.</Text>
                            </View>
                        </>
                    )}
                </ScrollView>

                {items.length > 0 && (
                    <View style={[styles.foot, { paddingBottom: Math.max(insets.bottom, 14) }]}>
                        <TouchableOpacity style={[styles.go, busy && { opacity: 0.7 }]} onPress={send} disabled={busy} activeOpacity={0.9}>
                            <Ionicons name="paper-plane" size={18} color="#fff" />
                            <Text style={styles.goText}>{busy ? "Sending…" : "Send quote request"}</Text>
                        </TouchableOpacity>
                    </View>
                )}
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

const Field = ({ title, hint, action, children }: { title: string; hint?: string; action?: { label: string; onPress: () => void }; children: React.ReactNode }) => {
    const styles = useThemedStyles(makeStyles);
    return (
    <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
            <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.label}>{title}</Text>
                {hint ? <Text style={styles.hint}>{hint}</Text> : null}
            </View>
            {action && (
                <TouchableOpacity onPress={action.onPress} hitSlop={8}>
                    <Text style={styles.action}>{action.label}</Text>
                </TouchableOpacity>
            )}
        </View>
        {children}
    </View>
    );
};

const Input = ({ icon, ...props }: { icon: IconName } & React.ComponentProps<typeof TextInput>) => {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    return (
    <View style={styles.inputBox}>
        <Ionicons name={icon} size={18} color="#9A9AA3" />
        <TextInput placeholderTextColor={p.dark ? p.faint : "#A0A0AB"} {...props} style={styles.inputText} />
    </View>
    );
};

const makeStyles = (p: Palette) => {
    // Light keeps the original colours; dark swaps in the palette.
    const d = <T,>(dark: T, light: T) => (p.dark ? dark : light);
    const ink = d(p.text, INK);
    const grey = d(p.muted, GREY);
    const line = d(p.line, LINE);
    const white = d(p.card, "#fff");
    return StyleSheet.create({
    screen: { flex: 1, backgroundColor: d(p.bg, "#fff") },
    head: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
    back: { width: 38, height: 38, borderRadius: 19, backgroundColor: d(p.field, BG), alignItems: "center", justifyContent: "center" },
    headTitle: { fontFamily: "Quicksand-Bold", fontSize: 18, color: ink },
    body: { paddingHorizontal: 16, gap: 22 },
    eyebrow: { fontFamily: "Quicksand-Bold", fontSize: 11, letterSpacing: 1.2, color: grey },

    list: { borderWidth: 1.5, borderColor: line, borderRadius: 18, overflow: "hidden", backgroundColor: white },
    line: { flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderBottomWidth: 1, borderBottomColor: line },
    lineImg: { width: 52, height: 52, borderRadius: 12, overflow: "hidden", backgroundColor: d(p.skeleton, "#FFE8DD") },
    lineName: { fontFamily: "Quicksand-Bold", fontSize: 14.5, lineHeight: 19, color: ink },
    lineChoices: { fontFamily: "Quicksand-SemiBold", fontSize: 12, lineHeight: 16, color: grey },
    linePrice: { fontFamily: "Quicksand-Bold", fontSize: 13.5, color: ink },
    stepper: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: d(p.field, BG), borderRadius: 999, padding: 3 },
    stepBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: white, alignItems: "center", justifyContent: "center" },
    stepNum: { minWidth: 22, textAlign: "center", fontFamily: "Quicksand-Bold", fontSize: 14, color: ink },
    subtotal: { flexDirection: "row", justifyContent: "space-between", padding: 12, backgroundColor: d(p.field, BG) },
    subtotalText: { fontFamily: "Quicksand-Bold", fontSize: 14, color: ink },

    empty: { alignItems: "center", gap: 8, padding: 24, borderRadius: 20, backgroundColor: d(p.field, BG) },
    emptyTitle: { fontFamily: "Quicksand-Bold", fontSize: 17, color: ink },
    emptyText: { fontFamily: "Quicksand-Medium", fontSize: 13.5, lineHeight: 19, color: grey, textAlign: "center" },

    label: { fontFamily: "Quicksand-Bold", fontSize: 17, color: ink },
    hint: { fontFamily: "Quicksand-Medium", fontSize: 13, color: grey },
    action: { fontFamily: "Quicksand-Bold", fontSize: 13.5, color: d(p.orangeText, "#C2410C") },
    shipRow: { flexDirection: "row", gap: 8 },
    ship: { flex: 1, alignItems: "center", gap: 2, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 16, borderWidth: 1.5, borderColor: line, backgroundColor: white },
    shipOn: { borderColor: ORANGE, borderWidth: 2, backgroundColor: d(p.orangeSoft, "#FFF4EE") },
    shipLabel: { fontFamily: "Quicksand-Bold", fontSize: 14, color: ink, marginTop: 2 },
    shipHint: { fontFamily: "Quicksand-SemiBold", fontSize: 11.5, color: grey, textAlign: "center" },
    area: { minHeight: 110, borderWidth: 1.5, borderColor: line, borderRadius: 18, padding: 14, fontFamily: "Quicksand-Medium", fontSize: 15, lineHeight: 21, color: ink, backgroundColor: d(p.field, "#FAFAFB") },
    inputBox: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1.5, borderColor: line, borderRadius: 16, paddingHorizontal: 14, backgroundColor: white, minHeight: 52 },
    inputText: { flex: 1, fontFamily: "Quicksand-SemiBold", fontSize: 15, color: ink, paddingVertical: 12 },
    payNote: { flexDirection: "row", gap: 10, alignItems: "flex-start", padding: 14, borderRadius: 16, backgroundColor: d("rgba(143,200,240,0.12)", "#EAF3FA") },
    payNoteText: { flex: 1, fontFamily: "Quicksand-SemiBold", fontSize: 13, lineHeight: 18, color: d("#8FC8F0", "#0F3B5F") },

    foot: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: line, backgroundColor: d(p.bg, "#fff") },
    go: { flex: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", height: 56, borderRadius: 999, backgroundColor: ORANGE },
    goText: { fontFamily: "Quicksand-Bold", fontSize: 16, color: "#fff" },

    done: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16 },
    doneBadge: { width: 96, height: 96, borderRadius: 48, backgroundColor: "#2F9B65", alignItems: "center", justifyContent: "center" },
    doneTitle: { fontFamily: "Quicksand-Bold", fontSize: 26, color: ink },
    doneText: { fontFamily: "Quicksand-Medium", fontSize: 15, lineHeight: 21, color: grey, textAlign: "center" },
    card: { alignSelf: "stretch", backgroundColor: white, borderRadius: 22, padding: 18, gap: 12, borderWidth: 1, borderColor: line },
    tlRow: { flexDirection: "row", gap: 12 },
    tlIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: d(p.orangeSoft, "#FFF1EA"), alignItems: "center", justifyContent: "center" },
    tlLine: { flex: 1, width: 2, backgroundColor: d("rgba(255,107,44,0.35)", "#FFD9C8"), marginTop: 4 },
    tlTitle: { fontFamily: "Quicksand-Bold", fontSize: 14.5, color: ink },
    tlText: { fontFamily: "Quicksand-Medium", fontSize: 13, color: grey, marginTop: 1 },
    btn: { alignSelf: "stretch", flexDirection: "row", gap: 8, justifyContent: "center", borderRadius: 999, paddingVertical: 16, paddingHorizontal: 20, alignItems: "center" },
    btnText: { fontFamily: "Quicksand-Bold", fontSize: 15, color: ink },
    doneBg: { backgroundColor: d(p.bg, BG) },
    btnPlain: { backgroundColor: white, borderWidth: 1, borderColor: line },
    });
};
