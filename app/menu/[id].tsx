import { useEffect, useMemo, useRef, useState } from "react";
import { Dimensions, FlatList, Linking, Share, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, {
    Extrapolation, FadeInDown, FadeInUp, FadeOutDown, interpolate,
    useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSequence, withSpring,
} from "react-native-reanimated";

import useFetch from "@/lib/useFetch";
import { cachedCategory, cachedOptions, cachedProduct } from "@/lib/productCache";
import { isExportProduct, priceOnRequest, snapCategory, snapMenu, snapOptions, snapPath, snapProduct } from "@/lib/catalog";
import { getCategory, getMenu, getMenuItem, getMenuItemCustomizations, getProductOptions } from "@/lib/api";
import ProductOptions, { answerableGroups, answersToCart, cartToAnswers, missingRequired, OptionAnswers, StepHeader } from "@/components/ProductOptions";
import { useCartStore } from "@/store/cart.store";
import { exportCount, useExportStore } from "@/store/export.store";
import { deliveryFeeForCategory, supportWhatsApp } from "@/constants";
import { getAppConfig } from "@/lib/appConfig";
import { extraLabel, formatNaira } from "@/lib/format";
import { effectivePrice, isSoldOut, lowStock } from "@/lib/pricing";
import ProductBadges from "@/components/ProductBadges";
import ProductImage from "@/components/ProductImage";
import QtyStepper from "@/components/QtyStepper";
import SalePrice from "@/components/SalePrice";
import { CartCustomization, Customization, MenuItem } from "@/type";
import Skeleton from "@/components/Skeleton";
import { F, Palette, ThemeScope, shadowFor, useTheme, useThemedStyles } from "@/lib/theme";

type IconName = keyof typeof Ionicons.glyphMap;

const { width: SCREEN_W } = Dimensions.get("window");
const HERO_H = Math.round(SCREEN_W * 0.95);
// Default accent when the category has no colour of its own.
const ORANGE = "#FD652A";
// The "Added" snackbar stays dark in both themes.
const SNACK_INK = "#181C2E";
// Small phones (360dp): a slimmer quantity stepper leaves the add button room for its label.
const COMPACT = SCREEN_W < 380;

/**
 * Short button label for an unanswered question: "Number Topper (State The Age)" → "Choose number topper",
 * "What number would you like on your cake?" → "What number would you like…". Never longer than ~30 characters.
 */
const missingLabel = (question: string) => {
    let s = question.replace(/\([^)]*\)/g, " ").replace(/[?:.!]+\s*$/, "").replace(/\s+/g, " ").trim() || question.trim();
    const asks = /^(what|which|how|when|where|who|specify|state|enter|select|choose|pick|tell|type|write|add|upload)\b/i.test(s);
    if (s.length > 24) {
        const cut = s.slice(0, 24);
        const space = cut.lastIndexOf(" ");
        const head = (space > 10 ? cut.slice(0, space) : cut)
            .replace(/(\s+(on|the|a|an|of|for|to|in|at|your|and|or|with|would|you|like))+$/i, "")
            .replace(/[\s,&-]+$/, "");
        s = `${head}…`;
    }
    return asks ? s.charAt(0).toUpperCase() + s.slice(1) : `Choose ${s.toLowerCase()}`;
};

// Icons for the seeded add-ons/extras (no emoji); anything else gets a sparkle.
const CUSTOMIZATION_ICON: Record<string, IconName> = {
    "birthday candles": "flame-outline",
    "edible photo topper": "image-outline",
    "extra frosting": "ice-cream-outline",
    "gift message card": "mail-outline",
    "extra ice": "snow-outline",
    "chilled delivery": "thermometer-outline",
    "cake knife & plates set": "restaurant-outline",
    "gift box packaging": "gift-outline",
    "balloons bundle": "balloon-outline",
    "extra server/waiter": "people-outline",
    "disposable plates & cutlery pack": "fast-food-outline",
    "chairs & tables setup": "grid-outline",
};
const iconFor = (name: string): IconName => CUSTOMIZATION_ICON[name.trim().toLowerCase()] ?? "sparkles-outline";

/** One of the three info tiles under the price. */
const InfoTile = ({ icon, value, label }: { icon: IconName; value: string; label: string }) => {
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.tile}>
            <Ionicons name={icon} size={20} color={p.orange} />
            <Text style={styles.tileValue} numberOfLines={1}>{value}</Text>
            <Text style={styles.tileLabel} numberOfLines={1}>{label}</Text>
        </View>
    );
};

/**
 * Add-on / extra as a full-width row: icon, name (wraps freely) with its price under it, then a
 * tick box (once-only extras) or Add → − n + (the admin's "how many" limit is over 1).
 */
const AddonCard = ({ item, qty, onChange }: { item: Customization; qty: number; onChange: (n: number) => void }) => {
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const selected = qty > 0;
    const max = Math.max(1, Number(item.max_qty ?? 1));
    const price = Number(item.price);
    const head = (
        <>
            <View style={[styles.addonIcon, selected && { backgroundColor: p.orange }]}>
                <Ionicons name={iconFor(item.name)} size={19} color={selected ? "#fff" : p.orange} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.addonName}>{item.name}</Text>
                <Text style={[styles.addonPrice, !(price > 0) && styles.addonFree]}>
                    {price > 0 ? `+${formatNaira(price)}${max > 1 ? " each" : ""}` : "Free"}
                </Text>
                {max > 1 && qty > 1 && price > 0 && (
                    <Text style={styles.addonLine}>{qty} × {formatNaira(price)} = {formatNaira(price * qty)}</Text>
                )}
            </View>
        </>
    );
    if (max > 1) {
        return (
            <View style={[styles.addon, selected && styles.addonOn]}>
                {head}
                <QtyStepper value={qty} max={max} onChange={onChange} label={item.name} />
            </View>
        );
    }
    return (
        <TouchableOpacity
            onPress={() => { Haptics.selectionAsync().catch(() => {}); onChange(selected ? 0 : 1); }}
            activeOpacity={0.85}
            style={[styles.addon, selected && styles.addonOn]}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`${item.name}, ${price > 0 ? `plus ${formatNaira(price)}` : "free"}`}
        >
            {head}
            <View style={[styles.check, selected && styles.checkOn]}>
                {selected && <Ionicons name="checkmark" size={13} color="#fff" />}
            </View>
        </TouchableOpacity>
    );
};

