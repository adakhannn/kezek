'use client';

import { formatStaffName } from '@shared-client/i18n';
import { phonePerson, phoneScreen, type PhonePerson, type PhoneState } from '@shared-client/reception';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { usePhone, type Press, type Refusal } from './usePhone';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useClientPhone } from '@/app/b/[slug]/hooks/useClientPhone';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { PhoneField } from '@/components/ui/PhoneField';
import { SkeletonText } from '@/components/ui/Skeleton';
import { SuccessCheck } from '@/components/ui/SuccessCheck';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { clockTime, fill, type Translate } from '@/lib/walkInQueue/clientQueueModel';

type Ready = Extract<PhoneState, { status: 'ready' }>;
type Opens = (body: Press) => Promise<Refusal | null>;

/** The page itself shows these as soon as it has read the state again. */
const SEEN_ON_THE_PAGE = new Set(['desk_qr_old', 'desk_taken', 'desk_asleep', 'desk_off', 'walk_in_already_queued', 'walk_in_disabled', 'auth']);
/** What to say about a refusal; null: the page shows it by itself. */
function refusalNotice(refusal: Refusal, t: Translate): string | null {
    if (refusal.code && SEEN_ON_THE_PAGE.has(refusal.code)) return null;
    return refusal.message ?? t(refusal.code ? 'queue.desk.failed' : 'queue.desk.offline');
}

/**
 * The page behind the QR of the tablet (docs/RECEPTION_DESK.md): the phone says who has come, everything else is done on the tablet. A new person signs in here and
 * the tablet does not wait for them; whoever is signed in presses «Продолжить на планшете». To the team it offers the work screen.
 */
export function PhoneClient({ code, first, signedIn }: { code: string; first: PhoneState | null; signedIn: boolean }) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const { state, offline, pressed, missed, press, close } = usePhone(code, first);
    const [wantsQueue, setWantsQueue] = useState(false);
    const screen = phoneScreen(state, wantsQueue);
    const person = phonePerson(state);
    const place = person?.queued ?? null;

    // The place was taken on the tablet a moment ago: from here on it is followed in «Моя очередь».
    const taken = pressed && place?.here ? place.entry_id : null;
    useEffect(() => {
        if (taken) router.replace(`/cabinet/queue?entry=${encodeURIComponent(taken)}`);
    }, [router, taken]);

    const signIn = `/auth/sign-in?redirect=${encodeURIComponent(`/q/${code}`)}`;
    const where = state?.status === 'ready' ? `${state.business_name} · ${formatStaffName(state.branch_name, locale)}` : null;
    const book = state?.status === 'ready' && state.business_slug ? `/b/${state.business_slug}/booking` : null;

    const body = (): ReactNode => {
        if (!state) return <SkeletonText lines={4} />;
        if (state.status !== 'ready') {
            return state.status === 'old'
                ? <><Title>{t('queue.desk.old')}</Title><Text>{[t('queue.desk.oldText'), signedIn ? t('queue.desk.oldSignedIn') : null].filter(Boolean).join(' ')}</Text></>
                : <><Title>{t('queue.desk.off')}</Title><Text>{t('queue.desk.offText')}</Text></>;
        }
        if (!person) {
            return screen === 'signIn' ? (
                <>
                    <Title>{t('queue.client.join')}</Title>
                    <Text>{t('queue.desk.signInText')}</Text>
                    <Text>{t('queue.desk.noWait')}</Text>
                    <Link href={signIn} className={buttonStyles({ size: 'lg', fullWidth: true })} data-testid="desk-phone-sign-in">{t('queue.client.signInButton')}</Link>
                </>
            ) : (
                <>
                    <Closed nobody={state.queue} book={book} />
                    <p className="type-body text-[var(--text-secondary)]">{t('queue.desk.team')} <Link href={signIn} className="type-label underline" data-testid="desk-phone-sign-in">{t('queue.client.signInButton')}</Link></p>
                </>
            );
        }
        switch (screen) {
            case 'opening':
                return <><Title>{t('queue.desk.opening')}</Title><Text>{t('queue.desk.openingText')}</Text></>;
            case 'open':
                return (
                    <>
                        <SuccessCheck size={56} />
                        <Title>{t('queue.desk.open')}</Title>
                        <Text>{t('queue.desk.openText')}</Text>
                        <Again press={press} />
                    </>
                );
            case 'workOpening':
            case 'workOpen':
                return <WorkOpen shown={screen === 'workOpen'} close={close} />;
            case 'work':
                return <Work state={state} person={person} press={press} missed={missed} onQueue={state.queue ? () => setWantsQueue(true) : null} />;
            case 'queued':
                return place ? <Queued place={place} /> : null;
            case 'booked':
                return person.booking ? (
                    <>
                        <Title>{fill(t(person.booking.staff_name ? 'queue.desk.booked' : 'queue.desk.bookedAnyone'), {
                            time: clockTime(person.booking.start_at, state.time_zone), staff: formatStaffName(person.booking.staff_name ?? '', locale),
                        })}</Title>
                        <Text>{t('queue.desk.bookedText')}</Text>
                        {state.queue && state.masters > 0 ? <Button type="button" variant="outline" fullWidth onClick={() => setWantsQueue(true)} data-testid="desk-phone-anyway">{t('queue.desk.joinAnyway')}</Button> : null}
                    </>
                ) : null;
            case 'closed':
                return <Closed nobody={state.queue} book={book} />;
            default:
                return <Continue state={state} person={person} press={press} missed={missed} />;
        }
    };

    return (
        <div className="mx-auto w-full max-w-md space-y-4 px-4 py-8" data-testid="desk-phone" data-screen={screen}>
            {offline ? <div role="status" data-testid="desk-phone-offline"><AlertBanner variant="warning" message={t('queue.desk.offline')} /></div> : null}
            <Card tone="client" padding="lg">
                <div aria-live="polite" aria-busy={screen === 'loading'} className="space-y-4">
                    {where ? <p className="type-label text-[var(--text-secondary)]">{where}</p> : null}
                    {body()}
                    {person?.team && wantsQueue && !person.opened ? (
                        <Button type="button" variant="ghost" fullWidth onClick={() => setWantsQueue(false)} data-testid="desk-phone-work">{t('queue.desk.work')}</Button>
                    ) : null}
                </div>
            </Card>
        </div>
    );
}

