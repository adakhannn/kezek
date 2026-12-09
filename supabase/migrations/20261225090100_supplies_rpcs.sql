-- Supplies («Закупки»), package P1 part 2 of 2: the RPCs (supplies CONTRACT §2, §5; architecture review
-- B1-B6, I1-I12). Tables and helpers are in 20261225090000_supplies.sql; read its header for scoping, the
-- lock order and the clock.
--
-- Every RPC: SECURITY DEFINER, search_path pinned, lock_timeout 5s, EXECUTE for service_role only. The
-- website checks the session and passes the actor; p_staff is the master's own card (null = manager mode,
-- I3). Expected refusals are data ({ok:false, error:'SUPPLY_…', …payload}); only invalid input (22023
-- SUPPLY_INVALID), forbidden (42501 SUPPLY_FORBIDDEN) and not found (P0002 SUPPLY_NOT_FOUND) raise.
-- Results are snake_case jsonb with ok:true. Reads never write (I4).
--
--   supply_board                 the branch list, the current round (synthetic while none), items, settings
--   supply_add_item              add (dedupe on name_key, 200 pending, author = first requester)
--   supply_also_need             «Тоже нужно»: requester + urgency max
--   supply_edit_item             author (pending) or manager; last write wins
--   supply_set_status            marks with a client op id (replays write nothing, B4)
--   supply_update_round          planned date and note
--   supply_start / supply_stop   open <-> shopping
--   supply_finish                done + carry-over into a new current round (B3), retried finish = repeat
--   supply_history / supply_round_detail / supply_suggest
--   update_supply_settings
--   claim_supply_notifications, finish_supply_notification   the outbox worker (as day-off)
--   enqueue_supply_reminders                                  18:00 reminders, 10:00 overdue (booking cron)
--
-- Rollback: drop the functions above with the signatures in the grants block at the end, and the private
-- helpers private.supply_empty_round_json(uuid), private.supply_refusal(text, jsonb),
-- private.supply_staff_can_add(uuid), private.supply_write_refusal(uuid, uuid, text) and
-- private.supply_manager_branch(uuid, uuid, uuid); then 20261225090000's rollback (it ends with
-- `supabase migration repair --status reverted 20261225090100 20261225090000` and the regenerated types).
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------- small private helpers (no grants)
-- The current round as the board shows it before the first write created one (I4).
create function private.supply_empty_round_json(p_branch uuid) returns jsonb
    language sql immutable set search_path = pg_catalog
as $$
    select jsonb_build_object('id', null, 'branch_id', p_branch, 'status', 'open', 'planned_date', null, 'note', null,
        'started_at', null, 'finished_at', null, 'total_amount', null, 'suggested_next_date', null)
$$;

-- A refusal returned as data.
create function private.supply_refusal(p_error text, p_extra jsonb default '{}'::jsonb) returns jsonb
    language sql immutable set search_path = pg_catalog
as $$ select jsonb_build_object('ok', false, 'error', p_error) || coalesce(p_extra, '{}'::jsonb) $$;

-- staff_can_add of a business (on when never saved).
create function private.supply_staff_can_add(p_biz uuid) returns boolean
    language sql stable set search_path = pg_catalog, public
as $$ select coalesce((select s.staff_can_add from public.supply_settings s where s.biz_id = p_biz), true) $$;

-- The refusal of a write on a branch by a role, or null: an inactive branch is read-only (I1); with
-- staff_can_add off every master write is refused (I2).
create function private.supply_write_refusal(p_biz uuid, p_branch uuid, p_role text) returns jsonb
    language sql stable set search_path = pg_catalog, public
as $$
    select case
        when not coalesce((select b.is_active is true from public.branches b where b.id = p_branch and b.biz_id = p_biz), false)
            then private.supply_refusal('SUPPLY_BRANCH_INACTIVE')
        when p_role = 'master' and not private.supply_staff_can_add(p_biz) then private.supply_refusal('SUPPLY_ADD_DISABLED')
    end
$$;

-- The branch of the business for a manager command: P0002 when it is not one, 42501 when the actor is not a manager.
create function private.supply_manager_branch(p_actor uuid, p_biz uuid, p_branch uuid) returns void
    language plpgsql stable set search_path = pg_catalog, public
as $$
begin
    if not exists (select 1 from public.branches b where b.id = p_branch and b.biz_id = p_biz) then
        raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND';
    end if;
    perform private.supply_actor(p_actor, p_biz, p_branch, null);
end;
$$;