const SimilarCard = ({ item }: { item: MenuItem }) => {
    const styles = useThemedStyles(makeStyles);
    return (
    <TouchableOpacity
        style={styles.similar}
        activeOpacity={0.85}
        onPress={() => router.push({ pathname: "/menu/[id]", params: { id: item.id } })}
    >
        <View style={styles.similarPhoto}>
            <ProductImage imageUrl={item.image_url} className="size-full" resizeMode="cover" />
        </View>
        <Text style={styles.similarName} numberOfLines={2}>{item.name}</Text>
        {priceOnRequest(item)
            ? <Text style={styles.similarPrice}>Price on request</Text>
            : isSoldOut(item)
                ? <Text style={[styles.similarPrice, styles.similarOff]}>Sold out</Text>
                : <SalePrice item={item} style={styles.similarPrice} stacked />}
    </TouchableOpacity>
    );
};

export default function ProductPage() {
    return <ThemeScope><ProductDetails /></ThemeScope>;
}

function ProductDetails() {
    // `edit` = the cart line being changed (opened by tapping it in the cart).
    // `export` = opened from the Export category (the product may also be sold in Local Market).
    const { id, edit, export: fromExport } = useLocalSearchParams<{ id: string; edit?: string; export?: string }>();
    const insets = useSafeAreaInsets();
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const { addItem, replaceItem, getTotalItems, getTotalPrice } = useCartStore();
    const addToExportList = useExportStore((s) => s.add);
    const exportListCount = useExportStore((s) => exportCount(s.items));
    const editIndex = edit != null && edit !== '' ? Number(edit) : -1;
    const editing = useCartStore((s) => (editIndex >= 0 && s.items[editIndex]?.id === id ? s.items[editIndex] : undefined));
    const [editLine] = useState(editing);   // the line as it was when the page opened

    // Open instantly with the copy from the list the customer tapped; the fresh copy replaces it when it arrives.
    const { data: fetchedItem, loading } = useFetch({ fn: getMenuItem, params: { id }, key: "shop:product" });
    const item = fetchedItem ?? cachedProduct(id) ?? snapProduct(id);
    const { data: customizations } = useFetch({ fn: getMenuItemCustomizations, params: { id }, key: "shop:addons" });
    const { data: fetchedOptions } = useFetch({ fn: getProductOptions, params: { id }, key: "shop:options" });
    const optionGroups = fetchedOptions ?? cachedOptions(id) ?? snapOptions(id);
    const [answers, setAnswers] = useState<OptionAnswers>({ picks: {}, texts: {} });

    // Product → its subcategory → main category (which carries the delivery note).
    const subcategoryId = item?.category_id ?? "";
    const { data: fetchedSub } = useFetch({ fn: getCategory, params: { id: subcategoryId }, skip: !subcategoryId });
    const subcategory = fetchedSub ?? cachedCategory(subcategoryId) ?? snapCategory(subcategoryId);
    const parentId = subcategory?.parent_id ?? "";
    const { data: fetchedParent } = useFetch({ fn: getCategory, params: { id: parentId }, skip: !parentId });
    const parentCategory = fetchedParent ?? cachedCategory(parentId) ?? snapCategory(parentId);
    const { data: similarRaw } = useFetch({ fn: getMenu, params: { category: subcategoryId, limit: 10 }, skip: !subcategoryId, initial: () => snapMenu(subcategoryId)?.slice(0, 10) });

    // How many of each add-on, per item (by add-on id).
    const [addonQty, setAddonQty] = useState<Record<string, number>>({});
    // What the stepper was set to; capped by the stock left further down.
    const [pickedQty, setQuantity] = useState(1);
    // Already in the cart on other lines (counted stock is shared between them).
    const inCartElsewhere = useCartStore((s) => s.items.reduce((n, i, k) => (i.id === id && k !== editIndex ? n + i.quantity : n), 0));
    const [expanded, setExpanded] = useState(false);
    // Which photo of the gallery is showing.
    const [photoIndex, setPhotoIndex] = useState(0);
    const [added, setAdded] = useState(false);
    const addedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (addedTimer.current) clearTimeout(addedTimer.current); }, []);

    // Where the "Make it yours" steps start inside the sheet (for scroll-to).
    const [optionsY, setOptionsY] = useState(0);
    const scrollRef = useAnimatedRef<Animated.ScrollView>();

    // Scroll-driven hero (parallax + pull-to-zoom) and a top bar that fades in.
    const scrollY = useSharedValue(0);
    const onScroll = useAnimatedScrollHandler((e) => { scrollY.value = e.contentOffset.y; });
    const heroStyle = useAnimatedStyle(() => ({
        transform: [
            { translateY: interpolate(scrollY.value, [-HERO_H, 0, HERO_H], [-HERO_H / 2, 0, HERO_H * 0.5], Extrapolation.CLAMP) },
            { scale: interpolate(scrollY.value, [-HERO_H, 0], [2, 1], Extrapolation.CLAMP) },
        ],
    }));
    // Several photos: the gallery scrolls with the page (so it can be swiped), so it moves by the
    // scroll as well to land exactly where the fixed hero above would be.
    const galleryStyle = useAnimatedStyle(() => ({
        transform: [
            { translateY: interpolate(scrollY.value, [-HERO_H, 0, HERO_H], [-HERO_H * 1.5, 0, HERO_H * 1.5], Extrapolation.CLAMP) },
            { scale: interpolate(scrollY.value, [-HERO_H, 0], [2, 1], Extrapolation.CLAMP) },
        ],
    }));
    const barStyle = useAnimatedStyle(() => ({
        opacity: interpolate(scrollY.value, [HERO_H * 0.45, HERO_H * 0.7], [0, 1], Extrapolation.CLAMP),
    }));

    const btnScale = useSharedValue(1);
    const btnStyle = useAnimatedStyle(() => ({ transform: [{ scale: btnScale.value }] }));

    const addons = useMemo(() => customizations ?? [], [customizations]);

    // Editing from the cart: fill in the choices and quantity the customer had, once they're loaded.
    const prefilled = useRef(false);
    useEffect(() => {
        const line = editLine;
        if (!line || prefilled.current || optionGroups == null || customizations == null) return;
        prefilled.current = true;
        const lines = line.customizations ?? [];
        setAnswers(cartToAnswers(answerableGroups(optionGroups), lines));
        setAddonQty(Object.fromEntries(lines.filter((c) => c.type === 'topping' || c.type === 'side').map((c) => [c.id, c.qty ?? 1])));
        setQuantity(line.quantity);
    }, [editLine, optionGroups, customizations]);
    // The chosen add-ons as cart lines: price = price × how many.
    const selected = useMemo((): CartCustomization[] => addons.flatMap((c) => {
        const n = addonQty[c.id] ?? 0;
        return n > 0 ? [{ id: c.id, name: c.name, price: Number(c.price) * n, type: c.type, qty: n, unit_price: Number(c.price) }] : [];
    }), [addons, addonQty]);
    // Shown as two steps: Add-ons (toppings, candles…) and Extras (sides, gift box…); empty ones are skipped.
    const addonSections = useMemo(() => [
        { title: "Add-ons", items: addons.filter((c) => c.type !== "side") },
        { title: "Extras", items: addons.filter((c) => c.type === "side") },
    ].filter((s) => s.items.length > 0), [addons]);
    const similar = (similarRaw ?? []).filter((m) => m.id !== id).slice(0, 8);
    // The main photo, then the extra ones (no blanks, no repeats).
    const photos = useMemo(
        () => [...new Set([item?.image_url, ...(item?.images ?? [])].filter((u): u is string => !!u))],
        [item?.image_url, item?.images],
    );
    const gallery = photos.length > 1;

    // Skeleton only when we have nothing to show yet (opened from a link, not from a list).
    if (!item && loading) {
        return (
            <View style={styles.screen}>
                <Skeleton height={HERO_H} radius={0} />
                <View style={[styles.sheet, { marginTop: -32 }]}>
                    <View style={styles.grabber} />
                    <View style={{ gap: 10 }}>
                        <Skeleton width={130} height={26} radius={999} />
                        <Skeleton width="78%" height={30} radius={9} />
                        <Skeleton width={120} height={28} radius={9} />
                    </View>
                    <View style={styles.tiles}>
                        {[0, 1, 2].map((i) => <Skeleton key={i} height={70} radius={18} style={{ flex: 1 }} />)}
                    </View>
                    <View style={{ gap: 9 }}>
                        <Skeleton width="100%" height={14} radius={7} />
                        <Skeleton width="94%" height={14} radius={7} />
                        <Skeleton width="62%" height={14} radius={7} />
                    </View>
                    <Skeleton height={48} radius={18} />
                </View>
                <View style={[styles.topButtons, { top: insets.top + 10 }]} pointerEvents="box-none">
                    <TouchableOpacity style={styles.roundBtn} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityLabel="Back">
                        <Ionicons name="chevron-back" size={22} color={p.text} />
                    </TouchableOpacity>
                </View>
            </View>
        );
    }
    if (!item) {
        return (
            <View style={[styles.screen, styles.center]}>
                <Ionicons name="fast-food-outline" size={44} color={p.faint} />
                <Text style={styles.sectionTitle}>Item not found</Text>
                <TouchableOpacity style={styles.addBtn} onPress={() => router.back()}>
                    <Text style={styles.addBtnText}>Go back</Text>
                </TouchableOpacity>
            </View>
        );
    }

    // The whole branch from the top (works at any depth: Local Market › Fruits › Bananas).
    const branch = snapPath(subcategoryId) ?? [];
    const mainCategory = branch[0] ?? (subcategory && !subcategory.parent_id ? subcategory : parentCategory);
    const accent = mainCategory?.color ?? ORANGE;
    // The product's own delivery settings (Admin › Products) win over its category's.
    const deliveryNote = item.delivery_note || mainCategory?.delivery_note || "Same-day delivery";
    const deliveryShort = /var/i.test(deliveryNote) ? "Varies" : /next/i.test(deliveryNote) ? "Next day" : "Same day";
    // Made to order (Wedding Cakes): no cart. Customers send an enquiry; design and price are agreed on WhatsApp.
    // …and any product the admin set to "Price on request", wherever it's filed (the server applies the same rule).
    // Export (its own category, or opened from it): added to the export list and priced in a quote.
    const exporting = !editLine && (fromExport === "1" || isExportProduct(item) || !!subcategory?.is_export || !!parentCategory?.is_export);
    const priceAsked = !!subcategory?.enquiry_only || !!parentCategory?.enquiry_only || branch.some((c) => c.enquiry_only) || !!item.hide_price;
    const enquiry = !exporting && priceAsked;
    // Cakes get the cake enquiry form; anything else on "Price on request" is asked about on WhatsApp.
    const cakeEnquiry = /cake/i.test(item.name) || branch.some((c) => /cake/i.test(c.name));
    // The customer's choices (size, flavour, add-ons…) go with the message, one per line.
    const askOnWhatsApp = (choices: string[] = []) => Linking.openURL(`https://wa.me/${supportWhatsApp()}?text=${encodeURIComponent([
        cakeEnquiry
            ? `Hello U Angel Foods, I’d like a cake like “${item.name}”. Can we talk about the design?`
            : `Hello U Angel Foods, I’d like to ask about “${item.name}”${quantity > 1 ? ` (${quantity})` : ""}. What’s the price?`,
        ...(choices.length ? ["", "My choices:", ...choices.map((c) => `• ${c}`)] : []),
    ].join("\n"))}`).catch(() => {});
    const deliveryFee = item.delivery_fee != null ? Number(item.delivery_fee) : deliveryFeeForCategory(mainCategory?.name);
    const groups = answerableGroups(optionGroups ?? []);
    // The page opens before its choices (size, flavour…) and category arrive; adding waits for them
    // so a required choice or a made-to-order product is never skipped.
    const ready = optionGroups != null && (!subcategoryId || !!subcategory) && (!parentId || !!parentCategory);
    const optionLines = answersToCart(groups, answers);
    // Counted stock (cart only; export orders are quoted): never more than what's left, less what's
    // already in the cart. Export lists can be big (999); the cart stops at 50.
    const stockLeft = !exporting && typeof item.stock_qty === "number" ? item.stock_qty - inCartElsewhere : null;
    const allInCart = stockLeft !== null && stockLeft <= 0 && !isSoldOut(item);
    const maxQty = exporting ? 999 : Math.max(1, Math.min(50, stockLeft ?? 50));
    const quantity = Math.max(1, Math.min(pickedQty, maxQty));
    const fewLeft = lowStock(item);
    // The sale price when there is one: the cart and export list match what's charged.
    const unitPrice = effectivePrice(item)
        + selected.reduce((sum, c) => sum + Number(c.price), 0)
        + optionLines.reduce((sum, c) => sum + c.price, 0);
    const total = unitPrice * quantity;
    const longDescription = (item.description ?? "").length > 140;
    const cartCount = getTotalItems();
    // Switched off, none left, or the customer already has every one that's left in the cart.
    const soldOut = isSoldOut(item) || allInCart;
    const missing = missingRequired(groups, answers);
    const hasChoices = groups.length > 0 || addons.length > 0;
    const pricedOptions = groups.some((g) => g.option_values?.some((v) => Number(v.price) > 0));

    // Third info tile: real nutrition when we have it, otherwise how payment works.
    const thirdTile: { icon: IconName; value: string; label: string } =
        item.calories != null ? { icon: "flame-outline", value: `${item.calories} kcal`, label: "Energy" }
        : item.protein != null ? { icon: "barbell-outline", value: `${item.protein}g`, label: "Protein" }
        : { icon: "shield-checkmark-outline", value: "Paystack", label: "Secure pay" };

    const choiceSummary = [
        ...optionLines.map(extraLabel),
        ...[["Add-ons", selected.filter((c) => c.type !== "side")], ["Extras", selected.filter((c) => c.type === "side")]]
            .filter(([, list]) => (list as CartCustomization[]).length > 0)
            .map(([title, list]) => `${title}: ${(list as CartCustomization[]).map(extraLabel).join(", ")}`),
    ];

    const buttonLabel = allInCart ? `All ${item.stock_qty} left are in your cart`
        : soldOut ? "Sold out right now"
        : missing.length ? missingLabel(missing[0])
        : exporting ? (priceAsked ? "Add to export list" : `Add to export list · ${formatNaira(total)}`)
        : `${editLine ? "Update item" : "Add to cart"} · ${formatNaira(total)}`;
    const buttonA11y = soldOut ? buttonLabel
        : missing.length ? `Choose ${missing[0]} to continue${missing.length > 1 ? `, ${missing.length - 1} more required` : ""}`
        : editLine ? `Update this cart item: ${quantity}, ${formatNaira(total)}` : `Add ${quantity} to cart, ${formatNaira(total)}`;

    const scrollToOptions = () => {
        scrollRef.current?.scrollTo({ y: Math.max(0, HERO_H - 32 + optionsY - 90), animated: true });
    };

    const share = () => {
        Share.share({ message: `${item.name}${enquiry ? "" : ` – ${formatNaira(effectivePrice(item))}`} on U Angel Foods. Every order helps feed someone in need.` }).catch(() => {});
    };

    // Price on request: the same choices as a normal product, sent with the enquiry instead of added to the cart.
    const sendEnquiry = () => {
        if (!ready) return;
        if (missing.length) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
            return scrollToOptions();
        }
        if (!cakeEnquiry) return askOnWhatsApp(choiceSummary);
        router.push({
            pathname: "/cake-enquiry",
            params: { productId: item.id, choices: JSON.stringify({ answers, addons: selected }) },
        });
    };

    const handleAddToCart = () => {
        if (soldOut || !ready) return;
        if (missing.length) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
            return scrollToOptions();
        }
        if (exporting) {
            addToExportList({
                id: item.id, name: item.name, image_url: item.image_url, emoji: item.emoji,
                unit_price: priceAsked ? 0 : unitPrice, price_on_request: priceAsked || undefined,
                choices: choiceSummary,
            }, quantity);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            btnScale.set(withSequence(withSpring(0.94, { damping: 10, stiffness: 400 }), withSpring(1, { damping: 8 })));
            setAdded(true);
            if (addedTimer.current) clearTimeout(addedTimer.current);
            addedTimer.current = setTimeout(() => setAdded(false), 4000);
            return;
        }
        const cartCustomizations: CartCustomization[] = [...optionLines, ...selected];
        if (editLine) {
            // Editing from the cart: that line becomes this, then back to the cart.
            replaceItem(editIndex, { id: item.id, name: item.name, price: effectivePrice(item), image_url: item.image_url, emoji: item.emoji, customizations: cartCustomizations }, quantity);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            return router.canGoBack() ? router.back() : router.replace('/bag');
        }
        addItem({ id: item.id, name: item.name, price: effectivePrice(item), image_url: item.image_url, emoji: item.emoji, customizations: cartCustomizations }, quantity);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        btnScale.set(withSequence(withSpring(0.94, { damping: 10, stiffness: 400 }), withSpring(1, { damping: 8 })));
        setAdded(true);
        if (addedTimer.current) clearTimeout(addedTimer.current);
        addedTimer.current = setTimeout(() => setAdded(false), 4000);
    };

    return (
        <View style={styles.screen}>
            {/* Hero photo (behind the scrolling sheet). Several photos: the swipeable gallery inside the scroll below. */}
            {!gallery && (
                <Animated.View style={[styles.hero, heroStyle]}>
                    <ProductImage imageUrl={item.image_url} className="size-full" resizeMode="cover" priority="high" size="full" />
                    <View style={styles.heroShade} />
                </Animated.View>
            )}

            <Animated.ScrollView
                ref={scrollRef}
                onScroll={onScroll}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingTop: gallery ? 0 : HERO_H - 32, paddingBottom: 150 + insets.bottom }}
            >
                {gallery && (
                    // Inside the scroll so it can be swiped (the fixed hero sits under the scroll and gets no touches).
                    <Animated.View style={[styles.gallery, galleryStyle]}>
                        <FlatList
                            data={photos}
                            keyExtractor={(u) => u}
                            horizontal
                            pagingEnabled
                            showsHorizontalScrollIndicator={false}
                            onMomentumScrollEnd={(e) => setPhotoIndex(Math.round(e.nativeEvent.contentOffset.x / SCREEN_W))}
                            renderItem={({ item: uri, index }) => (
                                <View style={{ width: SCREEN_W, height: HERO_H }} accessible accessibilityLabel={`${item.name}, photo ${index + 1} of ${photos.length}`}>
                                    <ProductImage imageUrl={uri} className="size-full" resizeMode="cover" priority={index === 0 ? "high" : "normal"} size="full" />
                                </View>
                            )}
                        />
                        <View style={styles.heroShade} pointerEvents="none" />
                        <View style={styles.dots} pointerEvents="none">
                            {photos.map((u, i) => <View key={u} style={[styles.dot, i === photoIndex && styles.dotOn]} />)}
                        </View>
                    </Animated.View>
                )}
                <View style={[styles.sheet, gallery && { marginTop: -32 }]}>
                    <View style={styles.grabber} />

                    {/* Title block */}
                    <Animated.View entering={FadeInDown.delay(60).springify().damping(16)} style={{ gap: 8 }}>
                        {(subcategory || mainCategory) && (
                            <TouchableOpacity
                                style={[styles.crumb, { backgroundColor: `${accent}1F` }]}
                                onPress={() => subcategory && router.push({ pathname: "/subcategory/[id]", params: { id: subcategory.id } })}
                                hitSlop={6}
                            >
                                <Text style={[styles.crumbText, { color: accent }]} numberOfLines={1}>
                                    {(branch.length ? branch.map((c) => c.name) : [mainCategory?.name, subcategory?.parent_id ? subcategory.name : null]).filter(Boolean).join("  ›  ")}
                                </Text>
                            </TouchableOpacity>
                        )}
                        <Text style={styles.name}>{item.name}</Text>
                        <ProductBadges item={item} variant="page" />
                        {exporting && priceAsked ? (
                            <View style={styles.priceRow}>
                                <Text style={[styles.price, { fontSize: 20 }]}>Price on request</Text>
                                <Text style={styles.priceNote}>priced in your export quote</Text>
                            </View>
                        ) : enquiry ? (
                            <View style={styles.priceRow}>
                                <Text style={[styles.price, { fontSize: 20 }]}>{cakeEnquiry ? "Custom design" : "Price on request"}</Text>
                                {cakeEnquiry && <Text style={styles.priceNote}>price on request</Text>}
                            </View>
                        ) : (
                            <View style={styles.priceRow}>
                                <SalePrice item={item} style={styles.price} prefix={pricedOptions ? "From " : ""} large />
                                {pricedOptions && <Text style={styles.priceNote}>price depends on your choices</Text>}
                            </View>
                        )}
                        {fewLeft !== null && !exporting && !enquiry && (
                            <View style={styles.lowPill}>
                                <Ionicons name="flame" size={14} color={p.orangeText} />
                                <Text style={styles.lowText}>Only {fewLeft} left</Text>
                            </View>
                        )}
                        {isSoldOut(item) && (
                            <View style={styles.soldOutPill}>
                                <Ionicons name="close-circle" size={14} color={p.danger} />
                                <Text style={styles.soldOutText}>Sold out right now</Text>
                            </View>
                        )}
                    </Animated.View>

                    {/* Info tiles */}
                    <Animated.View entering={FadeInDown.delay(110).springify().damping(16)} style={styles.tiles}>
                        {exporting ? (
                            <>
                                <InfoTile icon="globe-outline" value="Worldwide" label="Ships to" />
                                <InfoTile icon="airplane-outline" value="Air or sea" label="Shipping" />
                                <InfoTile icon="document-text-outline" value="Quote first" label="Payment" />
                            </>
                        ) : enquiry ? (
                            <>
                                <InfoTile icon="color-palette-outline" value="Made for you" label="Design" />
                                <InfoTile icon="calendar-outline" value="Agreed" label="Delivery date" />
                                <InfoTile icon="swap-horizontal-outline" value="Transfer" label="Payment" />
                            </>
                        ) : item.is_campaign ? (
                            <>
                                <InfoTile icon="heart-outline" value="Next day" label="Given out" />
                                <InfoTile icon="card-outline" value="Online" label="Payment" />
                                <InfoTile icon="people-outline" value="Less privileged" label="Who it feeds" />
                            </>
                        ) : (
                            <>
                                <InfoTile icon="time-outline" value={deliveryShort} label="Delivery" />
                                <InfoTile icon="bicycle-outline" value={formatNaira(deliveryFee)} label="Delivery fee" />
                                <InfoTile icon={thirdTile.icon} value={thirdTile.value} label={thirdTile.label} />
                            </>
                        )}
                    </Animated.View>

                    {/* Description */}
                    {item.description ? (
                        <Animated.View entering={FadeInDown.delay(160).springify().damping(16)}>
                            <Text style={styles.description} numberOfLines={expanded ? undefined : 3}>{item.description}</Text>
                            {longDescription && (
                                <TouchableOpacity onPress={() => setExpanded((v) => !v)} hitSlop={8}>
                                    <Text style={styles.readMore}>{expanded ? "Show less" : "Read more"}</Text>
                                </TouchableOpacity>
                            )}
                        </Animated.View>
                    ) : null}

                    {/* Mission */}
                    <Animated.View entering={FadeInDown.delay(200).springify().damping(16)} style={styles.mission}>
                        <Ionicons name="heart" size={18} color={p.orange} />
                        <Text style={styles.missionText}>{getAppConfig().texts.charityLine}</Text>
                    </Animated.View>

                    {/* Made to order: how the enquiry works */}
                    {enquiry && (
                        <Animated.View entering={FadeInDown.delay(240).springify().damping(16)} style={styles.enqCard}>
                            <Text style={styles.enqEyebrow}>HOW IT WORKS</Text>
                            {((cakeEnquiry ? [
                                ["paper-plane", "Send us an enquiry", "Your date, guests and design ideas."],
                                ["logo-whatsapp", "We design it with you", "On WhatsApp, until it’s exactly what you want."],
                                ["receipt", "Get your invoice", "Pay by bank transfer."],
                                ["checkmark-done", "We confirm and start baking", "You get your receipt on WhatsApp."],
                            ] : [
                                ["logo-whatsapp", "Ask us on WhatsApp", "Tell us what you need and how many."],
                                ["receipt", "Get your price and invoice", "Pay by bank transfer."],
                                ["checkmark-done", "We confirm your order", "You get your receipt on WhatsApp."],
                            ]) as [IconName, string, string][]).map(([icon, t, s], i, all) => (
                                <View key={t} style={styles.enqRow}>
                                    <View style={{ alignItems: "center" }}>
                                        <View style={styles.enqIcon}><Ionicons name={icon} size={15} color={accent} /></View>
                                        {i < all.length - 1 && <View style={styles.enqLine} />}
                                    </View>
                                    <View style={{ flex: 1, paddingBottom: i < all.length - 1 ? 12 : 0 }}>
                                        <Text style={styles.enqTitle}>{t}</Text>
                                        <Text style={styles.enqText}>{s}</Text>
                                    </View>
                                </View>
                            ))}
                        </Animated.View>
                    )}

                    {/* "Make it yours" entry card → scrolls to the steps */}
                    {hasChoices && !soldOut && (
                        <Animated.View entering={FadeInDown.delay(240).springify().damping(16)}>
                            <TouchableOpacity style={styles.makeCard} onPress={scrollToOptions} activeOpacity={0.85}>
                                <View style={styles.makeIcon}><Ionicons name="sparkles" size={19} color="#fff" /></View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.makeTitle}>Make it yours</Text>
                                    <Text style={styles.makeText} numberOfLines={2}>
                                        {[...groups.map((g) => g.name.toLowerCase()), ...addonSections.map((s) => s.title.toLowerCase())].join(", ")}
                                    </Text>
                                </View>
                                <Ionicons name="chevron-down" size={18} color={p.muted} />
                            </TouchableOpacity>
                        </Animated.View>
                    )}

                    {/* Steps */}
                    {/* Price on request too: the choices go with the enquiry. */}
                    {hasChoices && (
                        <View style={styles.steps} onLayout={(e) => setOptionsY(e.nativeEvent.layout.y)}>
                            <ProductOptions groups={groups} answers={answers} onChange={setAnswers} startStep={1} />

                            {/* Add-ons (admin type "Add-on") and Extras (type "Extra") as two separate steps. */}
                            {addonSections.map((sec, si) => (
                                <View key={sec.title} style={{ gap: 12 }}>
                                    <StepHeader step={groups.length + 1 + si} title={sec.title} required={false} />
                                    <View style={styles.addonGrid}>
                                        {sec.items.map((c) => (
                                            <AddonCard key={c.id} item={c} qty={addonQty[c.id] ?? 0}
                                                onChange={(n) => setAddonQty((prev) => ({ ...prev, [c.id]: n }))} />
                                        ))}
                                    </View>
                                </View>
                            ))}

                            {choiceSummary.length > 0 && (
                                <Animated.View entering={FadeInDown.springify().damping(16)} style={styles.summary}>
                                    <Text style={styles.summaryLabel}>YOUR CHOICES</Text>
                                    {choiceSummary.map((line) => (
                                        <Text key={line} style={styles.summaryLine}>{line}</Text>
                                    ))}
                                </Animated.View>
                            )}
                        </View>
                    )}

                    {/* Export: what happens after adding */}
                    {exporting && (
                        <View style={styles.exportNote}>
                            <Ionicons name="information-circle-outline" size={18} color={p.muted} />
                            <Text style={styles.exportNoteText}>Nothing is paid now. Add what you need to your export list and send it. We reply with the full price: food, packing and shipping.</Text>
                        </View>
                    )}

                    {/* Similar items */}
                    {similar.length > 0 && (
                        <View style={{ marginTop: 28 }}>
                            <View style={styles.sectionHead}>
                                <Text style={styles.sectionTitle}>More from {subcategory?.name ?? "this category"}</Text>
                            </View>
                            <FlatList
                                data={similar}
                                keyExtractor={(m) => m.id}
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                style={{ marginHorizontal: -20, marginTop: 12 }}
                                contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}
                                renderItem={({ item: m }) => <SimilarCard item={m} />}
                            />
                        </View>
                    )}
                </View>
            </Animated.ScrollView>

            {/* Top bar: title bar that fades in on scroll + always-visible round buttons */}
            <Animated.View style={[styles.topBarBg, { height: insets.top + 64 }, barStyle]}>
                <Text style={[styles.topBarTitle, { marginTop: insets.top + 20 }]} numberOfLines={1}>{item.name}</Text>
            </Animated.View>
            <View style={[styles.topButtons, { top: insets.top + 10 }]} pointerEvents="box-none">
                <TouchableOpacity style={styles.roundBtn} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityLabel="Back">
                    <Ionicons name="chevron-back" size={22} color={p.text} />
                </TouchableOpacity>
                <View style={{ flexDirection: "row", gap: 10 }}>
                    <TouchableOpacity style={styles.roundBtn} onPress={share} accessibilityLabel="Share">
                        <Ionicons name="share-outline" size={20} color={p.text} />
                    </TouchableOpacity>
                    {exporting ? (
                        <TouchableOpacity style={styles.roundBtn} onPress={() => router.push("/export-list")} accessibilityLabel={`Export list, ${exportListCount} items`}>
                            <Ionicons name="globe-outline" size={21} color={p.text} />
                            {exportListCount > 0 && (
                                <View style={styles.cartBadge}><Text style={styles.cartBadgeText}>{exportListCount > 99 ? "99+" : exportListCount}</Text></View>
                            )}
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity style={styles.roundBtn} onPress={() => router.push("/bag")} accessibilityLabel={`Cart, ${cartCount} items`}>
                            <Ionicons name="bag-handle-outline" size={21} color={p.text} />
                            {cartCount > 0 && (
                                <View style={styles.cartBadge}><Text style={styles.cartBadgeText}>{cartCount > 99 ? "99+" : cartCount}</Text></View>
                            )}
                        </TouchableOpacity>
                    )}
                </View>
            </View>

            {/* "Added" snackbar */}
            {added && (
                <Animated.View entering={FadeInUp.springify().damping(15)} exiting={FadeOutDown} style={[styles.snack, { bottom: 100 + insets.bottom }]}>
                    <View style={styles.snackTick}><Ionicons name="checkmark" size={16} color="#fff" /></View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.snackText}>{exporting ? "Added to export list" : "Added to cart"}</Text>
                        <Text style={styles.snackSub}>
                            {exporting
                                ? `${exportListCount} item${exportListCount === 1 ? "" : "s"} on your list`
                                : `${cartCount} item${cartCount === 1 ? "" : "s"} · ${formatNaira(getTotalPrice())} so far`}
                        </Text>
                    </View>
                    <TouchableOpacity onPress={() => router.push(exporting ? "/export-list" : "/bag")} hitSlop={10}>
                        <Text style={styles.snackAction}>{exporting ? "View list" : "View cart"}</Text>
                    </TouchableOpacity>
                </Animated.View>
            )}

            {/* Sticky bottom bar */}
            {enquiry ? (
                <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
                    <TouchableOpacity
                        style={styles.waBtn}
                        onPress={() => askOnWhatsApp(choiceSummary)}
                        accessibilityLabel="Chat with us on WhatsApp"
                    >
                        <Ionicons name="logo-whatsapp" size={22} color="#fff" />
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.addBtn, { flex: 1 }, missing.length ? styles.addBtnNeedsChoice : null, !ready && { opacity: 0.7 }]}
                        onPress={sendEnquiry}
                        disabled={!ready}
                        activeOpacity={0.88}
                        accessibilityLabel={missing.length ? `Choose ${missing[0]} to continue` : undefined}
                    >
                        <Ionicons name={missing.length ? "arrow-down-circle-outline" : cakeEnquiry ? "paper-plane" : "logo-whatsapp"} size={18} color="#fff" />
                        <Text style={styles.addBtnText} numberOfLines={1}>
                            {missing.length ? missingLabel(missing[0]) : cakeEnquiry ? "Send an enquiry" : "Ask for the price"}
                        </Text>
                    </TouchableOpacity>
                </View>
            ) : (
            <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
                <View style={styles.stepper}>
                    <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() => { Haptics.selectionAsync().catch(() => {}); setQuantity(Math.max(1, quantity - 1)); }}
                        accessibilityLabel="Decrease quantity"
                    >
                        <Ionicons name="remove" size={18} color={p.onStrong} />
                    </TouchableOpacity>
                    <Text style={styles.qty}>{quantity}</Text>
                    <TouchableOpacity
                        style={[styles.stepBtn, styles.stepBtnPlus, quantity >= maxQty && { opacity: 0.4 }]}
                        onPress={() => { Haptics.selectionAsync().catch(() => {}); setQuantity(Math.min(maxQty, quantity + 1)); }}
                        disabled={quantity >= maxQty}
                        accessibilityLabel={quantity >= maxQty && stockLeft !== null && stockLeft <= 50 ? `Increase quantity, only ${stockLeft} left` : "Increase quantity"}
                        accessibilityState={{ disabled: quantity >= maxQty }}
                    >
                        <Ionicons name="add" size={18} color={p.onStrong} />
                    </TouchableOpacity>
                </View>

                <Animated.View style={[{ flex: 1 }, btnStyle]}>
                    <TouchableOpacity
                        style={[styles.addBtn, soldOut ? styles.addBtnOff : missing.length ? styles.addBtnNeedsChoice : null, !ready && !soldOut && { opacity: 0.7 }]}
                        onPress={handleAddToCart}
                        activeOpacity={0.88}
                        disabled={soldOut || !ready}
                        accessibilityRole="button"
                        accessibilityLabel={buttonA11y}
                        accessibilityState={{ disabled: soldOut || !ready }}
                    >
                        <Ionicons name={soldOut ? "close-circle-outline" : missing.length ? "arrow-down-circle-outline" : exporting ? "globe-outline" : "bag-add"} size={18} color="#fff" />
                        <View style={styles.addBtnBody}>
                            <Text style={[styles.addBtnText, styles.addBtnLabel]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>
                                {buttonLabel}
                            </Text>
                            {!soldOut && missing.length > 1 ? (
                                <Text style={styles.addBtnSub} numberOfLines={1}>+{missing.length - 1} more required</Text>
                            ) : null}
                        </View>
                    </TouchableOpacity>
                </Animated.View>
            </View>
            )}
        </View>
    );
}

