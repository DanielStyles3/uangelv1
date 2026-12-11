import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect, useLocalSearchParams } from "expo-router";
import cn from "clsx";

import CustomHeader from "@/components/CustomHeader";
import CustomInput from "@/components/CustomInput";
import CustomButton from "@/components/CustomButton";
import StatePicker from "@/components/StatePicker";
import PaymentInfoStripe from "@/components/PaymentInfoStripe";
import { standardDeliveryFee } from "@/constants";
import { getAppConfig, useAppConfig } from "@/lib/appConfig";
import FormQuestions, { answersForSave, FormAnswers, firstMissing } from "@/components/FormQuestions";
import { formatNaira, formatNigerianPhone, normalizeNigerianPhone } from "@/lib/format";
import { getCampaignProducts, getDeliveryQuote, placeOrder, saveOrderAnswers, updateProfile } from "@/lib/api";
import useFetch from "@/lib/useFetch";
import { openPayment } from "@/lib/payments";
import useDeliveryFee from "@/lib/useDeliveryFee";
import { Ionicons } from "@expo/vector-icons";
import Animated from "react-native-reanimated";
import { riseIn } from "@/lib/motion";
import { F, Palette, ThemeScope, shadowFor, useTheme, useThemedStyles } from "@/lib/theme";
import { useCartStore } from "@/store/cart.store";
import useAuthStore from "@/store/auth.store";
import { CheckoutPaymentMethod, DeliveryPlan } from "@/type";

import { notify } from "@/lib/notice";
import {
    approxIn, GIFT_CURRENCIES, GIFT_NAME_MAX, GIFT_NOTE_MAX, GiftCurrency, peekGiftIntent, setGiftIntent, setOrderGift, useGifting,
} from "@/lib/growth";

/** Palette-based styles (light values unchanged from the original light-only screen). */
const makeStyles = (p: Palette) => StyleSheet.create({
    /** White rounded card that groups a checkout section on the cream background. */
    card: { backgroundColor: p.card, borderRadius: 24, padding: 18, gap: 14, ...shadowFor(p) },
    h2: { fontFamily: F.h, fontSize: 21, lineHeight: 26, color: p.text },
    /** Grey body text (nativewind `body-regular text-gray-200`, recoloured only on dark). */
    body: p.dark ? { color: p.muted } : {},
    /** Dark heading text (nativewind `text-dark-100`, recoloured only on dark). */
    ink: p.dark ? { color: p.text } : {},
    divider: p.dark ? { borderColor: p.line } : {},
});

const loadQuote = ({ ids }: { ids: string }) => getDeliveryQuote(ids.split(','));

/** Longest note for the recipient of a Christmas gift (printed and attached to the food). */
const NOTE_MAX = 500;

/** One choice in the Payment section (radio card). */
const PaymentOption = ({ icon, title, body, selected, onPress }: {
    icon: keyof typeof Ionicons.glyphMap; title: string; body: string; selected: boolean; onPress: () => void;
}) => {
    const p = useTheme();
    const s = useThemedStyles(makeStyles);
    return (
        <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.8}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            style={{
                borderRadius: 20, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1.5,
                backgroundColor: selected ? p.orangeSoft : p.card, borderColor: selected ? p.orange : p.line,
            }}
        >
            <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: selected ? p.orange : (p.dark ? p.field : '#F6EFEA'), alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={icon} size={22} color={selected ? '#fff' : (p.dark ? p.muted : '#878787')} />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: F.hBold, fontSize: 16, color: p.text }}>{title}</Text>
                <Text className="body-regular text-gray-200" style={s.body}>{body}</Text>
            </View>
            <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? p.orange : (p.dark ? p.faint : '#C4C4CC'), alignItems: 'center', justifyContent: 'center' }}>
                {selected && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.orange }} />}
            </View>
        </TouchableOpacity>
    );
};

/** Checkout, in the customer's light/dark palette. */
export default function Checkout() {
    return (
        <ThemeScope>
            <CheckoutScreen />
        </ThemeScope>
    );
}

