import {Text, TouchableOpacity, View, Platform} from 'react-native'
import {router} from "expo-router";
import {MenuItem} from "@/type";
import {useCartStore} from "@/store/cart.store";
import {formatNaira} from "@/lib/format";
import {getProductsNeedingChoices} from "@/lib/api";
import {priceOnRequest} from "@/lib/catalog";
import ProductImage from "@/components/ProductImage";
import {useTheme} from "@/lib/theme";

/**
 * Original menu card design: the image floats above the top edge of the card.
 * Web photos aren't transparent cut-outs, so the floating image is a round photo.
 * Parents use the original staggered 2-column grid (see app/(tabs)/search.tsx).
 */
const MenuCard = ({ item }: { item: MenuItem}) => {
    const { id, image_url, emoji, name, price, is_available } = item;
    const { addItem } = useCartStore();
    const p = useTheme();

    return (
        <TouchableOpacity
            className="menu-card"
            style={Platform.OS === 'android' ? { elevation: 10, shadowColor: p.dark ? '#000000' : '#878787'}: {}}
            onPress={() => router.push({ pathname: '/menu/[id]', params: { id } })}
        >
            <View className="size-32 absolute -top-10 rounded-full overflow-hidden border-4 border-white dark:border-[#221A16] bg-primary/10">
                <ProductImage
                    imageUrl={image_url}
                    emoji={emoji}
                    className="size-full"
                    emojiClassName="text-5xl"
                    resizeMode="cover"
                />
            </View>
            <Text className="text-center base-bold text-dark-100 dark:text-[#FFF4EC] mb-2" numberOfLines={1}>{name}</Text>
            <Text className="body-regular text-gray-200 dark:text-[#BCA99C] mb-4">{priceOnRequest(item) ? 'Price on request' : `From ${formatNaira(price)}`}</Text>
            {is_available === false ? (
                <Text className="paragraph-bold text-gray-200 dark:text-[#8A7A70]">Sold out</Text>
            ) : (
                <TouchableOpacity onPress={async () => {
                    // Cakes need a size/flavour first: open their page instead.
                    if ((await getProductsNeedingChoices()).has(id)) return router.push({ pathname: '/menu/[id]', params: { id } });
                    addItem({ id, name, price, image_url, emoji, customizations: []});
                }}>
                    <Text className="paragraph-bold text-primary">Add to Cart +</Text>
                </TouchableOpacity>
            )}
        </TouchableOpacity>
    )
}
export default MenuCard
