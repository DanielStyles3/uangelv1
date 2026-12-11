import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Animated, {
    Easing, FadeInDown, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withTiming,
} from "react-native-reanimated";

import CustomHeader from "@/components/CustomHeader";
import ProductImage from "@/components/ProductImage";
import useFetch from "@/lib/useFetch";
import { getCached } from "@/lib/dataCache";
import { cancelOrder, getCampaignProducts, getOrder } from "@/lib/api";
import { snapProduct } from "@/lib/catalog";
import { effectivePrice, isSoldOut } from "@/lib/pricing";
import { supabase } from "@/lib/supabase";
import { openPayment } from "@/lib/payments";
import { extraLabel, formatDateTime, formatNaira, formatNigerianPhone } from "@/lib/format";
import { useCartStore } from "@/store/cart.store";
import { Order, OrderStatus } from "@/type";
import { Palette, shadowFor, useTheme, useThemedStyles } from "@/lib/theme";

import { notify } from "@/lib/notice";
import { useImpactSettings, waDigits } from "@/lib/growth";
type IconName = keyof typeof Ionicons.glyphMap;

// Hero card copy + colours per status.
const STATUS: Record<OrderStatus, { title: string; body: string; icon: IconName; color: string; tint: string }> = {
    awaiting_payment: { title: 'Awaiting payment', body: 'Complete payment with Paystack to confirm your order.', icon: 'card', color: '#C2410C', tint: '#FFF1E6' },
    pending:          { title: 'Order received', body: "Payment confirmed. We'll confirm your order shortly.", icon: 'receipt', color: '#B45309', tint: '#FEF6E4' },
    confirmed:        { title: 'Order confirmed', body: 'Your order has been accepted and is queued for the kitchen.', icon: 'checkmark-done', color: '#1D4ED8', tint: '#EAF1FF' },
    preparing:        { title: 'Preparing your order', body: 'Our team is getting everything ready for you.', icon: 'restaurant', color: '#EA580C', tint: '#FFF1E6' },
    on_the_way:       { title: 'On the way', body: 'Your order is out for delivery. Keep your phone close.', icon: 'bicycle', color: '#4338CA', tint: '#EEEDFF' },
    delivered:        { title: 'Delivered', body: 'Enjoy! Thank you for choosing U Angel Foods: U Are An Angel.', icon: 'checkmark-circle', color: '#15803D', tint: '#E9F7EF' },
    cancelled:        { title: 'Order cancelled', body: 'This order was cancelled.', icon: 'close-circle', color: '#B91C1C', tint: '#FDECEC' },
};

// Dark mode: lighter status colours (for the title) on a tinted hero; the icon circle keeps a deeper tone.
const STATUS_DARK: Record<OrderStatus, { text: string; tint: string }> = {
    awaiting_payment: { text: '#FF925F', tint: 'rgba(255,146,95,0.12)' },
    pending:          { text: '#F5C04A', tint: 'rgba(245,192,74,0.12)' },
    confirmed:        { text: '#7FA8FF', tint: 'rgba(127,168,255,0.12)' },
    preparing:        { text: '#FF925F', tint: 'rgba(255,146,95,0.12)' },
    on_the_way:       { text: '#A99CFF', tint: 'rgba(169,156,255,0.12)' },
    delivered:        { text: '#5BD69A', tint: 'rgba(91,214,154,0.12)' },
    cancelled:        { text: '#FF8A80', tint: 'rgba(255,138,128,0.12)' },
};

const STEPS: { key: OrderStatus; label: string; icon: IconName }[] = [
    { key: 'pending',    label: 'Received',   icon: 'receipt-outline' },
    { key: 'confirmed',  label: 'Confirmed',  icon: 'checkmark-done-outline' },
    { key: 'preparing',  label: 'Preparing',  icon: 'restaurant-outline' },
    { key: 'on_the_way', label: 'On the way', icon: 'bicycle-outline' },
    { key: 'delivered',  label: 'Delivered',  icon: 'home-outline' },
];

const ACTIVE: OrderStatus[] = ['pending', 'confirmed', 'preparing', 'on_the_way'];

/** Pulsing ring behind the hero icon while the order is in progress. */
const PulseIcon = ({ icon, color, active }: { icon: IconName; color: string; active: boolean }) => {
    const styles = useThemedStyles(makeStyles);
    const pulse = useSharedValue(0);
    useEffect(() => {
        pulse.value = active
            ? withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }), -1, false)
            : 0;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active]);
    const ring = useAnimatedStyle(() => ({ opacity: active ? (1 - pulse.value) * 0.45 : 0, transform: [{ scale: 1 + pulse.value * 0.7 }] }));
    return (
        <View style={styles.heroIconWrap}>
            <Animated.View style={[styles.heroRing, { backgroundColor: color }, ring]} />
            <View style={[styles.heroIcon, { backgroundColor: color }]}>
                <Ionicons name={icon} size={28} color="#fff" />
            </View>
        </View>
    );
};

