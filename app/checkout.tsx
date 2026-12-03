import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect } from "expo-router";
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
import { C, F, T, cardShadow } from "@/lib/theme";
import { useCartStore } from "@/store/cart.store";
import useAuthStore from "@/store/auth.store";
import { CheckoutPaymentMethod, DeliveryPlan } from "@/type";

import { notify } from "@/lib/notice";

/** White rounded card that groups a checkout section on the cream background. */
const CARD = { backgroundColor: "#fff", borderRadius: 24, padding: 18, gap: 14, ...cardShadow } as const;

const loadQuote = ({ ids }: { ids: string }) => getDeliveryQuote(ids.split(','));

/** Longest note for the recipient of a Christmas gift (printed and attached to the food). */
const NOTE_MAX = 500;

/** One choice in the Payment section (radio card). */
const PaymentOption = ({ icon, title, body, selected, onPress }: {
    icon: keyof typeof Ionicons.glyphMap; title: string; body: string; selected: boolean; onPress: () => void;
}) => (
    <TouchableOpacity
        onPress={onPress}
        activeOpacity={0.8}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        style={{
            borderRadius: 20, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1.5,
            backgroundColor: selected ? C.orangeSoft : '#fff', borderColor: selected ? C.orange : '#F1E7DF',
        }}
    >
        <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: selected ? C.orange : '#F6EFEA', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={22} color={selected ? '#fff' : '#878787'} />
        </View>
        <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: F.hBold, fontSize: 16, color: C.ink }}>{title}</Text>
            <Text className="body-regular text-gray-200">{body}</Text>
        </View>
        <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? C.orange : '#C4C4CC', alignItems: 'center', justifyContent: 'center' }}>
            {selected && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: C.orange }} />}
        </View>
    </TouchableOpacity>
);

