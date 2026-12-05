import { useEffect, useMemo, useRef, useState } from "react";
import { Dimensions, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated from "react-native-reanimated";

import CartBar from "@/components/CartBar";
import CategoryCard from "@/components/CategoryCard";
import CustomButton from "@/components/CustomButton";
import CustomHeader from "@/components/CustomHeader";
import ProductBadges from "@/components/ProductBadges";
import ProductImage from "@/components/ProductImage";
import QuickAdd from "@/components/QuickAdd";
import SalePrice from "@/components/SalePrice";
import ScalePress from "@/components/ScalePress";
import SubcategoryTile from "@/components/SubcategoryTile";
import { getCategory, getSubcategories } from "@/lib/api";
import { Catalog, childrenOf, countIn, inCategories, pathTo, priceOnRequest, productsIn, snapCategory, snapSubcategories, treeIds } from "@/lib/catalog";
import { formatNaira } from "@/lib/format";
import { prefetchThumbs } from "@/lib/images";
import { byShelfOrder, effectivePrice, isSoldOut } from "@/lib/pricing";
import { riseIn } from "@/lib/motion";
import Skeleton, { ProductCardSkeleton } from "@/components/Skeleton";
import { C, F, orangeGlow, Palette, shadowFor, ThemeScope, useTheme, useThemedStyles } from "@/lib/theme";
import useCatalog from "@/lib/useCatalog";
import useFetch from "@/lib/useFetch";
import { useCartStore } from "@/store/cart.store";
import { exportCount, useExportStore } from "@/store/export.store";
import { Category, MenuItem } from "@/type";

const ORANGE = C.orange;
const GUTTER = 16;
const COLS = 2;
const GAP = 10;
const CARD_W = (Dimensions.get("window").width - GUTTER * 2 - GAP * (COLS - 1)) / COLS;

/**
 * A main category. Shop categories browse like a supermarket aisle:
 *   tabs (subcategories) → chips (groups inside a tab) → sections (headings) → products.
 *   e.g. The Local Market: [Fruits & Vegetables] [Meat…] → (Fruits) (Vegetables) (Herbs) → Bananas / Citrus…
 * Levels that don't exist are simply skipped, and empty branches are hidden.
 * Service categories (Catering) keep their request-a-quote page.
 * `sel` (optional) opens straight at a subcategory/group/section inside it.
 */
export default function CategoryScreen() {
    const { id, sel } = useLocalSearchParams<{ id: string; sel?: string }>();
    const snap = useCatalog();
    const main = snap?.categories.find((c) => c.id === id);

    if (main?.kind === "service") return <ServiceCategory id={id} />;
    if (!snap) return <ThemeScope><CategorySkeleton /></ThemeScope>;
    if (!main) return <ServiceCategory id={id} />;   // unknown here yet: the classic page fetches it
    return <ThemeScope><ShopCategory snap={snap} main={main} sel={sel} /></ThemeScope>;
}

/** Shown for a moment on the very first launch, before the shop is on the phone. */
function CategorySkeleton() {
    const styles = useThemedStyles(makeStyles);
    return (
        <SafeAreaView style={styles.screen} edges={["top"]}>
            <View style={styles.header}>
                <Skeleton width={44} height={44} radius={15} />
                <View style={{ flex: 1, alignItems: "center" }}><Skeleton width={140} height={22} radius={8} /></View>
                <Skeleton width={44} height={44} radius={15} />
            </View>
            <View style={[styles.tabs, { flexDirection: "row", paddingVertical: 4 }]}>
                {[90, 120, 80].map((w) => <Skeleton key={w} width={w} height={40} radius={14} />)}
            </View>
            <View style={{ paddingHorizontal: GUTTER, paddingTop: 16, gap: 14 }}>
                {[0, 1].map((r) => (
                    <View key={r} style={styles.row}>
                        <ProductCardSkeleton width={CARD_W} />
                        <ProductCardSkeleton width={CARD_W} />
                    </View>
                ))}
            </View>
        </SafeAreaView>
    );
}

type Section = { key: string; title: string | null; items: MenuItem[] };
type Row = { key: string; kind: "header"; title: string } | { key: string; kind: "row"; items: MenuItem[] };

function ShopCategory({ snap, main, sel }: { snap: Catalog; main: Category; sel?: string }) {
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const insets = useSafeAreaInsets();
    const cartCount = useCartStore((s) => s.items.reduce((n, i) => n + i.quantity, 0));
    // Export: products go on the export list (sent for a quote), not in the cart.
    const exporting = !!main.is_export;
    const exportListCount = useExportStore((s) => exportCount(s.items));
    const barCount = exporting ? exportListCount : cartCount;
    const listRef = useRef<FlatList<Row>>(null);

    // Only branches that actually hold products.
    const live = (c: Category) => countIn(snap, c.id) > 0;
    const tabs = useMemo(() => {
        const children = childrenOf(snap, main.id).filter(live).map(({ id, name }) => ({ id, name }));
        if (children.length && productsIn(snap, main.id).length) {
            children.push({ id: main.id, name: `More ${main.name}` });
        }
        return children;
    }, [snap, main]); // eslint-disable-line react-hooks/exhaustive-deps

    // Start where we were sent (a subcategory, group or section), else the first tab.
    const start = useMemo(() => {
        const path = sel ? pathTo(snap, sel) : [];
        return { tab: path[1]?.id, chip: path[2]?.id };
    }, [snap, sel]);
    const [tabId, setTabId] = useState<string | undefined>(start.tab);
    const [chipId, setChipId] = useState<string | undefined>(start.chip);
    const [sheet, setSheet] = useState(false);

    const tab = tabs.find((t) => t.id === tabId) ?? tabs[0];
    const chips = useMemo(() => {
        if (!tab || tab.id === main.id) return [];
        const list = childrenOf(snap, tab.id).filter(live).map((c) => ({ id: c.id, name: c.name }));
        // Products placed straight in the tab (not in one of its groups) get their own chip.
        if (list.length && productsIn(snap, tab.id).length) list.push({ id: `${tab.id}:more`, name: `More ${tab.name}` });
        return list;
    }, [snap, tab, main.id]); // eslint-disable-line react-hooks/exhaustive-deps
    const chip = chips.find((c) => c.id === chipId) ?? chips[0];

    // What's on screen: the chosen group (or the tab when it has none), as sections of products.
    const sections: Section[] = useMemo(() => {
        if (!tab || tab.id === main.id) {
            return [{ key: main.id, title: null, items: productsIn(snap, main.id) }];
        }
        if (chip?.id === `${tab.id}:more`) return [{ key: chip.id, title: null, items: productsIn(snap, tab.id) }];
        const node = chip ? chip.id : tab.id;
        const subs = childrenOf(snap, node).filter(live);
        if (!subs.length) {
            const ids = treeIds(snap, node);
            return [{ key: node, title: null, items: snap.products.filter((p) => inCategories(p, ids)).sort(byShelfOrder) }];
        }
        const own = productsIn(snap, node);
        return [
            ...(own.length ? [{ key: `${node}:own`, title: null, items: own }] : []),
            ...subs.map((s) => {
                const ids = treeIds(snap, s.id);
                return { key: s.id, title: s.name, items: snap.products.filter((p) => inCategories(p, ids)).sort(byShelfOrder) };
            }),
        ];
    }, [snap, main.id, tab, chip]); // eslint-disable-line react-hooks/exhaustive-deps

    // Start downloading this tab's photos straight away (first 40), so they're ready as the customer scrolls.
    useEffect(() => { prefetchThumbs(sections.flatMap((s) => s.items).slice(0, 40).map((x) => x.image_url)); }, [sections]);

    // Flatten into rows for a fast list.
    const rows: Row[] = useMemo(() => sections.flatMap((s) => {
        const out: Row[] = s.title ? [{ key: `h:${s.key}`, kind: "header", title: s.title }] : [];
        for (let i = 0; i < s.items.length; i += COLS) out.push({ key: `r:${s.key}:${i}`, kind: "row", items: s.items.slice(i, i + COLS) });
        return out;
    }), [sections]);

    const choose = (t?: string, c?: string) => {
        Haptics.selectionAsync().catch(() => {});
        setTabId(t); setChipId(c);
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
    };

    const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
    const empty = countIn(snap, main.id) === 0;

    return (
        <SafeAreaView style={styles.screen} edges={["top"]}>
            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity style={styles.round} onPress={back} accessibilityLabel="Back"><Ionicons name="chevron-back" size={22} color={p.text} /></TouchableOpacity>
                <Text style={styles.headerTitle} numberOfLines={1}>{main.name}</Text>
                <TouchableOpacity style={styles.round} onPress={() => router.push({ pathname: "/search", params: { category: main.id } })} accessibilityLabel={`Search ${main.name}`}>
                    <Ionicons name="search" size={20} color={p.text} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.round} onPress={() => router.push(exporting ? "/export-list" : "/bag")}
                    accessibilityLabel={exporting ? `Export list, ${exportListCount} items` : `Cart, ${cartCount} items`}>
                    <Ionicons name={exporting ? "globe-outline" : "bag-handle-outline"} size={20} color={p.text} />
                    {barCount > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{barCount > 99 ? "99+" : barCount}</Text></View>}
                </TouchableOpacity>
            </View>

            {/* Tabs: the subcategories */}
            {tabs.length > 0 && (
                <View style={styles.tabsWrap}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
                        {tabs.map((t) => {
                            const on = t.id === tab?.id;
                            return (
                                <TouchableOpacity key={t.id} onPress={() => !on && choose(t.id, undefined)} style={[styles.tab, on && styles.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                                    <Text style={[styles.tabText, on && styles.tabTextOn]} numberOfLines={1}>{t.name}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            {/* Chips: groups inside the tab */}
            {chips.length > 0 && (
                <View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        {chips.map((c) => {
                            const on = c.id === chip?.id;
                            return (
                                <TouchableOpacity key={c.id} onPress={() => !on && choose(tab?.id, c.id)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                                    <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>{c.name}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            {/* Sections and products */}
            <FlatList
                ref={listRef}
                data={rows}
                keyExtractor={(r) => r.key}
                renderItem={({ item: r, index }) => r.kind === "header"
                    ? <Animated.Text entering={riseIn(index, 50)} style={styles.section}>{r.title}</Animated.Text>
                    : (
                        <Animated.View entering={riseIn(index, 50)} style={styles.row}>
                            {r.items.map((p) => <ProductTile key={p.id} item={p} exporting={exporting} />)}
                        </Animated.View>
                    )}
                ListHeaderComponent={exporting ? <ExportIntro /> : undefined}
                contentContainerStyle={{ paddingHorizontal: GUTTER, paddingTop: 6, paddingBottom: (barCount ? 190 : 110) + insets.bottom }}
                showsVerticalScrollIndicator={false}
                initialNumToRender={8}
                windowSize={9}
                ListEmptyComponent={
                    <View style={styles.empty}>
                        <View style={styles.emptyIcon}><Ionicons name="basket-outline" size={34} color={ORANGE} /></View>
                        <Text style={styles.emptyTitle}>{empty ? "Coming soon" : "Nothing here yet"}</Text>
                        <Text style={styles.emptyText}>We&apos;re stocking {main.name}. Check back soon.</Text>
                    </View>
                }
            />

            {/* Jump anywhere in the category */}
            {tabs.length > 1 && (
                <TouchableOpacity style={[styles.fab, { bottom: (barCount ? 90 : 24) + insets.bottom }]} onPress={() => setSheet(true)} activeOpacity={0.9} accessibilityLabel="All categories">
                    <Ionicons name="grid-outline" size={18} color={p.onStrong} />
                    <Text style={styles.fabText}>Categories</Text>
                </TouchableOpacity>
            )}

            {exporting ? <ExportBar bottom={12 + insets.bottom} /> : <CartBar bottom={12 + insets.bottom} />}

            <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)}>
                <Pressable style={styles.backdrop} onPress={() => setSheet(false)} />
                <View style={[styles.sheet, { paddingBottom: 20 + insets.bottom }]}>
                    <View style={styles.grip} />
                    <Text style={styles.sheetTitle}>{main.name}</Text>
                    <ScrollView style={{ maxHeight: Dimensions.get("window").height * 0.6 }} showsVerticalScrollIndicator={false}>
                        {tabs.map((t) => {
                            const groups = childrenOf(snap, t.id).filter(live);
                            return (
                                <View key={t.id} style={{ marginBottom: 14 }}>
                                    <TouchableOpacity onPress={() => { setSheet(false); choose(t.id, undefined); }}>
                                        <Text style={[styles.sheetTab, t.id === tab?.id && { color: ORANGE }]}>{t.name}</Text>
                                    </TouchableOpacity>
                                    {groups.map((g) => (
                                        <TouchableOpacity key={g.id} style={styles.sheetRow} onPress={() => { setSheet(false); choose(t.id, g.id); }}>
                                            <Text style={styles.sheetRowText}>{g.name}</Text>
                                            <Text style={styles.sheetCount}>{countIn(snap, g.id)}</Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                            );
                        })}
                    </ScrollView>
                </View>
            </Modal>
        </SafeAreaView>
    );
}

/** Export category: how it works, above the products. */
function ExportIntro() {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.exIntro}>
            <Text style={styles.exTitle}>Nigerian foodstuff, shipped abroad</Text>
            <Text style={styles.exText}>Pick products and pack sizes, send your list, and we reply with a full quote including shipping. Nothing is paid now.</Text>
            <View style={styles.exSteps}>
                {["Pick products & packs", "Send your list", "Get your quote"].map((t, i) => (
                    <View key={t} style={styles.exStep}><Text style={styles.exStepText}>{i + 1} · {t}</Text></View>
                ))}
            </View>
        </View>
    );
}

/** Export category: the list so far, at the bottom (like the cart bar). */
function ExportBar({ bottom }: { bottom: number }) {
    const styles = useThemedStyles(makeStyles);
    const count = useExportStore((s) => exportCount(s.items));
    if (!count) return null;
    return (
        <TouchableOpacity style={[styles.exBar, { bottom }]} onPress={() => router.push("/export-list")} activeOpacity={0.9}
            accessibilityRole="button" accessibilityLabel={`Export list, ${count} items. Review and request a quote`}>
            <View style={{ flex: 1 }}>
                <Text style={styles.exBarTitle}>Export list · {count} item{count === 1 ? "" : "s"}</Text>
                <Text style={styles.exBarSub}>Review and request a quote</Text>
            </View>
            <View style={styles.exBarArrow}><Ionicons name="arrow-forward" size={18} color={ORANGE} /></View>
        </TouchableOpacity>
    );
}

function ProductTile({ item, exporting }: { item: MenuItem; exporting?: boolean }) {
    const styles = useThemedStyles(makeStyles);
    const soldOut = isSoldOut(item);
    const ask = priceOnRequest(item);
    const price = ask ? "Price on request" : formatNaira(effectivePrice(item));
    return (
        <ScalePress wrapStyle={styles.tileWrap} style={styles.tile} onPress={() => router.push({ pathname: "/menu/[id]", params: exporting ? { id: item.id, export: "1" } : { id: item.id } })} accessibilityLabel={`${item.name}, ${price}${soldOut ? ", sold out" : ""}`}>
            <View style={[styles.tileImg, soldOut && { opacity: 0.45 }]}>
                <ProductImage imageUrl={item.image_url} resizeMode="cover" />
                {item.rating ? (
                    <View style={styles.rating}>
                        <Ionicons name="star" size={11} color="#F5A300" />
                        <Text style={styles.ratingText}>{Number(item.rating).toFixed(1)}</Text>
                    </View>
                ) : null}
                {!soldOut && <ProductBadges item={item} max={2} showLowStock />}
            </View>
            <Text style={styles.tileName} numberOfLines={2}>{item.name}</Text>
            <View style={styles.tileFoot}>
                {ask || soldOut
                    ? <Text style={[styles.tilePrice, styles.tileAsk]} numberOfLines={1}>{soldOut ? "Sold out" : price}</Text>
                    : <SalePrice item={item} style={styles.tilePrice} stacked />}
                {!soldOut && !exporting && <QuickAdd item={item} size={36} />}
            </View>
        </ScalePress>
    );
}

/** Catering & co: the classic page (card + request types). */
function ServiceCategory({ id }: { id: string }) {
    const { data: category, loading: categoryLoading } = useFetch({ fn: getCategory, params: { id: id ?? '' }, skip: !id, key: 'shop:category', initial: () => snapCategory(id) });
    const { data: subcategories, loading: subsLoading } = useFetch({ fn: getSubcategories, params: { parentId: id ?? '' }, skip: !id, key: 'shop:subcategories', initial: () => snapSubcategories(id) });
    // Light keeps the classic look; dark only swaps the colours.
    const p = useTheme();
    const placeholderIcon = p.dark ? p.faint : '#C4C4CC';

    if (categoryLoading && !category) {
        return (
            <SafeAreaView className="flex-1 bg-white dark:bg-[#14100E] px-5 pt-5">
                <CustomHeader title="" />
                <View style={{ height: 160, borderRadius: 24, backgroundColor: p.dark ? p.skeleton : '#F5F5F7', marginTop: 8 }} />
            </SafeAreaView>
        );
    }

    if (!category) {
        return (
            <SafeAreaView className="flex-1 bg-white dark:bg-[#14100E] px-5 pt-5">
                <CustomHeader title="Category" />
                <View className="flex-1 items-center justify-center gap-y-3 pb-20">
                    <Ionicons name="search-outline" size={52} color={placeholderIcon} />
                    <Text className="paragraph-bold text-dark-100 dark:text-[#FFF4EC]">Category not found</Text>
                    <View className="w-40">
                        <CustomButton title="Go home" onPress={() => router.replace('/')} />
                    </View>
                </View>
            </SafeAreaView>
        );
    }

    const isService = category.kind === 'service';

    return (
        <SafeAreaView className="flex-1 bg-white dark:bg-[#14100E]">
            <FlatList
                data={subcategories ?? []}
                keyExtractor={(item) => item.id}
                renderItem={({ item, index }) => (
                    <SubcategoryTile sub={item} isService={isService} index={index} accent={category.color ?? ORANGE} />
                )}
                numColumns={2}
                columnWrapperStyle={{ gap: 14 }}
                contentContainerStyle={{ gap: 14, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 40 }}
                ListHeaderComponent={() => (
                    <View className="mb-5">
                        <CustomHeader title={category.name} />
                        <View className="-mt-8">
                            <CategoryCard category={category} interactive={false} />
                        </View>
                        {category.description && (
                            <Text className="paragraph-medium text-gray-200 dark:text-[#BCA99C] mt-1">{category.description}</Text>
                        )}
                        <View className="mt-5">
                            {isService ? (
                                <CustomButton title="Request a quote" onPress={() => router.push({ pathname: '/service-request', params: { categoryId: category.id } })} />
                            ) : (
                                <CustomButton title={`Browse all ${category.name}`} onPress={() => router.push({ pathname: '/search', params: { category: category.id } })} />
                            )}
                        </View>
                        {(subcategories?.length ?? 0) > 0 && (
                            <Text className="h3-bold text-dark-100 dark:text-[#FFF4EC] mt-8">{isService ? 'What are you planning?' : 'Shop by type'}</Text>
                        )}
                    </View>
                )}
                ListEmptyComponent={() =>
                    subsLoading ? null : (
                        <View className="py-10 items-center gap-y-2">
                            <Ionicons name="basket-outline" size={44} color={placeholderIcon} />
                            <Text className="paragraph-bold text-dark-100 dark:text-[#FFF4EC]">No sections here yet</Text>
                            <Text className="body-regular text-gray-200 dark:text-[#BCA99C] text-center">Check back soon, or browse everything in {category.name}.</Text>
                        </View>
                    )
                }
            />
        </SafeAreaView>
    );
}

const makeStyles = (p: Palette) => StyleSheet.create({
    screen: { flex: 1, backgroundColor: p.bg },

    header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: GUTTER, paddingTop: 6, paddingBottom: 10 },
    headerTitle: { flex: 1, fontFamily: F.h, fontSize: 22, color: p.text, textAlign: "center" },
    round: { width: 44, height: 44, borderRadius: 15, backgroundColor: p.card, alignItems: "center", justifyContent: "center", ...shadowFor(p) },
    badge: { position: "absolute", top: -4, right: -4, minWidth: 19, height: 19, paddingHorizontal: 4, borderRadius: 10, backgroundColor: ORANGE, borderWidth: 2, borderColor: p.card, alignItems: "center", justifyContent: "center" },
    badgeText: { fontFamily: F.bold, fontSize: 9.5, color: "#fff" },

    tabsWrap: { paddingVertical: 4 },
    tabs: { paddingHorizontal: GUTTER, gap: 8 },
    tab: { paddingHorizontal: 16, height: 40, borderRadius: 14, justifyContent: "center", backgroundColor: p.card },
    tabText: { fontFamily: F.semi, fontSize: 14.5, color: p.muted },
    tabTextOn: { fontFamily: F.bold, color: p.onStrong },
    tabOn: { backgroundColor: p.strong, ...orangeGlow, shadowColor: p.strong, shadowOpacity: p.dark ? 0.35 : 0.2 },

    chips: { paddingHorizontal: GUTTER, paddingVertical: 10, gap: 8 },
    chip: { paddingHorizontal: 15, paddingVertical: 8, borderRadius: 999, backgroundColor: p.card, borderWidth: 1.5, borderColor: p.line },
    chipOn: { backgroundColor: p.orangeSoft, borderColor: ORANGE },
    chipText: { fontFamily: F.bold, fontSize: 13.5, color: p.text },
    chipTextOn: { color: p.orangeText },

    section: { fontFamily: F.h, fontSize: 21, color: p.text, marginTop: 16, marginBottom: 12 },
    row: { flexDirection: "row", gap: GAP, marginBottom: 14 },
    tileWrap: { width: CARD_W },
    tile: { padding: 6, paddingBottom: 10, borderRadius: 24, backgroundColor: p.card, ...shadowFor(p) },
    tileImg: { width: "100%", aspectRatio: 1.08, borderRadius: 19, overflow: "hidden", backgroundColor: p.skeleton },
    rating: {
        position: "absolute", top: 8, left: 8, flexDirection: "row", alignItems: "center", gap: 3,
        backgroundColor: "rgba(255,255,255,0.95)", borderRadius: 999, paddingHorizontal: 7, paddingVertical: 3,
    },
    ratingText: { fontFamily: F.bold, fontSize: 11, color: "#181C2E" },
    tileName: { fontFamily: F.bold, fontSize: 14, lineHeight: 18, color: p.text, marginTop: 9, marginHorizontal: 4, minHeight: 36 },
    tileFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 6, marginHorizontal: 4, minHeight: 38 },
    tilePrice: { flexShrink: 1, fontFamily: F.h, fontSize: 16, color: p.text },
    tileAsk: { fontFamily: F.bold, fontSize: 12, color: p.muted },

    empty: { alignItems: "center", paddingVertical: 60, paddingHorizontal: 30, gap: 10 },
    emptyIcon: { width: 76, height: 76, borderRadius: 38, backgroundColor: p.orangeSoft, alignItems: "center", justifyContent: "center" },
    emptyTitle: { fontFamily: F.h, fontSize: 20, color: p.text },
    emptyText: { fontFamily: F.medium, fontSize: 14, color: p.muted, textAlign: "center" },

    fab: {
        position: "absolute", right: 16, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: p.strong, borderRadius: 999,
        paddingHorizontal: 18, paddingVertical: 13, shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6,
    },
    fabText: { fontFamily: F.bold, fontSize: 15, color: p.onStrong },

    exIntro: { borderRadius: 22, backgroundColor: p.dark ? "#12324D" : "#0F3B5F", padding: 16, gap: 8, marginBottom: 16 },
    exTitle: { fontFamily: F.h, fontSize: 19, color: "#fff" },
    exText: { fontFamily: F.semi, fontSize: 13.5, lineHeight: 19, color: "#D6E9F8" },
    exSteps: { flexDirection: "row", gap: 6, marginTop: 4 },
    exStep: { flex: 1, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.12)", padding: 8 },
    exStepText: { fontFamily: F.bold, fontSize: 11.5, lineHeight: 15, color: "#fff" },
    exBar: {
        position: "absolute", left: 16, right: 16, height: 60, borderRadius: 30, backgroundColor: ORANGE, flexDirection: "row", alignItems: "center", gap: 12,
        paddingLeft: 22, paddingRight: 8, shadowColor: ORANGE, shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
    },
    exBarTitle: { fontFamily: F.bold, fontSize: 16, color: "#fff" },
    exBarSub: { fontFamily: F.semi, fontSize: 12, color: "rgba(255,255,255,0.9)" },
    exBarArrow: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" },

    backdrop: { flex: 1, backgroundColor: "rgba(10,12,24,0.45)" },
    sheet: { backgroundColor: p.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10 },
    grip: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: p.line, marginBottom: 12 },
    sheetTitle: { fontFamily: F.h, fontSize: 22, color: p.text, marginBottom: 14 },
    sheetTab: { fontFamily: "Quicksand-Bold", fontSize: 16, color: p.text, paddingVertical: 6 },
    sheetRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 9, paddingLeft: 12 },
    sheetRowText: { fontFamily: "Quicksand-SemiBold", fontSize: 14.5, color: p.text },
    sheetCount: { fontFamily: "Quicksand-Bold", fontSize: 12.5, color: p.faint },
});
