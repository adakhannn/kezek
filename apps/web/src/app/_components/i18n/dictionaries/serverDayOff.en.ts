// Server messages of the staff day-off picks (day-off CONTRACT §4, §7.1; FE-10): each value is the exact Russian text a
// service returns in an API response, or a pattern of it with {placeholders}; ky and en translate it. Not part of the
// client bundle: only src/lib/serverMessages.ts and src/lib/dayOff/* import these.
export const serverDayOffEn = {
    'server.dayOff.unavailable': 'Picking days off is not available yet.',
    'server.dayOff.disabled': 'Picking days off is turned off in this business.',
    'server.dayOff.forbidden': 'You have no access to this staff member\'s days off.',
    'server.dayOff.notFound': 'Day off not found. Refresh the page.',
    'server.dayOff.invalid': 'Check the date of the day off.',
    'server.dayOff.modeFixed': 'Your days off are set by your manager.',
    'server.dayOff.past': 'This day has already passed.',
    'server.dayOff.frozen': 'This week is already closed. Only a manager can change the day off.',
    'server.dayOff.notOpen': 'Picking for this week opens on {date} at {time}.',
    'server.dayOff.notWorkingDay': 'You are not scheduled to work on this day.',
    'server.dayOff.quota.one': 'You have already picked {quota} day off this week — no more are allowed.',
    'server.dayOff.quota.few': 'You have already picked {quota} days off this week — no more are allowed.',
    'server.dayOff.quota.many': 'You have already picked {quota} days off this week — no more are allowed.',
    'server.dayOff.taken': 'This day is already taken: {name}.',
    'server.dayOff.hasBookings': 'There is already a booking on this day. Ask your manager to move it.',
    'server.dayOff.stale': 'The schedule has just changed. Refresh the screen and try again.',
    'server.dayOff.overlap': 'The master has a picked day off on {dates}. Remove it first.',
    'server.dayOff.occupied': 'Someone in this branch group is already off on these days. Confirm to assign over the rule.',
    'server.dayOff.busy': 'Too many requests right now. Try again in a few seconds.',
    'server.dayOff.failed': 'Could not save the day off. No changes were made.',
    'server.dayOff.invalidWeekStart': 'A week must start on a Monday.',
    'server.dayOff.invalidProfile': 'Choose the mode «Fixed» or «Picks themselves» and a limit from 0 to 7.',
} as const;
