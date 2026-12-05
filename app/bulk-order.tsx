import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, { FadeInDown, ZoomIn } from "react-native-reanimated";

import EventCalendar, { toISODate } from "@/components/EventCalendar";
import ProductImage from "@/components/ProductImage";
import StatePicker from "@/components/StatePicker";
import { createServiceRequest } from "@/lib/api";
import { snapCategory, snapProduct } from "@/lib/catalog";
import { formatNigerianPhone, normalizeNigerianPhone } from "@/lib/format";
import { notify } from "@/lib/notice";
import { cachedCategory, cachedProduct } from "@/lib/productCache";
import useAuthStore from "@/store/auth.store";
import { Palette, useTheme, useThemedStyles } from "@/lib/theme";

type IconName = keyof typeof Ionicons.glyphMap;
type Delivery = "nigeria" | "export";

const ORANGE = "#FD652A";
const INK = "#181C2E";
const GREY = "#5B5B66";
const LINE = "#E8E8EE";
const BG = "#F6F6F8";
const UNITS = ["Pieces", "Packs", "Cartons", "Crates", "Bags", "Kg"];
const digitsOnly = (s: string) => s.replace(/[^\d]/g, "");
// guest_count in the database must be 1–100,000; the real quantity also goes in the details.
const MAX_COUNT = 100000;

/**
 * Bulk & export order request: cartons of drinks, bags of foodstuff, small chops for events,
 * goods to ship abroad. No payment here; saved as a request (Admin › Requests, My requests)
 * and we reply with a quote on WhatsApp or phone.
 * Opened with ?productId= (a product to prefill) or ?product= (just a name).
 */
