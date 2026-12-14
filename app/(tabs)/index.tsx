import {SafeAreaView} from "react-native-safe-area-context";
import {AppState, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View} from "react-native";
import {Ionicons} from "@expo/vector-icons";
import {ReactNode, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {router, useFocusEffect} from "expo-router";

import Animated from "react-native-reanimated";

import CartBar from "@/components/CartBar";
import CartButton from "@/components/CartButton";
import CustomButton from "@/components/CustomButton";
import {ImpactLine, RestockDueBanner} from "@/components/HomeGrowth";
import PromoCarousel, {PromoSlide} from "@/components/PromoCarousel";
import ProductBadges from "@/components/ProductBadges";
import ProductImage from "@/components/ProductImage";
import QuickAdd from "@/components/QuickAdd";
import SalePrice from "@/components/SalePrice";
import ScalePress from "@/components/ScalePress";
import {getCampaignProgress, getCategories, getChristmasBanner, getHomeProducts, getOrders, getPromotions, HomeProduct} from "@/lib/api";
import {riseIn} from "@/lib/motion";
import Skeleton, {ProductCardSkeleton} from "@/components/Skeleton";
import {F, Palette, shadowFor, ThemeScope, useTheme, useThemedStyles} from "@/lib/theme";
import {CAMPAIGN_FLYER, campaignDaysLeft, campaignGoal, campaignLive} from "@/constants/campaign";
import {priceOnRequest, snapMainCategories, snapProducts, warmCatalog} from "@/lib/catalog";
import {prefetchThumbs} from "@/lib/images";
import {isSoldOut} from "@/lib/pricing";
import useFetch from "@/lib/useFetch";
import {useAppConfig} from "@/lib/appConfig";
import useAuthStore from "@/store/auth.store";
import {useCartStore} from "@/store/cart.store";
import {Category, OrderItem} from "@/type";

const GUTTER = 20;
const ORANGE = '#FD652A';
const INK = '#181C2E';
const ROW_SIZE = 8;       // products per category row
const TOP_RATED_SIZE = 10;
const FEATURED_SIZE = 10;

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

// Home's products come from the shop copy the app already keeps (one download, shared with the
// category pages), instead of downloading the whole list a second time.
const loadHomeProducts = async (): Promise<HomeProduct[]> => {
  await warmCatalog();
  return snapProducts() ?? getHomeProducts();
};

const openCategory = (c?: Category) => c && router.push({ pathname: '/category/[id]', params: { id: c.id } });
const openProduct = (id: string) => router.push({ pathname: '/menu/[id]', params: { id } });

/**
 * Home, top to bottom. Each category appears ONCE as a circle; below that the space
 * goes to products customers can add straight from Home.
 *   greeting + delivery area → search → promos → category circles → order again
 *   → featured → top rated → one product row per category → catering & events banner
 */
export default function Index() {
  return <ThemeScope><Home /></ThemeScope>;
}

function Home() {
  const p = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { user } = useAuthStore();
  const cfg = useAppConfig();   // wording from Admin › App settings
  const cartCount = useCartStore((s) => s.items.length);
  // Everything shows instantly from what's saved on the phone / the shop snapshot, then refreshes quietly.
  const { data: categories, loading, error, refetch } = useFetch({ fn: getCategories, key: 'shop:categories', initial: snapMainCategories });
  const { data: products, refetch: refetchProducts } = useFetch({ fn: loadHomeProducts, initial: snapProducts });   // no key: the shop copy is already saved on the phone
  const { data: orders, refetch: refetchOrders } = useFetch({ fn: getOrders, skip: !user, key: 'me:orders' });
  const { data: promos, refetch: refetchPromos } = useFetch({ fn: getPromotions, key: 'shop:promotions' });
  const { data: preorders, refetch: refetchPreorders } = useFetch({ fn: getCampaignProgress, skip: !campaignLive(), key: 'shop:preorders' });
  const { data: xmas, refetch: refetchXmas } = useFetch({ fn: getChristmasBanner, skip: !campaignLive(), key: 'shop:xmas' });

  // New products from the admin show up without a manual refresh: quietly re-check whenever
  // Home comes back into view or the app returns to the foreground (at most every 20s).
  const lastCheck = useRef(0);   // the first check joins the screen's own load (same request, shared)
  const quietRefresh = useCallback(() => {
    if (Date.now() - lastCheck.current < 20_000) return;
    lastCheck.current = Date.now();
    refetch(); refetchProducts(); refetchPromos();
    warmCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useFocusEffect(quietRefresh);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') quietRefresh(); });
    return () => sub.remove();
  }, [quietRefresh]);

  const [refreshing, setRefreshing] = useState(false);

  const firstName = user?.name?.trim().split(/\s+/)[0];
  const deliveryArea = [user?.city, user?.state].filter(Boolean).join(', ');

  const productCategories = useMemo(() => (categories ?? []).filter((c) => c.kind !== 'service'), [categories]);
  const serviceCategories = useMemo(() => (categories ?? []).filter((c) => c.kind === 'service'), [categories]);
  const exportCategory = useMemo(() => (categories ?? []).find((c) => c.is_export), [categories]);

  // Products arrive best-rated first, so slicing keeps each row's best items.
  const topRated = useMemo(() => (products ?? []).slice(0, TOP_RATED_SIZE), [products]);
  // The admin's picks (Featured switch), in their order (sort_order). The sort is stable and
  // products arrive best-rated first, so equal sort_orders stay best-rated first.
  const featured = useMemo(() => (products ?? []).filter((p) => p.is_featured)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .slice(0, FEATURED_SIZE), [products]);
  const rows = useMemo(() => productCategories
      .map((category) => ({
        category,
        items: (products ?? []).filter((p) => p.main_category_id === category.id || !!p.extra_main_ids?.includes(category.id)).slice(0, ROW_SIZE),
      }))
      .filter((r) => r.items.length > 0),
    [productCategories, products]);
  // Pull the photos of what Home actually shows onto the phone (not the whole shop).
  useEffect(() => {
    prefetchThumbs([...featured, ...topRated, ...rows.flatMap((r) => r.items)].map((p) => p.image_url));
  }, [featured, topRated, rows]);

  // Distinct products from the customer's recent paid orders, newest first.
  const orderAgain = useMemo(() => {
    const seen = new Set<string>();
    const items: OrderItem[] = [];
    for (const o of orders ?? []) {
      if (o.payment_status !== 'paid') continue;
      for (const it of o.order_items ?? []) {
        if (!it.menu_id || seen.has(it.menu_id)) continue;
        seen.add(it.menu_id);
        items.push(it);
      }
    }
    return items.slice(0, 10);
  }, [orders]);

  // Banners: the Christmas pre-order slide first (until 25 Dec), then the admin's
  // Promotions, or the two built-in ones when none are live.
  const baseSlides: PromoSlide[] = useMemo(() => {
    if (promos?.length) {
      return promos.map((p) => ({
        id: p.id,
        eyebrow: p.eyebrow ?? '',
        title: p.title,
        cta: p.cta,
        color: p.color,
        image: { uri: p.image_url },
        onPress: () => {
          if (!p.link_id) return;
          if (p.link_type === 'category') router.push({ pathname: '/category/[id]', params: { id: p.link_id } });
          else if (p.link_type === 'product') openProduct(p.link_id);
          else if (p.link_type === 'service') router.push({ pathname: '/service-request', params: { categoryId: p.link_id } });
        },
      }));
    }
    const byName = (name: string) => categories?.find((c) => c.name === name);
    return [
      { id: 'drinks', eyebrow: 'Fresh & chilled', title: 'Fruit-infused drinks, made with love', cta: 'Shop drinks', color: '#FD652A',
        image: require('../../assets/images/auth/drinks.jpg'), onPress: () => openCategory(byName('Drinks & Refreshments')) },
      { id: 'cakes', eyebrow: 'Celebrate', title: 'Cakes for every special moment', cta: 'Order a cake', color: '#E11D74',
        image: require('../../assets/images/auth/cake.jpg'), onPress: () => openCategory(byName('Cakes & Celebrations')) },
    ];
  }, [categories, promos]);

  const slides: PromoSlide[] = useMemo(() => {
    // Text/photo come from Admin › Promotions (Christmas banner); built-in values are the fallback.
    const christmas: PromoSlide[] = campaignLive() && xmas?.enabled !== false ? [{
      id: 'christmas',
      eyebrow: xmas?.eyebrow?.trim() || 'Christmas pre-order',
      title: xmas?.title?.trim() || `Help us reach ${campaignGoal().toLocaleString('en-NG')} pre-orders`,
      cta: xmas?.cta?.trim() || 'Pre-order now', color: '#C8102E', ctaBackground: '#F5B301', ctaTextColor: '#181C2E', eyebrowColor: '#FDE68A',
      image: xmas?.image_url ? { uri: xmas.image_url } : CAMPAIGN_FLYER, onPress: () => router.push('/christmas'),
      progress: {
        fraction: (preorders ?? 0) / campaignGoal(),
        label: `${(preorders ?? 0).toLocaleString('en-NG')} so far · ${campaignDaysLeft()} day${campaignDaysLeft() === 1 ? '' : 's'} left`,
      },
    }] : [];
    return [...christmas, ...baseSlides];
  }, [preorders, baseSlides, xmas]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refetch(), refetchProducts(), refetchPromos(), campaignLive() ? Promise.all([refetchPreorders(), refetchXmas()]) : Promise.resolve(), user ? refetchOrders() : Promise.resolve()]);
    setRefreshing(false);
  };

  const firstLoad = loading && !refreshing && !categories;
  // Offline with a saved copy: keep showing the shop rather than an error page.
  const failed = !loading && (categories?.length ?? 0) === 0;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.bg }} edges={['top']}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: GUTTER, paddingBottom: cartCount ? 110 : 32 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={ORANGE} colors={[ORANGE]} />}
      >
        {/* Greeting + delivery area + cart */}
        <Animated.View entering={riseIn(0)} style={styles.top}>
          <View style={{ flex: 1, marginRight: 16 }}>
            <Text style={styles.hello}>{greeting()}{firstName ? `, ${firstName}` : ''} <Ionicons name="hand-left" size={14} color={ORANGE} /></Text>
            <TouchableOpacity style={styles.area} onPress={() => router.push('/delivery-address')}>
              <Ionicons name="location" size={17} color={ORANGE} />
              <Text style={styles.areaText} numberOfLines={1}>{deliveryArea || 'Set delivery address'}</Text>
              <Ionicons name="chevron-down" size={16} color={p.text} />
            </TouchableOpacity>
          </View>
          <CartButton />
        </Animated.View>

        {/* Search shortcut */}
        <Animated.View entering={riseIn(1)}>
          <ScalePress style={styles.search} onPress={() => router.push('/search')} accessibilityRole="search" scaleTo={0.98}>
            <View style={styles.searchIcon}><Ionicons name="search" size={18} color={p.onStrong} /></View>
            <Text style={styles.searchText} numberOfLines={1}>{cfg.texts.searchHint}</Text>
          </ScalePress>
        </Animated.View>

        {firstLoad ? (
          // Only on the very first launch ever (afterwards the saved copy shows at once): quiet shapes, no spinner.
          <View>
            <Skeleton height={176} radius={28} style={{ marginTop: 20 }} />
            <View style={{ flexDirection: 'row', gap: 14, marginTop: 22 }}>
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} width={76} height={76} radius={38} />)}
            </View>
            <Skeleton width={150} height={22} radius={8} style={{ marginTop: 28 }} />
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
              {[0, 1].map((i) => <ProductCardSkeleton key={i} />)}
            </View>
          </View>
        ) : failed ? (
          <View className="py-16 items-center gap-y-3">
            <Ionicons name={error ? "cloud-offline-outline" : "basket-outline"} size={52} color={p.faint} />
            <Text style={[styles.sectionTitle, { textAlign: 'center' }]}>{error ? "Couldn't load the shop" : 'Nothing here yet'}</Text>
            <Text style={[styles.sectionSub, { textAlign: 'center' }]}>
              {error ? 'Check your connection and try again.' : 'Pull down to refresh, or try again in a moment.'}
            </Text>
            <View className="w-40 mt-2"><CustomButton title="Retry" onPress={() => refetch()} /></View>
          </View>
        ) : (
          <>
            {/* A restock basket due today / tomorrow (loads after Home has drawn) */}
            <RestockDueBanner />

            {/* Promos */}
            <Animated.View entering={riseIn(2)} style={{ marginTop: 20 }}>
              <PromoCarousel slides={slides} />
            </Animated.View>

            {/* Categories — circles only; the one place categories are listed */}
            {productCategories.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.bleed, { marginTop: 20 }]} contentContainerStyle={styles.circles}>
                {productCategories.map((c, i) => (
                  <Animated.View key={c.id} entering={riseIn(i + 2, 50)}>
                    <ScalePress style={styles.circle} onPress={() => openCategory(c)} accessibilityLabel={c.name} scaleTo={0.92}>
                      <View style={[styles.ring, { borderColor: c.color ?? ORANGE }]}>
                        <View style={styles.ringPhoto}>
                          <ProductImage imageUrl={c.image_url} className="size-full" resizeMode="cover" />
                        </View>
                      </View>
                      {/* Break only between words ("Drinks &" / "Refreshments"), shrinking slightly if needed. */}
                      <Text style={styles.circleText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8} textBreakStrategy="simple">
                        {c.name.replace(' & ', ' &\n')}
                      </Text>
                    </ScalePress>
                  </Animated.View>
                ))}
              </ScrollView>
            )}

            {/* Order again — only for customers with past paid orders */}
            {orderAgain.length > 0 && (
              <Section title={cfg.texts.orderAgain} subtitle={cfg.texts.orderAgainSub}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.row}>
                  {orderAgain.map((it, i) => (
                    <Animated.View key={it.menu_id!} entering={riseIn(i, 50)}>
                      <ScalePress style={styles.again} onPress={() => openProduct(it.menu_id!)} accessibilityLabel={it.name}>
                        <View style={styles.againPhoto}>
                          <ProductImage imageUrl={it.image_url} className="size-full" resizeMode="cover" />
                        </View>
                        <Text style={styles.againName} numberOfLines={2}>{it.name}</Text>
                        <Ionicons name="refresh" size={16} color={ORANGE} />
                      </ScalePress>
                    </Animated.View>
                  ))}
                </ScrollView>
              </Section>
            )}

            {/* Featured — the admin's picks, only when there are some */}
            {featured.length > 0 && (
              <ProductRow
                title="Featured"
                items={featured}
                onSeeAll={() => router.push('/search')}
              />
            )}

            {/* Catering & events — service categories, shown once */}
            {serviceCategories.length > 0 && (
              <Animated.View entering={riseIn(1)} style={styles.services}>
                <View style={styles.servicesGlow} />
                <View style={styles.servicesTag}><Text style={styles.servicesEyebrow}>{cfg.texts.servicesEyebrow}</Text></View>
                <Text style={styles.servicesTitle}>{cfg.texts.servicesTitle}</Text>
                <Text style={styles.servicesBody}>
                  {cfg.texts.servicesBody}
                </Text>
                <View style={styles.servicesBtns}>
                  {serviceCategories.map((c, i) => (
                    <ScalePress key={c.id} style={[styles.servicesBtn, i === 0 && styles.servicesBtnMain]} onPress={() => openCategory(c)}>
                      <Text style={[styles.servicesBtnText, i === 0 && { color: '#fff' }]} numberOfLines={1}>{c.name}</Text>
                      <Ionicons name="arrow-forward" size={16} color={i === 0 ? '#fff' : p.text} />
                    </ScalePress>
                  ))}
                </View>
              </Animated.View>
            )}

            {/* Top rated across the whole shop */}
            {topRated.length > 0 && (
              <ProductRow
                title={cfg.texts.topRated}
                items={topRated}
                onSeeAll={() => router.push('/search')}
              />
            )}

            {/* One product row per category */}
            {rows.map(({ category, items }) => (
              <ProductRow
                key={category.id}
                title={category.name}
                note={category.delivery_note}
                items={items}
                onSeeAll={() => openCategory(category)}
              />
            ))}

            {/* Together we've given N meals (hidden when the admin turns the impact page off) */}
            <ImpactLine />

            {/* Export — foodstuff shipped abroad, priced by quote (the admin's Export category) */}
            {exportCategory && (
              <Animated.View entering={riseIn(3)}>
                <ScalePress style={styles.export} onPress={() => openCategory(exportCategory)}
                  accessibilityRole="button" accessibilityLabel="Export: Nigerian foodstuff shipped worldwide. Shop Export">
                  <View style={styles.exportGlobe}><Ionicons name="globe-outline" size={84} color="rgba(159,211,247,0.35)" /></View>
                  <View style={styles.exportTag}><Text style={styles.exportTagText}>EXPORT</Text></View>
                  <Text style={styles.exportTitle}>Nigerian foodstuff,{'\n'}shipped worldwide</Text>
                  <Text style={styles.exportBody}>Pick products and pack sizes, send your list, and get a quote with shipping.</Text>
                  <View style={styles.exportBtn}>
                    <Text style={styles.exportBtnText}>Shop Export</Text>
                    <Ionicons name="arrow-forward" size={16} color="#0F3B5F" />
                  </View>
                </ScalePress>
              </Animated.View>
            )}
          </>
        )}
      </ScrollView>

      {/* Floating cart bar, just above the tab bar */}
      <CartBar bottom={12} />
    </SafeAreaView>
  );
}