/** Horizontal 5-step tracker with an animated progress fill. */
const Tracker = ({ order }: { order: Order }) => {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    const current = Math.max(0, STEPS.findIndex((s) => s.key === order.status));
    const [width, setWidth] = useState(0);
    const fill = useSharedValue(0);
    useEffect(() => {
        fill.value = withTiming(current / (STEPS.length - 1), { duration: 900, easing: Easing.out(Easing.cubic) });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current]);
    const fillStyle = useAnimatedStyle(() => ({ width: fill.value * width }));

    return (
        <View style={styles.card}>
            <Text style={styles.cardTitle}>Order progress</Text>
            <View style={styles.trackWrap} onLayout={(e) => setWidth(e.nativeEvent.layout.width - 36)}>
                <View style={styles.trackLine} />
                <Animated.View style={[styles.trackFill, fillStyle]} />
                <View style={styles.trackSteps}>
                    {STEPS.map((step, i) => {
                        const done = i <= current;
                        const isCurrent = i === current;
                        return (
                            <View key={step.key} style={styles.step}>
                                <View style={[styles.stepDot, done && styles.stepDotDone, isCurrent && styles.stepDotCurrent]}>
                                    <Ionicons name={step.icon} size={16} color={done ? '#fff' : p.dark ? p.faint : '#B8B8C0'} />
                                </View>
                                <Text style={[styles.stepLabel, done && styles.stepLabelDone]} numberOfLines={1}>{step.label}</Text>
                            </View>
                        );
                    })}
                </View>
            </View>
            {order.paid_at && (
                <Text style={styles.trackNote}>Paid {formatDateTime(order.paid_at)}</Text>
            )}
        </View>
    );
};

