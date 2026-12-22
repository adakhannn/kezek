/** The visit as a calendar file (GET /api/bookings/[id]/calendar): a phone offers to add it to its calendar. */
export function bookingCalendarPath(bookingId: string): string {
    return `/api/bookings/${encodeURIComponent(bookingId)}/calendar`;
}

const paths = {
    link: <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />,
    calendar: <><rect x="4" y="5.5" width="16" height="15" rx="2.5" /><path d="M4 10h16M8.5 3v4M15.5 3v4M12 13v4M10 15h4" /></>,
};

export function UpcomingIcon({ name }: { name: keyof typeof paths }) {
    return (
        <svg aria-hidden="true" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            {paths[name]}
        </svg>
    );
}
