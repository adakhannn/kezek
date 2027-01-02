import { HELP_EN } from './helpEn';
import { HELP_KY } from './helpKy';
import { HELP_RU } from './helpRu';

/**
 * «Помощь»: step-by-step instructions for every role, one source for the site (/help) and the app (docs/HELP.md).
 *
 * A step names a button as {name}, never by its words: HELP_LABELS leads to the text of that very button in the
 * dictionaries of the site and of the app. A renamed button renames itself here, in all three languages, and a removed
 * one breaks helpGuides.test.ts of the web package.
 */
export type HelpLocale = 'ru' | 'ky' | 'en';
export type HelpPlace = 'site' | 'app';

/** In the order of the index page. */
export const HELP_ROLES = ['client', 'master', 'administrator', 'owner', 'reception'] as const;
export type HelpRole = (typeof HELP_ROLES)[number];

/** The administrator's cabinet and the tablet exist on the site only: the app sends to the site for these two. */
export const HELP_APP_ROLES = ['client', 'master', 'owner'] as const satisfies readonly HelpRole[];
export type HelpAppRole = (typeof HELP_APP_ROLES)[number];

/** One text for both, or different ones; a line without a place is not shown there. */
export type HelpLine = string | { site?: string; app?: string };

export type HelpTopic = {
    /** The anchor: /help/owner#launch. The same in all languages, never renamed: links lead to it. */
    id: string;
    title: string;
    steps: readonly HelpLine[];
    note?: HelpLine;
    /** Another guide that goes on from here. */
    more?: HelpRole;
};

/** Three short points under a heading: what the role gets, or where to start. */
export type HelpPoints = { title: string; items: readonly (readonly [heading: string, text: string])[] };

export type HelpGuide = {
    title: string;
    lead: HelpLine;
    /** The names of the chapters; which topics are in them is in HELP_CHAPTERS. */
    chapters: Readonly<Record<string, string>>;
    gives: HelpPoints;
    plan?: HelpPoints;
    topics: readonly HelpTopic[];
};
export type HelpTexts = Readonly<Record<HelpRole, HelpGuide>>;

/** The chapters of a guide and the order of its topics, the same in every language. */
export const HELP_CHAPTERS: Readonly<Record<HelpRole, readonly (readonly [chapter: string, topics: readonly string[]])[]>> = {
    client: [
        ['booking', ['find', 'book', 'guest', 'reminders']],
        ['visits', ['change', 'again', 'save-visit', 'review']],
        ['queue', ['queue', 'tablet']],
        ['gifts', ['certificate', 'packages']],
        ['account', ['sign-in', 'account']],
    ],
    master: [
        ['start', ['start', 'notifications', 'link']],
        ['day', ['bookings', 'take', 'queue', 'notes', 'cannot', 'review']],
        ['money', ['shift', 'discounts', 'certificates', 'mistake']],
        ['time', ['schedule', 'supplies']],
    ],
    administrator: [
        ['start', ['start', 'notifications', 'limits']],
        ['bookings', ['day', 'new', 'change', 'requests', 'phone']],
        ['queue', ['queue', 'tablet']],
        ['clients', ['clients', 'link', 'messages']],
    ],
    owner: [
        ['start', ['apply', 'launch', 'page', 'link', 'notifications']],
        ['team', ['services', 'branches', 'team', 'join', 'administrator', 'schedule', 'days-off']],
        ['bookings', ['bookings', 'requests', 'queue', 'tablet']],
        ['clients', ['clients', 'notes', 'packages', 'certificates', 'promotions', 'reviews']],
        ['money', ['money', 'shift-fix', 'tariff']],
        ['control', ['reports', 'digest', 'supplies', 'sections']],
    ],
    reception: [
        ['setup', ['connect', 'place']],
        ['daily', ['visitor', 'booked', 'staff']],
        ['trouble', ['trouble']],
    ],
};

const TEXTS: Readonly<Record<HelpLocale, HelpTexts>> = { ru: HELP_RU, ky: HELP_KY, en: HELP_EN };

type Label = { site?: string; app?: string };
/** The same dictionary key in both places. */
const both = (key: string): Label => ({ site: key, app: key });