const Row = ({ label, value, bold, valueColor }: { label: string; value: string; bold?: boolean; valueColor?: string }) => {
    const styles = useThemedStyles(makeStyles);
    return (
    <View style={styles.row}>
        <Text style={bold ? styles.rowLabelBold : styles.rowLabel}>{label}</Text>
        <Text style={[bold ? styles.rowValueBold : styles.rowValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
    </View>
    );
};

export default function OrderDetails() {
    const styles = useThemedStyles(makeStyles);
    const p = useTheme();
    // Light keeps the original colours; dark uses the palette's readable ones.
    const okColor = p.dark ? p.green : '#2F9B65';
    const dueColor = p.dark ? p.orangeText : '#C2410C';
    const accent = p.dark ? p.orangeText : '#FD652A';
    const { id, placed, payment } = useLocalSearchParams<{ id: string; placed?: string; payment?: string }>();
    const insets = useSafeAreaInsets();
    // Opens instantly with the copy from My orders, then refreshes.
    const { data: order, loading, refetch } = useFetch({
        fn: getOrder, params: { id }, key: 'me:order',
        // Only a complete copy (older lists didn't include item prices and choices).
        initial: () => {
            const o = getCached<Order[]>('me:orders:{}')?.find((x) => x.id === id);
            return o && (o.order_items ?? []).every((i) => i.line_total != null && Array.isArray(i.customizations)) ? o : undefined;
        },
    });
    // Christmas pre-order products, to word the "payment successful" message for giving orders.
    const { data: packs } = useFetch({ fn: getCampaignProducts });
    // "Invite a friend" card under the payment-successful banner; "Not now" hides it.
    const [hideInvite, setHideInvite] = useState(false);
    const { addItem } = useCartStore();
    const [isCancelling, setIsCancelling] = useState(false);
    // Impact page link under "Payment successful" (only when the admin has it switched on).
    const impact = useImpactSettings();
    // Delivery photo shown full screen.
    const [photoOpen, setPhotoOpen] = useState(false);

    // Refresh when coming back to this screen…
    useFocusEffect(useCallback(() => { refetch(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps

    // …and live: when the admin moves the order along, this screen updates instantly.
    useEffect(() => {
        if (!id) return;
        const channel = supabase
            .channel(`order-${id}`)
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${id}` }, () => { refetch(); })
            .subscribe();
        return () => { supabase.removeChannel(channel); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    if (loading && !order) {
        return (
            <SafeAreaView style={styles.screen} />
        );
    }

    if (!order) {
        return (
            <SafeAreaView style={[styles.screen, styles.center, { padding: 24, gap: 14 }]}>
                <Ionicons name="receipt-outline" size={44} color={p.dark ? p.faint : "#C4C4CC"} />
                <Text style={styles.cardTitle}>Order not found</Text>
                <TouchableOpacity style={styles.primaryBtn} onPress={() => router.replace('/orders')}>
                    <Text style={styles.primaryBtnText}>Back to my orders</Text>
                </TouchableOpacity>
            </SafeAreaView>
        );
    }

    const status = STATUS[order.status] ?? STATUS.pending;
    const statusDark = p.dark ? (STATUS_DARK[order.status] ?? STATUS_DARK.pending) : null;
    const isPaid = order.payment_status === 'paid';
    const awaitingPayment = order.status === 'awaiting_payment' && !isPaid;
    const inProgress = ACTIVE.includes(order.status);
    const items = order.order_items ?? [];
    const itemCount = items.reduce((s, i) => s + i.quantity, 0);
    const shortId = order.id.slice(0, 8).toUpperCase();
    // Pay on delivery: only the delivery fee goes through Paystack; the rider collects the rest.
    const isPod = order.payment_method === 'pay_on_delivery';
    const onlineAmount = Number(order.online_amount ?? order.total);
    const balanceDue = Number(order.balance_due ?? 0);
    const balanceCollected = !!order.balance_collected_at;
    // A pre-order for the less privileged: the order contains a Christmas pre-order product.
    const packIds = new Set((packs ?? []).map((p) => p.id));
    const isGiving = items.some((i) => !!i.menu_id && packIds.has(i.menu_id));
    // Send food home: delivered to someone else.
    const isGift = !!order.is_gift;
    const giftName = order.gift_recipient_name?.trim() || 'them';
    const giftFirst = giftName.split(/\s+/)[0];

    /** WhatsApp the recipient so they know food is coming (their number is the order's phone). */
    const tellRecipient = () => {
        const from = order.gift_from_name?.trim();
        const text = [
            `Hi ${giftFirst}! ${from ? `${from} has` : 'I have'} sent you food from U Angel Foods. It's on its way to you${order.city ? ` in ${order.city}` : ''}, and the rider will call this number when they arrive.`,
            order.gift_note?.trim() ? `"${order.gift_note.trim()}"` : '',
            'Enjoy!',
        ].filter(Boolean).join('\n\n');
        Linking.openURL(`https://wa.me/${waDigits(order.phone)}?text=${encodeURIComponent(text)}`)
            .catch(() => notify("Couldn’t open WhatsApp", 'Is WhatsApp installed on this phone?'));
    };

    const orderAgain = () => {
        let added = 0;
        for (const item of items) {
            if (!item.menu_id) continue; // product no longer exists
            const extras = (item.customizations ?? []).reduce((s, c) => s + Number(c.price), 0);
            // Today's price (a sale may have started or ended) when the shop copy has the product.
            const now = snapProduct(item.menu_id);
            if (now && isSoldOut(now)) continue;
            addItem({
                id: item.menu_id,
                name: item.name,
                price: now ? effectivePrice(now) : Number(item.unit_price) - extras,
                image_url: item.image_url,
                // Keeps cake choices too (size, flavour) and typed answers (the message on the cake).
                customizations: (item.customizations ?? []).map((c) => ({
                    id: c.id, name: c.name, price: Number(c.price), type: c.type,
                    ...(c.text ? { text: c.text } : {}),
                    ...(c.qty ? { qty: Number(c.qty) } : {}),
                    ...(c.unit_price != null ? { unit_price: Number(c.unit_price) } : {}),
                })),
            }, item.quantity);
            added++;
        }
        if (added === 0) return notify('Order again', "These items aren't available anymore.");
        router.push('/bag');
    };

    const shareReceipt = () => {
        const lines = [
            `U Angel Foods: order #${shortId}`,
            formatDateTime(order.created_at),
            '',
            ...items.map((i) => `${i.quantity}× ${i.name}  ${formatNaira(i.line_total)}`),
            '',
            `Subtotal ${formatNaira(order.subtotal)}`,
            `Delivery ${formatNaira(order.delivery_fee)}`,
            `Total ${formatNaira(order.total)} (${isPod
                ? `${isPaid ? 'Paid' : 'To pay'} online ${formatNaira(onlineAmount)} · ${balanceCollected ? 'Paid' : 'Pay'} ${formatNaira(balanceDue)} to the rider on delivery`
                : isPaid ? 'Paid with Paystack' : 'Not paid'})`,
            order.paystack_reference ? `Ref: ${order.paystack_reference}` : '',
        ].filter((l) => l !== null);
        Share.share({ message: lines.join('\n') }).catch(() => {});
    };

    const confirmCancel = () => {
        notify('Cancel order', 'Cancel this unpaid order?', [
            { text: 'Keep order', style: 'cancel' },
            {
                text: 'Cancel order',
                style: 'destructive',
                onPress: async () => {
                    setIsCancelling(true);
                    try {
                        await cancelOrder(order.id);
                        await refetch();
                    } catch (e: any) {
                        notify('Something went wrong', e.message);
                    } finally {
                        setIsCancelling(false);
                    }
                },
            },
        ]);
    };

    return (
        <SafeAreaView style={styles.screen} edges={['top']}>
            {/* Pad past the phone's navigation bar so the last line is never hidden behind it. */}
            <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]} showsVerticalScrollIndicator={false}>
                <CustomHeader title={`Order #${shortId}`} showSearch={false} />

                {/* Just paid */}
                {placed === '1' && isPaid && (
                    <Animated.View entering={ZoomIn.springify().damping(14)} style={styles.successBanner}>
                        <View style={styles.successIcon}>
                            <Ionicons name="checkmark" size={26} color="#fff" />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.successTitle}>Payment successful!</Text>
                            {isGiving ? (
                                <Text style={styles.successBody}>Thank you. Every order helps feed someone in need. <Ionicons name="heart" size={14} color="#FD652A" /></Text>
                            ) : isGift ? (
                                <Text style={styles.successBody}>Your gift for {giftName} is on its way. We’ll keep you updated here.</Text>
                            ) : (
                                <Text style={styles.successBody}>Thank you for your order. We’re getting it ready and will keep you updated here.</Text>
                            )}
                            {impact && !isGiving && (
                                <TouchableOpacity onPress={() => router.push('/impact')} hitSlop={6} accessibilityRole="link" style={styles.impactLink}>
                                    <Text style={styles.impactLinkText}>This order helps feed someone in need <Ionicons name="heart" size={13} color="#fff" /></Text>
                                    <Ionicons name="chevron-forward" size={14} color="#fff" />
                                </TouchableOpacity>
                            )}
                        </View>
                    </Animated.View>
                )}

                {/* Just paid a gift: tell the recipient on WhatsApp */}
                {placed === '1' && isPaid && isGift && (
                    <Animated.View entering={FadeInDown.delay(250).duration(400)} style={styles.inviteCard}>
                        <View style={styles.inviteTop}>
                            <View style={[styles.inviteIcon, { backgroundColor: '#25D366' }]}><Ionicons name="logo-whatsapp" size={24} color="#fff" /></View>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text style={styles.inviteTitle}>Let {giftFirst} know</Text>
                                <Text style={styles.inviteBody}>Send them a WhatsApp message so they expect the rider{order.gift_note ? ', with your note' : ''}.</Text>
                            </View>
                        </View>
                        <TouchableOpacity style={[styles.inviteGo, { backgroundColor: '#25D366' }]} onPress={tellRecipient} activeOpacity={0.85} accessibilityRole="button">
                            <Text style={[styles.inviteGoText, { color: '#fff' }]}>Tell {giftFirst} it&apos;s coming</Text>
                        </TouchableOpacity>
                    </Animated.View>
                )}

                {/* Just paid: invite others, earn up to 5% */}
                {placed === '1' && isPaid && !hideInvite && (
                    <Animated.View entering={FadeInDown.delay(350).duration(400)} style={styles.inviteCard}>
                        <View style={styles.inviteTop}>
                            <View style={styles.inviteIcon}><Ionicons name="gift" size={24} color="#fff" /></View>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text style={styles.inviteTitle}>Know someone who’d enjoy this?</Text>
                                <Text style={styles.inviteBody}>Invite others and earn up to 5% on their orders.</Text>
                            </View>
                        </View>
                        <View style={styles.inviteBtns}>
                            <TouchableOpacity style={styles.inviteGo} onPress={() => router.push('/invite')} activeOpacity={0.85} accessibilityRole="button">
                                <Text style={styles.inviteGoText}>Invite a friend</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.inviteSkip} onPress={() => setHideInvite(true)} activeOpacity={0.85} accessibilityRole="button">
                                <Text style={styles.inviteSkipText}>Not now</Text>
                            </TouchableOpacity>
                        </View>
                    </Animated.View>
                )}

                {/* Status hero */}
                <Animated.View entering={FadeInDown.delay(60)} style={[styles.hero, { backgroundColor: statusDark ? statusDark.tint : status.tint, borderColor: `${status.color}33` }]}>
                    <PulseIcon icon={status.icon} color={status.color} active={inProgress} />
                    <View style={{ flex: 1 }}>
                        <Text style={[styles.heroTitle, { color: statusDark ? statusDark.text : status.color }]}>
                            {awaitingPayment && payment === 'pending' ? 'Payment processing' : status.title}
                        </Text>
                        <Text style={styles.heroBody}>
                            {awaitingPayment && payment === 'pending'
                                ? "Paystack hasn't confirmed your payment yet. Bank transfers can take a few minutes."
                                : status.body}
                        </Text>
                        <Text style={styles.heroMeta}>Placed {formatDateTime(order.created_at)}</Text>
                    </View>
                </Animated.View>

                {awaitingPayment && (
                    <Animated.View entering={FadeInDown.delay(120)} style={{ gap: 10 }}>
                        <TouchableOpacity style={styles.primaryBtn} onPress={() => openPayment(order.id)} activeOpacity={0.85}>
                            <Ionicons name="lock-closed" size={16} color="#fff" />
                            <Text style={styles.primaryBtnText}>Pay {formatNaira(onlineAmount)}{isPod ? ' delivery' : ''} now</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.ghostBtn} onPress={confirmCancel} disabled={isCancelling} activeOpacity={0.7}>
                            {isCancelling ? <ActivityIndicator color={p.dark ? p.danger : "#F14141"} /> : <Text style={styles.ghostBtnText}>Cancel order</Text>}
                        </TouchableOpacity>
                    </Animated.View>
                )}

                {(inProgress || order.status === 'delivered') && (
                    <Animated.View entering={FadeInDown.delay(140)}>
                        <Tracker order={order} />
                    </Animated.View>
                )}

                {/* Delivered: the photo at the door (added by the admin) */}
                {order.delivery_photo_url ? (
                    <Animated.View entering={FadeInDown.delay(170)} style={styles.card}>
                        <View style={styles.cardHead}>
                            <Text style={styles.cardTitle}>Delivered — photo</Text>
                            <Ionicons name="camera" size={18} color={accent} />
                        </View>
                        <Pressable onPress={() => setPhotoOpen(true)} accessibilityRole="imagebutton" accessibilityLabel="View the delivery photo">
                            <Image source={{ uri: order.delivery_photo_url }} style={styles.deliveryPhoto} resizeMode="cover" />
                        </Pressable>
                        <Text style={styles.trackNote}>Tap the photo to see it bigger</Text>
                    </Animated.View>
                ) : null}

                {/* Send food home: who it's for and the note */}
                {isGift && (
                    <Animated.View entering={FadeInDown.delay(185)} style={styles.card}>
                        <View style={styles.giftPill}>
                            <Ionicons name="gift" size={14} color="#fff" />
                            <Text style={styles.giftPillText} numberOfLines={1}>Gift for {giftName}</Text>
                        </View>
                        {order.gift_from_name ? <Text style={[styles.infoSub, { marginTop: 10 }]}>From {order.gift_from_name}</Text> : null}
                        {order.gift_note ? <Text style={styles.giftNote}>“{order.gift_note}”</Text> : null}
                        {isPaid && order.status !== 'cancelled' && order.status !== 'delivered' && (
                            <TouchableOpacity onPress={tellRecipient} style={[styles.shareBtn, { marginTop: 12 }]} hitSlop={8}>
                                <Ionicons name="logo-whatsapp" size={16} color={accent} />
                                <Text style={styles.shareText}>Tell {giftFirst} it&apos;s coming</Text>
                            </TouchableOpacity>
                        )}
                    </Animated.View>
                )}

                {/* Items */}
                <Animated.View entering={FadeInDown.delay(200)} style={styles.card}>
                    <View style={styles.cardHead}>
                        <Text style={styles.cardTitle}>Items</Text>
                        <Text style={styles.cardMeta}>{itemCount} item{itemCount === 1 ? '' : 's'}</Text>
                    </View>
                    {items.map((item, i) => (
                        <View key={item.id} style={[styles.itemRow, i < items.length - 1 && styles.divider]}>
                            <View style={styles.itemThumb}>
                                <ProductImage imageUrl={item.image_url} className="size-full" resizeMode="cover" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.itemName} numberOfLines={2}>{item.name}</Text>
                                {(item.customizations ?? []).length > 0 && (
                                    <Text style={styles.itemExtras} numberOfLines={2}>+ {(item.customizations ?? []).map(extraLabel).join(', ')}</Text>
                                )}
                                <Text style={styles.itemQty}>{item.quantity} × {formatNaira(item.unit_price)}</Text>
                            </View>
                            <Text style={styles.itemTotal}>{formatNaira(item.line_total)}</Text>
                        </View>
                    ))}
                </Animated.View>

                {/* Receipt */}
                <Animated.View entering={FadeInDown.delay(260)} style={styles.card}>
                    <View style={styles.cardHead}>
                        <Text style={styles.cardTitle}>Payment</Text>
                        <TouchableOpacity onPress={shareReceipt} style={styles.shareBtn} hitSlop={8}>
                            <Ionicons name="share-outline" size={16} color={accent} />
                            <Text style={styles.shareText}>Share receipt</Text>
                        </TouchableOpacity>
                    </View>
                    <View style={{ gap: 10 }}>
                        <Row label="Subtotal" value={formatNaira(order.subtotal)} />
                        <Row
                            label={order.delivery_plan === 'split' ? 'Delivery (2 deliveries)' : order.delivery_plan === 'together' ? 'Delivery (all tomorrow)' : 'Delivery fee'}
                            value={formatNaira(order.delivery_fee)}
                        />
                        {order.delivery_plan === 'split' && (
                            <Text style={styles.splitNote}>
                                Your other items come first; groceries and Local Market items arrive the next day.
                            </Text>
                        )}
                        <View style={styles.dashed} />
                        <Row label="Total" value={formatNaira(order.total)} bold />
                        {isPod && (
                            <>
                                <Row label={isPaid ? 'Paid online (delivery)' : 'Pay online now (delivery)'} value={formatNaira(onlineAmount)} />
                                <Row
                                    label={balanceCollected ? 'Paid to the rider' : 'Pay the rider on delivery'}
                                    value={formatNaira(balanceDue)}
                                    valueColor={balanceCollected ? okColor : dueColor}
                                />
                            </>
                        )}
                    </View>
                    <View style={[styles.payPill, { backgroundColor: isPaid ? (p.dark ? p.greenSoft : '#E9F7EF') : (p.dark ? p.orangeSoft : '#FFF1E6') }]}>
                        <Ionicons name={isPaid ? 'shield-checkmark' : 'time-outline'} size={16} color={isPaid ? okColor : dueColor} />
                        <Text style={[styles.payPillText, { color: isPaid ? okColor : dueColor }]}>
                            {isPod
                                ? (isPaid
                                    ? `Paid online ${formatNaira(onlineAmount)} · ${balanceCollected ? `Paid ${formatNaira(balanceDue)} on delivery` : `Pay ${formatNaira(balanceDue)} to the rider on delivery`}`
                                    : `Pay on delivery · ${order.payment_status === 'refunded' ? 'Refunded' : 'Delivery fee not paid'}`)
                                : <>
                                    {order.payment_method === 'paystack' ? 'Paystack' : order.payment_method === 'cash' ? 'Cash on delivery' : 'Bank transfer'}
                                    {' · '}{isPaid ? 'Paid' : order.payment_status === 'refunded' ? 'Refunded' : 'Not paid'}
                                </>}
                        </Text>
                    </View>
                    {order.paystack_reference && <Text style={styles.ref}>Ref: {order.paystack_reference}</Text>}
                </Animated.View>

                {/* Delivery */}
                <Animated.View entering={FadeInDown.delay(320)} style={styles.card}>
                    <Text style={[styles.cardTitle, { marginBottom: 12 }]}>{isGift ? `Delivering to ${giftName}` : 'Delivery details'}</Text>
                    <View style={styles.infoRow}>
                        <View style={styles.infoIcon}><Ionicons name="location" size={18} color={accent} /></View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.infoMain}>{order.delivery_address}</Text>
                            <Text style={styles.infoSub}>{order.city}, {order.state}</Text>
                        </View>
                    </View>
                    <View style={styles.infoRow}>
                        <View style={styles.infoIcon}><Ionicons name="call" size={18} color={accent} /></View>
                        <Text style={[styles.infoMain, { flex: 1 }]}>{formatNigerianPhone(order.phone)}</Text>
                    </View>
                    {order.note ? (
                        <View style={styles.infoRow}>
                            <View style={styles.infoIcon}><Ionicons name="chatbubble-ellipses" size={18} color={accent} /></View>
                            <Text style={[styles.infoSub, { flex: 1 }]}>{order.note}</Text>
                        </View>
                    ) : null}
                </Animated.View>

                {/* Actions */}
                <Animated.View entering={FadeInDown.delay(380)} style={styles.actions}>
                    {(order.status === 'delivered' || order.status === 'cancelled') && (
                        <TouchableOpacity style={[styles.primaryBtn, { flex: 1 }]} onPress={orderAgain} activeOpacity={0.85}>
                            <Ionicons name="refresh" size={16} color="#fff" />
                            <Text style={styles.primaryBtnText}>Order again</Text>
                        </TouchableOpacity>
                    )}
                    <TouchableOpacity style={[styles.helpBtn, { flex: 1 }]} onPress={() => router.push('/help')} activeOpacity={0.8}>
                        <Ionicons name="help-buoy-outline" size={18} color={p.dark ? p.text : "#181C2E"} />
                        <Text style={styles.helpText}>Get help</Text>
                    </TouchableOpacity>
                </Animated.View>
            </ScrollView>

            {/* Delivery photo, full screen */}
            {order.delivery_photo_url ? (
                <Modal visible={photoOpen} transparent animationType="fade" onRequestClose={() => setPhotoOpen(false)} statusBarTranslucent>
                    <Pressable style={styles.photoBackdrop} onPress={() => setPhotoOpen(false)} accessibilityLabel="Close photo">
                        <Image source={{ uri: order.delivery_photo_url }} style={styles.photoBig} resizeMode="contain" />
                        <View style={[styles.photoClose, { top: insets.top + 12 }]}>
                            <Ionicons name="close" size={22} color="#fff" />
                        </View>
                    </Pressable>
                </Modal>
            ) : null}
        </SafeAreaView>
    );
}

