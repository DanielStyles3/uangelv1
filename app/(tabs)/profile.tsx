import {useCallback, useState} from 'react'
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {router, useFocusEffect} from "expo-router";
import Constants from "expo-constants";
import {Ionicons} from "@expo/vector-icons";

import Avatar from "@/components/Avatar";
import useAuthStore from "@/store/auth.store";
import {useCartStore} from "@/store/cart.store";
import useFetch from "@/lib/useFetch";
import {deleteAccount, getAffiliateSummary, getProfileStats} from "@/lib/api";
import {formatNigerianPhone} from "@/lib/format";
import ProfileInviteCard from "@/components/ProfileInviteCard";
import {useImpactSettings} from "@/lib/growth";
import {Palette, ThemeMode, useTheme, useThemedStyles, useThemeMode} from "@/lib/theme";

import { notify } from "@/lib/notice";
// The invite card is a nice-to-have: if it can't load, show the "Get my code" version quietly.
const loadAffiliate = () => getAffiliateSummary().catch(() => null);

type IconName = keyof typeof Ionicons.glyphMap;

interface RowProps {
    icon: IconName;
    label: string;
    detail?: string;
    badge?: number;
    onPress: () => void;
    last?: boolean;
    tint?: string;
}

/** One settings-style row: tinted icon, label, optional detail line, count badge and chevron. */
const Row = ({ icon, label, detail, badge, onPress, last, tint = '#FD652A' }: RowProps) => {
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    return (
        <TouchableOpacity style={[styles.row, !last && styles.rowDivider]} onPress={onPress} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={label}>
            <View style={[styles.rowIcon, { backgroundColor: `${tint}1A` }]}>
                <Ionicons name={icon} size={20} color={tint} />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel}>{label}</Text>
                {detail ? <Text style={styles.rowDetail} numberOfLines={1}>{detail}</Text> : null}
            </View>
            {badge ? (
                <View style={styles.badge}><Text style={styles.badgeText}>{badge}</Text></View>
            ) : null}
            <Ionicons name="chevron-forward" size={18} color={p.dark ? p.faint : "#C4C4CC"} />
        </TouchableOpacity>
    );
};

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.section}>
            <Text style={styles.sectionTitle}>{title}</Text>
            <View style={styles.card}>{children}</View>
        </View>
    );
};

/** Light / Dark / Auto for the whole app. */
const Appearance = () => {
    const { mode, setMode } = useThemeMode();
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const options: [ThemeMode, string, IconName][] = [['auto', 'Auto', 'phone-portrait-outline'], ['light', 'Light', 'sunny-outline'], ['dark', 'Dark', 'moon-outline']];
    return (
        <View style={{ paddingVertical: 12, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <View style={[styles.rowIcon, { backgroundColor: '#FD652A1A' }]}><Ionicons name="contrast-outline" size={20} color="#FD652A" /></View>
                <View style={{ flex: 1 }}>
                    <Text style={styles.rowLabel}>Appearance</Text>
                    <Text style={styles.rowDetail}>{mode === 'auto' ? 'Follows your phone’s setting' : mode === 'dark' ? 'Always dark' : 'Always light'}</Text>
                </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 6, backgroundColor: p.dark ? p.field : '#F3EEEA', borderRadius: 16, padding: 4 }}>
                {options.map(([m, label, icon]) => {
                    const on = mode === m;
                    return (
                        <TouchableOpacity key={m} onPress={() => setMode(m)} accessibilityRole="radio" accessibilityState={{ checked: on }}
                            style={{ flex: 1, height: 40, borderRadius: 12, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? (p.dark ? p.skeletonHi : '#fff') : 'transparent', elevation: on && !p.dark ? 2 : 0, shadowColor: p.dark ? p.shadow : '#181C2E', shadowOpacity: on ? (p.dark ? 0.3 : 0.08) : 0, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } }}>
                            <Ionicons name={icon} size={16} color={on ? (p.dark ? p.orangeText : '#FD652A') : (p.dark ? p.muted : '#878787')} />
                            <Text style={{ fontFamily: 'Quicksand-Bold', fontSize: 13.5, color: on ? p.text : (p.dark ? p.muted : '#878787') }}>{label}</Text>
                        </TouchableOpacity>
                    );
                })}
            </View>
        </View>
    );
};

