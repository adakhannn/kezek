import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { phonePerson, phoneScreen, type PhonePerson, type PhoneState } from '@shared-client/reception';
import { phoneInTheWay, phoneRefusalText, type PhonePress, type PhoneRefusal } from '@shared-client/receptionPhone';
import { useQueryClient } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import PhoneField from '../../components/ui/PhoneField';
import Screen from '../../components/ui/Screen';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { useNavigationSession } from '../../navigation/NavigationSessionContext';
import type { RootStackParamList } from '../../navigation/types';
import { formatTime } from '../../utils/format';
import { formatStaffName } from '../../utils/i18n';
import { useClientPhone } from '../booking/useClientPhone';
import { MY_QUEUE_ROOT } from '../queue/clientQueueApi';
import { receptionWords } from './deskPhoneApi';
import { useDeskPhone } from './useDeskPhone';

type Navigation = NativeStackNavigationProp<RootStackParamList>;
type Ready = Extract<PhoneState, { status: 'ready' }>;
type Opens = (press: PhonePress) => Promise<PhoneRefusal | null>;

/**
 * What the QR of the salon's tablet opens (docs/RECEPTION_DESK.md), the website's /q/<code>: the phone says who has come, everything else is done on the tablet. A
 * new person signs in here and the tablet does not wait for them; whoever is signed in presses «Продолжить на планшете». To the team it offers the work screen.
 */
export default function DeskPhoneScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'DeskPhone'>>();
    const { session } = useNavigationSession();
    const userId = session?.user.id ?? null;
    // Another code, or another person on the same phone, starts the screen afresh.
    return <DeskPhone key={`${params.code}:${userId ?? ''}`} code={params.code} userId={userId} />;
}

function DeskPhone({ code, userId }: { code: string; userId: string | null }) {
    const navigation = useNavigation<Navigation>();
    const queryClient = useQueryClient();
    const { t, locale } = useLanguage();
    const { state, offline, pressed, missed, press, close, touched } = useDeskPhone(code);
    const [wantsQueue, setWantsQueue] = useState(false);
    const screen = phoneScreen(state, wantsQueue);
    const person = phonePerson(state);
    const place = person?.queued ?? null;

    // The place was taken on the tablet a moment ago: from here on it is followed in «Моя очередь».
    const taken = pressed && place?.here ? place.entry_id : null;
    useEffect(() => {
        if (!taken) return;
        void queryClient.invalidateQueries({ queryKey: [MY_QUEUE_ROOT] });
        navigation.replace('MyQueue', { entryId: taken });
    }, [navigation, queryClient, taken]);

    const signIn = (variant: 'primary' | 'outline') => (
        <Button title={t('discovery.signIn.button')} onPress={() => navigation.navigate('Auth', { screen: 'SignIn' })} variant={variant} size="lg" fullWidth testID="desk-phone-sign-in" />
    );

    const body = (): ReactNode => {
        if (!state) return <SkeletonCard lines={3} testID="desk-phone-loading" />;
        if (state.status !== 'ready') {
            return state.status === 'old'
                ? <Said title={t('queue.desk.old')} texts={[t('queue.desk.oldText'), userId ? t('queue.desk.oldSignedIn') : null]} />
                : <Said title={t('queue.desk.off')} texts={[t('queue.desk.offText')]} />;
        }
        const where = `${state.business_name} · ${formatStaffName(state.branch_name, locale)}`;
        if (!person) {
            return screen === 'signIn' ? (
                <>
                    <Said where={where} title={t('queue.client.join')} texts={[t('queue.desk.signInText'), t('queue.desk.noWait')]} />
                    {signIn('primary')}
                </>
            ) : (
                <>
                    <Closed state={state} where={where} />
                    <View style={styles.actions}>
                        <Text style={styles.text}>{t('queue.desk.team')}</Text>
                        {signIn('outline')}
                    </View>
                </>
            );
        }
        switch (screen) {
            case 'opening':
                return <Said where={where} title={t('queue.desk.opening')} texts={[t('queue.desk.openingText')]} />;
            case 'open':
                return (
                    <>
                        <Said where={where} title={t('queue.desk.open')} texts={[t('queue.desk.openText')]} />
                        <Pressed title={t('queue.desk.again')} run={() => press({ as: 'client' })} testID="desk-phone-again" />
                    </>
                );
            case 'workOpening':
            case 'workOpen': {
                const shown = screen === 'workOpen';
                return (
                    <>
                        <Said where={where} title={t(shown ? 'queue.desk.workOpen' : 'queue.desk.workOpening')} texts={[t(shown ? 'queue.desk.workOpenText' : 'queue.desk.openingText')]} />
                        <Pressed title={t('queue.desk.workClose')} run={close} testID="desk-phone-close" />
                    </>
                );
            }
            case 'work':
                return <Work state={state} person={person} where={where} press={press} missed={missed} onQueue={state.queue ? () => setWantsQueue(true) : null} />;
            case 'queued':
                return place ? <Queued place={place} where={where} /> : null;
            case 'booked':
                return person.booking ? (
                    <>
                        <Said
                            where={where}
                            title={t(person.booking.staff_name ? 'queue.desk.booked' : 'queue.desk.bookedAnyone', {
                                time: formatTime(person.booking.start_at, state.time_zone), staff: formatStaffName(person.booking.staff_name ?? '', locale),
                            })}
                            texts={[t('queue.desk.bookedText')]}
                        />
                        {state.queue && state.masters > 0
                            ? <Button title={t('queue.desk.joinAnyway')} onPress={() => setWantsQueue(true)} variant="outline" fullWidth testID="desk-phone-anyway" /> : null}
                    </>
                ) : null;
            case 'closed':
                return <Closed state={state} where={where} />;
            default:
                return <Continue state={state} person={person} userId={userId} where={where} press={press} missed={missed} />;
        }
    };

    return (
        <View style={styles.fill} onTouchStart={touched}>
            <Screen keyboard testID={`desk-phone-screen-${screen}`}>
                {offline ? <View testID="desk-phone-offline"><FeedbackBanner variant="warning" compact message={t('queue.desk.offline')} /></View> : null}
                {body()}
                {person?.team && wantsQueue && !person.opened
                    ? <Button title={t('queue.desk.work')} onPress={() => setWantsQueue(false)} variant="ghost" fullWidth testID="desk-phone-work-back" /> : null}
            </Screen>
        </View>
    );
}

