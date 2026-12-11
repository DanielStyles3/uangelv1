import { useState } from "react";
import { FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {router} from "expo-router";
import {Ionicons} from "@expo/vector-icons";
import Animated, {FadeIn, FadeInUp} from "react-native-reanimated";

import {useCartStore} from "@/store/cart.store";
import useAuthStore from "@/store/auth.store";
import CartItem from "@/components/CartItem";
import ProductImage from "@/components/ProductImage";
import QuickAdd from "@/components/QuickAdd";
import RestockSaveSheet from "@/components/RestockSaveSheet";
import SalePrice from "@/components/SalePrice";
import ScalePress from "@/components/ScalePress";
import Skeleton from "@/components/Skeleton";
import {F, Palette, ThemeScope, shadowFor, useTheme, useThemedStyles} from "@/lib/theme";
import {images, standardDeliveryFee} from "@/constants";
import {formatNaira} from "@/lib/format";
import {getCampaignProducts, getMenu} from "@/lib/api";
import useFetch from "@/lib/useFetch";
import useDeliveryFee from "@/lib/useDeliveryFee";
import {getAppConfig} from "@/lib/appConfig";
import {priceOnRequest} from "@/lib/catalog";
import {isSoldOut} from "@/lib/pricing";
import {CartItemType, MenuItem} from "@/type";

import { notify } from "@/lib/notice";
const cartItemKey = (item: CartItemType) =>
    [item.id, ...(item.customizations ?? []).map((c) => `${c.id}x${c.qty ?? 1}${c.text ?? ''}`).sort()].join('|');

const Row = ({ label, value, bold }: { label: string; value: string; bold?: boolean }) => {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.row}>
            <Text style={bold ? styles.rowLabelBold : styles.rowLabel}>{label}</Text>
            <Text style={bold ? styles.rowValueBold : styles.rowValue}>{value}</Text>
        </View>
    );
};

/** Small "quick add" product card for the suggestions row. */
const SuggestionCard = ({ item }: { item: MenuItem }) => {
    const styles = useThemedStyles(makeStyles);
    return (
        <ScalePress style={styles.sugCard} onPress={() => router.push({ pathname: '/menu/[id]', params: { id: item.id } })} accessibilityLabel={item.name}>
            <View style={styles.sugPhoto}>
                <ProductImage imageUrl={item.image_url} className="size-full" resizeMode="cover" />
            </View>
            <Text style={styles.sugName} numberOfLines={2}>{item.name}</Text>
            <View style={styles.sugBottom}>
                {priceOnRequest(item)
                    ? <Text style={styles.sugPrice} numberOfLines={1}>Price on request</Text>
                    : <SalePrice item={item} style={styles.sugPrice} stacked />}
                {!isSoldOut(item) && <QuickAdd item={item} size={34} />}
            </View>
        </ScalePress>
    );
};

/** Placeholder suggestion card while the menu is loading (same size as the real card). */
const SuggestionSkeleton = () => {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.sugCard}>
            <Skeleton height={108} radius={17} />
            <View style={{ marginTop: 8, marginHorizontal: 4, minHeight: 34, gap: 6 }}>
                <Skeleton height={12} width="85%" radius={6} />
                <Skeleton height={12} width="55%" radius={6} />
            </View>
            <View style={styles.sugBottom}>
                <Skeleton height={16} width={60} radius={6} />
                <Skeleton height={34} width={34} radius={12} />
            </View>
        </View>
    );
};

const Suggestions = ({ title, items, loading }: { title: string; items: MenuItem[]; loading?: boolean }) => {
    const styles = useThemedStyles(makeStyles);
    if (loading) {
        return (
            <View style={{ marginTop: 26 }}>
                <Text style={styles.sectionTitle}>{title}</Text>
                <ScrollView
                    horizontal
                    scrollEnabled={false}
                    showsHorizontalScrollIndicator={false}
                    style={{ marginHorizontal: -20 }}
                    contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 12, gap: 12 }}
                >
                    {[0, 1, 2].map((i) => <SuggestionSkeleton key={i} />)}
                </ScrollView>
            </View>
        );
    }
    return items.length === 0 ? null : (
        <View style={{ marginTop: 26 }}>
            <Text style={styles.sectionTitle}>{title}</Text>
            <FlatList
                data={items}
                keyExtractor={(p) => p.id}
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginHorizontal: -20 }}
                contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 12, gap: 12 }}
                renderItem={({ item }) => <SuggestionCard item={item} />}
            />
        </View>
    );
};