function Section({ title, subtitle, note, onSeeAll, children }: {
  title: string;
  subtitle?: string;
  note?: string | null;
  onSeeAll?: () => void;
  children: ReactNode;
}) {
  const p = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={{ marginTop: 26 }}>
      <View style={styles.sectionHead}>
        <View style={{ flex: 1, marginRight: 12 }}>
          <Text style={styles.sectionTitle} numberOfLines={1}>{title}</Text>
          {subtitle ? <Text style={styles.sectionSub}>{subtitle}</Text> : null}
          {note ? (
            <View style={styles.noteChip}>
              <Ionicons name="bicycle" size={13} color={p.green} />
              <Text style={styles.noteText}>{note}</Text>
            </View>
          ) : null}
        </View>
        {onSeeAll && (
          <TouchableOpacity style={styles.seeAll} onPress={onSeeAll} hitSlop={8}>
            <Text style={styles.seeAllText}>See all</Text>
            <Ionicons name="chevron-forward" size={14} color={p.orangeText} />
          </TouchableOpacity>
        )}
      </View>
      {children}
    </View>
  );
}

function ProductRow({ title, note, items, onSeeAll }: {
  title: string;
  note?: string | null;
  items: HomeProduct[];
  onSeeAll: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Section title={title} note={note} onSeeAll={onSeeAll}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.row}>
        {items.map((item, i) => (
          <Animated.View key={item.id} entering={riseIn(i, 60)}>
            <ProductCard item={item} />
          </Animated.View>
        ))}
      </ScrollView>
    </Section>
  );
}

