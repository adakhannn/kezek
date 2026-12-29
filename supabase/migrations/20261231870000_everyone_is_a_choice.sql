-- «Кому: Всем» is a choice of its own (docs/AUDIENCE_SPLIT.md, docs/BUGS.md B-098). profiles.audience held a side, women or men, or
-- NULL, and NULL meant two things at once: «has not chosen yet» and «chose «Всем»». On another device the page took NULL for «has not
-- chosen», gave the profile the side which that browser remembered, and the choice «Всем» was gone.
--
-- Now the column also takes 'all', which is «Всем»; NULL is only «has not chosen yet». No row is changed: whoever chose «Всем» before
-- has NULL, as somebody who never chose, and gets 'all' from the browser or the app that remembers it, or with the next choice.
-- businesses.audience and services.audience are another matter (whom a place serves) and stay as they are. No function reads
-- profiles.audience.
--
-- ORDER: before the site that writes 'all'; the site of today writes women, men or NULL and goes on working.
-- Rollback, after the site is rolled back:
--   update public.profiles set audience = null where audience = 'all';
--   alter table public.profiles drop constraint profiles_audience_check,
--       add constraint profiles_audience_check check (audience in ('women', 'men'));
-- Tests: scripts/test-audience-split-isolated.cjs.
begin;

set local lock_timeout = '5s';

alter table public.profiles
    drop constraint if exists profiles_audience_check,
    add constraint profiles_audience_check check (audience in ('women', 'men', 'all'));

comment on column public.profiles.audience is
    'Whom the client looks for services for: women, men or all («Всем»); NULL = has not chosen yet, everything is shown. Written by POST /api/profile/audience.';

commit;