revoke all on function private.supply_empty_round_json(uuid), private.supply_refusal(text, jsonb),
    private.supply_staff_can_add(uuid), private.supply_write_refusal(uuid, uuid, text),
    private.supply_manager_branch(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- board
-- p_branch null = the default branch: a manager's first active branch by name; a master's branch of today
-- (a current assignment), else the home branch. Masters see their home branch and current assignments.
create function public.supply_board(p_actor uuid, p_biz uuid, p_branch uuid default null, p_staff uuid default null)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_local jsonb; v_today date; v_role text; v_ids uuid[]; v_branch_id uuid; v_branch public.branches%rowtype;
    v_round public.supply_rounds%rowtype; v_has_round boolean; v_settings public.supply_settings%rowtype;
    v_branches jsonb; v_items jsonb;
begin
    if p_actor is null or p_biz is null then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    v_local := private.supply_local(p_biz);
    v_today := (v_local ->> 'today')::date;
    if p_staff is null then
        if not public.schedule_actor_can_manage(p_actor, p_biz) then
            raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
        end if;
        v_role := 'manager';
        v_ids := array(select b.id from public.branches b where b.biz_id = p_biz);
    else
        if not exists (select 1 from public.staff s where s.id = p_staff and s.biz_id = p_biz and s.user_id = p_actor and s.is_active) then
            raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
        end if;
        v_role := 'master';
        v_ids := private.supply_master_branches(p_biz, p_staff, v_today);
    end if;
    if p_branch is not null then
        select * into v_branch from public.branches where id = p_branch and biz_id = p_biz;
        if not found then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
        if not (p_branch = any(v_ids)) then raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN'; end if;
        v_branch_id := p_branch;
    elsif v_role = 'manager' then
        select b.id into v_branch_id from public.branches b where b.biz_id = p_biz
         order by b.is_active is true desc, b.name, b.id limit 1;
    else
        select a.branch_id into v_branch_id from public.staff_branch_assignments a
          join public.branches b on b.id = a.branch_id and b.biz_id = p_biz and b.is_active
         where a.staff_id = p_staff and a.biz_id = p_biz and a.valid_from <= v_today and (a.valid_to is null or a.valid_to >= v_today)
         order by a.valid_from desc, a.id limit 1;
        if v_branch_id is null then
            select s.branch_id into v_branch_id from public.staff s where s.id = p_staff and s.branch_id = any(v_ids);
        end if;
    end if;
    if v_branch_id is null then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
    select * into v_branch from public.branches where id = v_branch_id;

    select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'is_active', b.is_active is true)
                              order by b.name, b.id), '[]'::jsonb)
      into v_branches from public.branches b where b.biz_id = p_biz and b.id = any(v_ids);

    select * into v_round from public.supply_rounds where branch_id = v_branch_id and biz_id = p_biz and status <> 'done';
    v_has_round := found;
    if v_has_round then
        select coalesce(jsonb_agg(private.supply_item_json(i, p_actor)
                                  order by private.supply_urgency_rank(i.urgency) desc,
                                           case when v_round.status = 'shopping' then i.name_key end, i.created_at, i.id), '[]'::jsonb)
          into v_items from public.supply_items i where i.round_id = v_round.id;
    end if;
    select * into v_settings from public.supply_settings where biz_id = p_biz;

    return jsonb_build_object('ok', true,
        'branches', v_branches, 'branch_id', v_branch_id,
        'round', case when v_has_round then private.supply_round_json(v_round) else private.supply_empty_round_json(v_branch_id) end,
        'items', coalesce(v_items, '[]'::jsonb),
        'settings', jsonb_build_object('staff_can_add', coalesce(v_settings.staff_can_add, true),
                                       'notify_out', coalesce(v_settings.notify_out, true),
                                       'notify_reminders', coalesce(v_settings.notify_reminders, true)),
        'can_manage', v_role = 'manager' and v_branch.is_active is true,
        'can_add', v_branch.is_active is true and (v_role = 'manager' or coalesce(v_settings.staff_can_add, true)),
        'today', v_today, 'time_zone', v_local ->> 'time_zone');
end;
$$;