function ProductCard({ item }: { item: HomeProduct }) {
  const styles = useThemedStyles(makeStyles);
  const soldOut = isSoldOut(item);
  return (
    <ScalePress style={styles.product} onPress={() => openProduct(item.id)} accessibilityLabel={item.name}>
      <View style={[styles.productPhoto, soldOut && { opacity: 0.5 }]}>
        <ProductImage imageUrl={item.image_url} className="size-full" resizeMode="cover" />
        {item.rating ? (
          <View style={styles.rating}>
            <Ionicons name="star" size={11} color="#F5A300" />
            <Text style={styles.ratingText}>{Number(item.rating).toFixed(1)}</Text>
          </View>
        ) : null}
        {!soldOut && <ProductBadges item={item} max={2} showLowStock />}
      </View>
      <Text style={styles.productName} numberOfLines={2}>{item.name}</Text>
      <View style={styles.productFoot}>
        {priceOnRequest(item)
          ? <Text style={[styles.productPrice, styles.productAsk]} numberOfLines={1}>Price on request</Text>
          : <SalePrice item={item} style={styles.productPrice} stacked />}
        {soldOut ? <Text style={styles.soldOut}>Sold out</Text> : <QuickAdd item={item} size={36} />}
      </View>
    </ScalePress>
  );
}