/** Light keeps its exact original shade; dark gets the palette's. */
const lt = (p: Palette, light: string, dark: string) => (p.dark ? dark : light);

const makeStyles = (p: Palette) => StyleSheet.create({
    screen: { flex: 1, backgroundColor: p.bg },
    center: { alignItems: "center", justifyContent: "center", gap: 12 },

    hero: { position: "absolute", top: 0, left: 0, right: 0, height: HERO_H, backgroundColor: lt(p, "#FFF3E6", p.skeleton) },
    gallery: { height: HERO_H, backgroundColor: lt(p, "#FFF3E6", p.skeleton) },
    heroShade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.06)" },

    sheet: { backgroundColor: p.bg, borderTopLeftRadius: 32, borderTopRightRadius: 32, paddingHorizontal: 20, paddingTop: 10, gap: 18, minHeight: 600 },
    grabber: { width: 44, height: 5, borderRadius: 3, backgroundColor: lt(p, "#E8D9CF", p.line), alignSelf: "center", marginBottom: -4 },

    crumb: { alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
    crumbText: { fontFamily: "Quicksand-Bold", fontSize: 12 },
    name: { fontFamily: F.h, fontSize: 28, lineHeight: 33, color: p.text },
    priceRow: { flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: 8 },
    price: { fontFamily: F.h, fontSize: 26, color: p.orangeDeep },
    priceNote: { fontFamily: "Quicksand-SemiBold", fontSize: 13, color: p.muted },
    soldOutPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: p.dangerSoft, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
    soldOutText: { fontFamily: "Quicksand-Bold", fontSize: 12, color: p.danger },
    lowPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: p.orangeSoft, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
    lowText: { fontFamily: "Quicksand-Bold", fontSize: 12, color: p.orangeText },
    dots: { position: "absolute", left: 0, right: 0, bottom: 44, flexDirection: "row", justifyContent: "center", gap: 6 },
    dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.6)" },
    dotOn: { width: 18, backgroundColor: "#fff" },

    tiles: { flexDirection: "row", gap: 8 },
    tile: { flex: 1, backgroundColor: p.card, ...shadowFor(p), borderRadius: 18, paddingVertical: 11, paddingHorizontal: 6, alignItems: "center", gap: 3 },
    tileValue: { fontFamily: F.hBold, fontSize: 14, color: p.text },
    tileLabel: { fontFamily: "Quicksand-SemiBold", fontSize: 11, color: p.muted },

    description: { fontFamily: "Quicksand-Medium", fontSize: 14.5, lineHeight: 22, color: lt(p, "#4B4B55", p.muted) },
    readMore: { fontFamily: "Quicksand-Bold", fontSize: 13.5, color: lt(p, p.orange, p.orangeText), marginTop: 4 },

    mission: { flexDirection: "row", alignItems: "center", gap: 10, padding: 13, borderRadius: 18, backgroundColor: lt(p, "#FFE9DD", p.orangeSoft) },
    missionText: { flex: 1, fontFamily: "Quicksand-Bold", fontSize: 13, color: lt(p, "#9A3412", p.orangeText) },

    makeCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 13, borderRadius: 20, backgroundColor: p.card, ...shadowFor(p) },
    makeIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: p.orange, alignItems: "center", justifyContent: "center" },
    makeTitle: { fontFamily: F.hBold, fontSize: 16, color: p.text },
    makeText: { fontFamily: "Quicksand-SemiBold", fontSize: 12.5, color: p.muted, marginTop: 1 },

    steps: { gap: 26, marginTop: 10 },
    addonGrid: { gap: 8 },
    addon: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 18, borderWidth: 1.5, borderColor: "transparent", backgroundColor: p.card, ...shadowFor(p) },
    addonOn: { borderColor: p.orange, backgroundColor: p.orangeSoft },
    addonIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: lt(p, "#FFF1EA", p.orangeSoft), alignItems: "center", justifyContent: "center" },
    addonName: { fontFamily: "Quicksand-Bold", fontSize: 14.5, lineHeight: 19, color: p.text },
    addonPrice: { fontFamily: "Quicksand-Bold", fontSize: 12.5, color: p.orangeText, marginTop: 2 },
    addonFree: { color: lt(p, "#2F9B65", p.green) },
    addonLine: { fontFamily: "Quicksand-SemiBold", fontSize: 12, color: lt(p, "#2F7A55", p.green), marginTop: 1 },
    check: { width: 22, height: 22, borderRadius: 7, borderWidth: 2, borderColor: lt(p, "#D6D6DD", p.faint), alignItems: "center", justifyContent: "center" },
    checkOn: { backgroundColor: p.orange, borderColor: p.orange },

    summary: { backgroundColor: p.card, ...shadowFor(p), borderRadius: 20, padding: 14, gap: 4 },
    exportNote: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginTop: 18, paddingVertical: 13, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: p.line, backgroundColor: p.field },
    exportNoteText: { flex: 1, fontFamily: F.medium, fontSize: 13.5, lineHeight: 19, color: p.muted },
    summaryLabel: { fontFamily: "Quicksand-Bold", fontSize: 11.5, letterSpacing: 0.8, color: p.muted, marginBottom: 2 },
    summaryLine: { fontFamily: "Quicksand-Bold", fontSize: 13.5, color: p.text },

    sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    sectionTitle: { fontFamily: F.h, fontSize: 20, color: p.text },

    similar: { width: 150, padding: 6, paddingBottom: 10, borderRadius: 22, backgroundColor: p.card, ...shadowFor(p), marginBottom: 10 },
    similarPhoto: { width: "100%", height: 110, borderRadius: 17, overflow: "hidden", backgroundColor: lt(p, "#FFF3E6", p.skeleton) },
    similarName: { fontFamily: "Quicksand-Bold", fontSize: 13, color: p.text, marginTop: 8, marginHorizontal: 4, minHeight: 34 },
    similarPrice: { fontFamily: F.h, fontSize: 15, color: p.text, marginTop: 2, marginHorizontal: 4 },
    similarOff: { fontFamily: "Quicksand-Bold", fontSize: 12.5, color: p.faint },

    topBarBg: {
        position: "absolute", top: 0, left: 0, right: 0, backgroundColor: p.bg, alignItems: "center",
        borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: lt(p, "#E6E6EA", p.line),
    },
    topBarTitle: { fontFamily: F.hBold, fontSize: 17, color: p.text, maxWidth: SCREEN_W - 180 },
    topButtons: { position: "absolute", left: 16, right: 16, flexDirection: "row", justifyContent: "space-between" },
    roundBtn: {
        width: 44, height: 44, borderRadius: 15, backgroundColor: p.card, alignItems: "center", justifyContent: "center",
        shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
    },
    cartBadge: {
        position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9,
        backgroundColor: p.orange, borderWidth: 2, borderColor: p.card, alignItems: "center", justifyContent: "center",
    },
    cartBadgeText: { fontFamily: "Quicksand-Bold", fontSize: 9.5, color: "#fff" },

    snack: {
        position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 12,
        backgroundColor: SNACK_INK, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 13,
        borderWidth: p.dark ? StyleSheet.hairlineWidth : 0, borderColor: p.line,
        shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 10,
    },
    snackTick: { width: 30, height: 30, borderRadius: 15, backgroundColor: "#2F9B65", alignItems: "center", justifyContent: "center" },
    snackText: { fontFamily: "Quicksand-Bold", fontSize: 14.5, color: "#fff" },
    snackSub: { fontFamily: "Quicksand-SemiBold", fontSize: 12, color: "#C9CBD6", marginTop: 1 },
    snackAction: { fontFamily: "Quicksand-Bold", fontSize: 14, color: "#FFB08A" },

    bottomBar: {
        position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "center", gap: COMPACT ? 10 : 12,
        paddingHorizontal: COMPACT ? 16 : 20, paddingTop: 12, backgroundColor: p.card, borderTopLeftRadius: 26, borderTopRightRadius: 26,
        borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: lt(p, "#E6E6EA", p.line),
        shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: -4 }, elevation: 12,
    },
    stepper: { flexDirection: "row", alignItems: "center", gap: COMPACT ? 6 : 10, backgroundColor: p.strong, borderRadius: 18, padding: 4 },
    stepBtn: { width: COMPACT ? 36 : 40, height: COMPACT ? 36 : 40, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" },
    // On dark the stepper itself is orange, so its + is a lighter tint instead of a second orange.
    stepBtnPlus: { backgroundColor: lt(p, p.orange, "rgba(255,255,255,0.26)") },
    qty: { minWidth: 16, textAlign: "center", fontFamily: F.h, fontSize: 18, color: p.onStrong },
    addBtn: {
        flexDirection: "row", alignItems: "center", justifyContent: "center", gap: COMPACT ? 6 : 8, minHeight: 56, borderRadius: 20,
        backgroundColor: p.orange, paddingHorizontal: COMPACT ? 12 : 16, paddingVertical: 6,
        shadowColor: p.orange, shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4,
    },
    addBtnNeedsChoice: { backgroundColor: p.strong, shadowColor: p.strong, shadowOpacity: 0.2 },
    addBtnOff: { backgroundColor: lt(p, "#B4B5C0", p.line), shadowOpacity: 0 },
    addBtnText: { fontFamily: F.hBold, fontSize: 16, color: "#fff", flexShrink: 1 },
    addBtnBody: { flexShrink: 1, alignItems: "center" },
    addBtnLabel: { fontSize: COMPACT ? 14 : 15, lineHeight: COMPACT ? 18 : 19, textAlign: "center" },
    addBtnSub: { fontFamily: "Quicksand-SemiBold", fontSize: 11, color: lt(p, "#C9CBD6", "rgba(255,255,255,0.82)"), marginTop: 1 },
    waBtn: { width: 56, height: 56, borderRadius: 28, backgroundColor: "#1FA855", alignItems: "center", justifyContent: "center" },
    enqCard: { borderRadius: 22, padding: 16, gap: 12, backgroundColor: lt(p, "#FFF8F4", p.card), borderWidth: 1, borderColor: lt(p, "#FFE1D3", p.line) },
    enqEyebrow: { fontFamily: "Quicksand-Bold", fontSize: 11, letterSpacing: 1.3, color: p.muted },
    enqRow: { flexDirection: "row", gap: 12 },
    enqIcon: { width: 32, height: 32, borderRadius: 11, backgroundColor: lt(p, "#fff", p.field), alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: lt(p, "#FFE1D3", p.line) },
    enqLine: { flex: 1, width: 2, backgroundColor: lt(p, "#FFD9C8", p.line), marginTop: 4 },
    enqTitle: { fontFamily: "Quicksand-Bold", fontSize: 14.5, color: p.text },
    enqText: { fontFamily: "Quicksand-Medium", fontSize: 13, color: p.muted, marginTop: 1 },
});
