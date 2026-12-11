import { useState } from "react";
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import EventCalendar from "@/components/EventCalendar";
import {
    addDays, createRestockPlan, fromISO, RESTOCK_FREQUENCIES, RESTOCK_NAME_MAX, RestockFrequency, restockItemsFromCart, todayISO, toISO,
} from "@/lib/growth";
import { notify } from "@/lib/notice";
import { F, Palette, useTheme, useThemedStyles } from "@/lib/theme";
import { CartItemType } from "@/type";

/**
 * "Save as restock basket" (Cart tab): name, how often, first delivery date. Nothing is charged
 * automatically: when it's due the app reminds the customer and loads it into the cart.
 */
export default function RestockSaveSheet({ visible, items, onClose }: { visible: boolean; items: CartItemType[]; onClose: () => void }) {
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const insets = useSafeAreaInsets();
    const [name, setName] = useState("");
    const [freq, setFreq] = useState<RestockFrequency>(14);
    // null = "today + how often" (follows the frequency until the customer picks a date)
    const [date, setDate] = useState<Date | null>(null);
    const [busy, setBusy] = useState(false);

    const first = date ?? fromISO(addDays(todayISO(), freq));

    const save = async () => {
        if (busy) return;
        setBusy(true);
        try {
            await createRestockPlan({ name: name || "My restock basket", items: restockItemsFromCart(items), frequency_days: freq, next_date: toISO(first) });
            onClose();
            setName(""); setDate(null);
            setTimeout(() => notify("Restock basket saved", "We’ll remind you when it’s due. Nothing is charged automatically: you check it and pay as usual.", [
                { text: "OK", style: "cancel" },
                { text: "See my baskets", onPress: () => router.push("/restock") },
            ], { tone: "success" }), 300);
        } catch (e: any) {
            notify("Couldn’t save the basket", e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
                <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                    <View style={styles.handle} />
                    <ScrollView contentContainerStyle={{ gap: 18 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                            <View style={styles.icon}><Ionicons name="repeat" size={20} color="#fff" /></View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.title}>Save as restock basket</Text>
                                <Text style={styles.sub}>Get the same items again on a schedule. We remind you; you pay when you order.</Text>
                            </View>
                        </View>

                        <View style={{ gap: 8 }}>
                            <Text style={styles.label}>Name</Text>
                            <TextInput
                                value={name}
                                onChangeText={(v) => setName(v.slice(0, RESTOCK_NAME_MAX))}
                                placeholder="e.g. Weekly groceries"
                                placeholderTextColor={p.faint}
                                style={styles.input}
                                autoCapitalize="sentences"
                            />
                        </View>

                        <View style={{ gap: 8 }}>
                            <Text style={styles.label}>How often?</Text>
                            <View style={{ flexDirection: "row", gap: 8 }}>
                                {RESTOCK_FREQUENCIES.map((f) => {
                                    const on = f.days === freq;
                                    return (
                                        <TouchableOpacity key={f.days} onPress={() => setFreq(f.days)} style={[styles.chip, on && styles.chipOn]}
                                            accessibilityRole="radio" accessibilityState={{ checked: on }}>
                                            <Text style={[styles.chipText, on && { color: p.orangeText }]}>{f.label}</Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>
                        </View>

                        <View style={{ gap: 8 }}>
                            <Text style={styles.label}>First delivery</Text>
                            <EventCalendar key={toISO(first)} start={first} onChange={(d) => d && setDate(d)} />
                        </View>

                        <TouchableOpacity style={[styles.go, busy && { opacity: 0.7 }]} onPress={save} disabled={busy} activeOpacity={0.9}>
                            <Ionicons name="checkmark" size={18} color="#fff" />
                            <Text style={styles.goText}>{busy ? "Saving…" : "Save basket"}</Text>
                        </TouchableOpacity>
                    </ScrollView>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: p.dark ? "rgba(0,0,0,0.6)" : "rgba(24,28,46,0.45)" },
    sheet: { maxHeight: "88%", backgroundColor: p.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10 },
    handle: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: p.line, marginBottom: 14 },
    icon: { width: 44, height: 44, borderRadius: 15, backgroundColor: p.orange, alignItems: "center", justifyContent: "center" },
    title: { fontFamily: F.h, fontSize: 20, color: p.text },
    sub: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: p.muted, marginTop: 2 },
    label: { fontFamily: F.bold, fontSize: 15, color: p.text },
    input: { borderWidth: 1.5, borderColor: p.line, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, fontFamily: F.semi, fontSize: 15, color: p.text, backgroundColor: p.dark ? p.field : "#fff" },
    chip: { flex: 1, alignItems: "center", justifyContent: "center", height: 44, borderRadius: 14, borderWidth: 1.5, borderColor: p.line, backgroundColor: p.card },
    chipOn: { borderColor: p.orange, backgroundColor: p.orangeSoft },
    chipText: { fontFamily: F.bold, fontSize: 13, color: p.text },
    go: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", height: 54, borderRadius: 999, backgroundColor: p.orange, marginBottom: 6 },
    goText: { fontFamily: F.bold, fontSize: 16, color: "#fff" },
});
