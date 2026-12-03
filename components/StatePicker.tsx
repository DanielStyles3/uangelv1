import { useState } from "react";
import { FlatList, Image, Modal, Pressable, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import cn from "clsx";
import { Ionicons } from "@expo/vector-icons";
import { images, NIGERIAN_STATES } from "@/constants";
import { useTheme } from "@/lib/theme";

interface StatePickerProps {
    label?: string;
    value?: string | null;
    onChange: (state: string) => void;
}

/** Field that opens a list of Nigeria's 36 states + FCT. */
const StatePicker = ({ label = "State", value, onChange }: StatePickerProps) => {
    const [open, setOpen] = useState(false);
    // Light screens keep the nativewind look; inside a dark <ThemeScope> only the colours change.
    const p = useTheme();
    const dk = p.dark;

    return (
        <View className="w-full">
            <Text className="label" style={dk ? { color: p.muted } : undefined}>{label}</Text>

            <TouchableOpacity
                onPress={() => setOpen(true)}
                className="flex-row items-center justify-between rounded-lg p-3 w-full border-b border-gray-300"
                style={dk ? { borderColor: p.line } : undefined}
            >
                <Text className={cn("text-base font-quicksand-semibold", value ? "text-dark-100" : "text-gray-100")} style={dk ? { color: value ? p.text : p.faint } : undefined}>
                    {value || "Select your state"}
                </Text>
                <Ionicons name="chevron-down" size={18} color={dk ? p.muted : "#878787"} />
            </TouchableOpacity>

            <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
                <SafeAreaView className="flex-1 bg-white" style={dk ? { backgroundColor: p.bg } : undefined}>
                    <View className="flex-row items-center justify-between px-5 py-4 border-b border-gray-100/20" style={dk ? { borderColor: p.line } : undefined}>
                        <Text className="h3-bold text-dark-100" style={dk ? { color: p.text } : undefined}>Select state</Text>
                        <Pressable onPress={() => setOpen(false)} hitSlop={12}>
                            <Text className="paragraph-bold text-primary">Close</Text>
                        </Pressable>
                    </View>

                    <FlatList
                        data={NIGERIAN_STATES}
                        keyExtractor={(item) => item}
                        contentContainerClassName="pb-10"
                        renderItem={({ item }) => {
                            const selected = item === value;
                            return (
                                <TouchableOpacity
                                    className={cn("flex-row items-center justify-between px-5 py-4", selected && "bg-primary/10")}
                                    onPress={() => {
                                        onChange(item);
                                        setOpen(false);
                                    }}
                                >
                                    <Text className={cn("paragraph-semibold", selected ? "text-primary" : "text-dark-100")} style={dk && !selected ? { color: p.text } : undefined}>{item}</Text>
                                    {selected && <Image source={images.check} className="size-4" resizeMode="contain" tintColor="#FD652A" />}
                                </TouchableOpacity>
                            );
                        }}
                    />
                </SafeAreaView>
            </Modal>
        </View>
    );
};

export default StatePicker;
