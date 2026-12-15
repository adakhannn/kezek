-- The tariff «Салон» is now «Команда» (en “Team”): Kezek is not only for salons (owner's decision, 15 December 2026;
-- docs/GLOSSARY.md). Display names only: the code stays 'salon', prices, limits, features and subscriptions are untouched.
-- A name edited by hand in the meantime is left alone.
--
-- Rollback:
--   update public.billing_plans set name_ru = 'Салон', name_ky = 'Салон', name_en = 'Salon', updated_at = now()
--    where code = 'salon' and name_ru = 'Команда';
begin;
set local lock_timeout = '5s';
update public.billing_plans
   set name_ru = 'Команда', name_ky = 'Команда', name_en = 'Team', updated_at = now()
 where code = 'salon' and name_ru = 'Салон';
commit;