/** {name} in the texts → the dictionary key of the button, tab or section it names. */
export const HELP_LABELS = {
    // Clients
    home: { app: 'nav.home' },
    chooseTime: { site: 'business.summary.chooseTime', app: 'discovery.salon.chooseTime' },
    anyMaster: both('booking.step3.anyMaster'),
    book: { site: 'booking.flow.book', app: 'booking.book' },
    forOther: both('booking.review.visitorOtherLabel'),
    guest: { site: 'booking.authChoice.guestButton' },
    guestTelegram: { site: 'booking.guestTelegram.button' },
    saveLink: { site: 'booking.keep.link' },
    liveQueue: { site: 'queue.workspace.title', app: 'queue.title' },
    joinQueue: both('queue.client.join'),
    myQueue: both('queue.client.openTicket'),
    leaveQueue: both('queue.client.leave.button'),
    atMaster: both('queue.client.here.button'),
    continueOnTablet: both('queue.desk.continue'),
    myBookings: { site: 'header.myBookings', app: 'cabinet.bookings.title' },
    cabinet: { app: 'nav.cabinetTab' },
    reschedule: { site: 'booking.visit.reschedule', app: 'cabinet.details.reschedule' },
    cancelBooking: { site: 'booking.visit.cancel', app: 'cabinet.details.cancel' },
    profile: { site: 'cabinet.nav.profile' },
    openProfile: { app: 'cabinet.footer.openProfile' },
    notifications: { site: 'cabinet.profile.notifications.title' },
    signInMethods: both('cabinet.profile.connections.title'),
    push: { app: 'push.switch.label' },
    telegramNotifications: { app: 'parity.notifications.telegram' },
    bookAgain: { site: 'booking.visit.bookAgain', app: 'cabinet.bookings.card.actions.bookAgain' },
    favorites: both('favorites.title'),
    review: { site: 'booking.visit.review', app: 'cabinet.review.create' },
    deleteAccount: { site: 'cabinet.profile.deletion.request', app: 'parity.deletion.request' },
    myPackages: both('cabinet.packages.title'),

    map: { site: 'footer.map' },

    // Masters
    work: { site: 'header.staffCabinet', app: 'nav.staffTab' },
    accept: { site: 'cabinet.staffLink.accept', app: 'cabinet.invitations.accept' },
    ownBookings: { site: 'staff.nav.bookings', app: 'staff.workspace.upcoming' },
    pastBookings: { site: 'staff.cabinet.bookings.tabs.past', app: 'staff.workspace.tabPast' },
    createBooking: { site: 'staff.cabinet.bookings.tabs.create', app: 'parity.staffBooking.title' },
    came: both('sections.ownVisit.mark'),
    shift: { site: 'staff.nav.finance', app: 'staff.myShift' },
    openShift: { site: 'staff.finance.shift.open', app: 'staff.shiftQuick.openShift' },
    shiftClients: { site: 'staff.finance.tabs.clients' },
    addShiftClient: { site: 'staff.finance.clients.add', app: 'staff.shiftQuick.addClient' },
    certificateToShift: { site: 'certificates.page.toShift' },
    lineCertificate: { site: 'certificates.line.open', app: 'certificates.line.button' },
    applyCertificate: both('certificates.line.apply'),
    closeShift: { site: 'staff.finance.shift.close', app: 'staff.shiftQuick.closeShift' },
    statistics: { site: 'staff.finance.tabs.stats', app: 'staff.workspace.stats' },
    staffHome: { site: 'staff.nav.home' },
    takeClient: both('queue.take.title'),
    visitQr: both('queue.visitQr.button'),
    saveVisit: { site: 'queue.visit.save' },
    hallQr: { site: 'share.hall' },
    hallNow: { site: 'queue.hall.now' },
    hallTime: { site: 'queue.hall.time' },
    callNext: { site: 'queue.action.callNext', app: 'queue.callNext' },
    start: both('queue.action.start'),
    done: both('queue.action.done'),
    doneNext: both('queue.action.finishNext'),
    notCome: both('queue.action.skip'),
    returnToQueue: both('queue.action.return'),
    addToQueue: { site: 'queue.add.open', app: 'queue.add' },
    ownSchedule: { site: 'staff.nav.schedule', app: 'staff.workspace.schedule' },
    askDayOff: both('timeOffRequests.ask'),
    takeDayOff: both('staffDaysOff.pickAction'),
    cannotTake: { site: 'booking.cancelRequest.ask', app: 'cancelRequest.ask' },
    canTake: { site: 'booking.cancelRequest.withdraw', app: 'cancelRequest.withdraw' },
    reviewQr: both('staff.reviewQr.button'),
    shareMaster: both('share.openMaster'),
    showQr: { site: 'share.qr.show' },
    supplies: both('supplies.title'),
    addSupply: both('supplies.add'),

    clientCard: { site: 'clients.card.open', app: 'clientCard.open' },
    addNote: { site: 'clients.notes.add', app: 'clientCard.notes.add' },
    important: { site: 'clients.notes.important', app: 'clientCard.notes.important' },

    // Administrators (the site only)
    administratorCabinet: { site: 'header.administratorCabinet' },
    signIn: { site: 'administrator.invite.signInButton' },
    acceptAdministrator: { site: 'administrator.invite.accept' },
    tabDay: { site: 'administrator.tab.day' },
    tabQueue: { site: 'administrator.tab.queue' },
    tabNew: { site: 'administrator.tab.new' },
    tabMessages: { site: 'clientChat.staff.title' },
    confirmBooking: { site: 'administrator.confirm' },
    submitBooking: { site: 'administrator.new.submit' },
    moveBooking: { site: 'booking.move.open' },
    moveDecide: { site: 'booking.move.decide' },
    keepBooking: { site: 'booking.cancelRequest.decline' },
    showPhone: { site: 'administrator.phoneShow' },
    workScreen: { site: 'queue.desk.work' },
    workClose: { site: 'queue.desk.workClose' },
    sharePage: { site: 'share.title' },
    masterQr: { site: 'share.qr.master' },
    leaveRole: { site: 'administrator.leave' },

    // Owners
    connectBusiness: { site: 'footer.connectBusiness', app: 'parity.nav.businessApply' },
    connectTelegram: { site: 'notifications.telegram.connectFull', app: 'parity.apply.status.pending.connectTelegram' },
    approved: { site: 'business.apply.status.approved.title', app: 'parity.apply.status.approved.title' },
    business: { site: 'header.businessCabinet', app: 'nav.businessTab' },
    launch: { site: 'dashboard.launch.title', app: 'ops.home.launch.title' },
    selfMaster: { site: 'dashboard.launch.selfStaff.button', app: 'ops.home.launch.selfStaff.button' },
    overview: { app: 'ops.menu.overview' },
    bookingLink: { site: 'dashboard.bookingLink.title', app: 'ops.home.bookingLink.title' },
    copyLink: { site: 'dashboard.bookingLink.copy', app: 'ops.home.bookingLink.copy' },
    shareOpen: both('share.open'),
    services: { site: 'dashboard.nav.services', app: 'catalog.dashboard.nav.services' },
    addService: { site: 'services.addService', app: 'catalog.services.addService' },
    templates: { site: 'services.templates.title', app: 'catalog.services.templates.title' },
    priceTo: { site: 'services.form.priceTo', app: 'catalog.services.form.priceTo' },
    markMasters: { site: 'services.form.mastersOpen', app: 'catalog.services.form.mastersOpen' },
    branches: { site: 'dashboard.nav.branches', app: 'catalog.dashboard.nav.branches' },
    addBranch: { site: 'branches.addBranch', app: 'catalog.branches.addBranch' },
    noAddress: { site: 'branches.form.noAddress', app: 'catalog.branches.form.noAddress' },
    editBranch: { site: 'common.editShort' },
    staff: { site: 'dashboard.nav.staff', app: 'manageStaff.menu.staff' },
    addMaster: { site: 'staff.new.title', app: 'manageStaff.nav.new' },
    inviteMaster: { site: 'staff.access.make', app: 'manageStaff.staff.access.make' },
    dismiss: { site: 'staff.danger.dismiss.button', app: 'manageStaff.staff.danger.dismiss.button' },
    administrators: { site: 'administrators.title' },
    inviteAdministrator: { site: 'administrators.invite' },
    createLink: { site: 'administrators.createLink' },
    schedule: { site: 'teamSchedule.nav', app: 'teamSchedule.menu' },
    closeBranch: both('branchClosures.title'),
    bookings: { site: 'dashboard.nav.bookings', app: 'ops.menu.bookings' },
    newBooking: { site: 'bookings.new', app: 'ops.bookings.new' },
    confirm: { site: 'bookings.actions.confirm', app: 'ops.bookings.actions.confirm' },
    attended: { site: 'bookings.actions.attended', app: 'ops.bookings.actions.attended' },
    noShow: { site: 'bookings.actions.noShow', app: 'ops.bookings.actions.noShow' },
    correct: { site: 'booking.correct.open', app: 'bookingCorrect.open' },
    settings: { site: 'dashboard.nav.settings', app: 'catalog.dashboard.nav.settings' },
    clients: { site: 'clients.nav', app: 'clientCard.menu' },
    addClient: { site: 'clients.add.button', app: 'clientCard.add.button' },
    importClients: { site: 'clients.import.button', app: 'clientCard.import.button' },
    visitPackages: { site: 'dashboard.nav.visitPackages', app: 'ops.menu.visitPackages' },
    giftCertificates: both('certificates.title'),
    sellCertificate: both('certificates.sell'),
    certificateLost: both('certificates.reissue'),
    certificateExtend: both('certificates.extend'),
    certificateRefund: both('certificates.refund'),
    createPackage: { site: 'dashboard.visitPackages.create', app: 'ops.packages.create' },
    sellPackage: { site: 'dashboard.visitPackages.sell.button', app: 'ops.packages.sell.button' },
    branchPromotions: { site: 'branches.promotions.title', app: 'catalog.branches.promotions.title' },
    addPromotion: { site: 'branches.promotions.add', app: 'catalog.branches.promotions.add' },
    firstVisitDiscount: { site: 'branches.promotions.type.firstVisitDiscount', app: 'catalog.branches.promotions.type.firstVisitDiscount' },
    everyNth: { site: 'branches.promotions.type.freeAfterNVisits', app: 'catalog.branches.promotions.type.freeAfterNVisits' },
    stopPromotion: { site: 'branches.promotions.deactivate', app: 'catalog.branches.promotions.deactivate' },
    finance: { site: 'dashboard.nav.finance', app: 'ops.menu.finance' },
    cash: both('finance.cash.title'),
    payouts: both('finance.payouts.title'),
    recordPayout: both('finance.payouts.record'),
    reports: { site: 'dashboard.nav.analytics', app: 'ops.menu.reports' },
    masterReviews: { site: 'staff.detail.sections.reviews.title', app: 'manageStaff.staff.detail.sections.reviews.title' },
    clientReviews: both('ratings.reviewRequests.settingsTitle'),
    manageSupplies: both('manageSupplies.title'),
    startShopping: both('manageSupplies.start'),
    finishShopping: both('manageSupplies.finish'),
    aboutBusiness: { site: 'business.profileSettings.heading', app: 'catalog.business.profile.heading' },
    cover: { site: 'business.coverSettings.heading', app: 'catalog.business.cover.heading' },
    contacts: { site: 'business.contactSettings.heading', app: 'catalog.business.contactSettings.heading' },
    audience: { site: 'business.audience.heading', app: 'catalog.business.audience.heading' },
    joinBusiness: { site: 'footer.joinBusiness', app: 'parity.workspaces.joinBusiness' },
    teamRequests: { site: 'dashboard.nav.roleApplications', app: 'ops.menu.roleApplications' },
    daysOffSettings: both('teamSchedule.daysOffSettings'),
    daysOffEnabled: both('manageDaysOff.enabled'),
    whoCancels: { site: 'booking.cancelRequest.settingTitle', app: 'cancelRequest.settingTitle' },
    staffFinance: { site: 'staff.detail.nav.finance', app: 'manageStaff.staff.detail.nav.finance' },
    reopenShift: { site: 'staff.finance.shift.reopen', app: 'manageStaff.staff.finance.shift.reopen' },
    shiftDistance: { site: 'business.shiftLocation.heading', app: 'catalog.business.shiftLocation.heading' },
    digest: both('reports.digest.settings.title'),
    tariff: { site: 'dashboard.nav.billing', app: 'sections.billing' },
    sections: both('sections.title'),
    turnOff: both('sections.turnOff'),

    // The tablet at the entrance (the site only)
    reception: { site: 'receptionOwner.title' },
    tablets: { site: 'receptionOwner.settings' },
    connectTablet: { site: 'receptionOwner.connect' },
    showCode: { site: 'reception.connect.start' },
    addPerson: { site: 'receptionOwner.add' },
    disconnectTablet: { site: 'receptionOwner.disconnect' },
} as const satisfies Record<string, Label>;

