import {images} from "@/constants";
import { getAppConfig } from "@/lib/appConfig";
import { useTheme } from "@/lib/theme";
import { router, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { Image, TextInput, TouchableOpacity, View } from "react-native";

const Searchbar = () => {
    const p = useTheme();
    const params = useLocalSearchParams<{ query?: string }>();
    const [query, setQuery] = useState(params.query ?? '');

    const handleSearch = (text: string) => {
        setQuery(text);

        if(!text) router.setParams({ query: undefined });
    };

    const handleSubmit = () => {
        const trimmed = query.trim();
        router.setParams({ query: trimmed || undefined });
    }

    return (
        <View className="searchbar">
            <TextInput
                className="flex-1 p-5"
                style={p.dark ? { color: p.text } : undefined}
                keyboardAppearance={p.dark ? "dark" : "default"}
                placeholder={getAppConfig().texts.searchHint}
                value={query}
                onChangeText={handleSearch}
                onSubmitEditing={handleSubmit}
                placeholderTextColor={p.dark ? p.faint : "#A0A0A0"}
                returnKeyType="search"
            />
            <TouchableOpacity className="pr-5" onPress={handleSubmit}>
                <Image
                    source={images.search}
                    className="size-6"
                    resizeMode="contain"
                    tintColor={p.dark ? p.muted : "#5D5F6D"}
                />
            </TouchableOpacity>
        </View>
    );
};

export default Searchbar;
