import {View, Text, TouchableOpacity, Image} from 'react-native'
import React from 'react'
import {images} from "@/constants";
import {useCartStore} from "@/store/cart.store";
import {router} from "expo-router";
import {useTheme} from "@/lib/theme";

const CartButton = () => {
    const { getTotalItems } = useCartStore();
    const totalItems = getTotalItems();
    const p = useTheme();

    return (
        <TouchableOpacity className="cart-btn" style={p.dark ? { backgroundColor: p.strong } : undefined} onPress={()=> router.push('/bag')}
            accessibilityLabel={`Cart, ${totalItems} items`}>
            <Image source={images.bag} className="size-5" resizeMode="contain" />

            {totalItems > 0 && (
                <View className="cart-badge" style={p.dark ? { backgroundColor: p.text } : undefined}>
                    <Text className="small-bold text-white" style={p.dark ? { color: p.bg } : undefined}>{totalItems}</Text>
                </View>
            )}
        </TouchableOpacity>
    )
}
export default CartButton
