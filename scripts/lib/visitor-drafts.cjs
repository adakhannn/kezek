// The draft part of 20261231380000_booking_for_other.sql for suites without the booking command: the trigger function,
// its grants and the trigger of each draft table the suite has.
const visitorTriggerSql = (read, tables = ['assistant_booking_drafts']) => {
    const source = read('20261231380000_booking_for_other.sql');
    const start = source.indexOf('create function private.assistant_draft_forget_visitor()');
    const firstTrigger = source.indexOf('create trigger ', start);
    if (start < 0 || firstTrigger < 0) throw new Error('20261231380000: the draft trigger was not found');
    const triggers = source.slice(firstTrigger).split(/(?=create trigger )/).filter((text) => tables.some((table) => text.includes(`on public.${table}\n`)));
    if (triggers.length !== tables.length) throw new Error('20261231380000: a draft trigger is missing');
    return source.slice(start, firstTrigger) + triggers.join('').replace(/^commit;$/m, '');
};
module.exports = { visitorTriggerSql };
