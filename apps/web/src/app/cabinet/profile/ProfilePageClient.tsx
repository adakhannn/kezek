'use client';

import { CabinetForBusiness } from '../components/CabinetForBusiness';
import ProfileForm from '../components/ProfileForm';

import { DeskPinSection } from './DeskPinSection';

import { SignOutButton } from '@/app/_components/SignOutButton';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ReturnRemindersProfileSwitch } from '@/app/_components/returnReminders/ReturnRemindersProfileSwitch';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { DeskPinPlace } from '@/lib/reception/ownerHttp';

/**
 * «Профиль» (client design §4.6): the profile sections, «Напоминать о повторном визите» (its own switch,
 * hidden while the feature is off), then «Для бизнеса», and «Выйти» last, as in the app.
 */
export default function ProfilePageClient({ deskPinPlaces = [] }: { deskPinPlaces?: DeskPinPlace[] }) {
    const { t } = useLanguage();

    return (
        <div className="space-y-8">
            <h1 className="sr-only">{t('cabinet.profile.title', 'Редактирование профиля')}</h1>
            <ProfileForm />
            <ReturnRemindersProfileSwitch />
            <DeskPinSection places={deskPinPlaces} />
            <CabinetForBusiness />
            <SignOutButton className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} />
        </div>
    );
}
