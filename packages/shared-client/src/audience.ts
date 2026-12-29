/**
 * «Для кого» (docs/AUDIENCE_SPLIT.md): salons and services for women, for men or for everyone, and the
 * side a client picked. The client's choice is a visibility filter, never a booking rule. Shared by the
 * website and the app so both apply the same rule.
 */

/** The side a client looks for services for. */
export type ClientAudience = 'women' | 'men';

/**
 * What a client answered to «Кому»: a side, or `all` for «Всем». This is what profiles.audience, the cookie and SecureStore
 * kezek_audience hold; nothing there means that the client has not chosen yet.
 */
export type AudienceChoice = ClientAudience | 'all';

/** Who a salon or a service is for (businesses.audience, services.audience). */
export type BusinessAudience = ClientAudience | 'all';

export const CLIENT_AUDIENCES: readonly ClientAudience[] = ['women', 'men'];
export const BUSINESS_AUDIENCES: readonly BusinessAudience[] = ['women', 'men', 'all'];

/** Cookie (website) and SecureStore key (app) of a guest's choice. */
export const AUDIENCE_STORAGE_KEY = 'kezek_audience';

export function isClientAudience(value: unknown): value is ClientAudience {
    return value === 'women' || value === 'men';
}

export function isAudienceChoice(value: unknown): value is AudienceChoice {
    return isClientAudience(value) || value === 'all';
}

/** The side a choice filters by; «Всем» and no choice filter nothing. */
export function sideOfChoice(choice: AudienceChoice | null): ClientAudience | null {
    return choice === 'all' ? null : choice;
}

export function isBusinessAudience(value: unknown): value is BusinessAudience {
    return value === 'women' || value === 'men' || value === 'all';
}

/** A stored or received value as a business audience; anything unknown (an older server) is `all`. */
export function toBusinessAudience(value: unknown): BusinessAudience {
    return isBusinessAudience(value) ? value : 'all';
}

/** The other side, for «show services for men» when the salon is for men. */
export function otherAudience(value: ClientAudience): ClientAudience {
    return value === 'women' ? 'men' : 'women';
}

/** The effective audience of a service: the salon's when it is not `all`, else the service's own. */
export function effectiveServiceAudience(business: unknown, service: unknown): BusinessAudience {
    const salon = toBusinessAudience(business);
    return salon === 'all' ? toBusinessAudience(service) : salon;
}

/** Whether something for `audience` is shown to a client who picked `choice` (null = not chosen: all). */
export function audienceVisibleTo(audience: unknown, choice: ClientAudience | null | undefined): boolean {
    if (!choice) return true;
    const value = toBusinessAudience(audience);
    return value === 'all' || value === choice;
}

/**
 * The side to filter by while the client looks at one master (the master's link, a tap on the card). They asked for this
 * person, so a master with nothing for the chosen side is shown with everything they do: the page never says that somebody
 * who works there has no services (B-109). `masterServices` are the audiences of the services the master does.
 */
export function sideForMaster(masterServices: readonly unknown[], choice: ClientAudience | null): ClientAudience | null {
    return masterServices.length === 0 || masterServices.some((value) => audienceVisibleTo(value, choice)) ? choice : null;
}

/**
 * The side a salon is for when a client of `choice` has nothing to book there: the salon's own side, or
 * the only side its services are for. Null when the salon has something for `choice` or is mixed.
 */
export function salonSideFor(
    businessAudience: unknown,
    serviceAudiences: readonly unknown[],
    choice: ClientAudience | null | undefined,
): ClientAudience | null {
    if (!choice) return null;
    if (serviceAudiences.some((value) => audienceVisibleTo(value, choice))) return null;
    const salon = toBusinessAudience(businessAudience);
    if (salon !== 'all') return salon;
    const sides = new Set(serviceAudiences.map(toBusinessAudience).filter(isClientAudience));
    return sides.size === 1 ? [...sides][0] : null;
}

/**
 * Whether a salon page offers «Женщинам / Мужчинам / Всем»: when it has services for both sides, or when the client's
 * choice hides some of its services. A men-only barbershop shows no switch to a man (audit U11): «Женщинам»
 * there would lead to an empty list.
 */
export function audienceSwitchUseful(serviceAudiences: readonly unknown[], choice: ClientAudience | null | undefined): boolean {
    const sides = new Set(serviceAudiences.map(toBusinessAudience).filter(isClientAudience));
    if (sides.size === 2) return true;
    return serviceAudiences.some((value) => !audienceVisibleTo(value, choice));
}