const makeStyles = (p: Palette) => StyleSheet.create({
  export: { marginTop: 22, borderRadius: 26, padding: 18, gap: 8, overflow: 'hidden', backgroundColor: p.dark ? '#12324D' : '#0F3B5F' },
  exportGlobe: { position: 'absolute', right: -10, top: -10 },
  exportTag: { alignSelf: 'flex-start', backgroundColor: ORANGE, borderRadius: 9, paddingHorizontal: 9, paddingVertical: 4 },
  exportTagText: { fontFamily: F.bold, fontSize: 10.5, letterSpacing: 1, color: '#fff' },
  exportTitle: { fontFamily: F.hBold, fontSize: 21, lineHeight: 26, color: '#fff' },
  exportBody: { fontFamily: F.medium, fontSize: 13.5, lineHeight: 19, color: '#D6E9F8', maxWidth: '88%' },
  exportBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10 },
  exportBtnText: { fontFamily: F.bold, fontSize: 14, color: '#0F3B5F' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  hello: { fontFamily: F.semi, fontSize: 14, color: p.muted },
  area: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  areaText: { fontFamily: F.hBold, fontSize: 18, color: p.text, flexShrink: 1 },

  search: {
    flexDirection: 'row', alignItems: 'center', height: 54, marginTop: 16,
    paddingLeft: 7, paddingRight: 16, borderRadius: 20, backgroundColor: p.card, gap: 12, ...shadowFor(p),
  },
  searchIcon: { width: 40, height: 40, borderRadius: 14, backgroundColor: p.strong, alignItems: 'center', justifyContent: 'center' },
  searchText: { flex: 1, fontFamily: F.medium, fontSize: 15, color: p.faint },

  bleed: { marginHorizontal: -GUTTER },
  row: { paddingHorizontal: GUTTER, gap: 12, paddingTop: 2, paddingBottom: 10 },

  sectionHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 12 },
  sectionTitle: { fontFamily: F.h, fontSize: 21, lineHeight: 26, color: p.text },
  sectionSub: { fontFamily: F.medium, fontSize: 13, color: p.muted, marginTop: 1 },
  seeAll: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: p.orangeSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  seeAllText: { fontFamily: F.bold, fontSize: 13, color: p.orangeText },

  circles: { paddingHorizontal: GUTTER, gap: 12, paddingVertical: 4 },
  // Wide enough that the longest single word ("Refreshments", "Celebrations") fits on one line.
  circle: { width: 86, alignItems: 'center', gap: 8 },
  ring: {
    width: 76, height: 76, borderRadius: 38, borderWidth: 2.5, padding: 3, backgroundColor: p.card,
    shadowColor: p.shadow, shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3,
  },
  ringPhoto: { flex: 1, borderRadius: 999, overflow: 'hidden', backgroundColor: p.skeleton },
  circleText: { fontFamily: F.bold, fontSize: 11.5, color: p.text, textAlign: 'center', lineHeight: 14 },

  noteChip: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 5,
    backgroundColor: p.greenSoft, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3,
  },
  noteText: { fontFamily: F.bold, fontSize: 11, color: p.green },

  again: {
    flexDirection: 'row', alignItems: 'center', gap: 10, width: 200, padding: 8, paddingRight: 12,
    borderRadius: 20, backgroundColor: p.card, ...shadowFor(p),
  },
  againPhoto: { width: 54, height: 54, borderRadius: 15, overflow: 'hidden', backgroundColor: p.skeleton },
  againName: { flex: 1, fontFamily: F.bold, fontSize: 13, color: p.text, lineHeight: 16 },

  product: { width: 160, padding: 6, paddingBottom: 10, borderRadius: 24, backgroundColor: p.card, ...shadowFor(p) },
  productPhoto: { height: 138, borderRadius: 19, overflow: 'hidden', backgroundColor: p.skeleton },
  rating: {
    position: 'absolute', top: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: 'rgba(255,255,255,0.95)', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 3,
  },
  ratingText: { fontFamily: F.bold, fontSize: 11, color: INK },
  productName: { fontFamily: F.bold, fontSize: 14, color: p.text, marginTop: 9, marginHorizontal: 4, minHeight: 36, lineHeight: 18 },
  productFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 6, marginHorizontal: 4, minHeight: 38 },
  productPrice: { flexShrink: 1, fontFamily: F.h, fontSize: 16, color: p.text },
  productAsk: { fontFamily: F.bold, fontSize: 12, color: p.muted },
  soldOut: { fontFamily: F.bold, fontSize: 11, color: p.faint },

  services: { marginTop: 28, borderRadius: 28, padding: 20, backgroundColor: p.dark ? p.card : INK, borderWidth: p.dark ? 1 : 0, borderColor: p.line, overflow: 'hidden', gap: 8 },
  servicesGlow: { position: 'absolute', width: 200, height: 200, borderRadius: 100, backgroundColor: 'rgba(253,101,42,0.25)', right: -70, top: -80 },
  servicesTag: { alignSelf: 'flex-start', backgroundColor: ORANGE, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  servicesEyebrow: { color: '#fff', fontFamily: F.bold, fontSize: 11, letterSpacing: 1 },
  servicesTitle: { color: '#fff', fontFamily: F.h, fontSize: 23, lineHeight: 28 },
  servicesBody: { color: 'rgba(255,255,255,0.75)', fontFamily: F.medium, fontSize: 13.5, lineHeight: 19 },
  servicesBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  servicesBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: p.dark ? p.field : '#fff',
    borderRadius: 999, paddingHorizontal: 16, paddingVertical: 12, maxWidth: '100%',
  },
  servicesBtnMain: { backgroundColor: ORANGE },
  servicesBtnText: { fontFamily: F.bold, fontSize: 14, color: p.dark ? p.text : INK, flexShrink: 1 },
});