/**
 * The cart. As a tab it has no back button; opened from a shop page (app/bag.tsx) it does,
 * so the customer goes straight back to where they were.
 */
const CartScreen = ({ showBack = false }: { showBack?: boolean }) => {
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const edges = showBack ? (['top', 'bottom'] as const) : (['top'] as const);
    const back = showBack ? (
        <TouchableOpacity style={styles.back} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} accessibilityLabel="Back" hitSlop={6}>
            <Ionicons name="chevron-back" size={22} color={p.text} />
        </TouchableOpacity>
    ) : null;
    const { items, getTotalItems, getTotalPrice, clearCart, saveCartForLater } = useCartStore();
    const { user } = useAuthStore();
    const [restockOpen, setRestockOpen] = useState(false);
    const { data: menu, loading: menuLoading } = useFetch({ fn: getMenu, params: { limit: 12 } });

    const { fee: rawFee, ready: feeReady } = useDeliveryFee(items.map((i) => i.id));
    // Christmas pre-order only: nothing is delivered to the buyer, so no address, no delivery fee
    // and no pay-on-delivery (same rule as checkout and the server).
    const { data: packs } = useFetch({ fn: getCampaignProducts });
    const packIds = new Set((packs ?? []).map((p) => p.id));
    const givingOnly = packIds.size > 0 && items.length > 0 && items.every((i) => packIds.has(i.id));
    const deliveryFee = givingOnly ? 0 : rawFee;

    const totalItems = getTotalItems();
    const subtotal = getTotalPrice();
    const total = subtotal + deliveryFee;
    const inCart = new Set(items.map((i) => i.id));
    const suggestions = (menu ?? []).filter((m) => !inCart.has(m.id)).slice(0, 8);
    const address = [user?.address, user?.city, user?.state].filter(Boolean).join(', ');

    const confirmClear = () =>
        notify('Clear cart', 'Remove all items from your cart?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Clear', style: 'destructive', onPress: clearCart },
        ]);

    const saveForLater = () =>
        notify('Save this cart for later?', 'We’ll keep it in My orders → Active. Open it any time to carry on where you stopped.', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Save cart',
                onPress: () => {
                    saveCartForLater();
                    setTimeout(() => notify('Cart saved', 'Find it in Profile → My orders → Active.', [
                        { text: 'Keep shopping', style: 'cancel' },
                        { text: 'View saved', onPress: () => router.push('/orders') },
                    ], { tone: 'success' }), 300);
                },
            },
        ]);

    const saveRestock = () => {
        if (!user) {
            return notify('Sign in first', 'Sign in to save a restock basket. Your cart stays as it is.', [
                { text: 'Not now', style: 'cancel' },
                { text: 'Sign in', onPress: () => router.push('/sign-in') },
            ]);
        }
        setRestockOpen(true);
    };

    // ---------- Empty state ----------
    if (items.length === 0) {
        return (
            <SafeAreaView style={styles.screen} edges={edges}>
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>{back}<Text style={styles.title}>My Cart</Text></View>
                    <Animated.View entering={FadeIn.duration(400)} style={styles.empty}>
                        <View style={styles.emptyArt}>
                            <Image source={images.emptyState} style={{ width: 170, height: 170 }} resizeMode="contain" />
                        </View>
                        <Text style={styles.emptyTitle}>{getAppConfig().texts.emptyCartTitle}</Text>
                        <Text style={styles.emptyBody}>{getAppConfig().texts.emptyCartBody}</Text>
                        <Pressable style={styles.primaryBtn} onPress={() => router.push('/search')}>
                            <Text style={styles.primaryBtnText}>Start shopping</Text>
                            <Ionicons name="arrow-forward" size={18} color="#fff" />
                        </Pressable>
                    </Animated.View>
                    <Suggestions title="Popular right now" items={suggestions} loading={menuLoading} />
                </ScrollView>
            </SafeAreaView>
        );
    }

    // ---------- Cart ----------
    return (
        <SafeAreaView style={styles.screen} edges={edges}>
            {/* flex: 1 so the scroll area never pushes the checkout bar off-screen */}
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
                {/* Header */}
                <View style={styles.header}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        {back}
                        <Text style={styles.title}>My Cart</Text>
                        <View style={styles.countPill}>
                            <Text style={styles.countText}>{totalItems} item{totalItems === 1 ? '' : 's'}</Text>
                        </View>
                    </View>
                    <Pressable onPress={confirmClear} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Ionicons name="trash-outline" size={16} color={p.dark ? p.danger : '#F14141'} />
                        <Text style={styles.clear}>Clear</Text>
                    </Pressable>
                </View>

                {/* Save for later: parks this cart in My orders → Active */}
                <TouchableOpacity onPress={saveForLater} style={styles.saveRow} activeOpacity={0.8} accessibilityRole="button">
                    <View style={styles.saveIcon}><Ionicons name="bookmark" size={16} color={p.orange} /></View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.saveTitle}>Not ready to order?</Text>
                        <Text style={styles.saveSub}>Save this cart and come back to it later</Text>
                    </View>
                    <Text style={styles.saveCta}>Save</Text>
                </TouchableOpacity>

                {/* Restock basket: the same items again every week / 2 weeks / month (reminder, no auto-charge) */}
                {!givingOnly && (
                    <TouchableOpacity onPress={saveRestock} style={[styles.saveRow, { marginTop: 10 }]} activeOpacity={0.8} accessibilityRole="button">
                        <View style={styles.saveIcon}><Ionicons name="repeat" size={17} color={p.orange} /></View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.saveTitle}>Buy these often?</Text>
                            <Text style={styles.saveSub}>Save as a restock basket and we’ll remind you</Text>
                        </View>
                        <Text style={styles.saveCta}>Set up</Text>
                    </TouchableOpacity>
                )}
                <RestockSaveSheet visible={restockOpen} items={items} onClose={() => setRestockOpen(false)} />

                {/* Items */}
                <View style={{ marginTop: 16 }}>
                    {items.map((item, i) => <CartItem key={cartItemKey(item)} item={item} index={i} />)}
                </View>

                {/* Delivering to (not for Christmas pre-orders: we give the food out for you) */}
                {givingOnly ? (
                    <View style={styles.giving}>
                        <View style={styles.givingIcon}><Ionicons name="heart" size={18} color="#fff" /></View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.givingTitle}>Christmas pre-order</Text>
                            <Text style={styles.givingText}>Nothing is delivered to you. U Angel Foods gives this food to someone in need on your behalf.</Text>
                        </View>
                    </View>
                ) : (
                <Pressable style={styles.deliver} onPress={() => router.push('/delivery-address')}>
                    <View style={styles.deliverIcon}>
                        <Ionicons name="location" size={18} color="#fff" />
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.deliverLabel}>DELIVERING TO</Text>
                        <Text style={styles.deliverValue} numberOfLines={2}>{address || 'Add your delivery address'}</Text>
                    </View>
                    <Text style={styles.deliverChange}>{address ? 'Change' : 'Add'}</Text>
                </Pressable>
                )}

                {/* Summary */}
                <Animated.View entering={FadeInUp.delay(150)} style={styles.summary}>
                    <Text style={styles.sectionTitle}>Order summary</Text>
                    <View style={{ marginTop: 10, gap: 10 }}>
                        <Row label={`Subtotal (${totalItems} item${totalItems === 1 ? '' : 's'})`} value={formatNaira(subtotal)} />
                        {!givingOnly && <Row label="Delivery fee" value={feeReady ? formatNaira(deliveryFee) : '…'} />}
                        <View style={styles.divider} />
                        <Row label="Total" value={feeReady || givingOnly ? formatNaira(total) : '…'} bold />
                    </View>
                    {!givingOnly && feeReady && deliveryFee > standardDeliveryFee() && (
                        <Text style={styles.feeNote}>{formatNaira(deliveryFee)} delivery: one fee per order, the highest among your items.</Text>
                    )}
                    <View style={styles.payNote}>
                        <Ionicons name="shield-checkmark-outline" size={16} color={p.dark ? p.green : '#2F9B65'} />
                        <Text style={styles.payNoteText}>
                            {givingOnly ? 'Secure online payment with Paystack. No delivery fee.' : 'Pay online with Paystack, or pay on delivery (delivery fee online first)'}
                        </Text>
                    </View>
                </Animated.View>

                <Suggestions title="You might also like" items={suggestions} loading={menuLoading} />
            </ScrollView>

            {/* Sticky checkout bar */}
            <View style={styles.checkoutBar}>
                <View>
                    <Text style={styles.barLabel}>Total</Text>
                    <Text style={styles.barTotal}>{feeReady || givingOnly ? formatNaira(total) : '…'}</Text>
                </View>
                <TouchableOpacity
                    style={[styles.primaryBtn, styles.barBtn]}
                    activeOpacity={0.85}
                    onPress={() => router.push('/checkout')}
                >
                    <Text style={styles.primaryBtnText}>Checkout</Text>
                    <Ionicons name="arrow-forward" size={18} color="#fff" />
                </TouchableOpacity>
            </View>
        </SafeAreaView>
    );
}

