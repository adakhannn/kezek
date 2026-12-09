'use client';

import { CabinetForBusiness } from '../components/CabinetForBusiness';
import ProfileForm from '../components/ProfileForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ReturnRemindersProfileSwitch } from '@/app/_components/returnReminders/ReturnRemindersProfileSwitch';

/**
 * «Профиль» (client design §4.6): the profile sections, «Напоминать о повторном визите» (its own switch,
 * hidden while the feature is off), then «Для бизнеса» at the end.
 */
export default function ProfilePageClient() {
    const { t } = useLanguage();

    return (
        <div className="space-y-8">
            <h1 className="sr-only">{t('cabinet.profile.title', 'Редактирование профиля')}</h1>
            <ProfileForm />
            <ReturnRemindersProfileSwitch />
            <CabinetForBusiness />
        </div>
    );
}
