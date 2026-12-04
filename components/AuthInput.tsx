import { ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, TextInputProps, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Palette, useTheme, useThemedStyles } from "@/lib/theme";

const ORANGE = "#FD652A";

interface AuthInputProps {
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    value: string;
    onChangeText: (text: string) => void;
    placeholder?: string;
    /** Password field: hides text and shows an eye toggle. */
    secure?: boolean;
    keyboardType?: TextInputProps["keyboardType"];
    autoCapitalize?: TextInputProps["autoCapitalize"];
    autoComplete?: TextInputProps["autoComplete"];
    textContentType?: TextInputProps["textContentType"];
    returnKeyType?: TextInputProps["returnKeyType"];
    onSubmitEditing?: () => void;
    maxLength?: number;
    /** Green (accepted) or red (problem) border and fill; wins over the orange focus ring. */
    tone?: "success" | "error";
    /** Big, spaced-out capitals for codes. */
    code?: boolean;
    /** Shown at the end of the field (e.g. a spinner or a tick). */
    right?: ReactNode;
}

/**
 * Filled, rounded input with a leading icon, orange focus ring and (for passwords) a show/hide eye.
 * Uses StyleSheet so it renders identically regardless of NativeWind's compiled CSS.
 */
const AuthInput = ({
    label,
    icon,
    value,
    onChangeText,
    placeholder,
    secure = false,
    keyboardType = "default",
    autoCapitalize = "none",
    autoComplete,
    textContentType,
    returnKeyType,
    onSubmitEditing,
    maxLength,
    tone,
    code = false,
    right,
}: AuthInputProps) => {
    const [focused, setFocused] = useState(false);
    const [hidden, setHidden] = useState(secure);
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const ok = p.dark ? p.green : "#15803D";
    const bad = p.dark ? p.danger : "#B91C1C";
    const idle = p.dark ? p.faint : "#9A9AA3";

    return (
        <View style={styles.wrapper}>
            <Text style={styles.label}>{label}</Text>
            <View style={[styles.box, focused && styles.boxFocused, tone === "success" && styles.boxSuccess, tone === "error" && styles.boxError]}>
                <Ionicons name={icon} size={20} color={tone === "success" ? ok : tone === "error" ? bad : focused ? ORANGE : idle} />
                <TextInput
                    style={[styles.input, code && value.length > 0 && styles.inputCode]}
                    value={value}
                    onChangeText={onChangeText}
                    placeholder={placeholder}
                    placeholderTextColor={p.dark ? p.faint : "#A9A9B2"}
                    secureTextEntry={hidden}
                    keyboardType={keyboardType}
                    autoCapitalize={autoCapitalize}
                    autoCorrect={false}
                    autoComplete={autoComplete}
                    textContentType={textContentType}
                    returnKeyType={returnKeyType}
                    onSubmitEditing={onSubmitEditing}
                    maxLength={maxLength}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    accessibilityLabel={label}
                />
                {right}
                {secure && (
                    <Pressable
                        onPress={() => setHidden((h) => !h)}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={hidden ? "Show password" : "Hide password"}
                    >
                        <Ionicons name={hidden ? "eye-outline" : "eye-off-outline"} size={20} color={idle} />
                    </Pressable>
                )}
            </View>
        </View>
    );
};

const makeStyles = (p: Palette) => StyleSheet.create({
    wrapper: { width: "100%" },
    label: {
        fontFamily: "Quicksand-Bold",
        fontSize: 13,
        color: p.dark ? p.text : "#181C2E",
        marginBottom: 8,
        marginLeft: 4,
        letterSpacing: 0.3,
    },
    box: {
        flexDirection: "row",
        alignItems: "center",
        height: 56,
        borderRadius: 16,
        paddingHorizontal: 16,
        backgroundColor: p.dark ? p.card : "#F5F5F7",
        borderWidth: 1.5,
        borderColor: p.dark ? p.line : "transparent",
    },
    // Only colors change on focus: toggling elevation/shadow on Android re-creates the
    // native view layer around the TextInput, which can make the keyboard flicker/close.
    boxFocused: {
        backgroundColor: p.dark ? p.field : "#FFFFFF",
        borderColor: ORANGE,
    },
    boxSuccess: p.dark ? { backgroundColor: p.greenSoft, borderColor: p.green } : { backgroundColor: "#F0FAF4", borderColor: "#15803D" },
    boxError: p.dark ? { backgroundColor: p.dangerSoft, borderColor: p.danger } : { backgroundColor: "#FEF2F2", borderColor: "#DC2626" },
    inputCode: { fontFamily: "Quicksand-Bold", fontSize: 18, letterSpacing: 4 },
    input: {
        flex: 1,
        height: "100%",
        marginLeft: 12,
        fontFamily: "Quicksand-SemiBold",
        fontSize: 16,
        color: p.dark ? p.text : "#181C2E",
    },
});

export default AuthInput;