export type HelpLabel = keyof typeof HELP_LABELS;

/** A piece of a line: plain words, or the text of a button. */
export type HelpPart = { text: string; label: boolean };
export type HelpTopicView = { id: string; title: string; steps: HelpPart[][]; note: HelpPart[] | null; more: HelpRole | null };
export type HelpView = {
    title: string;
    lead: HelpPart[];
    gives: HelpPoints;
    plan: HelpPoints | null;
    /** A chapter without a topic in this place is left out. */
    chapters: { id: string; title: string; topics: HelpTopicView[] }[];
};

/** Roles with a presentation, and the languages it exists in: a reader of English gets the Russian one and is told so. */
export const HELP_SLIDES_ROLES = ['master', 'administrator', 'owner'] as const satisfies readonly HelpRole[];

/** The presentation of a role on the site, apps/web/public/slides (docs/HELP.md), or null. */
export function helpSlides(role: HelpRole, locale: HelpLocale): `/slides/${'ru' | 'ky'}/kelchi-${string}.pdf` | null {
    return (HELP_SLIDES_ROLES as readonly string[]).includes(role) ? `/slides/${locale === 'ky' ? 'ky' : 'ru'}/kelchi-${role}.pdf` : null;
}

export function isHelpRole(value: string): value is HelpRole {
    return (HELP_ROLES as readonly string[]).includes(value);
}