export default function BulkOrder() {
    const params = useLocalSearchParams<{ productId?: string; product?: string }>();
    const { user, isAuthenticated } = useAuthStore();
    const insets = useSafeAreaInsets();
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    // Light keeps the original colours; dark uses the palette's.
    const accent = p.dark ? p.orangeText : ORANGE;

    // The product they came from (instant copies only; no network needed for a name and photo).
    const [productId, setProductId] = useState(params.productId ?? "");
    const item = cachedProduct(productId) ?? snapProduct(productId);
    const sub = item ? cachedCategory(item.category_id) ?? snapCategory(item.category_id) : undefined;

    const [what, setWhat] = useState(params.product ?? "");
    const [qty, setQty] = useState("");
    const [unit, setUnit] = useState("Cartons");
    const [delivery, setDelivery] = useState<Delivery>("nigeria");
    const [state, setState] = useState(user?.state ?? "Lagos");
    const [city, setCity] = useState(user?.city ?? "");
    const [country, setCountry] = useState("");
    const [date, setDate] = useState<Date | null>(null);
    const [name, setName] = useState(user?.name ?? "");
    const [phone, setPhone] = useState(formatNigerianPhone(user?.phone));
    const [email, setEmail] = useState(user?.email ?? "");
    const [notes, setNotes] = useState("");
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState(false);

    if (!isAuthenticated) return <Redirect href="/sign-in" />;

    const tap = () => Haptics.selectionAsync().catch(() => {});
    const quantity = Number(digitsOnly(qty)) || 0;
    const productName = (item?.name ?? what).trim();
    const exporting = delivery === "export";

    const send = async () => {
        // Nigeria: a Nigerian number. Export: any number with 7+ digits (country code allowed).
        const tel = exporting
            ? (digitsOnly(phone).length >= 7 ? phone.trim().replace(/\s+/g, " ") : null)
            : normalizeNigerianPhone(phone);
        const mail = email.trim();
        const missing = !productName ? "What would you like to order?"
            : !quantity ? "How many do you need?"
            : exporting && !country.trim() ? "Which country should we ship to?"
            : !exporting && (!city.trim() || !state) ? "Please tell us where to deliver (city/area and state)."
            : !date ? "Please pick the date you need it by."
            : !name.trim() ? "Please enter your name."
            : !tel ? (exporting ? "Please enter a valid phone number, with the country code." : "Please enter a valid Nigerian phone number, e.g. 0803 123 4567.")
            : mail && !/^\S+@\S+\.\S+$/.test(mail) ? "Please check your email address, or leave it empty."
            : null;
        if (missing) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
            return notify("A few details missing", missing);
        }
        const dest = country.trim();
        const place = exporting ? dest : [city.trim(), state].join(", ");
        const lines = [
            { question: "Product", answer: productName },
            { question: "Quantity", answer: `${quantity.toLocaleString("en-NG")} ${unit}` },
            { question: "Delivery", answer: exporting ? "Export abroad" : "Within Nigeria" },
            { question: "Destination", answer: place },
            notes.trim() ? { question: "Notes", answer: notes.trim() } : null,
        ].filter((l): l is { question: string; answer: string } => !!l);
        setBusy(true);
        try {
            await createServiceRequest({
                category_id: sub?.parent_id ?? sub?.id ?? null,
                subcategory_id: sub?.id ?? null,
                service: "Bulk & Export",
                event_type: exporting ? `Export order: ${productName} → ${dest}` : `Bulk order: ${productName}`,
                full_name: name.trim(),
                phone: tel!,
                email: mail || null,
                // Needed-by date stands in for the event date.
                event_date: toISODate(date!),
                end_date: null,
                guest_count: Math.min(quantity, MAX_COUNT),
                budget: 0,
                // address/city/state can't be empty: for export, the country fills them.
                address: exporting ? `Ship abroad to ${dest}` : city.trim(),
                city: exporting ? dest : city.trim(),
                state: exporting ? dest : state,
                details: lines.map((l) => `${l.question}: ${l.answer}`).join("\n"),
                event_time: null,
                venue_type: null,
                needs: [],
                answers: lines,
            });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            setSent(true);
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
                        <Text style={styles.doneTitle}>Request sent</Text>
                        <Text style={styles.doneText}>Thank you{name.trim() ? `, ${name.trim().split(" ")[0]}` : ""}. We’ll reply with a quote on WhatsApp/phone soon.</Text>
                    </Animated.View>
                    <Animated.View entering={FadeInDown.delay(260)} style={styles.card}>
                        <Text style={styles.eyebrow}>WHAT HAPPENS NEXT</Text>
                        {([
                            ["calculator", "We work out your quote", `${quantity.toLocaleString("en-NG")} ${unit} of ${productName}`],
                            ["logo-whatsapp", "We send it to you", `On WhatsApp or a call (${exporting ? phone.trim() : formatNigerianPhone(phone)})`],
                            ["checkmark-done", "You confirm and pay", "Then we pack and deliver by your date"],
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

    /* ---------------- Form ---------------- */
    return (
        <SafeAreaView style={styles.screen} edges={["top"]}>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <View style={styles.head}>
                    <TouchableOpacity style={styles.back} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityLabel="Back">
                        <Ionicons name="chevron-back" size={20} color={p.dark ? p.text : INK} />
                    </TouchableOpacity>
                    <Text style={styles.headTitle}>Bulk & export order</Text>
                </View>

                <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 40 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                    <Text style={styles.intro}>Cartons of drinks, bags of foodstuff, small chops for events or goods to ship abroad. Tell us what you need and we’ll send you a quote.</Text>

                    <Field title="What do you need?">
                        {item ? (
                            <View style={styles.prod}>
                                <View style={styles.prodImg}>
                                    <ProductImage imageUrl={item.image_url} className="size-full" resizeMode="cover" />
                                </View>
                                <Text style={styles.prodName} numberOfLines={2}>{item.name}</Text>
                                <TouchableOpacity
                                    style={styles.prodX}
                                    onPress={() => { tap(); setWhat(""); setProductId(""); }}
                                    accessibilityLabel="Remove product"
                                >
                                    <Ionicons name="close" size={16} color={p.dark ? p.text : INK} />
                                </TouchableOpacity>
                            </View>
                        ) : (
                            <Input icon="cube-outline" value={what} onChangeText={setWhat} placeholder="e.g. Coca-Cola 50cl, rice, small chops" maxLength={120} />
                        )}
                    </Field>

                    <Field title="How many?">
                        <Input icon="layers-outline" value={qty} onChangeText={(v) => setQty(digitsOnly(v).slice(0, 7))} keyboardType="numeric" placeholder="e.g. 50" />
                        <View style={styles.chips}>
                            {UNITS.map((u) => (
                                <TouchableOpacity key={u} style={[styles.chip, unit === u && styles.chipOn]} onPress={() => { tap(); setUnit(u); }}>
                                    <Text style={[styles.chipText, unit === u && { color: accent }]}>{u}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    </Field>

                    <Field title="Where should it go?">
                        <View style={styles.chips}>
                            {([["nigeria", "Within Nigeria"], ["export", "Export abroad"]] as [Delivery, string][]).map(([k, label]) => (
                                <TouchableOpacity key={k} style={[styles.chip, delivery === k && styles.chipOn]} onPress={() => { tap(); setDelivery(k); }}>
                                    <Text style={[styles.chipText, delivery === k && { color: accent }]}>{label}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                        {exporting ? (
                            <Input icon="airplane-outline" value={country} onChangeText={setCountry} autoCapitalize="words" placeholder="Destination country, e.g. United Kingdom" />
                        ) : (
                            <>
                                <StatePicker value={state} onChange={setState} />
                                <Input icon="map-outline" value={city} onChangeText={setCity} autoCapitalize="words" placeholder="City / area, e.g. Lekki" />
                            </>
                        )}
                    </Field>

                    <Field title="Needed by">
                        <EventCalendar start={date} onChange={(s) => setDate(s)} emptyText="Pick the date you need it" />
                    </Field>

                    <Field title="Your details">
                        <Input icon="person-outline" value={name} onChangeText={setName} autoCapitalize="words" placeholder="Your full name" />
                        <Input icon="logo-whatsapp" value={phone} onChangeText={setPhone} keyboardType="phone-pad"
                            placeholder={exporting ? "Phone / WhatsApp, e.g. +44 7700 900123" : "WhatsApp number, e.g. 0803 123 4567"} />
                        <Input icon="mail-outline" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" placeholder="Email (optional)" />
                    </Field>

                    <Field title="Notes (optional)" hint="Packaging, brand, budget, anything else we should know.">
                        <TextInput
                            value={notes}
                            onChangeText={setNotes}
                            multiline
                            maxLength={1000}
                            textAlignVertical="top"
                            placeholder="e.g. Vacuum-packed for shipping, Mama Gold brand, budget about ₦500,000"
                            placeholderTextColor={p.dark ? p.faint : "#A0A0AB"}
                            style={styles.area}
                        />
                    </Field>

                    <View style={styles.payNote}>
                        <Ionicons name="information-circle" size={18} color={p.dark ? "#F5C04A" : "#B45309"} />
                        <Text style={styles.payNoteText}>No payment now. We’ll send you a quote first, then you decide.</Text>
                    </View>
                </ScrollView>

                <View style={[styles.foot, { paddingBottom: Math.max(insets.bottom, 14) }]}>
                    <TouchableOpacity style={[styles.go, busy && { opacity: 0.7 }]} onPress={send} disabled={busy} activeOpacity={0.9}>
                        <Ionicons name="paper-plane" size={18} color="#fff" />
                        <Text style={styles.goText}>{busy ? "Sending…" : "Request a quote"}</Text>
                    </TouchableOpacity>
                </View>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

const Field = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => {
    const styles = useThemedStyles(makeStyles);
    return (
    <View style={{ gap: 10 }}>
        <View style={{ gap: 2 }}>
            <Text style={styles.label}>{title}</Text>
            {hint ? <Text style={styles.hint}>{hint}</Text> : null}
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
    intro: { fontFamily: "Quicksand-Medium", fontSize: 14, lineHeight: 20, color: grey },

    prod: { flexDirection: "row", gap: 12, alignItems: "center", padding: 10, borderRadius: 18, backgroundColor: d(p.card, "#FFF8F4"), borderWidth: 1, borderColor: d(p.line, "#FFE1D3") },
    prodImg: { width: 56, height: 56, borderRadius: 14, overflow: "hidden", backgroundColor: d(p.skeleton, "#FFE8DD") },
    prodName: { flex: 1, fontFamily: "Quicksand-Bold", fontSize: 15, lineHeight: 20, color: ink },
    prodX: { width: 32, height: 32, borderRadius: 16, backgroundColor: d(p.field, BG), alignItems: "center", justifyContent: "center" },
    eyebrow: { fontFamily: "Quicksand-Bold", fontSize: 11, letterSpacing: 1.2, color: grey },

    label: { fontFamily: "Quicksand-Bold", fontSize: 17, color: ink },
    hint: { fontFamily: "Quicksand-Medium", fontSize: 13, color: grey },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: { borderWidth: 1.5, borderColor: line, backgroundColor: white, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9 },
    chipOn: { borderColor: ORANGE, backgroundColor: d(p.orangeSoft, "#FFF4EE") },
    chipText: { fontFamily: "Quicksand-Bold", fontSize: 13.5, color: ink },
    area: { minHeight: 120, borderWidth: 1.5, borderColor: line, borderRadius: 18, padding: 14, fontFamily: "Quicksand-Medium", fontSize: 15, lineHeight: 21, color: ink, backgroundColor: d(p.field, "#FAFAFB") },
    inputBox: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1.5, borderColor: line, borderRadius: 16, paddingHorizontal: 14, backgroundColor: white, minHeight: 52 },
    inputText: { flex: 1, fontFamily: "Quicksand-SemiBold", fontSize: 15, color: ink, paddingVertical: 12 },
    payNote: { flexDirection: "row", gap: 10, alignItems: "flex-start", padding: 14, borderRadius: 16, backgroundColor: d("rgba(245,192,74,0.12)", "#FFF7E6") },
    payNoteText: { flex: 1, fontFamily: "Quicksand-SemiBold", fontSize: 13, lineHeight: 18, color: d("#F5C04A", "#92400E") },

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
    btn: { alignSelf: "stretch", flexDirection: "row", gap: 8, justifyContent: "center", borderRadius: 999, paddingVertical: 16, alignItems: "center" },
    btnText: { fontFamily: "Quicksand-Bold", fontSize: 15, color: ink },
    doneBg: { backgroundColor: d(p.bg, BG) },
    btnPlain: { backgroundColor: white, borderWidth: 1, borderColor: line },
    });
};