/** What is going on: the salon, one line in big letters, and what to do. */
function Said({ where, title, texts }: { where?: string; title: string; texts: (string | null)[] }) {
    return (
        <Card variant="plain" padding="md" style={styles.card}>
            {where ? <Text style={styles.where}>{where}</Text> : null}
            <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite" testID="desk-phone-title">{title}</Text>
            {texts.map((text) => (text ? <Text key={text} style={styles.text}>{text}</Text> : null))}
        </Card>
    );
}

function Notice({ text }: { text: string | null }) {
    return text ? <View accessibilityLiveRegion="polite" testID="desk-phone-notice"><FeedbackBanner variant="warning" message={text} /></View> : null;
}

function InTheWay({ state, missed }: { state: Ready; missed: boolean }) {
    const { t } = useLanguage();
    const key = phoneInTheWay(state, missed);
    return key ? <View accessibilityLiveRegion="polite" testID="desk-phone-wait"><FeedbackBanner variant="info" message={t(key)} /></View> : null;
}

/** «Продолжить на планшете», with the name and the number the salon needs and the profile does not have. */
function Continue({ state, person, userId, where, press, missed }: { state: Ready; person: PhonePerson; userId: string | null; where: string; press: Opens; missed: boolean }) {
    const { t } = useLanguage();
    // The number may be missing only after the press: the field then opens with the refusal.
    const { field, input: numberInput, read, ask } = useClientPhone(person.phone ? null : userId, !person.phone);
    const nameInput = useRef<TextInput>(null);
    const [name, setName] = useState('');
    const [nameError, setNameError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [sending, setSending] = useState(false);

    const refuseName = (message: string) => { setNameError(message); nameInput.current?.focus(); };
    const submit = async () => {
        if (sending || state.busy) return;
        setNotice(null);
        if (person.name === null && !name.trim()) { refuseName(t('queue.desk.nameRequired')); return; }
        const number = read();
        if (number === null) return;
        setSending(true);
        const refusal = await press({ as: 'client', ...(person.name === null ? { name: name.trim() } : {}), ...(number ? { phone: number } : {}) });
        setSending(false);
        if (!refusal) return;
        if (refusal.code === 'client_name_required') refuseName(refusal.message ?? t('queue.desk.nameRequired'));
        else if (refusal.code === 'client_phone_required') ask();
        else setNotice(phoneRefusalText(refusal, receptionWords(t)));
    };

    return (
        <>
            <Said where={where} title={person.name ? t('queue.desk.hello', { name: person.name }) : t('queue.desk.helloAnyone')} texts={[t('queue.desk.continueText')]} />
            {person.name === null ? (
                <FormField
                    ref={nameInput} label={t('queue.desk.name')} hint={t('queue.desk.nameHint')} error={nameError ?? undefined} value={name} maxLength={100}
                    autoComplete="given-name" onChangeText={(text) => { setName(text); setNameError(null); }} containerStyle={styles.field} testID="desk-phone-name"
                />
            ) : null}
            {field ? (
                <PhoneField
                    ref={numberInput} label={t('booking.review.phone')} hint={t('booking.review.phoneHint')} error={field.error ?? undefined}
                    value={field.value} onChangeText={field.onChange} containerStyle={styles.field} testID="desk-phone-number"
                />
            ) : null}
            <InTheWay state={state} missed={missed} />
            <Notice text={notice} />
            <Button title={t('queue.desk.continue')} onPress={() => void submit()} size="lg" fullWidth loading={sending} disabled={state.busy} testID="desk-phone-continue" />
        </>
    );
}

/** One more press on what the tablet shows already: the same screen again, or closing the work screen. */
function Pressed({ title, run, testID }: { title: string; run: () => Promise<PhoneRefusal | null>; testID: string }) {
    const { t } = useLanguage();
    const [sending, setSending] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const go = async () => {
        setSending(true);
        setNotice(null);
        const refusal = await run();
        setSending(false);
        setNotice(refusal ? phoneRefusalText(refusal, receptionWords(t)) : null);
    };
    return (
        <>
            <Notice text={notice} />
            <Button title={title} onPress={() => void go()} variant="outline" fullWidth loading={sending} testID={testID} />
        </>
    );
}

/**
 * The work screen for the team. The number stands on the tablet and not in the link: a link somebody has sent opens nothing by itself. The three numbers are the
 * button at once.
 */
function Work({ state, person, where, press, missed, onQueue }: { state: Ready; person: PhonePerson; where: string; press: Opens; missed: boolean; onQueue: (() => void) | null }) {
    const { t } = useLanguage();
    const [sending, setSending] = useState<number | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const choose = async (number: number) => {
        setSending(number);
        setNotice(null);
        const refusal = await press({ as: 'work', number });
        setSending(null);
        setNotice(refusal ? phoneRefusalText(refusal, receptionWords(t)) : null);
    };
    return (
        <>
            <Said where={where} title={t('queue.desk.work')} texts={[t('queue.desk.workOn', { device: state.device_name })]} />
            <InTheWay state={state} missed={missed} />
            <Notice text={notice} />
            {state.busy ? null : person.numbers ? (
                <View style={styles.actions}>
                    <Text style={styles.ask} accessibilityRole="header">{t('queue.desk.workAsk')}</Text>
                    <View style={styles.numbers}>
                        {person.numbers.map((number) => (
                            <Button
                                key={number} title={String(number)} onPress={() => void choose(number)} size="lg" variant="outline" loading={sending === number} disabled={sending !== null}
                                style={styles.number} textStyle={styles.numberText} testID={`desk-phone-number-${number}`}
                            />
                        ))}
                    </View>
                    <Text style={styles.hint}>{t('queue.desk.workNote')}</Text>
                </View>
            ) : notice ? null : <Text style={styles.text} testID="desk-phone-work-old">{t('queue.desk.workOld')}</Text>}
            {onQueue ? <Button title={t('queue.client.join')} onPress={onQueue} variant="ghost" fullWidth testID="desk-phone-queue" /> : null}
        </>
    );
}

function Queued({ place, where }: { place: NonNullable<PhonePerson['queued']>; where: string }) {
    const navigation = useNavigation<Navigation>();
    const { t, locale } = useLanguage();
    const master = place.staff_name ? formatStaffName(place.staff_name, locale) : null;
    const title = !place.here ? t('queue.desk.elsewhere', { place: place.business_name }) : master ? t('queue.desk.queuedWith', { name: master }) : t('queue.desk.queued');
    return (
        <>
            <Said where={where} title={title} texts={[t(place.here ? 'queue.desk.two' : 'queue.desk.elsewhereText')]} />
            <Button title={t('queue.desk.myPlace')} onPress={() => navigation.navigate('MyQueue', { entryId: place.entry_id })} size="lg" fullWidth testID="desk-phone-place" />
        </>
    );
}

/** The queue is off here, or it works but no master takes anybody else today. */
function Closed({ state, where }: { state: Ready; where: string }) {
    const navigation = useNavigation<Navigation>();
    const { t } = useLanguage();
    const slug = state.business_slug;
    return (
        <>
            <Said where={where} title={t(state.queue ? 'queue.desk.nobody' : 'queue.desk.closed')} texts={[slug ? t('queue.desk.closedText') : null]} />
            {slug ? (
                <Button
                    title={t('queue.client.book')} onPress={() => navigation.navigate('Booking', { slug, previewName: state.business_name })} size="lg" fullWidth testID="desk-phone-book"
                />
            ) : null}
        </>
    );
}

const styles = StyleSheet.create({
    fill: { flex: 1 },
    card: { gap: space.sm },
    where: { ...typeScale.callout, color: colors.text.secondary },
    title: { ...typeScale.title, color: colors.text.primary },
    text: { ...typeScale.body, color: colors.text.secondary },
    ask: { ...typeScale.headline, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    actions: { gap: space.md },
    field: { marginBottom: 0 },
    numbers: { flexDirection: 'row', gap: space.md },
    number: { flex: 1 },
    numberText: { ...typeScale.time },
});