/** The Cart tab (and app/bag.tsx with `showBack`), in the customer's light/dark palette. */
const Cart = ({ showBack = false }: { showBack?: boolean }) => (
    <ThemeScope>
        <CartScreen showBack={showBack} />
    </ThemeScope>
);

// Light values are kept exactly as they were; dark swaps in palette tokens.
const makeStyles = (p: Palette) => {
    const grey = p.dark ? p.muted : '#878787';
    const softShadow = { shadowColor: p.shadow, shadowOpacity: p.dark ? 0.35 : 0.06, elevation: p.dark ? 0 : 2 } as const;
    return StyleSheet.create({
        screen: { flex: 1, backgroundColor: p.bg },
        back: { width: 44, height: 44, borderRadius: 15, backgroundColor: p.card, alignItems: 'center', justifyContent: 'center', ...shadowFor(p) },
        header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
        title: { fontFamily: F.h, fontSize: 30, color: p.text },
        countPill: { backgroundColor: p.orangeSoft, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
        countText: { fontFamily: 'Quicksand-Bold', fontSize: 12, color: p.dark ? p.orangeText : '#FD652A' },
        clear: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: p.dark ? p.danger : '#F14141' },
        saveRow: {
            flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, paddingVertical: 12, paddingHorizontal: 14,
            borderRadius: 20, backgroundColor: p.card, ...shadowFor(p),
        },
        saveIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: p.dark ? p.orangeSoft : '#FFF1EA', alignItems: 'center', justifyContent: 'center' },
        saveTitle: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: p.text },
        saveSub: { fontFamily: 'Quicksand-Medium', fontSize: 12.5, color: grey, marginTop: 1 },
        saveCta: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: p.dark ? p.orangeText : '#FD652A' },
        sectionTitle: { fontFamily: F.h, fontSize: 20, color: p.text },

        // Dark ink card on light; on dark a lifted card (the orange icon carries the accent).
        deliver: {
            flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8, padding: 14,
            borderRadius: 20, backgroundColor: p.dark ? p.card : p.strong,
        },
        giving: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 8, padding: 14, borderRadius: 20, backgroundColor: p.dangerSoft },
        givingIcon: { width: 40, height: 40, borderRadius: 14, backgroundColor: '#C8102E', alignItems: 'center', justifyContent: 'center' },
        givingTitle: { fontFamily: 'Quicksand-Bold', fontSize: 14.5, color: p.dark ? p.danger : '#991B1B' },
        givingText: { fontFamily: 'Quicksand-SemiBold', fontSize: 13, lineHeight: 18, color: p.dark ? p.text : '#7F1D1D', marginTop: 2 },
        deliverIcon: { width: 40, height: 40, borderRadius: 14, backgroundColor: p.orange, alignItems: 'center', justifyContent: 'center' },
        deliverLabel: { fontFamily: 'Quicksand-Bold', fontSize: 10, letterSpacing: 1.5, color: p.dark ? p.orangeText : '#FD652A' },
        deliverValue: { fontFamily: 'Quicksand-SemiBold', fontSize: 14, color: p.dark ? p.text : '#fff', marginTop: 2 },
        deliverChange: { fontFamily: 'Quicksand-Bold', fontSize: 13, color: p.dark ? p.muted : 'rgba(255,255,255,0.7)' },

        summary: {
            marginTop: 16, padding: 18, borderRadius: 24, backgroundColor: p.card,
            shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, ...softShadow,
        },
        row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
        rowLabel: { fontFamily: 'Quicksand-Medium', fontSize: 14, color: grey },
        rowValue: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: p.text },
        rowLabelBold: { fontFamily: F.hBold, fontSize: 18, color: p.text },
        rowValueBold: { fontFamily: F.h, fontSize: 22, color: p.dark ? p.orangeText : p.orangeDeep },
        divider: { height: 1, backgroundColor: p.dark ? p.line : '#EFEFF2', marginVertical: 2 },
        payNote: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, padding: 10, borderRadius: 12, backgroundColor: p.dark ? p.greenSoft : '#EAF7F0' },
        payNoteText: { flex: 1, fontFamily: 'Quicksand-SemiBold', fontSize: 12.5, color: p.dark ? p.green : '#2F9B65' },
        feeNote: { fontFamily: 'Quicksand-Medium', fontSize: 12, color: grey, marginTop: 10 },

        sugCard: {
            width: 156, padding: 6, paddingBottom: 10, borderRadius: 22, backgroundColor: p.card,
            shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, ...softShadow,
        },
        sugPhoto: { height: 108, borderRadius: 17, overflow: 'hidden', backgroundColor: p.dark ? p.skeleton : '#FFF3E6' },
        sugName: { fontFamily: 'Quicksand-Bold', fontSize: 13, color: p.text, marginTop: 8, marginHorizontal: 4, minHeight: 34 },
        sugBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 6, marginHorizontal: 4 },
        sugPrice: { flexShrink: 1, fontFamily: F.h, fontSize: 15, color: p.text },

        empty: { alignItems: 'center', marginTop: 30, paddingHorizontal: 10 },
        emptyArt: { width: 220, height: 220, borderRadius: 110, backgroundColor: p.orangeSoft, alignItems: 'center', justifyContent: 'center' },
        emptyTitle: { fontFamily: F.h, fontSize: 24, color: p.text, marginTop: 20, textAlign: "center" },
        emptyBody: { fontFamily: 'Quicksand-Medium', fontSize: 14, color: grey, textAlign: 'center', marginTop: 6, lineHeight: 20 },

        primaryBtn: {
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
            height: 54, paddingHorizontal: 26, marginTop: 20, borderRadius: 20, backgroundColor: p.orange,
            shadowColor: p.orange, shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4,
        },
        primaryBtnText: { fontFamily: F.hBold, fontSize: 17, color: '#fff' },

        checkoutBar: {
            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16,
            paddingHorizontal: 20, paddingVertical: 12, backgroundColor: p.card, borderTopLeftRadius: 26, borderTopRightRadius: 26,
            shadowColor: p.shadow, shadowOpacity: p.dark ? 0.4 : 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: -4 }, elevation: 12,
            ...(p.dark ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.line } : null),
        },
        barLabel: { fontFamily: 'Quicksand-Medium', fontSize: 12, color: grey },
        barTotal: { fontFamily: F.h, fontSize: 22, color: p.text },
        barBtn: { flex: 1, marginTop: 0 },
    });
};

export default Cart