function CheckoutScreen() {
    const p = useTheme();
    const s = useThemedStyles(makeStyles);
    const { user, setUser, isAuthenticated } = useAuthStore();
    const { items, getTotalItems, getTotalPrice } = useCartStore();

    const [form, setForm] = useState({
        address: user?.address ?? '',
        landmark: user?.landmark ?? '',
        city: user?.city ?? '',
        state: user?.state ?? '',
        // The rider's number: the delivery phone if set, otherwise the personal phone.
        phone: formatNigerianPhone(user?.delivery_phone || user?.phone),
        note: '',
    });
    const [saveAddress, setSaveAddress] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);
    // Blocks a quick double tap on Pay (the button only greys out after the screen redraws).
    const submitting = useRef(false);
    const { fee: standardFee, ready: feeReady } = useDeliveryFee(items.map((i) => i.id));
    // Same-day items + next-day items (groceries / Local Market): deliver together tomorrow (one fee)
    // or split into today + tomorrow (two fees). The server charges the same amounts.
    const idsKey = [...new Set(items.map((i) => i.id))].sort().join(',');
    const { data: quote } = useFetch({ fn: loadQuote, params: { ids: idsKey }, skip: !idsKey });
    const [plan, setPlan] = useState<DeliveryPlan>('together');
    // Christmas giving: a cart with ONLY the Christmas Food Pack isn't delivered to the buyer,
    // so no address, no delivery fee and no pay-on-delivery (the server enforces the same).
    const { data: packs } = useFetch({ fn: getCampaignProducts });
    const packIds = new Set((packs ?? []).map((p) => p.id));
    const givingOnly = packIds.size > 0 && items.length > 0 && items.every((i) => packIds.has(i.id));
    const [handle, setHandle] = useState('');
    // Christmas giving: who it's from (or "Anonymous") and a longer note we print and attach to the gift.
    const [giftFrom, setGiftFrom] = useState('');
    const [giftNote, setGiftNote] = useState('');
    const [platform, setPlatform] = useState<'Instagram' | 'X (Twitter)' | 'TikTok' | 'Facebook'>('Instagram');
    // Admin › App settings: whether Pay on delivery is offered, and any extra checkout questions.
    const cfg = useAppConfig();
    const [extra, setExtra] = useState<FormAnswers>({});
    // Send food home: delivered to someone else (a family member in Nigeria), paid by card here.
    // Hidden when the admin switches gifting off (site_settings 'gifting') or before it's set up.
    const gifting = useGifting();
    const { gift: giftParam } = useLocalSearchParams<{ gift?: string }>();
    const [asGift, setAsGift] = useState(() => giftParam === '1' || peekGiftIntent());
    useEffect(() => { setGiftIntent(false); }, []);   // Home's "Send food home" card: used once
    const [gift, setGift] = useState({
        name: '', phone: '', address: '', landmark: '', city: '', state: '', note: '',
        from: user?.name ?? '',
    });
    const [currency, setCurrency] = useState<GiftCurrency>('NGN');

    if (!isAuthenticated) return <Redirect href="/sign-in" />;
    if (items.length === 0 && !isSubmitting) return <Redirect href="/cart" />;

    const mixed = !givingOnly && !!quote?.has_both;
    const split = mixed && plan === 'split';
    const deliveryFee = mixed ? (split ? quote!.split : quote!.together) : standardFee;
    const subtotal = getTotalPrice();
    const total = subtotal + deliveryFee;
    const showGiftToggle = !!gifting && !givingOnly;
    const isGift = showGiftToggle && asGift;
    const giftCurrencies = GIFT_CURRENCIES.filter((c) => c.code === 'NGN' || !!gifting?.rates[c.code as Exclude<GiftCurrency, 'NGN'>]);
    const approxTotal = isGift ? approxIn(total, currency, gifting) : null;
    const setG = (key: keyof typeof gift, max?: number) => (value: string) =>
        setGift((prev) => ({ ...prev, [key]: max ? value.slice(0, max) : value }));
    const extraQuestions = givingOnly ? [] : cfg.checkoutQuestions;
    // Every order is paid in full through Paystack (the server works out the real amounts).
    const payNow = total;

    const set = (key: keyof typeof form) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));

    const submit = async () => {
        if (submitting.current) return;
        // A gift goes to the recipient's address and phone instead of the buyer's.
        const src = isGift ? gift : form;
        const address = src.address.trim();
        const city = src.city.trim();
        const phone = normalizeNigerianPhone(src.phone);

        if (isGift && !gift.name.trim()) return notify('Who is it for?', 'Please enter the name of the person receiving the food.');
        if (!givingOnly && (!address || !city || !src.state)) {
            return notify('Delivery address', isGift
                ? 'Please enter their street address, city/area and state.'
                : 'Please enter your street address, city/area and state.');
        }
        if (!phone) {
            return notify('Phone number', isGift
                ? 'Please enter their Nigerian phone number, e.g. 0803 123 4567. The rider calls this number.'
                : 'Please enter a valid Nigerian phone number, e.g. 0803 123 4567.');
        }
        const missingQ = firstMissing(extraQuestions, extra);
        if (missingQ) return notify('One more thing', `Please answer: ${missingQ.question}`);

        const landmark = src.landmark.trim();

        submitting.current = true;
        setIsSubmitting(true);
        try {
            // Giving orders: who it's from, the dedication, the note for the recipient and the optional
            // social handle all go in the order note, one per line (the admin sees it on the order).
            const tag = handle.trim().replace(/^@*/, '');
            const givingNote = [
                giftFrom.trim() ? `From: ${giftFrom.trim()}` : '',
                form.note.trim() ? `Dedication: ${form.note.trim()}` : '',
                giftNote.trim() ? `Note for the recipient: ${giftNote.trim()}` : '',
                tag ? `${platform}: @${tag}` : '',
            ].filter(Boolean).join('\n');
            const orderId = await placeOrder(givingOnly
                ? { items, address: '', city: '', state: '', phone, note: givingNote || undefined, paymentMethod: 'paystack' }
                : {
                    items,
                    address: landmark ? `${address} (Landmark: ${landmark})` : address,
                    city,
                    state: src.state,
                    phone,
                    note: form.note.trim() || undefined,
                    paymentMethod: 'paystack',
                    deliveryPlan: split ? 'split' : 'together',
                });

            // Answers to the admin's extra checkout questions, saved on the order (best effort).
            const extraAnswers = answersForSave(extraQuestions, extra);
            if (extraAnswers.length) await saveOrderAnswers(orderId, extraAnswers).catch((e) => console.log('order answers', e));

            // Mark it as a gift (who it's for, from, the note). The order is already placed: if this
            // fails, carry on to payment and let the customer know to tell us on WhatsApp.
            if (isGift) {
                try {
                    await setOrderGift(orderId, { recipient: gift.name, from: gift.from, note: gift.note, currency });
                } catch (e) {
                    console.log('set order gift failed', e);
                    notify('Gift note not saved', `Your order will still be delivered to ${gift.name.trim()}. If you'd like us to add your note, message us on WhatsApp after paying.`);
                }
            }

            if (!givingOnly && !isGift && saveAddress && user) {
                // Best effort: the order is already placed even if this fails.
                try {
                    // Saves to Delivery address only; the personal phone (Personal details) is left alone.
                    setUser(await updateProfile(user.id, {
                        address, city, state: form.state, landmark: landmark || null,
                        delivery_phone: phone === user.phone ? null : phone,
                    }));
                } catch (e) {
                    console.log('save address failed', e);
                }
            }

            // The cart stays as it is until the payment succeeds: if the customer comes back
            // from the payment page they can still change it (the pay screen clears it once paid,
            // and the server drops this unpaid order if they check out again).
            openPayment(orderId, 'push', 'checkout');
        } catch (e: any) {
            notify('Could not place order', e.message);
        } finally {
            submitting.current = false;
            setIsSubmitting(false);
        }
    };

    return (
        <SafeAreaView style={{ flex: 1, backgroundColor: p.bg }}>
            <KeyboardAvoidingView className="flex-1" behavior="padding">
                <ScrollView contentContainerClassName="px-5 pt-5 pb-16 gap-6" keyboardShouldPersistTaps="handled">
                    <CustomHeader title="Checkout" showSearch={false} />

                    {/* Send food home: deliver to me, or to someone else as a gift */}
                    {showGiftToggle && (
                        <View style={{ marginTop: -8, flexDirection: 'row', gap: 6, backgroundColor: p.dark ? p.field : '#F3EEEA', borderRadius: 18, padding: 4 }}>
                            {([[false, 'Deliver to me', 'home-outline'], [true, 'Send as a gift', 'gift-outline']] as const).map(([value, label, icon]) => {
                                const on = isGift === value;
                                return (
                                    <TouchableOpacity
                                        key={label}
                                        onPress={() => setAsGift(value)}
                                        accessibilityRole="radio"
                                        accessibilityState={{ checked: on }}
                                        style={{
                                            flex: 1, height: 44, borderRadius: 14, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center',
                                            backgroundColor: on ? (p.dark ? p.card : '#fff') : 'transparent', ...(on ? shadowFor(p) : null),
                                        }}
                                    >
                                        <Ionicons name={icon} size={17} color={on ? p.orange : p.muted} />
                                        <Text style={{ fontFamily: 'Quicksand-Bold', fontSize: 14, color: on ? p.text : p.muted }}>{label}</Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    )}

                    {givingOnly ? (
                        <View className="gap-5 -mt-4">
                            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: p.dangerSoft, borderRadius: 20, padding: 16 }}>
                                <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: '#C8102E', alignItems: 'center', justifyContent: 'center' }}>
                                    <Ionicons name="heart" size={20} color="#fff" />
                                </View>
                                <View style={{ flex: 1, gap: 6 }}>
                                    <Text className="paragraph-bold text-dark-100" style={s.ink}>Christmas giving</Text>
                                    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: p.dark ? p.greenSoft : '#E9F8EF', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
                                        <Ionicons name="checkmark-circle" size={13} color={p.dark ? p.green : '#15803D'} />
                                        <Text style={{ fontFamily: 'Quicksand-Bold', fontSize: 12, color: p.dark ? p.green : '#15803D' }}>No delivery fees</Text>
                                    </View>
                                    <Text className="body-regular text-gray-200" style={s.body}>
                                        Your pre-order feeds the less privileged: cooked food for the homeless and handicapped, uncooked food for orphans and widows. We give it out the next day. No address or delivery fee needed.
                                    </Text>
                                </View>
                            </View>
                            <CustomInput
                                label="Your phone (for your receipt)"
                                placeholder="0803 123 4567"
                                value={form.phone}
                                onChangeText={set('phone')}
                                keyboardType="phone-pad"
                            />
                            <CustomInput
                                label="From (optional)"
                                placeholder="e.g. Mr. Okafor, the Okafor family, or Anonymous"
                                value={giftFrom}
                                onChangeText={setGiftFrom}
                                autoCapitalize="words"
                            />
                            <CustomInput
                                label="Dedication (optional)"
                                placeholder="e.g. In memory of Mama"
                                value={form.note}
                                onChangeText={set('note')}
                                autoCapitalize="sentences"
                                multiline
                            />
                            {/* A longer note we print and attach to the food we give out. */}
                            <View style={{ gap: 8 }}>
                                <Text className="paragraph-bold text-dark-100" style={s.ink}>Note for the recipient (optional)</Text>
                                <Text className="body-regular text-gray-200" style={s.body}>We print this and attach it to the food we give out on your behalf.</Text>
                                <TextInput
                                    value={giftNote}
                                    onChangeText={setGiftNote}
                                    placeholder="e.g. Merry Christmas! You are loved and remembered this season. May the new year bring you joy, good health and every good thing."
                                    placeholderTextColor={p.dark ? p.faint : '#A0A0AB'}
                                    multiline
                                    maxLength={NOTE_MAX}
                                    textAlignVertical="top"
                                    autoCapitalize="sentences"
                                    style={{
                                        minHeight: 130, borderWidth: 1.5, borderColor: p.dark ? p.line : '#E4E4EA', borderRadius: 18, padding: 14,
                                        backgroundColor: p.dark ? p.field : '#FAFAFB', fontFamily: 'Quicksand-Medium', fontSize: 15, lineHeight: 21, color: p.text,
                                    }}
                                    accessibilityLabel="Note for the recipient"
                                />
                                <Text style={{ alignSelf: 'flex-end', fontFamily: 'Quicksand-SemiBold', fontSize: 12, color: giftNote.length >= NOTE_MAX ? (p.dark ? p.danger : '#C8102E') : (p.dark ? p.faint : '#A0A0AB') }}>
                                    {giftNote.length}/{NOTE_MAX}
                                </Text>
                            </View>
                            <View style={{ gap: 10 }}>
                                <Text className="paragraph-bold text-dark-100" style={s.ink}>Your social media (optional)</Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                    {([
                                        ['Instagram', 'logo-instagram'],
                                        ['X (Twitter)', 'logo-twitter'],
                                        ['TikTok', 'logo-tiktok'],
                                        ['Facebook', 'logo-facebook'],
                                    ] as const).map(([name, icon]) => {
                                        const on = platform === name;
                                        return (
                                            <TouchableOpacity
                                                key={name}
                                                onPress={() => setPlatform(name)}
                                                accessibilityRole="radio"
                                                accessibilityState={{ checked: on }}
                                                style={{
                                                    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 38, borderRadius: 999,
                                                    borderWidth: 1.5, borderColor: on ? p.orange : (p.dark ? p.line : '#E4E4EA'), backgroundColor: on ? (p.dark ? p.orangeSoft : '#FFF4EE') : p.card,
                                                }}
                                            >
                                                <Ionicons name={icon} size={15} color={on ? p.orange : (p.dark ? p.muted : '#5B5B66')} />
                                                <Text style={{ fontFamily: 'Quicksand-Bold', fontSize: 13, color: on ? p.orangeText : p.text }}>{name}</Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                                <CustomInput
                                    label={`Your ${platform} handle`}
                                    placeholder="e.g. @ada.okafor"
                                    value={handle}
                                    onChangeText={setHandle}
                                    autoCapitalize="none"
                                />
                                <Text className="body-regular text-gray-200" style={s.body}>So we can tag and thank you when we share photos from the giving.</Text>
                            </View>
                        </View>
                    ) : isGift ? (
                    <Animated.View entering={riseIn(1)} style={[s.card, { gap: 18 }]}>
                        <View style={{ gap: 4 }}>
                            <Text style={s.h2}>Who is it for?</Text>
                            <Text className="body-regular text-gray-200" style={s.body}>We deliver to them in Nigeria. They don&apos;t pay anything.</Text>
                        </View>
                        <CustomInput
                            label="Their name"
                            placeholder="e.g. Mama Ada"
                            value={gift.name}
                            onChangeText={setG('name', GIFT_NAME_MAX)}
                            autoCapitalize="words"
                        />
                        <CustomInput
                            label="Their phone (the rider calls this number)"
                            placeholder="0803 123 4567"
                            value={gift.phone}
                            onChangeText={setG('phone')}
                            keyboardType="phone-pad"
                        />
                        <CustomInput
                            label="Their street address"
                            placeholder="e.g. 12 Admiralty Way"
                            value={gift.address}
                            onChangeText={setG('address')}
                            autoCapitalize="words"
                        />
                        <CustomInput
                            label="Landmark (optional)"
                            placeholder="e.g. Opposite Mega Plaza"
                            value={gift.landmark}
                            onChangeText={setG('landmark')}
                            autoCapitalize="sentences"
                        />
                        <CustomInput
                            label="City / Area"
                            placeholder="e.g. Lekki"
                            value={gift.city}
                            onChangeText={setG('city')}
                            autoCapitalize="words"
                        />
                        <StatePicker value={gift.state} onChange={setG('state')} />
                        <CustomInput
                            label="From (optional)"
                            placeholder="Your name, e.g. Chidi in London"
                            value={gift.from}
                            onChangeText={setG('from', GIFT_NAME_MAX)}
                            autoCapitalize="words"
                        />
                        <View style={{ gap: 8 }}>
                            <Text className="paragraph-bold text-dark-100" style={s.ink}>A note for them (optional)</Text>
                            <TextInput
                                value={gift.note}
                                onChangeText={setG('note', GIFT_NOTE_MAX)}
                                placeholder="e.g. Happy birthday Mum! Enjoy, with love from all of us."
                                placeholderTextColor={p.dark ? p.faint : '#A0A0AB'}
                                multiline
                                maxLength={GIFT_NOTE_MAX}
                                textAlignVertical="top"
                                autoCapitalize="sentences"
                                style={{
                                    minHeight: 96, borderWidth: 1.5, borderColor: p.dark ? p.line : '#E4E4EA', borderRadius: 18, padding: 14,
                                    backgroundColor: p.dark ? p.field : '#FAFAFB', fontFamily: 'Quicksand-Medium', fontSize: 15, lineHeight: 21, color: p.text,
                                }}
                                accessibilityLabel="A note for them"
                            />
                            <Text style={{ alignSelf: 'flex-end', fontFamily: 'Quicksand-SemiBold', fontSize: 12, color: p.dark ? p.faint : '#A0A0AB' }}>
                                {gift.note.length}/{GIFT_NOTE_MAX}
                            </Text>
                        </View>
                        <CustomInput
                            label="Note for the rider (optional)"
                            placeholder="Gate code, best time to call, etc."
                            value={form.note}
                            onChangeText={set('note')}
                            autoCapitalize="sentences"
                            multiline
                        />
                        {giftCurrencies.length > 1 && (
                            <View style={{ gap: 10 }}>
                                <Text className="paragraph-bold text-dark-100" style={s.ink}>Show prices in</Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                    {giftCurrencies.map((c) => {
                                        const on = currency === c.code;
                                        return (
                                            <TouchableOpacity
                                                key={c.code}
                                                onPress={() => setCurrency(c.code)}
                                                accessibilityRole="radio"
                                                accessibilityState={{ checked: on }}
                                                style={{
                                                    paddingHorizontal: 14, height: 38, borderRadius: 999, justifyContent: 'center',
                                                    borderWidth: 1.5, borderColor: on ? p.orange : (p.dark ? p.line : '#E4E4EA'), backgroundColor: on ? (p.dark ? p.orangeSoft : '#FFF4EE') : p.card,
                                                }}
                                            >
                                                <Text style={{ fontFamily: 'Quicksand-Bold', fontSize: 13.5, color: on ? p.orangeText : p.text }}>
                                                    {c.symbol} {c.code === 'NGN' ? 'Naira' : c.code}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            </View>
                        )}
                        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 12, borderRadius: 14, backgroundColor: p.dark ? p.greenSoft : '#EAF7F0' }}>
                            <Ionicons name="card-outline" size={17} color={p.dark ? p.green : '#2F9B65'} />
                            <Text style={{ flex: 1, fontFamily: 'Quicksand-SemiBold', fontSize: 13, lineHeight: 18, color: p.dark ? p.green : '#1F7A4D' }}>{gifting?.note}</Text>
                        </View>
                    </Animated.View>
                    ) : (
                    <Animated.View entering={riseIn(1)} style={[s.card, { gap: 18, marginTop: showGiftToggle ? 0 : -8 }]}>
                        <Text style={s.h2}>Delivery address</Text>
                        <CustomInput
                            label="Street address"
                            placeholder="e.g. 12 Admiralty Way"
                            value={form.address}
                            onChangeText={set('address')}
                            autoCapitalize="words"
                        />
                        <CustomInput
                            label="Landmark (optional)"
                            placeholder="e.g. Opposite Mega Plaza"
                            value={form.landmark}
                            onChangeText={set('landmark')}
                            autoCapitalize="sentences"
                        />
                        <CustomInput
                            label="City / Area"
                            placeholder="e.g. Lekki"
                            value={form.city}
                            onChangeText={set('city')}
                            autoCapitalize="words"
                        />
                        <StatePicker value={form.state} onChange={set('state')} />
                        <CustomInput
                            label="Phone for the rider"
                            placeholder="0803 123 4567"
                            value={form.phone}
                            onChangeText={set('phone')}
                            keyboardType="phone-pad"
                        />
                        <CustomInput
                            label="Note for the rider (optional)"
                            placeholder="Gate code, best time to call, etc."
                            value={form.note}
                            onChangeText={set('note')}
                            autoCapitalize="sentences"
                            multiline
                        />

                        <TouchableOpacity className="flex-row items-center gap-3" onPress={() => setSaveAddress((v) => !v)}>
                            <View className={cn("size-5 rounded border-2 flex-center", saveAddress ? "bg-primary border-primary" : "border-gray-200")} style={!saveAddress && p.dark ? { borderColor: p.faint } : undefined}>
                                {saveAddress && <Ionicons name="checkmark" size={14} color="#fff" />}
                            </View>
                            <Text className="paragraph-medium text-dark-100" style={s.ink}>Save as my default address</Text>
                        </TouchableOpacity>
                    </Animated.View>
                    )}

                    {/* Mixed cart: groceries / Local Market come next day, so choose one delivery or two. */}
                    {mixed && quote && (
                        <View className="gap-3">
                            <Text style={s.h2}>Delivery</Text>
                            <Text className="body-regular text-gray-200" style={s.body}>Groceries and Local Market items are delivered the next day. How would you like your order?</Text>
                            <PaymentOption
                                icon="cube"
                                title="Deliver everything tomorrow"
                                body={`One delivery, ${formatNaira(quote.together)}. We bring all your items together tomorrow.`}
                                selected={!split}
                                onPress={() => setPlan('together')}
                            />
                            <PaymentOption
                                icon="git-branch"
                                title="Split into two deliveries"
                                body={`Today: your other items (${formatNaira(quote.today)}). Tomorrow: groceries and market items (${formatNaira(quote.tomorrow)}). ${formatNaira(quote.split)} in total.`}
                                selected={split}
                                onPress={() => setPlan('split')}
                            />
                        </View>
                    )}

                    {/* Extra questions the admin added (Admin › App settings › Checkout questions) */}
                    {extraQuestions.length > 0 && (
                        <View className="gap-3">
                            <Text style={s.h2}>A few more details</Text>
                            <FormQuestions questions={extraQuestions} answers={extra} onChange={setExtra} />
                        </View>
                    )}

                    <Animated.View entering={riseIn(2)} style={{ gap: 12 }}>
                        <Text style={s.h2}>Payment</Text>
                        <PaymentOption
                            icon="shield-checkmark"
                            title="Pay everything now"
                            body={`Pay ${feeReady ? formatNaira(total) : 'the full amount'} with Paystack: card, bank transfer or USSD.`}
                            selected
                            onPress={() => {}}
                        />
                        <Text className="body-regular text-gray-200" style={s.body}>{getAppConfig().texts.checkoutPayNote}</Text>
                    </Animated.View>

                    <Animated.View entering={riseIn(3)} style={[s.card, { gap: 0 }]}>
                        <Text style={[s.h2, { marginBottom: 12 }]}>Order summary</Text>
                        {items.map((item) => (
                            <PaymentInfoStripe
                                key={[item.id, ...(item.customizations ?? []).map((c) => `${c.id}x${c.qty ?? 1}${c.text ?? ''}`)].join('|')}
                                label={`${item.quantity}× ${item.name}`}
                                value={formatNaira((item.price + (item.customizations ?? []).reduce((s, c) => s + c.price, 0)) * item.quantity)}
                            />
                        ))}
                        <View className="border-t border-gray-300 my-2" style={s.divider} />
                        <PaymentInfoStripe label={`Subtotal (${getTotalItems()} item${getTotalItems() === 1 ? '' : 's'})`} value={formatNaira(subtotal)} />
                        {split ? (
                            <>
                                <PaymentInfoStripe label="Delivery today" value={formatNaira(quote!.today)} />
                                <PaymentInfoStripe label="Delivery tomorrow (groceries & market)" value={formatNaira(quote!.tomorrow)} />
                            </>
                        ) : (
                            <PaymentInfoStripe label={mixed ? 'Delivery (everything tomorrow)' : 'Delivery fee'} value={givingOnly ? 'Free' : feeReady || mixed ? formatNaira(deliveryFee) : '…'} />
                        )}
                        {!mixed && feeReady && deliveryFee > standardDeliveryFee() && (
                            <Text className="body-regular text-gray-200" style={s.body}>{formatNaira(deliveryFee)} delivery: one fee per order, the highest among your items.</Text>
                        )}
                        <View className="border-t border-gray-300 my-2" style={s.divider} />
                        <PaymentInfoStripe
                            label="Total"
                            value={feeReady ? formatNaira(total) : '…'}
                            labelStyle="base-bold !text-dark-100"
                            valueStyle="base-bold !text-dark-100"
                        />
                        {approxTotal && feeReady && (
                            <Text style={{ alignSelf: 'flex-end', fontFamily: 'Quicksand-Bold', fontSize: 14, color: p.orangeText }}>
                                {approxTotal} <Text style={{ fontFamily: 'Quicksand-Medium', fontSize: 12, color: p.muted }}>(approximate; you pay in naira)</Text>
                            </Text>
                        )}
                    </Animated.View>

                    <CustomButton
                        title={feeReady ? (approxTotal ? `Pay ${formatNaira(payNow)} (${approxTotal}) now` : `Pay ${formatNaira(payNow)} now with Paystack`) : 'Pay now with Paystack'}
                        isLoading={isSubmitting}
                        onPress={submit}
                    />
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}