-- ---------------------------------------------------------------- items
create function public.supply_add_item(p_actor uuid, p_biz uuid, p_branch uuid, p_name text, p_qty text default null,
                                       p_note text default null, p_urgency text default null, p_staff uuid default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_name text := private.supply_clean_text(p_name);
    v_key text := private.supply_name_key(p_name);
    v_qty text := private.supply_clean_text(p_qty);
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
    v_urgency text := coalesce(p_urgency, 'none');
    v_branch public.branches%rowtype; v_role text; v_round public.supply_rounds%rowtype;
    v_item public.supply_items%rowtype; v_count integer;
begin
    if p_actor is null or p_biz is null or p_branch is null or v_name is null or length(v_name) > 80
       or (v_qty is not null and length(v_qty) > 30) or (v_note is not null and length(v_note) > 200)
       or v_urgency not in ('out', 'low', 'none') then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    select * into v_branch from public.branches where id = p_branch and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
    v_role := private.supply_actor(p_actor, p_biz, p_branch, p_staff);
    if v_branch.is_active is not true then return private.supply_refusal('SUPPLY_BRANCH_INACTIVE'); end if;
    if v_role = 'master' and not private.supply_staff_can_add(p_biz) then return private.supply_refusal('SUPPLY_ADD_DISABLED'); end if;
    -- The branch's serialization point (B2): duplicates, the limit and items_out batching are decided under it.
    v_round := private.supply_current_round(p_biz, p_branch, true, p_actor);
    select * into v_item from public.supply_items where round_id = v_round.id and name_key = v_key and status = 'pending';
    if found then
        return private.supply_refusal('SUPPLY_DUPLICATE', jsonb_build_object('item', private.supply_item_json(v_item, p_actor)));
    end if;
    select count(*) into v_count from public.supply_items where round_id = v_round.id and status = 'pending';
    if v_count >= 200 then return private.supply_refusal('SUPPLY_LIMIT', jsonb_build_object('limit', 200)); end if;
    insert into public.supply_items (round_id, biz_id, branch_id, name, name_key, qty, note, urgency, created_by,
                                     created_by_staff, created_by_kind, added_while_shopping)
    values (v_round.id, v_round.biz_id, v_round.branch_id, v_name, v_key, v_qty, v_note, v_urgency, p_actor,
            case when v_role = 'master' then p_staff end, case when v_role = 'master' then 'staff' else 'manager' end,
            v_round.status = 'shopping')
    returning * into v_item;
    insert into public.supply_item_requesters (item_id, user_id) values (v_item.id, p_actor);
    insert into public.supply_log (biz_id, branch_id, round_id, item_id, actor, action, payload)
    values (v_round.biz_id, v_round.branch_id, v_round.id, v_item.id, p_actor, 'added',
            jsonb_build_object('name', v_name, 'urgency', v_urgency));
    if v_urgency = 'out' then
        perform private.supply_enqueue_out(v_round.biz_id, v_round.branch_id, v_round.id, v_item.id, p_actor);
    end if;
    return jsonb_build_object('ok', true, 'item', private.supply_item_json(v_item, p_actor));
end;
$$;

create function public.supply_also_need(p_actor uuid, p_biz uuid, p_item uuid, p_urgency text default null, p_staff uuid default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_item public.supply_items%rowtype; v_round public.supply_rounds%rowtype; v_role text; v_refusal jsonb; v_urgency text;
begin
    if p_actor is null or p_biz is null or p_item is null or (p_urgency is not null and p_urgency not in ('out', 'low', 'none')) then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    select * into v_item from public.supply_items where id = p_item and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
    v_role := private.supply_actor(p_actor, p_biz, v_item.branch_id, p_staff);
    v_refusal := private.supply_write_refusal(p_biz, v_item.branch_id, v_role);
    if v_refusal is not null then return v_refusal; end if;
    -- Lock order (B2): the item's round, then the item, read again.
    select * into v_round from public.supply_rounds where id = v_item.round_id for update;
    select * into v_item from public.supply_items where id = p_item for update;
    if v_round.status = 'done' then return private.supply_refusal('SUPPLY_ROUND_DONE'); end if;
    if v_item.status <> 'pending' then return private.supply_refusal('SUPPLY_NOT_PENDING'); end if;
    -- A repeat by someone who already asked for it changes nothing (I12).
    if exists (select 1 from public.supply_item_requesters r where r.item_id = p_item and r.user_id = p_actor) then
        return jsonb_build_object('ok', true, 'item', private.supply_item_json(v_item, p_actor));
    end if;
    insert into public.supply_item_requesters (item_id, user_id) values (p_item, p_actor);
    v_urgency := case when private.supply_urgency_rank(p_urgency) > private.supply_urgency_rank(v_item.urgency)
                      then p_urgency else v_item.urgency end;
    insert into public.supply_log (biz_id, branch_id, round_id, item_id, actor, action, payload)
    values (v_item.biz_id, v_item.branch_id, v_item.round_id, p_item, p_actor, 'also', jsonb_build_object('urgency', v_urgency));
    if v_urgency = 'out' and v_item.urgency <> 'out' then
        perform private.supply_enqueue_out(v_item.biz_id, v_item.branch_id, v_item.round_id, p_item, p_actor);
    end if;
    update public.supply_items set urgency = v_urgency, updated_at = now() where id = p_item returning * into v_item;
    return jsonb_build_object('ok', true, 'item', private.supply_item_json(v_item, p_actor));
end;
$$;

-- Null p_name / p_urgency keep the value; p_set_qty / p_set_note say whether p_qty / p_note (null clears) apply.
-- Masters edit only their own pending items; managers any pending item. Last write wins.
create function public.supply_edit_item(p_actor uuid, p_biz uuid, p_item uuid, p_name text default null, p_qty text default null,
                                        p_note text default null, p_urgency text default null, p_staff uuid default null,
                                        p_set_qty boolean default false, p_set_note boolean default false)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_item public.supply_items%rowtype; v_round public.supply_rounds%rowtype; v_other public.supply_items%rowtype;
    v_role text; v_refusal jsonb;
    v_name text := private.supply_clean_text(p_name);
    v_qty text := private.supply_clean_text(p_qty);
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
    v_key text; v_urgency text; v_was text;
begin
    if p_actor is null or p_biz is null or p_item is null
       or (p_name is not null and (v_name is null or length(v_name) > 80))
       or (coalesce(p_set_qty, false) and v_qty is not null and length(v_qty) > 30)
       or (coalesce(p_set_note, false) and v_note is not null and length(v_note) > 200)
       or (p_urgency is not null and p_urgency not in ('out', 'low', 'none')) then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    select * into v_item from public.supply_items where id = p_item and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
    v_role := private.supply_actor(p_actor, p_biz, v_item.branch_id, p_staff);
    v_refusal := private.supply_write_refusal(p_biz, v_item.branch_id, v_role);
    if v_refusal is not null then return v_refusal; end if;
    if v_role = 'master' and v_item.created_by is distinct from p_actor then
        raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
    end if;
    select * into v_round from public.supply_rounds where id = v_item.round_id for update;
    select * into v_item from public.supply_items where id = p_item for update;
    if v_round.status = 'done' then return private.supply_refusal('SUPPLY_ROUND_DONE'); end if;
    if v_item.status <> 'pending' then return private.supply_refusal('SUPPLY_NOT_PENDING'); end if;
    v_was := v_item.urgency;
    v_key := case when p_name is not null then private.supply_name_key(v_name) else v_item.name_key end;
    if v_key <> v_item.name_key then
        select * into v_other from public.supply_items
         where round_id = v_item.round_id and name_key = v_key and status = 'pending' and id <> p_item;
        if found then
            return private.supply_refusal('SUPPLY_DUPLICATE', jsonb_build_object('item', private.supply_item_json(v_other, p_actor)));
        end if;
    end if;
    v_urgency := coalesce(p_urgency, v_item.urgency);
    update public.supply_items set
        name = coalesce(v_name, name), name_key = v_key,
        qty = case when coalesce(p_set_qty, false) then v_qty else qty end,
        note = case when coalesce(p_set_note, false) then v_note else note end,
        urgency = v_urgency, updated_at = now()
    where id = p_item returning * into v_item;
    insert into public.supply_log (biz_id, branch_id, round_id, item_id, actor, action, payload)
    values (v_item.biz_id, v_item.branch_id, v_item.round_id, p_item, p_actor, 'edited',
            jsonb_build_object('name', v_item.name, 'urgency', v_urgency));
    if v_urgency = 'out' and v_was <> 'out' then
        perform private.supply_enqueue_out(v_item.biz_id, v_item.branch_id, v_item.round_id, p_item, p_actor);
    end if;
    return jsonb_build_object('ok', true, 'item', private.supply_item_json(v_item, p_actor));
end;
$$;

-- B4 order: input -> the item in p_biz -> the actor -> the op id (a replay returns the current item, even
-- after the round was finished; the same id on another item is 22023) -> gates -> locks -> state.
-- Masters: own item pending <-> removed only (I10). removed/bought/not_found -> pending is the restore/un-mark
-- (SUPPLY_DUPLICATE when another pending item has the name meanwhile, B3).
create function public.supply_set_status(p_actor uuid, p_biz uuid, p_item uuid, p_status text, p_client_op uuid,
                                         p_staff uuid default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_item public.supply_items%rowtype; v_round public.supply_rounds%rowtype; v_other public.supply_items%rowtype;
    v_role text; v_refusal jsonb; v_op_item uuid; v_from text;
begin
    if p_actor is null or p_biz is null or p_item is null or p_client_op is null
       or p_status is null or p_status not in ('pending', 'bought', 'not_found', 'removed') then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    select * into v_item from public.supply_items where id = p_item and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
    v_role := private.supply_actor(p_actor, p_biz, v_item.branch_id, p_staff);
    select o.item_id into v_op_item from public.supply_log o where o.biz_id = p_biz and o.client_op_id = p_client_op;
    if found then
        if v_op_item is distinct from p_item then raise exception using errcode = '22023', message = 'SUPPLY_INVALID'; end if;
        return jsonb_build_object('ok', true, 'item', private.supply_item_json(v_item, p_actor), 'replayed', true);
    end if;
    v_refusal := private.supply_write_refusal(p_biz, v_item.branch_id, v_role);
    if v_refusal is not null then return v_refusal; end if;
    if v_role = 'master' and (v_item.created_by is distinct from p_actor or p_status not in ('pending', 'removed')) then
        raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
    end if;
    select * into v_round from public.supply_rounds where id = v_item.round_id for update;
    select * into v_item from public.supply_items where id = p_item for update;
    -- The same op sent twice at once: the second one waited for the lock and is a replay now.
    select o.item_id into v_op_item from public.supply_log o where o.biz_id = p_biz and o.client_op_id = p_client_op;
    if found then
        if v_op_item is distinct from p_item then raise exception using errcode = '22023', message = 'SUPPLY_INVALID'; end if;
        return jsonb_build_object('ok', true, 'item', private.supply_item_json(v_item, p_actor), 'replayed', true);
    end if;
    if v_round.status = 'done' or v_item.status = 'carried' then return private.supply_refusal('SUPPLY_ROUND_DONE'); end if;
    v_from := v_item.status;
    if v_role = 'master' and v_from not in ('pending', 'removed') then return private.supply_refusal('SUPPLY_NOT_PENDING'); end if;
    if p_status = 'pending' and v_from <> 'pending' then
        select * into v_other from public.supply_items
         where round_id = v_item.round_id and name_key = v_item.name_key and status = 'pending' and id <> p_item;
        if found then
            return private.supply_refusal('SUPPLY_DUPLICATE', jsonb_build_object('item', private.supply_item_json(v_other, p_actor)));
        end if;
    end if;
    if p_status <> v_from then
        update public.supply_items set status = p_status,
            marked_by = case when p_status = 'pending' then null else p_actor end,
            marked_at = case when p_status = 'pending' then null else now() end,
            updated_at = now()
        where id = p_item returning * into v_item;
    end if;
    begin
        insert into public.supply_log (biz_id, branch_id, round_id, item_id, actor, action, payload, client_op_id)
        values (v_item.biz_id, v_item.branch_id, v_item.round_id, p_item, p_actor, 'status',
                jsonb_build_object('from', v_from, 'to', p_status), p_client_op);
    exception
        when unique_violation then
            -- supply_log_client_op: the same op id was used at the same moment for an item of another branch.
            raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end;
    return jsonb_build_object('ok', true, 'item', private.supply_item_json(v_item, p_actor), 'replayed', false);
end;
$$;

-- ---------------------------------------------------------------- round commands (managers)
-- Null p_planned_date with p_set_date clears it («дата не назначена»); the same for the note.
-- p_round (optional, the round the user saw): a round of the branch that is no longer current is
-- SUPPLY_ROUND_DONE, so a date set on a stale board does not overwrite the next round's; null = current.
create function public.supply_update_round(p_actor uuid, p_biz uuid, p_branch uuid, p_planned_date date default null,
                                           p_set_date boolean default false, p_note text default null, p_set_note boolean default false,
                                           p_round uuid default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_today date; v_round public.supply_rounds%rowtype; v_refusal jsonb;
begin
    if p_actor is null or p_biz is null or p_branch is null
       or (coalesce(p_set_note, false) and v_note is not null and length(v_note) > 200) then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    perform private.supply_manager_branch(p_actor, p_biz, p_branch);
    v_refusal := private.supply_write_refusal(p_biz, p_branch, 'manager');
    if v_refusal is not null then return v_refusal; end if;
    v_today := (private.supply_local(p_biz) ->> 'today')::date;
    if coalesce(p_set_date, false) and p_planned_date is not null then
        if p_planned_date < v_today then return private.supply_refusal('SUPPLY_DATE_PAST'); end if;
        if p_planned_date > v_today + 366 then raise exception using errcode = '22023', message = 'SUPPLY_INVALID'; end if;
    end if;
    if p_round is not null then
        v_round := private.supply_current_round(p_biz, p_branch, false, null);
        if v_round.id is distinct from p_round then
            if exists (select 1 from public.supply_rounds r where r.id = p_round and r.branch_id = p_branch and r.biz_id = p_biz) then
                return private.supply_refusal('SUPPLY_ROUND_DONE');
            end if;
            raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND';
        end if;
    end if;
    v_round := private.supply_current_round(p_biz, p_branch, true, p_actor);
    update public.supply_rounds set
        planned_date = case when coalesce(p_set_date, false) then p_planned_date else planned_date end,
        note = case when coalesce(p_set_note, false) then v_note else note end
    where id = v_round.id returning * into v_round;
    insert into public.supply_log (biz_id, branch_id, round_id, actor, action, payload)
    values (p_biz, p_branch, v_round.id, p_actor, 'round_updated',
            jsonb_build_object('planned_date', v_round.planned_date, 'note_set', coalesce(p_set_note, false)));
    return jsonb_build_object('ok', true, 'round', private.supply_round_json(v_round));
end;
$$;

-- Start and stop address the round by the id the user saw (I8): a round of the branch that is no longer
-- current (done) is SUPPLY_ROUND_DONE, an unknown id P0002; null = the current round.
create function public.supply_start(p_actor uuid, p_biz uuid, p_branch uuid, p_round uuid default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_round public.supply_rounds%rowtype; v_refusal jsonb;
begin
    if p_actor is null or p_biz is null or p_branch is null then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    perform private.supply_manager_branch(p_actor, p_biz, p_branch);
    v_refusal := private.supply_write_refusal(p_biz, p_branch, 'manager');
    if v_refusal is not null then return v_refusal; end if;
    v_round := private.supply_current_round(p_biz, p_branch, false, null);
    if p_round is not null and v_round.id is distinct from p_round then
        if exists (select 1 from public.supply_rounds r where r.id = p_round and r.branch_id = p_branch and r.biz_id = p_biz) then
            return private.supply_refusal('SUPPLY_ROUND_DONE');
        end if;
        raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND';
    end if;
    if v_round.id is null then return private.supply_refusal('SUPPLY_EMPTY'); end if;
    if v_round.status = 'shopping' then return jsonb_build_object('ok', true, 'round', private.supply_round_json(v_round)); end if;
    if not exists (select 1 from public.supply_items i where i.round_id = v_round.id and i.status = 'pending') then
        return private.supply_refusal('SUPPLY_EMPTY');
    end if;
    update public.supply_rounds set status = 'shopping', started_at = now(), started_by = p_actor
    where id = v_round.id returning * into v_round;
    insert into public.supply_log (biz_id, branch_id, round_id, actor, action) values (p_biz, p_branch, v_round.id, p_actor, 'started');
    return jsonb_build_object('ok', true, 'round', private.supply_round_json(v_round));
end;
$$;

-- «Отменить закупку»: back to open, marks kept.
create function public.supply_stop(p_actor uuid, p_biz uuid, p_branch uuid, p_round uuid default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_round public.supply_rounds%rowtype; v_refusal jsonb;
begin
    if p_actor is null or p_biz is null or p_branch is null then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    perform private.supply_manager_branch(p_actor, p_biz, p_branch);
    v_refusal := private.supply_write_refusal(p_biz, p_branch, 'manager');
    if v_refusal is not null then return v_refusal; end if;
    v_round := private.supply_current_round(p_biz, p_branch, false, null);
    if p_round is not null and v_round.id is distinct from p_round then
        if exists (select 1 from public.supply_rounds r where r.id = p_round and r.branch_id = p_branch and r.biz_id = p_biz) then
            return private.supply_refusal('SUPPLY_ROUND_DONE');
        end if;
        raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND';
    end if;
    if v_round.id is null then return jsonb_build_object('ok', true, 'round', private.supply_empty_round_json(p_branch)); end if;
    if v_round.status <> 'shopping' then return jsonb_build_object('ok', true, 'round', private.supply_round_json(v_round)); end if;
    update public.supply_rounds set status = 'open', started_at = null, started_by = null
    where id = v_round.id returning * into v_round;
    insert into public.supply_log (biz_id, branch_id, round_id, actor, action) values (p_biz, p_branch, v_round.id, p_actor, 'stopped');
    return jsonb_build_object('ok', true, 'round', private.supply_round_json(v_round));
end;
$$;

-- «Завершить закупку» (B3, I8): the round becomes done first, then the new current round is inserted and
-- one item per name_key of the pending and not_found items is carried into it (a pending row if any, else
-- the oldest not_found; urgency max; requesters merged; every source row -> carried). A finish of a round
-- that is already done (a retry) answers repeat:true.
create function public.supply_finish(p_actor uuid, p_biz uuid, p_branch uuid, p_round uuid default null,
                                     p_total_amount numeric default null, p_next_date date default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_today date; v_round public.supply_rounds%rowtype; v_done public.supply_rounds%rowtype;
    v_new public.supply_rounds%rowtype; v_carried integer; v_refusal jsonb;
begin
    if p_actor is null or p_biz is null or p_branch is null
       or (p_total_amount is not null and (p_total_amount < 0 or p_total_amount > 10000000)) then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    perform private.supply_manager_branch(p_actor, p_biz, p_branch);
    v_round := private.supply_current_round(p_biz, p_branch, false, null);
    if p_round is not null and v_round.id is distinct from p_round then
        select * into v_done from public.supply_rounds where id = p_round and branch_id = p_branch and biz_id = p_biz;
        if not found then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
        if v_round.id is null then
            select * into v_round from public.supply_rounds where branch_id = p_branch and biz_id = p_biz and status <> 'done';
        end if;
        return jsonb_build_object('ok', true, 'repeat', true, 'finished_round', private.supply_history_json(v_done),
            'round', case when v_round.id is null then private.supply_empty_round_json(p_branch) else private.supply_round_json(v_round) end,
            'carried', (select count(*)::int from public.supply_items i where i.round_id = v_done.id and i.status = 'carried'));
    end if;
    v_refusal := private.supply_write_refusal(p_biz, p_branch, 'manager');
    if v_refusal is not null then return v_refusal; end if;
    if v_round.id is null or v_round.status <> 'shopping' then return private.supply_refusal('SUPPLY_NOT_SHOPPING'); end if;
    v_today := (private.supply_local(p_biz) ->> 'today')::date;
    if p_next_date is not null then
        if p_next_date < v_today then return private.supply_refusal('SUPPLY_DATE_PAST'); end if;
        if p_next_date > v_today + 366 then raise exception using errcode = '22023', message = 'SUPPLY_INVALID'; end if;
    end if;
    perform 1 from public.supply_items where round_id = v_round.id order by id for update;

    update public.supply_rounds set status = 'done', finished_at = now(), finished_by = p_actor, total_amount = p_total_amount
    where id = v_round.id returning * into v_round;
    insert into public.supply_rounds (biz_id, branch_id, status, planned_date, created_by)
    values (v_round.biz_id, v_round.branch_id, 'open', p_next_date, p_actor) returning * into v_new;

    with src as (
        select i.* from public.supply_items i where i.round_id = v_round.id and i.status in ('pending', 'not_found')
    ), keep as (
        select distinct on (s.name_key) s.* from src s order by s.name_key, (s.status = 'pending') desc, s.created_at, s.id
    ), top as (
        select s.name_key, (array_agg(s.urgency order by private.supply_urgency_rank(s.urgency) desc))[1] as urgency
        from src s group by s.name_key
    )
    insert into public.supply_items (round_id, biz_id, branch_id, name, name_key, qty, note, urgency, status, created_by,
                                     created_by_staff, created_by_kind, added_while_shopping, carried_from, created_at, updated_at)
    select v_new.id, v_new.biz_id, v_new.branch_id, k.name, k.name_key, k.qty, k.note, t.urgency, 'pending', k.created_by,
           k.created_by_staff, k.created_by_kind, false, k.id, k.created_at, now()
    from keep k join top t on t.name_key = k.name_key
    order by k.name_key;
    get diagnostics v_carried = row_count;

    insert into public.supply_item_requesters (item_id, user_id, created_at)
    select n.id, r.user_id, min(r.created_at)
    from public.supply_items n
    join public.supply_items s on s.round_id = v_round.id and s.status in ('pending', 'not_found') and s.name_key = n.name_key
    join public.supply_item_requesters r on r.item_id = s.id
    where n.round_id = v_new.id
    group by n.id, r.user_id;

    update public.supply_items set status = 'carried', updated_at = now()
    where round_id = v_round.id and status in ('pending', 'not_found');

    -- Items marked «Закончилось» and not sent yet follow their carried copies.
    update public.supply_notification_outbox o set
        round_id = v_new.id,
        payload = jsonb_set(o.payload, '{items}', (
            select coalesce(jsonb_agg(case when n.id is null then x.e else jsonb_set(x.e, '{item_id}', to_jsonb(n.id)) end order by x.ord), '[]'::jsonb)
            from jsonb_array_elements(coalesce(o.payload -> 'items', '[]'::jsonb)) with ordinality x(e, ord)
            left join public.supply_items s on s.id = (x.e ->> 'item_id')::uuid and s.round_id = v_round.id
            left join public.supply_items n on n.round_id = v_new.id and n.name_key = s.name_key)),
        updated_at = now()
    where o.branch_id = p_branch and o.event = 'items_out' and o.status = 'pending';

    insert into public.supply_log (biz_id, branch_id, round_id, actor, action, payload)
    values (p_biz, p_branch, v_round.id, p_actor, 'finished',
            jsonb_build_object('carried', v_carried, 'total_amount', p_total_amount, 'next_round_id', v_new.id, 'next_date', p_next_date));
    return jsonb_build_object('ok', true, 'repeat', false, 'finished_round', private.supply_history_json(v_round),
        'round', private.supply_round_json(v_new), 'carried', v_carried);
end;
$$;

-- ---------------------------------------------------------------- history, suggestions, settings
create function public.supply_history(p_actor uuid, p_biz uuid, p_branch uuid, p_before timestamptz default null, p_limit integer default 20)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_rounds jsonb; v_count integer;
begin
    if p_actor is null or p_biz is null or p_branch is null or p_limit is null or p_limit not between 1 and 50 then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    perform private.supply_manager_branch(p_actor, p_biz, p_branch);
    select coalesce(jsonb_agg(private.supply_history_json(r.rnd) order by r.n) filter (where r.n <= p_limit), '[]'::jsonb),
           count(*)
      into v_rounds, v_count
      from (select x as rnd, row_number() over (order by x.finished_at desc, x.id desc) as n
              from public.supply_rounds x
             where x.branch_id = p_branch and x.biz_id = p_biz and x.status = 'done' and (p_before is null or x.finished_at < p_before)
             order by x.finished_at desc, x.id desc
             limit p_limit + 1) r;
    return jsonb_build_object('ok', true, 'rounds', v_rounds, 'has_more', v_count > p_limit);
end;
$$;

create function public.supply_round_detail(p_actor uuid, p_biz uuid, p_round uuid)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_round public.supply_rounds%rowtype; v_items jsonb;
begin
    if p_actor is null or p_biz is null or p_round is null then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    select * into v_round from public.supply_rounds where id = p_round and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND'; end if;
    perform private.supply_actor(p_actor, p_biz, v_round.branch_id, null);
    select coalesce(jsonb_agg(private.supply_item_json(i, p_actor)
                              order by private.supply_urgency_rank(i.urgency) desc, i.name_key, i.created_at, i.id), '[]'::jsonb)
      into v_items from public.supply_items i where i.round_id = v_round.id;
    return jsonb_build_object('ok', true, 'round', private.supply_history_json(v_round), 'items', v_items);
end;
$$;

-- Names of the business's items of the last 180 days whose key starts with the query (or a word of it does),
-- this branch first, then the most rounds, then the latest; never a name already pending in the current
-- round; the latest spelling per key; at most 8.
create function public.supply_suggest(p_actor uuid, p_biz uuid, p_branch uuid, p_query text default null, p_staff uuid default null)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_key text; v_like text; v_names jsonb;
begin
    if p_actor is null or p_biz is null or p_branch is null or length(coalesce(p_query, '')) > 80 then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    if not exists (select 1 from public.branches b where b.id = p_branch and b.biz_id = p_biz) then
        raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND';
    end if;
    perform private.supply_actor(p_actor, p_biz, p_branch, p_staff);
    v_key := private.supply_name_key(p_query);
    v_like := case when v_key is null then null
                   else replace(replace(replace(v_key, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
    select coalesce(jsonb_agg(c.name order by c.here desc, c.n desc, c.last desc, c.name_key), '[]'::jsonb) into v_names
    from (select i.name_key, count(distinct i.round_id) as n, bool_or(i.branch_id = p_branch) as here, max(i.created_at) as last,
                 (array_agg(i.name order by i.created_at desc, i.id desc))[1] as name
            from public.supply_items i
           where i.biz_id = p_biz and i.status <> 'carried' and i.created_at >= private.supply_now() - interval '180 days'
             and (v_like is null or i.name_key like v_like escape '\' or i.name_key like '% ' || v_like escape '\')
             and not exists (select 1 from public.supply_items p join public.supply_rounds r on r.id = p.round_id
                             where r.branch_id = p_branch and r.status <> 'done' and p.status = 'pending' and p.name_key = i.name_key)
           group by i.name_key
           order by bool_or(i.branch_id = p_branch) desc, count(distinct i.round_id) desc, max(i.created_at) desc, i.name_key
           limit 8) c;
    return jsonb_build_object('ok', true, 'names', v_names);
end;
$$;

-- Null arguments keep the current value.
create function public.update_supply_settings(p_actor uuid, p_biz uuid, p_staff_can_add boolean default null,
                                              p_notify_out boolean default null, p_notify_reminders boolean default null)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_old public.supply_settings%rowtype; v_new public.supply_settings%rowtype; v_existed boolean;
begin
    if p_actor is null or p_biz is null then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    if not exists (select 1 from public.businesses where id = p_biz) then
        raise exception using errcode = 'P0002', message = 'SUPPLY_NOT_FOUND';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
    end if;
    insert into public.supply_settings (biz_id, updated_by) values (p_biz, p_actor) on conflict (biz_id) do nothing;
    v_existed := not found;
    select * into v_old from public.supply_settings where biz_id = p_biz for update;
    update public.supply_settings set
        staff_can_add = coalesce(p_staff_can_add, staff_can_add),
        notify_out = coalesce(p_notify_out, notify_out),
        notify_reminders = coalesce(p_notify_reminders, notify_reminders),
        updated_by = p_actor, updated_at = now()
    where biz_id = p_biz returning * into v_new;
    if not v_existed or (v_new.staff_can_add, v_new.notify_out, v_new.notify_reminders)
                        is distinct from (v_old.staff_can_add, v_old.notify_out, v_old.notify_reminders) then
        insert into public.supply_log (biz_id, actor, action, payload)
        values (p_biz, p_actor, 'settings_changed', jsonb_build_object('staff_can_add', v_new.staff_can_add,
                'notify_out', v_new.notify_out, 'notify_reminders', v_new.notify_reminders));
    end if;
    return jsonb_build_object('ok', true, 'settings', jsonb_build_object('staff_can_add', v_new.staff_can_add,
        'notify_out', v_new.notify_out, 'notify_reminders', v_new.notify_reminders));
end;
$$;

-- ---------------------------------------------------------------- outbox worker (as the day-off outbox)
create function public.claim_supply_notifications(p_limit integer default 20, p_lease_seconds integer default 90, p_id uuid default null)
returns setof public.supply_notification_outbox
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    return query
    update public.supply_notification_outbox o set
        status = 'processing', lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = least(o.attempts + 1, 100), updated_at = now()
    where o.id in (
        select c.id from public.supply_notification_outbox c
        where (p_id is null or c.id = p_id)
          and ((c.status = 'pending' and c.next_attempt_at <= now())
            or (c.status = 'processing' and c.lease_expires_at < now()))
        order by c.next_attempt_at, c.id
        limit p_limit
        for update skip locked)
    returning o.*;
end;
$$;

-- p_outcome: sent | skipped | retry | failed; a retry waits 5 min x 2^(attempt-1), at most 12 h; 8 attempts.
create function public.finish_supply_notification(p_id uuid, p_lease_token uuid, p_outcome text, p_error text default null,
                                                  p_sent_user_ids uuid[] default '{}')
returns text
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_row public.supply_notification_outbox%rowtype; v_status text;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed') then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.supply_notification_outbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease_token then
        raise exception using errcode = '40001', message = 'OUTBOX_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.supply_notification_outbox set
        status = v_status,
        sent_user_ids = (select coalesce(array_agg(distinct u), '{}') from unnest(sent_user_ids || coalesce(p_sent_user_ids, '{}')) u
            where u = any(recipient_user_ids)),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0))) else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        updated_at = now()
    where id = p_id;
    return v_status;
end;
$$;

-- Reminders (CONTRACT §5, I5): from 18:00 local the day before the planned date, reminder_managers to the
-- managers and reminder_staff to the branch's active masters who are not managers (only while
-- staff_can_add); from 10:00 local on any day after the planned date, overdue to the managers. Only rounds
-- not done of active branches with notify_reminders on; once per round and planned date (dedupe key).
-- Returns the number of rows queued.
create function public.enqueue_supply_reminders(p_limit integer default 500)
returns integer
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare r record; v_count integer := 0; v_managers uuid[]; v_masters uuid[]; v_n integer; v_payload jsonb;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    for r in
        select x.*, x.local_now::date as today
        from (select sr.id, sr.biz_id, sr.branch_id, sr.planned_date,
                     coalesce(s.staff_can_add, true) as staff_can_add,
                     private.supply_now() at time zone coalesce(bz.tz, 'Asia/Bishkek') as local_now
                from public.supply_rounds sr
                join public.branches br on br.id = sr.branch_id and br.is_active
                join public.businesses bz on bz.id = sr.biz_id
                left join public.supply_settings s on s.biz_id = sr.biz_id
               where sr.status <> 'done' and sr.planned_date is not null and coalesce(s.notify_reminders, true)) x
        where (x.planned_date = x.local_now::date + 1 and x.local_now::time >= time '18:00'
               and (not exists (select 1 from public.supply_notification_outbox o where o.dedupe_key = 'rm:' || x.id || ':' || x.planned_date)
                    or (x.staff_can_add and not exists (select 1 from public.supply_notification_outbox o
                                                        where o.dedupe_key = 'rs:' || x.id || ':' || x.planned_date))))
           or (x.planned_date < x.local_now::date and x.local_now::time >= time '10:00'
               and not exists (select 1 from public.supply_notification_outbox o where o.dedupe_key = 'od:' || x.id || ':' || x.planned_date))
        order by x.planned_date, x.id
        limit p_limit
    loop
        v_managers := private.day_off_manager_ids(r.biz_id);
        v_payload := jsonb_build_object('planned_date', r.planned_date);
        if r.planned_date = r.today + 1 then
            v_n := private.supply_enqueue(r.biz_id, r.branch_id, r.id, 'reminder_managers', v_payload, v_managers,
                                          'rm:' || r.id || ':' || r.planned_date, now());
            v_count := v_count + v_n;
            if r.staff_can_add then
                select coalesce(array_agg(distinct s.user_id), '{}') into v_masters
                  from public.staff s
                 where s.biz_id = r.biz_id and s.is_active and s.user_id is not null and not (s.user_id = any(v_managers))
                   and r.branch_id = any(private.supply_master_branches(r.biz_id, s.id, r.today));
                v_n := private.supply_enqueue(r.biz_id, r.branch_id, r.id, 'reminder_staff', v_payload, v_masters,
                                              'rs:' || r.id || ':' || r.planned_date, now());
                v_count := v_count + v_n;
            end if;
        else
            v_n := private.supply_enqueue(r.biz_id, r.branch_id, r.id, 'overdue', v_payload, v_managers,
                                          'od:' || r.id || ':' || r.planned_date, now());
            v_count := v_count + v_n;
        end if;
    end loop;
    return v_count;
end;
$$;

-- ---------------------------------------------------------------- grants: service role only
do $$
declare f text;
begin
    foreach f in array array[
        'public.supply_board(uuid, uuid, uuid, uuid)',
        'public.supply_add_item(uuid, uuid, uuid, text, text, text, text, uuid)',
        'public.supply_also_need(uuid, uuid, uuid, text, uuid)',
        'public.supply_edit_item(uuid, uuid, uuid, text, text, text, text, uuid, boolean, boolean)',
        'public.supply_set_status(uuid, uuid, uuid, text, uuid, uuid)',
        'public.supply_update_round(uuid, uuid, uuid, date, boolean, text, boolean, uuid)',
        'public.supply_start(uuid, uuid, uuid, uuid)',
        'public.supply_stop(uuid, uuid, uuid, uuid)',
        'public.supply_finish(uuid, uuid, uuid, uuid, numeric, date)',
        'public.supply_history(uuid, uuid, uuid, timestamptz, integer)',
        'public.supply_round_detail(uuid, uuid, uuid)',
        'public.supply_suggest(uuid, uuid, uuid, text, uuid)',
        'public.update_supply_settings(uuid, uuid, boolean, boolean, boolean)',
        'public.claim_supply_notifications(integer, integer, uuid)',
        'public.finish_supply_notification(uuid, uuid, text, text, uuid[])',
        'public.enqueue_supply_reminders(integer)'] loop
        execute format('revoke all on function %s from public, anon, authenticated', f);
        execute format('grant execute on function %s to service_role', f);
    end loop;
end;
$$;

commit;