export default function Checkout() {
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
    const [paymentMethod, setPaymentMethod] = useState<CheckoutPaymentMethod>('paystack');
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

    if (!isAuthenticated) return <Redirect href="/sign-in" />;
    if (items.length === 0 && !isSubmitting) return <Redirect href="/cart" />;

    const mixed = !givingOnly && !!quote?.has_both;
    const split = mixed && plan === 'split';
    const deliveryFee = mixed ? (split ? quote!.split : quote!.together) : standardFee;
    const subtotal = getTotalPrice();
    const total = subtotal + deliveryFee;
    const podOffered = !givingOnly && cfg.delivery.payOnDelivery;
    const payOnDelivery = podOffered && paymentMethod === 'pay_on_delivery';
    const extraQuestions = givingOnly ? [] : cfg.checkoutQuestions;
    // What Paystack charges now (the server works out the real amounts).
    const payNow = payOnDelivery ? deliveryFee : total;

    const set = (key: keyof typeof form) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));

    const submit = async () => {
        const address = form.address.trim();
        const city = form.city.trim();
        const phone = normalizeNigerianPhone(form.phone);

        if (!givingOnly && (!address || !city || !form.state)) return notify('Delivery address', 'Please enter your street address, city/area and state.');
        if (!phone) return notify('Phone number', 'Please enter a valid Nigerian phone number, e.g. 0803 123 4567.');
        const missingQ = firstMissing(extraQuestions, extra);
        if (missingQ) return notify('One more thing', `Please answer: ${missingQ.question}`);

        const landmark = form.landmark.trim();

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
                    state: form.state,
                    phone,
                    note: form.note.trim() || undefined,
                    paymentMethod: payOnDelivery ? 'pay_on_delivery' : 'paystack',
                    deliveryPlan: split ? 'split' : 'together',
                });

            // Answers to the admin's extra checkout questions, saved on the order (best effort).
            const extraAnswers = answersForSave(extraQuestions, extra);
            if (extraAnswers.length) await saveOrderAnswers(orderId, extraAnswers).catch((e) => console.log('order answers', e));

            if (!givingOnly && saveAddress && user) {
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
            setIsSubmitting(false);
        }
    };

    return (
        <SafeAreaView style={{ flex: 1, backgroundColor: C.cream }}>
            <KeyboardAvoidingView className="flex-1" behavior="padding">
                <ScrollView contentContainerClassName="px-5 pt-5 pb-16 gap-6" keyboardShouldPersistTaps="handled">
                    <CustomHeader title="Checkout" showSearch={false} />

                    {givingOnly ? (
                        <View className="gap-5 -mt-4">
                            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: '#FDECEC', borderRadius: 20, padding: 16 }}>
                                <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: '#C8102E', alignItems: 'center', justifyContent: 'center' }}>
                                    <Ionicons name="heart" size={20} color="#fff" />
                                </View>
                                <View style={{ flex: 1, gap: 6 }}>
                                    <Text className="paragraph-bold text-dark-100">Christmas giving</Text>
                                    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#E9F8EF', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
                                        <Ionicons name="checkmark-circle" size={13} color="#15803D" />
                                        <Text style={{ fontFamily: 'Quicksand-Bold', fontSize: 12, color: '#15803D' }}>No delivery fees</Text>
                                    </View>
                                    <Text className="body-regular text-gray-200">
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
                                <Text className="paragraph-bold text-dark-100">Note for the recipient (optional)</Text>
                                <Text className="body-regular text-gray-200">We print this and attach it to the food we give out on your behalf.</Text>
                                <TextInput
                                    value={giftNote}
                                    onChangeText={setGiftNote}
                                    placeholder="e.g. Merry Christmas! You are loved and remembered this season. May the new year bring you joy, good health and every good thing."
                                    placeholderTextColor="#A0A0AB"
                                    multiline
                                    maxLength={NOTE_MAX}
                                    textAlignVertical="top"
                                    autoCapitalize="sentences"
                                    style={{
                                        minHeight: 130, borderWidth: 1.5, borderColor: '#E4E4EA', borderRadius: 18, padding: 14,
                                        backgroundColor: '#FAFAFB', fontFamily: 'Quicksand-Medium', fontSize: 15, lineHeight: 21, color: '#181C2E',
                                    }}
                                    accessibilityLabel="Note for the recipient"
                                />
                                <Text style={{ alignSelf: 'flex-end', fontFamily: 'Quicksand-SemiBold', fontSize: 12, color: giftNote.length >= NOTE_MAX ? '#C8102E' : '#A0A0AB' }}>
                                    {giftNote.length}/{NOTE_MAX}
                                </Text>
                            </View>
                            <View style={{ gap: 10 }}>
                                <Text className="paragraph-bold text-dark-100">Your social media (optional)</Text>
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
                                                    borderWidth: 1.5, borderColor: on ? '#FD652A' : '#E4E4EA', backgroundColor: on ? '#FFF4EE' : '#fff',
                                                }}
                                            >
                                                <Ionicons name={icon} size={15} color={on ? '#FD652A' : '#5B5B66'} />
                                                <Text style={{ fontFamily: 'Quicksand-Bold', fontSize: 13, color: on ? '#C2410C' : '#181C2E' }}>{name}</Text>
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
                                <Text className="body-regular text-gray-200">So we can tag and thank you when we share photos from the giving.</Text>
                            </View>
                        </View>
                    ) : (
                    <Animated.View entering={riseIn(1)} style={[CARD, { gap: 18, marginTop: -8 }]}>
                        <Text style={T.h2}>Delivery address</Text>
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
                            <View className={cn("size-5 rounded border-2 flex-center", saveAddress ? "bg-primary border-primary" : "border-gray-200")}>
                                {saveAddress && <Ionicons name="checkmark" size={14} color="#fff" />}
                            </View>
                            <Text className="paragraph-medium text-dark-100">Save as my default address</Text>
                        </TouchableOpacity>
                    </Animated.View>
                    )}

                    {/* Mixed cart: groceries / Local Market come next day, so choose one delivery or two. */}
                    {mixed && quote && (
                        <View className="gap-3">
                            <Text style={T.h2}>Delivery</Text>
                            <Text className="body-regular text-gray-200">Groceries and Local Market items are delivered the next day. How would you like your order?</Text>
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

                    {/* Pay everything now, or pay the delivery fee now and the items to the rider.
                        Online payments go through Paystack: card, bank transfer or USSD. */}
                    {/* Extra questions the admin added (Admin › App settings › Checkout questions) */}
                    {extraQuestions.length > 0 && (
                        <View className="gap-3">
                            <Text style={T.h2}>A few more details</Text>
                            <FormQuestions questions={extraQuestions} answers={extra} onChange={setExtra} />
                        </View>
                    )}

                    <Animated.View entering={riseIn(2)} style={{ gap: 12 }}>
                        <Text style={T.h2}>Payment</Text>
                        <PaymentOption
                            icon="shield-checkmark"
                            title="Pay everything now"
                            body={`Pay ${feeReady ? formatNaira(total) : 'the full amount'} with Paystack: card, bank transfer or USSD.`}
                            selected={!payOnDelivery}
                            onPress={() => setPaymentMethod('paystack')}
                        />
                        {podOffered && <PaymentOption
                            icon="bicycle"
                            title="Pay on delivery"
                            body={feeReady
                                ? `Pay ${formatNaira(deliveryFee)} delivery now with Paystack, then ${formatNaira(subtotal)} to the rider (cash or transfer).`
                                : `Pay the delivery fee now with Paystack, then ${formatNaira(subtotal)} to the rider (cash or transfer).`}
                            selected={payOnDelivery}
                            onPress={() => setPaymentMethod('pay_on_delivery')}
                        />}
                        <Text className="body-regular text-gray-200">{getAppConfig().texts.checkoutPayNote}</Text>
                    </Animated.View>

                    <Animated.View entering={riseIn(3)} style={[CARD, { gap: 0 }]}>
                        <Text style={[T.h2, { marginBottom: 12 }]}>Order summary</Text>
                        {items.map((item) => (
                            <PaymentInfoStripe
                                key={[item.id, ...(item.customizations ?? []).map((c) => `${c.id}x${c.qty ?? 1}${c.text ?? ''}`)].join('|')}
                                label={`${item.quantity}× ${item.name}`}
                                value={formatNaira((item.price + (item.customizations ?? []).reduce((s, c) => s + c.price, 0)) * item.quantity)}
                            />
                        ))}
                        <View className="border-t border-gray-300 my-2" />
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
                            <Text className="body-regular text-gray-200">{formatNaira(deliveryFee)} delivery: one fee per order, the highest among your items.</Text>
                        )}
                        <View className="border-t border-gray-300 my-2" />
                        <PaymentInfoStripe
                            label="Total"
                            value={feeReady ? formatNaira(total) : '…'}
                            labelStyle="base-bold !text-dark-100"
                            valueStyle="base-bold !text-dark-100"
                        />
                        {payOnDelivery && (
                            <>
                                <PaymentInfoStripe label="Pay now (delivery)" value={feeReady ? formatNaira(deliveryFee) : '…'} />
                                <PaymentInfoStripe label="Pay the rider on delivery" value={formatNaira(subtotal)} />
                            </>
                        )}
                    </Animated.View>

                    <CustomButton
                        title={feeReady ? `Pay ${formatNaira(payNow)} now with Paystack` : 'Pay now with Paystack'}
                        isLoading={isSubmitting}
                        onPress={submit}
                    />
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}
