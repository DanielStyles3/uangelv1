import { useEffect, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import AuthInput from "@/components/AuthInput";
import AuthScreen, { AuthButton } from "@/components/AuthScreen";
import CodeBoxes, { CODE_LEN } from "@/components/CodeBoxes";
import { resetPasswordWithCode, sendPasswordReset } from "@/lib/api";
import useAuthStore from "@/store/auth.store";
import { Palette, useTheme, useThemedStyles } from "@/lib/theme";

import { notify } from "@/lib/notice";
const ORANGE = "#FD652A";
const INK = "#181C2E";
const RESEND_AFTER = 60;

export default function ForgotPassword() {
    const { fetchAuthenticatedUser } = useAuthStore();
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const [step, setStep] = useState<"email" | "code">("email");
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
    const [password, setPassword] = useState("");
    const [confirm, setConfirm] = useState("");
    const [busy, setBusy] = useState(false);
    const [cooldown, setCooldown] = useState(0);

    useEffect(() => {
        if (cooldown <= 0) return;
        const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
        return () => clearTimeout(t);
    }, [cooldown]);

    const sendCode = async () => {
        const trimmed = email.trim();
        if (!/^\S+@\S+\.\S+$/.test(trimmed)) return notify("Check your email", "Please enter the email you signed up with.");
        setBusy(true);
        try {
            await sendPasswordReset(trimmed);
            setStep("code");
            setCode("");
            setCooldown(RESEND_AFTER);
        } catch (e: any) {
            notify("Couldn't send the code", e.message);
        } finally {
            setBusy(false);
        }
    };

    const save = async () => {
        if (code.length !== CODE_LEN) return notify("Enter the code", `Type the ${CODE_LEN}-digit code from the email.`);
        if (password.length < 6) return notify("Password too short", "Use at least 6 characters.");
        if (password !== confirm) return notify("Passwords don't match", "Type the same new password twice.");
        setBusy(true);
        try {
            await resetPasswordWithCode(email.trim(), code, password);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            await fetchAuthenticatedUser(); // signed in → the auth layout sends them home
            notify("Password updated", "You're signed in with your new password.");
        } catch (e: any) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
            notify("Couldn't reset password", e.message);
        } finally {
            setBusy(false);
        }
    };

    const goBack = () => (router.canGoBack() ? router.back() : router.replace("/sign-in"));

    if (step === "email") {
        return (
            <AuthScreen title={"Forgot\npassword?"} subtitle="We’ll email you a 6-digit code." onBack={goBack}>
                <AuthInput
                    label="Email"
                    icon="mail-outline"
                    placeholder="you@example.com"
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoComplete="email"
                    textContentType="emailAddress"
                    returnKeyType="send"
                    onSubmitEditing={sendCode}
                />
                <AuthButton title="Send code" loading={busy} onPress={sendCode} />
            </AuthScreen>
        );
    }

    return (
        <AuthScreen title={"Check\nyour email."} subtitle="Enter the code and a new password." onBack={() => { setStep("email"); setCode(""); }}>
            <Text style={styles.sentTo}>
                We sent a 6-digit code to <Text style={{ color: p.dark ? p.text : INK, fontFamily: "Quicksand-Bold" }}>{email.trim()}</Text>. It may take a minute; check spam too.
            </Text>

            <CodeBoxes value={code} onChange={setCode} />

            <View style={styles.resendRow}>
                <TouchableOpacity onPress={() => { setStep("email"); setCode(""); }} hitSlop={8}>
                    <Text style={styles.linkMuted}>Change email</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={sendCode} disabled={cooldown > 0 || busy} hitSlop={8}>
                    <Text style={[styles.link, (cooldown > 0 || busy) && { color: p.dark ? p.faint : "#A0A0AB" }]}>
                        {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
                    </Text>
                </TouchableOpacity>
            </View>

            <AuthInput label="New password" icon="lock-closed-outline" placeholder="At least 6 characters" value={password} onChangeText={setPassword} secure textContentType="newPassword" autoComplete="new-password" />
            <AuthInput label="Confirm new password" icon="lock-closed-outline" placeholder="Type it again" value={confirm} onChangeText={setConfirm} secure textContentType="newPassword" returnKeyType="done" onSubmitEditing={save} />

            <AuthButton title="Reset password" loading={busy} onPress={save} />

            <View style={styles.tip}>
                <Ionicons name="shield-checkmark-outline" size={18} color={ORANGE} />
                <Text style={styles.tipText}>Never share this code. U Angel Foods will never ask you for it.</Text>
            </View>
        </AuthScreen>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    sentTo: { fontFamily: "Quicksand-SemiBold", fontSize: 14, lineHeight: 20, color: p.dark ? p.muted : "#5B5B66" },

    resendRow: { flexDirection: "row", justifyContent: "space-between", marginTop: -6 },
    link: { fontFamily: "Quicksand-Bold", fontSize: 14, color: p.dark ? p.orangeText : ORANGE },
    linkMuted: { fontFamily: "Quicksand-Bold", fontSize: 14, color: p.dark ? p.muted : "#5B5B66" },

    tip: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 14, backgroundColor: p.dark ? p.orangeSoft : "#FFF1EA" },
    tipText: { flex: 1, fontFamily: "Quicksand-SemiBold", fontSize: 12.5, color: p.dark ? p.orangeText : "#9A3412" },
});