const lightShadow = {
    shadowColor: '#181C2E', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2,
};

const makeStyles = (p: Palette) => {
    // Light keeps the original colours; dark swaps in the palette.
    const d = <T,>(dark: T, light: T) => (p.dark ? dark : light);
    const shadow = p.dark ? shadowFor(p) : lightShadow;
    const ink = d(p.text, '#181C2E');
    const grey = d(p.muted, '#878787');
    const orange = d(p.orangeText, '#FD652A');
    return StyleSheet.create({
    screen: { flex: 1, backgroundColor: d(p.bg, '#F7F7F9') },
    center: { alignItems: 'center', justifyContent: 'center' },
    content: { padding: 20, paddingBottom: 40, gap: 16 },

    inviteCard: { backgroundColor: d(p.card, '#fff'), borderRadius: 24, borderWidth: 1.5, borderStyle: 'dashed', borderColor: d('rgba(255,107,44,0.45)', '#FDBA9B'), padding: 16, gap: 12 },
    inviteTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    inviteIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: '#FD652A', alignItems: 'center', justifyContent: 'center' },
    inviteTitle: { fontFamily: 'Quicksand-Bold', fontSize: 16, color: ink },
    inviteBody: { fontFamily: 'Quicksand-SemiBold', fontSize: 13, lineHeight: 18, color: d(p.muted, '#5B5B66') },
    inviteBtns: { flexDirection: 'row', gap: 10 },
    inviteGo: { flex: 1, height: 46, borderRadius: 999, backgroundColor: d(p.strong, '#181C2E'), alignItems: 'center', justifyContent: 'center' },
    inviteGoText: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: d(p.onStrong, '#fff') },
    inviteSkip: { height: 46, paddingHorizontal: 18, borderRadius: 999, backgroundColor: d(p.field, '#F3F3F6'), alignItems: 'center', justifyContent: 'center' },
    inviteSkipText: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: ink },
    successBanner: {
        flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 22,
        backgroundColor: '#2F9B65', marginTop: -20,
    },
    successIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(255,255,255,0.25)', alignItems: 'center', justifyContent: 'center' },
    successTitle: { fontFamily: 'Quicksand-Bold', fontSize: 17, color: '#fff' },
    successBody: { fontFamily: 'Quicksand-Medium', fontSize: 13, color: 'rgba(255,255,255,0.9)', marginTop: 2 },
    impactLink: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.2)' },
    impactLinkText: { fontFamily: 'Quicksand-Bold', fontSize: 12.5, color: '#fff' },

    giftPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: '#FD652A' },
    giftPillText: { fontFamily: 'Quicksand-Bold', fontSize: 13, color: '#fff', flexShrink: 1 },
    giftNote: { fontFamily: 'Quicksand-SemiBold', fontSize: 14.5, lineHeight: 21, color: ink, marginTop: 10, fontStyle: 'italic' },
    deliveryPhoto: { width: '100%', aspectRatio: 4 / 3, borderRadius: 16, backgroundColor: d(p.skeleton, '#FFF3E6') },
    photoBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
    photoBig: { width: '100%', height: '80%' },
    photoClose: { position: 'absolute', right: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },

    hero: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 18, borderRadius: 24, borderWidth: 1 },
    heroIconWrap: { width: 60, height: 60, alignItems: 'center', justifyContent: 'center' },
    heroRing: { position: 'absolute', width: 60, height: 60, borderRadius: 30 },
    heroIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
    heroTitle: { fontFamily: 'Quicksand-Bold', fontSize: 19 },
    heroBody: { fontFamily: 'Quicksand-Medium', fontSize: 13.5, color: d(p.muted, '#4B4B55'), marginTop: 3, lineHeight: 19 },
    heroMeta: { fontFamily: 'Quicksand-SemiBold', fontSize: 12, color: d(p.faint, '#878787'), marginTop: 6 },

    card: { backgroundColor: d(p.card, '#fff'), borderRadius: 22, padding: 18, ...shadow },
    cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
    cardTitle: { fontFamily: 'Quicksand-Bold', fontSize: 17, color: ink },
    cardMeta: { fontFamily: 'Quicksand-SemiBold', fontSize: 13, color: grey },

    trackWrap: { marginTop: 18, paddingHorizontal: 18 },
    trackLine: { position: 'absolute', top: 17, left: 18, right: 18, height: 4, borderRadius: 2, backgroundColor: d(p.line, '#EDEDF1') },
    trackFill: { position: 'absolute', top: 17, left: 18, height: 4, borderRadius: 2, backgroundColor: '#FD652A' },
    trackSteps: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -18 },
    step: { width: 64, alignItems: 'center', gap: 6 },
    stepDot: { width: 38, height: 38, borderRadius: 19, backgroundColor: d(p.field, '#F3F3F6'), alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: d(p.card, '#fff') },
    stepDotDone: { backgroundColor: '#FD652A' },
    stepDotCurrent: { borderColor: d('rgba(255,107,44,0.35)', '#FFE2BF'), transform: [{ scale: 1.12 }] },
    stepLabel: { fontFamily: 'Quicksand-SemiBold', fontSize: 11, color: d(p.faint, '#A3A3AD') },
    stepLabelDone: { color: ink, fontFamily: 'Quicksand-Bold' },
    trackNote: { fontFamily: 'Quicksand-Medium', fontSize: 12, color: grey, marginTop: 14, textAlign: 'center' },

    itemRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: d(p.line, '#ECECF0') },
    itemThumb: { width: 58, height: 58, borderRadius: 16, overflow: 'hidden', backgroundColor: d(p.skeleton, '#FFF3E6') },
    itemName: { fontFamily: 'Quicksand-Bold', fontSize: 14.5, color: ink },
    itemExtras: { fontFamily: 'Quicksand-Medium', fontSize: 12, color: grey, marginTop: 2 },
    itemQty: { fontFamily: 'Quicksand-SemiBold', fontSize: 12.5, color: grey, marginTop: 4 },
    itemTotal: { fontFamily: 'Quicksand-Bold', fontSize: 15, color: ink },

    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    rowLabel: { fontFamily: 'Quicksand-Medium', fontSize: 14, color: grey },
    rowValue: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: ink },
    rowLabelBold: { fontFamily: 'Quicksand-Bold', fontSize: 16, color: ink },
    rowValueBold: { fontFamily: 'Quicksand-Bold', fontSize: 20, color: orange },
    dashed: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: d(p.line, '#DCDCE2'), marginVertical: 2 },
    shareBtn: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    shareText: { fontFamily: 'Quicksand-Bold', fontSize: 13, color: orange },
    splitNote: { fontFamily: 'Quicksand-SemiBold', fontSize: 12.5, color: d(p.muted, '#5B5B66'), lineHeight: 18 },
    payPill: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, marginTop: 16 },
    payPillText: { fontFamily: 'Quicksand-Bold', fontSize: 12.5, flexShrink: 1 },
    ref: { fontFamily: 'Quicksand-Medium', fontSize: 11.5, color: d(p.faint, '#A3A3AD'), marginTop: 8 },

    infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
    infoIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: d(p.orangeSoft, '#FFF3E6'), alignItems: 'center', justifyContent: 'center' },
    infoMain: { fontFamily: 'Quicksand-Bold', fontSize: 14, color: ink },
    infoSub: { fontFamily: 'Quicksand-Medium', fontSize: 13, color: grey, marginTop: 1 },

    actions: { flexDirection: 'row', gap: 12 },
    primaryBtn: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 54, borderRadius: 999, backgroundColor: '#FD652A',
        shadowColor: '#FD652A', shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 3,
    },
    primaryBtnText: { fontFamily: 'Quicksand-Bold', fontSize: 16, color: '#fff' },
    ghostBtn: { height: 50, borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: d('rgba(255,138,128,0.35)', '#F1414155'), backgroundColor: d(p.dangerSoft, '#FDECEC') },
    ghostBtnText: { fontFamily: 'Quicksand-Bold', fontSize: 15, color: d(p.danger, '#F14141') },
    helpBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 54, borderRadius: 999, backgroundColor: d(p.card, '#fff'), borderWidth: 1.5, borderColor: d(p.line, '#E4E4EA') },
    helpText: { fontFamily: 'Quicksand-Bold', fontSize: 15, color: ink },
    });
};
