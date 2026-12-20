-- Whether a WhatsApp sign-in code was delivered (20261231410000). Rolled back.
begin;
do $$
declare
    h1 text := repeat('a', 64); h2 text := repeat('b', 64);
    function_name text;
begin
    foreach function_name in array array['public.record_whatsapp_code_send(text,text,text,text)', 'public.record_whatsapp_code_statuses(jsonb)'] loop
        assert not has_function_privilege('anon', function_name, 'execute') and not has_function_privilege('authenticated', function_name, 'execute')
            and has_function_privilege('service_role', function_name, 'execute'), function_name;
    end loop;
    assert not has_table_privilege('authenticated', 'public.whatsapp_code_sends', 'select')
        and not has_table_privilege('anon', 'public.whatsapp_code_sends', 'select')
        and not has_table_privilege('service_role', 'public.whatsapp_code_sends', 'insert'), 'table is closed';

    perform public.record_whatsapp_code_send('login', '1234', h1, null);
    perform public.record_whatsapp_code_send('login', '1234', h1, null);
    perform public.record_whatsapp_code_send('profile', '5678', h2, null);
    perform public.record_whatsapp_code_send('login', '0000', null, 'whatsapp_131026');
    assert (select count(*) from public.whatsapp_code_sends where message_hash = h1) = 1, 'one row per message';
    assert (select status from public.whatsapp_code_sends where phone_tail = '0000' and message_hash is null) = 'failed', 'a refusal';

    -- Not delivered, then another message that is no code; a repeat changes nothing.
    assert public.record_whatsapp_code_statuses(jsonb_build_array(
        jsonb_build_object('hash', h1, 'status', 'failed', 'error_code', 'whatsapp_131049'),
        jsonb_build_object('hash', repeat('c', 64), 'status', 'failed', 'error_code', 'whatsapp_1'))) = 1, 'only the code';
    assert public.record_whatsapp_code_statuses(jsonb_build_array(jsonb_build_object('hash', h1, 'status', 'failed'))) = 0, 'a repeat';
    assert (select error_code from public.whatsapp_code_sends where message_hash = h1) = 'whatsapp_131049', 'the reason';

    -- Both at once and a late failure: delivered stays.
    perform public.record_whatsapp_code_statuses(jsonb_build_array(
        jsonb_build_object('hash', h2, 'status', 'failed', 'error_code', 'whatsapp_1'), jsonb_build_object('hash', h2, 'status', 'delivered')));
    perform public.record_whatsapp_code_statuses(jsonb_build_array(jsonb_build_object('hash', h2, 'status', 'failed', 'error_code', 'whatsapp_1')));
    assert (select status = 'delivered' and error_code is null from public.whatsapp_code_sends where message_hash = h2), 'delivered stays';

    update public.whatsapp_code_sends set created_at = now() - interval '31 days' where message_hash = h1;
    perform public.record_whatsapp_code_send('login', '9999', null, 'whatsapp_failed');
    assert not exists (select 1 from public.whatsapp_code_sends where message_hash = h1), '30 days';

    begin
        perform public.record_whatsapp_code_statuses('{}');
        raise exception 'not refused';
    exception when invalid_parameter_value then null;
    end;
end $$;
rollback;
