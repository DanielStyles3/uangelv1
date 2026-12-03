import {View, Text, TextInput} from 'react-native'
import {CustomInputProps} from "@/type";
import {useState} from "react";
import cn from "clsx";
import {useTheme} from "@/lib/theme";

const CustomInput = ({
    placeholder = 'Enter text',
    value,
    onChangeText,
    label,
    secureTextEntry = false,
    keyboardType = "default",
    autoCapitalize = "none",
    multiline = false,
    editable = true,
}: CustomInputProps) => {
    const [isFocused, setIsFocused] = useState(false);
    // Light screens keep the nativewind look; inside a dark <ThemeScope> only the colours change.
    const p = useTheme();

    return (
        <View className="w-full">
            <Text className="label" style={p.dark ? { color: p.muted } : undefined}>{label}</Text>

            <TextInput
                autoCapitalize={autoCapitalize}
                autoCorrect={false}
                value={value}
                onChangeText={onChangeText}
                secureTextEntry={secureTextEntry}
                keyboardType={keyboardType}
                multiline={multiline}
                editable={editable}
                onFocus={() => setIsFocused(true)}
                onBlur={() => setIsFocused(false)}
                placeholder={placeholder}
                placeholderTextColor={p.dark ? p.faint : "#888"}
                textAlignVertical={multiline ? "top" : "center"}
                className={cn(
                    'input',
                    isFocused ? 'border-primary' : 'border-gray-300',
                    multiline && 'min-h-20',
                    !editable && 'opacity-60'
                )}
                style={p.dark ? { color: p.text, ...(isFocused ? null : { borderColor: p.line }) } : undefined}
            />
        </View>
    )
}
export default CustomInput