function lineOf(line: HelpLine | undefined, place: HelpPlace): string | null {
    if (line === undefined) return null;
    return typeof line === 'string' ? line : line[place] ?? null;
}

/** The names of the buttons a line mentions. */
export function helpLabelsOf(line: string): string[] {
    return [...line.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
}

function partsOf(line: string, place: HelpPlace, textOf: (key: string) => string): HelpPart[] {
    return line.split(/(\{\w+\})/).filter(Boolean).map((piece) => {
        const name = /^\{(\w+)\}$/.exec(piece)?.[1];
        if (!name) return { text: piece, label: false };
        const key = (HELP_LABELS as Record<string, Label>)[name]?.[place];
        return { text: key ? textOf(key) : name, label: true };
    });
}

/** The instruction of one role as it is shown in `place`; `textOf` is the t() of that place. */
export function helpGuide(role: HelpRole, locale: HelpLocale, place: HelpPlace, textOf: (key: string) => string): HelpView {
    const guide = TEXTS[locale][role];
    const parts = (line: string) => partsOf(line, place, textOf);
    const topicOf = (id: string): HelpTopicView[] => {
        const topic = guide.topics.find((one) => one.id === id);
        const steps = (topic?.steps ?? []).map((line) => lineOf(line, place)).filter((line): line is string => !!line);
        if (!topic || !steps.length) return [];
        const note = lineOf(topic.note, place);
        return [{ id, title: topic.title, steps: steps.map(parts), note: note ? parts(note) : null, more: topic.more ?? null }];
    };
    return {
        title: guide.title,
        lead: parts(lineOf(guide.lead, place) ?? ''),
        gives: guide.gives,
        plan: guide.plan ?? null,
        chapters: HELP_CHAPTERS[role].map(([id, topics]) => ({ id, title: guide.chapters[id], topics: topics.flatMap(topicOf) })).filter(({ topics }) => topics.length > 0),
    };
}

/** The raw texts: for the index page and the tests. */
export function helpTexts(locale: HelpLocale): HelpTexts {
    return TEXTS[locale];
}
