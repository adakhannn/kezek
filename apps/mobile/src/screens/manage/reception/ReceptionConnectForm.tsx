import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { DeskOverview } from '@shared-client/reception';
import { formatVisitWhen } from '@shared-client/visitFormat';

import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import Section from '../../../components/ui/Section';
import { useLanguage } from '../../../i18n';
import { getMobileApiUrl } from '../../../lib/apiUrl';
import { Field, ui } from '../opsKit/ui';
import { checkCode, connectTablet, receptionKeys } from './receptionApi';
import type { useReceptionCommands } from './useReception';

/** The tablet asks for its key a few seconds after the owner agrees, and only then is it in the list. */
const LOOK_AGAIN_MS = [3_000, 6_000, 12_000];
const KEY = 'connect';

/** The code from the new tablet, then what it is and where it goes: the owner agrees to a named tablet of a named branch. */
export default function ReceptionConnectForm({ bizId, first, branches, timeZone, startOpen, commands }: {
    bizId: string; first: boolean; branches: DeskOverview['branches']; timeZone: string; startOpen: boolean; commands: ReturnType<typeof useReceptionCommands>;
}) {
    const { t, locale } = useLanguage();
    const queryClient = useQueryClient();
    const { busy, refused, send } = commands;
    const [open, setOpen] = useState(startOpen);
    const [code, setCode] = useState('');
    const [branch, setBranch] = useState<string | null>(branches.length === 1 ? branches[0].id : null);
    const [name, setName] = useState('');
    const [since, setSince] = useState<string | null>(null);
    const [done, setDone] = useState(false);
    useEffect(() => {
        if (!done) return undefined;
        const timers = LOOK_AGAIN_MS.map((wait) => setTimeout(() => void queryClient.invalidateQueries({ queryKey: receptionKeys.overview(bizId) }), wait));
        return () => timers.forEach(clearTimeout);
    }, [done, bizId, queryClient]);

    const reset = () => { setOpen(false); setCode(''); setName(''); setSince(null); };
    const chosen = branches.find(({ id }) => id === branch);
    const ready = code.trim() !== '' && name.trim() !== '' && !!chosen;
    const check = async () => { const found = await send(KEY, () => checkCode(bizId, code.trim())); if (found) setSince(found.created_at); };
    const connect = async () => {
        if (!chosen || !(await send(KEY, () => connectTablet(bizId, code.trim(), chosen.id, name.trim())))) return;
        reset();
        setDone(true);
    };

    if (!open) {
        return (
            <>
                {done ? <FeedbackBanner variant="success" message={t('receptionOwner.connected')} /> : null}
                <Button title={t('receptionOwner.connect')} onPress={() => { setDone(false); setOpen(true); }} variant={first && !done ? 'primary' : 'outline'} fullWidth testID="reception-connect-open" />
            </>
        );
    }
    return (
        <Section title={t('receptionOwner.connect')} testID="reception-connect-form">
            <Text style={ui.muted}>{t('receptionOwner.connectHow', { url: `${getMobileApiUrl().replace(/^https?:\/\//, '')}/reception` })}</Text>
            <View>
                <FormField
                    label={t('receptionOwner.code')} value={code} maxLength={20} autoCapitalize="characters" autoComplete="off" autoCorrect={false}
                    onChangeText={(value) => { setCode(value); setSince(null); }} testID="reception-code"
                />
                <FormField label={t('receptionOwner.deviceName')} value={name} maxLength={60} placeholder={t('receptionOwner.deviceExample')} onChangeText={setName} testID="reception-name" />
            </View>
            {branches.length > 1 ? (
                <Field label={t('receptionOwner.pickBranch')}>
                    <ChipGroup options={branches.map(({ id, name: label }) => ({ key: id, label }))} value={branch} onChange={setBranch} layout="wrap" accessibilityLabel={t('receptionOwner.pickBranch')} testID="reception-branch" />
                </Field>
            ) : null}
            {since && chosen ? <FeedbackBanner message={t('receptionOwner.confirm', { date: formatVisitWhen(since, null, locale, timeZone), branch: chosen.name })} /> : null}
            {refused?.key === KEY ? <FeedbackBanner variant="danger" message={refused.text} /> : null}
            {since
                ? <Button title={t('receptionOwner.approve')} onPress={() => void connect()} loading={busy === KEY} disabled={busy !== null || !ready} fullWidth testID="reception-approve" />
                : <Button title={t('receptionOwner.check')} onPress={() => void check()} loading={busy === KEY} disabled={busy !== null || !ready} fullWidth testID="reception-check" />}
            <Button title={t('manageStaff.common.cancel')} onPress={reset} variant="ghost" disabled={busy !== null} fullWidth testID="reception-connect-cancel" />
        </Section>
    );
}
