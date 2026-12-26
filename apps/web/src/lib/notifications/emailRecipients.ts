import { notificationLocale } from './notificationText';
import type { EmailRecipient, ParticipantData } from './types';
import { normalizeEmails } from './utils';

export function buildEmailRecipients(
        clientData: ParticipantData,
        staffData: ParticipantData,
        ownerData: ParticipantData,
        biz: { email_notify_to: string[] | null } | null
    ): EmailRecipient[] {
        const recipients: EmailRecipient[] = [];

        // Клиент — отдельное письмо с .ics (только если включены email уведомления).
        // Only verified, enabled addresses of the client's account (user_notification_emails, proven
        // by sync_user_notification_email): never the e-mail typed into a guest booking form or an
        // account's unconfirmed address. Anyone can type any address there, so mailing it would let
        // strangers make Kelchi send booking letters to arbitrary inboxes (security package 3A).
        // A guest booking therefore gets no client e-mail; the salon still sees the typed address.
        if (clientData.notifyEmail) {
            for (const email of clientData.notificationEmails) {
                recipients.push({
                    email,
                    name: clientData.name,
                    role: 'client',
                    withIcs: true,
                    locale: notificationLocale(clientData.locale),
                });
            }
        }

        // Мастер
        const staffEmails = staffData.notificationEmails.length > 0
            ? staffData.notificationEmails
            : staffData.email ? [staffData.email] : [];
        if (staffData.notifyEmail) {
            for (const email of staffEmails) {
                recipients.push({
                    email,
                    name: staffData.name,
                    role: 'staff',
                    locale: notificationLocale(staffData.locale),
                });
            }
        }

        // Владелец
        const ownerEmails = ownerData.notificationEmails.length > 0
            ? ownerData.notificationEmails
            : ownerData.email ? [ownerData.email] : [];
        if (ownerData.notifyEmail) {
            for (const email of ownerEmails) {
                recipients.push({
                    email,
                    name: ownerData.name,
                    role: 'owner',
                    locale: notificationLocale(ownerData.locale),
                });
            }
        }

        // Администраторы из списка
        const adminEmails = biz?.email_notify_to ?? [];
        const normalizedAdminEmails = normalizeEmails(adminEmails);
        const ownerEmailSet = new Set(ownerEmails.map((email) => email.toLowerCase().trim()));
        
        for (const em of normalizedAdminEmails) {
            const emNormalized = em.toLowerCase().trim();
            // Пропускаем email, который уже используется как ownerEmail
            if (ownerEmailSet.has(emNormalized)) {
                continue;
            }
            // A business notification address has no profile, so no stored language: Russian.
            recipients.push({ email: em, name: null, role: 'administrator', locale: 'ru' });
        }

        // Дедуп по email (оставляем первый встретившийся вариант)
        const uniqMap = new Map<string, EmailRecipient>();
        for (const r of recipients) {
            const normalized = r.email.trim().toLowerCase();
            if (!uniqMap.has(normalized)) {
                uniqMap.set(normalized, { ...r, email: normalized });
            }
        }

        return Array.from(uniqMap.values());
    }