const Title = ({ children }: { children: ReactNode }) => <h1 className="type-page-title text-[var(--text-primary)]">{children}</h1>;
const Text = ({ children }: { children: ReactNode }) => <p className="type-body text-[var(--text-secondary)]">{children}</p>;

function Notice({ text }: { text: string | null }) {
    return text ? <div role="alert" data-testid="desk-phone-notice"><AlertBanner variant="warning" message={text} /></div> : null;
}

/** What stands in the way of the tablet right now; it goes away by itself, the page keeps asking. */
function InTheWay({ state, missed }: { state: Ready; missed: boolean }) {
    const { t } = useLanguage();
    const key = state.busy ? 'queue.desk.busy' : state.asleep ? 'queue.desk.asleep' : missed ? 'queue.desk.missed' : null;
    return key ? <div data-testid="desk-phone-wait" data-why={key}><AlertBanner variant="info" message={t(key)} /></div> : null;
}

/** «Продолжить на планшете», with the name and the number the salon needs and the profile does not have. */
function Continue({ state, person, press, missed }: { state: Ready; person: PhonePerson; press: Opens; missed: boolean }) {
    const { t } = useLanguage();
    const { field, input: numberInput, read, ask } = useClientPhone(!person.phone, t as Translate, !person.phone);
    const nameInput = useRef<HTMLInputElement>(null);
    const [name, setName] = useState('');
    const [nameError, setNameError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [sending, setSending] = useState(false);

    const refuseName = (message: string) => { setNameError(message); nameInput.current?.focus(); };
    async function submit(event: FormEvent) {
        event.preventDefault();
        if (sending || state.busy) return;
        setNotice(null);
        if (person.name === null && !name.trim()) { refuseName(t('booking.guest.nameRequired')); return; }
        const number = read();
        if (number === null) return;
        setSending(true);
        const refusal = await press({ as: 'client', ...(person.name === null ? { name: name.trim() } : {}), ...(number ? { phone: number } : {}) });
        setSending(false);
        if (!refusal) return;
        if (refusal.code === 'client_name_required') refuseName(refusal.message ?? t('booking.guest.nameRequired'));
        else if (refusal.code === 'client_phone_required') ask();
        else setNotice(refusalNotice(refusal, t as Translate));
    }

    return (
        <form noValidate className="space-y-4" onSubmit={(event) => void submit(event)}>
            <Title>{person.name ? fill(t('queue.desk.hello'), { name: person.name }) : t('queue.desk.helloAnyone')}</Title>
            <Text>{t('queue.desk.continueText')}</Text>
            {person.name === null ? (
                <Input
                    ref={nameInput} label={t('booking.guest.name')} helperText={t('queue.desk.nameHint')} error={nameError ?? undefined} value={name} maxLength={100}
                    autoComplete="given-name" onChange={(event) => { setName(event.target.value); setNameError(null); }} data-testid="desk-phone-name"
                />
            ) : null}
            {field ? (
                <PhoneField
                    ref={numberInput} label={t('booking.review.phone')} helperText={t('booking.review.phoneHint')} error={field.error ?? undefined}
                    value={field.value} onChange={field.onChange} data-testid="desk-phone-number"
                />
            ) : null}
            <InTheWay state={state} missed={missed} />
            <Notice text={notice} />
            <Button type="submit" size="lg" fullWidth isLoading={sending} disabled={state.busy} data-testid="desk-phone-continue">{t('queue.desk.continue')}</Button>
        </form>
    );
}

/** The tablet has already shown this person's screen, and something went wrong there: the same press again. */
function Again({ press }: { press: Opens }) {
    const { t } = useLanguage();
    const [sending, setSending] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    return (
        <>
            <Notice text={notice} />
            <Button type="button" variant="outline" fullWidth isLoading={sending} data-testid="desk-phone-again" onClick={() => {
                setSending(true);
                setNotice(null);
                void press({ as: 'client' }).then((refusal) => { setSending(false); setNotice(refusal ? refusalNotice(refusal, t as Translate) : null); });
            }}>{t('queue.desk.again')}</Button>
        </>
    );
}

/**
 * The work screen for the team. The number stands on the tablet and not in the link: a link somebody has sent opens nothing by itself. The three numbers are the
 * button at once.
 */
function Work({ state, person, press, missed, onQueue }: { state: Ready; person: PhonePerson; press: Opens; missed: boolean; onQueue: (() => void) | null }) {
    const { t } = useLanguage();
    const [sending, setSending] = useState<number | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const choose = async (number: number) => {
        setSending(number);
        setNotice(null);
        const refusal = await press({ as: 'work', number });
        setSending(null);
        setNotice(refusal ? refusalNotice(refusal, t as Translate) : null);
    };
    return (
        <>
            <Title>{t('queue.desk.work')}</Title>
            <Text>{fill(t('queue.desk.workOn'), { device: state.device_name })}</Text>
            <InTheWay state={state} missed={missed} />
            <Notice text={notice} />
            {state.busy ? null : person.numbers ? (
                <fieldset className="space-y-3">
                    <legend className="type-section-title text-[var(--text-primary)]">{t('queue.desk.workAsk')}</legend>
                    <div className="grid grid-cols-3 gap-3">
                        {person.numbers.map((number) => (
                            <Button key={number} type="button" size="lg" variant="outline" className="text-xl tabular-nums" isLoading={sending === number} disabled={sending !== null} onClick={() => void choose(number)} data-testid="desk-phone-number-choice">
                                {String(number)}
                            </Button>
                        ))}
                    </div>
                    <p className="type-caption text-[var(--text-secondary)]">{t('queue.desk.workNote')}</p>
                </fieldset>
            ) : notice ? null : <p className="type-body text-[var(--text-primary)]" data-testid="desk-phone-work-old">{t('queue.desk.workOld')}</p>}
            {onQueue ? <Button type="button" variant="ghost" fullWidth onClick={onQueue} data-testid="desk-phone-queue">{t('queue.client.join')}</Button> : null}
        </>
    );
}

function WorkOpen({ shown, close }: { shown: boolean; close: () => Promise<Refusal | null> }) {
    const { t } = useLanguage();
    const [closing, setClosing] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    return (
        <>
            <Title>{t(shown ? 'queue.desk.workOpen' : 'queue.desk.workOpening')}</Title>
            <Text>{t(shown ? 'queue.desk.workOpenText' : 'queue.desk.openingText')}</Text>
            <Notice text={notice} />
            <Button type="button" variant="outline" fullWidth isLoading={closing} data-testid="desk-phone-close" onClick={() => {
                setClosing(true);
                setNotice(null);
                void close().then((refusal) => { setClosing(false); setNotice(refusal ? refusalNotice(refusal, t as Translate) : null); });
            }}>{t('queue.desk.workClose')}</Button>
        </>
    );
}

function Queued({ place }: { place: NonNullable<PhonePerson['queued']> }) {
    const { t, locale } = useLanguage();
    const master = place.staff_name ? formatStaffName(place.staff_name, locale) : null;
    return (
        <>
            <Title>{!place.here ? fill(t('queue.desk.elsewhere'), { place: place.business_name }) : master ? fill(t('queue.desk.queuedWith'), { name: master }) : t('queue.desk.queued')}</Title>
            <Text>{t(place.here ? 'queue.desk.two' : 'queue.desk.elsewhereText')}</Text>
            <Link href={`/cabinet/queue?entry=${encodeURIComponent(place.entry_id)}`} className={buttonStyles({ size: 'lg', fullWidth: true })} data-testid="desk-phone-place">{t('queue.desk.myPlace')}</Link>
        </>
    );
}

/** `nobody`: the queue works, but no master takes anybody else today. */
function Closed({ nobody, book }: { nobody: boolean; book: string | null }) {
    const { t } = useLanguage();
    return (
        <>
            <Title>{t(nobody ? 'queue.desk.nobody' : 'queue.desk.closed')}</Title>
            {book ? (
                <>
                    <Text>{t('queue.desk.closedText')}</Text>
                    <Link href={book} className={buttonStyles({ size: 'lg', fullWidth: true })} data-testid="desk-phone-book">{t('queue.client.book')}</Link>
                </>
            ) : null}
        </>
    );
}