const Profile = () => {
    const insets = useSafeAreaInsets();
    const p = useTheme();
    const styles = useThemedStyles(makeStyles);
    const red = p.dark ? p.danger : '#F14141';
    const { user, logout, setUser, setIsAuthenticated } = useAuthStore();
    // Signing out / deleting: empty the cart AND the saved carts, so the next person on this phone sees none of it.
    const clearCart = () => useCartStore.setState({ items: [], savedCarts: [] });
    const { data: stats, refetch } = useFetch({ fn: getProfileStats, key: 'me:stats' });
    const [busy, setBusy] = useState<'logout' | 'delete' | null>(null);
    // "My impact" row only when the admin has the impact page switched on.
    const impact = useImpactSettings();

    const { data: affiliate, refetch: refetchAffiliate } = useFetch({ fn: loadAffiliate, key: 'me:affiliate' });

    // Keep the counts (and invite earnings) fresh when coming back from an order / request.
    useFocusEffect(useCallback(() => { refetch(); refetchAffiliate(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps

    const handleLogout = () => {
        notify('Log out', 'Are you sure you want to log out?', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Log out',
                style: 'destructive',
                onPress: async () => {
                    setBusy('logout');
                    try { await logout(); } catch (e) { console.log('logout error', e); }
                    finally {
                        clearCart();
                        setBusy(null);
                        router.replace('/sign-in');
                    }
                },
            },
        ]);
    };

    const handleDelete = () => {
        notify(
            'Delete account?',
            'This permanently deletes your account, profile and saved address. This cannot be undone.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Continue',
                    style: 'destructive',
                    onPress: () => notify('Are you absolutely sure?', `Delete the account for ${user?.email}?`, [
                        { text: 'Keep my account', style: 'cancel' },
                        {
                            text: 'Delete forever',
                            style: 'destructive',
                            onPress: async () => {
                                setBusy('delete');
                                try {
                                    await deleteAccount();
                                    clearCart();
                                    setUser(null);
                                    setIsAuthenticated(false);
                                    router.replace('/sign-in');
                                    notify('Account deleted', 'Your account has been deleted.');
                                } catch (e: any) {
                                    notify('Could not delete account', e.message);
                                } finally {
                                    setBusy(null);
                                }
                            },
                        },
                    ]),
                },
            ]
        );
    };

    if (!user) {
        return <View style={styles.loading} />;
    }

    const memberSince = new Date(user.created_at).toLocaleDateString('en-NG', { month: 'long', year: 'numeric' });
    const address = [user.address, user.city, user.state].filter(Boolean).join(', ');
    const phone = formatNigerianPhone(user.phone);

    return (
        <View style={styles.screen}>
            <ScrollView contentContainerStyle={{ paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
                {/* Header: who you are (shown once) */}
                <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
                    <View style={[styles.glow, { width: 260, height: 260, top: -120, right: -90 }]} />
                    <View style={[styles.glow, { width: 160, height: 160, bottom: -60, left: -50 }]} />

                    <View style={styles.headerRow}>
                        <View style={styles.avatarRing}>
                            <Avatar name={user.name} size={76} ring={3} />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.name} numberOfLines={1}>{user.name}</Text>
                            <Text style={styles.email} numberOfLines={1}>{user.email}</Text>
                            <View style={styles.memberPill}>
                                <Ionicons name="sparkles" size={12} color="#fff" />
                                <Text style={styles.memberText}>Member since {memberSince}</Text>
                            </View>
                        </View>
                        <TouchableOpacity style={styles.editBtn} onPress={() => router.push('/edit-profile')} accessibilityLabel="Edit personal details">
                            <Ionicons name="create-outline" size={20} color="#fff" />
                        </TouchableOpacity>
                    </View>
                </View>

                {/* Invite others, earn up to 5% */}
                <View style={{ marginTop: 20, marginHorizontal: 20 }}>
                    <ProfileInviteCard summary={affiliate ?? null} />
                </View>

                <Section title="My activity">
                    <Row icon="receipt-outline" label="My orders" detail="Track, pay and view past orders" badge={stats?.orders} onPress={() => router.push('/orders')} />
                    <Row icon="calendar-outline" label="Catering & event requests" detail="Your quote requests" badge={stats?.requests} onPress={() => router.push('/requests')} />
                    <Row icon="repeat-outline" label="Restock baskets" detail="Items you buy again and again" onPress={() => router.push('/restock')} last={!impact} />
                    {impact && <Row icon="heart-circle-outline" label="My impact" detail="People your orders have helped feed" onPress={() => router.push('/impact')} last />}
                </Section>

                <Section title="Account">
                    <Row icon="person-outline" label="Personal details" detail={phone ? `${user.name} · ${phone}` : 'Add your phone number'} onPress={() => router.push('/edit-profile')} />
                    <Row icon="location-outline" label="Delivery address" detail={address || 'Add your delivery address'} onPress={() => router.push('/delivery-address')} />
                    {/* Referral codes are only added at sign-up (or through an invite link), never later. */}
                    <Row icon="lock-closed-outline" label="Change password" onPress={() => router.push('/change-password')} last />
                </Section>

                <Section title="Look">
                    <Appearance />
                </Section>

                <Section title="About & support">
                    <Row icon="heart-outline" label="About U Angel Foods" detail="Our mission: U Are An Angel" onPress={() => router.push('/about')} />
                    <Row icon="help-circle-outline" label="Help & FAQs" onPress={() => router.push('/help')} />
                    <Row icon="shield-checkmark-outline" label="Privacy policy" detail="How we use your information" onPress={() => Linking.openURL('https://uangelfoods.com/privacy').catch(() => notify("Couldn’t open the link", 'Visit uangelfoods.com/privacy in your browser.'))} last />
                </Section>

                <View style={styles.section}>
                    <View style={styles.card}>
                        <TouchableOpacity style={styles.row} onPress={handleLogout} disabled={busy !== null} activeOpacity={0.7}>
                            <View style={[styles.rowIcon, { backgroundColor: '#F141411A' }]}>
                                {busy === 'logout' ? <ActivityIndicator color={red} /> : <Ionicons name="log-out-outline" size={20} color={red} />}
                            </View>
                            <Text style={[styles.rowLabel, { color: red, flex: 1 }]}>Log out</Text>
                        </TouchableOpacity>
                    </View>

                    <TouchableOpacity style={styles.deleteBtn} onPress={handleDelete} disabled={busy !== null} accessibilityRole="button">
                        {busy === 'delete'
                            ? <ActivityIndicator color={p.dark ? p.muted : "#878787"} />
                            : <Text style={styles.deleteText}>Delete account</Text>}
                    </TouchableOpacity>
                </View>

                <Text style={styles.version}>U Angel Foods · v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
            </ScrollView>
        </View>
    )
}

// Light values are kept exactly as they were; dark swaps in palette tokens.
const makeStyles = (p: Palette) => StyleSheet.create({
    screen: { flex: 1, backgroundColor: p.dark ? p.bg : '#F7F7F9' },
    loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.dark ? p.bg : '#fff' },

    header: {
        backgroundColor: '#FD652A',
        paddingHorizontal: 20,
        paddingBottom: 28,
        borderBottomLeftRadius: 32,
        borderBottomRightRadius: 32,
        overflow: 'hidden',
    },
    glow: { position: 'absolute', borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.10)' },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    avatarRing: {
        padding: 4, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.25)',
        shadowColor: '#7a2a0b', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 6,
    },
    name: { fontFamily: 'Quicksand-Bold', fontSize: 21, color: '#fff' },
    email: { fontFamily: 'Quicksand-Medium', fontSize: 13, color: 'rgba(255,255,255,0.85)', marginTop: 2 },
    memberPill: {
        flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginTop: 8,
        paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.2)',
    },
    memberText: { fontFamily: 'Quicksand-Bold', fontSize: 11, color: '#fff' },
    editBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },

    section: { marginHorizontal: 20, marginTop: 22 },
    sectionTitle: { fontFamily: 'Quicksand-Bold', fontSize: 12, color: p.dark ? p.muted : '#878787', letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 8, marginLeft: 4 },
    card: {
        backgroundColor: p.dark ? p.card : '#fff', borderRadius: 22, paddingHorizontal: 14,
        shadowColor: p.dark ? p.shadow : '#181C2E', shadowOpacity: p.dark ? 0.3 : 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: p.dark ? 0 : 1,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
    rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.dark ? p.line : '#ECECF0' },
    rowIcon: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
    rowLabel: { fontFamily: 'Quicksand-Bold', fontSize: 15, color: p.dark ? p.text : '#181C2E' },
    rowDetail: { fontFamily: 'Quicksand-Medium', fontSize: 12.5, color: p.dark ? p.muted : '#878787', marginTop: 2 },
    badge: { minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, backgroundColor: '#FD652A', alignItems: 'center', justifyContent: 'center', marginRight: 4 },
    badgeText: { fontFamily: 'Quicksand-Bold', fontSize: 12, color: '#fff' },

    deleteBtn: { alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 20, marginTop: 6 },
    deleteText: { fontFamily: 'Quicksand-SemiBold', fontSize: 13, color: p.dark ? p.faint : '#9A9AA3', textDecorationLine: 'underline' },
    version: { fontFamily: 'Quicksand-Medium', fontSize: 12, color: p.dark ? p.faint : '#B0B0B8', textAlign: 'center', marginTop: 4 },
});

export default Profile
