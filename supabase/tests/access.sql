-- Who can do what after both 20261224 protection migrations. Run on a throwaway copy of the schema, as postgres.
insert into auth.users(id,email) values ('11111111-1111-1111-1111-111111111111','a@example.test'),('22222222-2222-2222-2222-222222222222','b@example.test') on conflict do nothing;
create or replace function pg_temp.t(who text, uid text, label text, want text, stmt text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claim.sub', uid, true);
  begin
    execute format('set local role %I', who);
    execute stmt; get diagnostics n = row_count; got := 'rows ' || n;
  exception when insufficient_privilege then got := 'denied'; when others then got := 'error ' || sqlerrm; end;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label || case when got = want then '' else ' -> ' || got || ', wanted ' || want end;
end $$;
\set a '11111111-1111-1111-1111-111111111111'
\set b '22222222-2222-2222-2222-222222222222'
begin;
select pg_temp.t('authenticated', :'a', 'first sign-in saves the Google connection', 'rows 1', $$select public.save_google_connection('g1')$$);
select pg_temp.t('authenticated', :'a', 'second sign-in replaces it', 'rows 1', $$select public.save_google_connection('g2')$$);
select pg_temp.t('authenticated', :'b', 'another user saves theirs', 'rows 1', $$select public.save_google_connection('gb')$$);
select case when (select string_agg(o.google_refresh_token, ',' order by c.email) from public.user_credentials c, public.open_connection(c.user_id) o) = 'g2,gb' then 'ok   ' else 'FAIL ' end || 'each token landed in its own row';
select pg_temp.t('anon', '', 'signed-out visitor cannot save a connection', 'denied', $$select public.save_google_connection('x')$$);
select pg_temp.t('authenticated', :'a', 'browser cannot read ' || c, 'denied', format('select %I from public.user_credentials', c)) from unnest(array['google_refresh_token','xero_refresh_token','quickbooks_refresh_token','*']) c where c <> '*';
select pg_temp.t('authenticated', :'a', 'browser cannot select every column', 'denied', 'select * from public.user_credentials');
select pg_temp.t('authenticated', :'a', 'Settings reads what it needs, own row only', 'rows 1', 'select xero_expense_account, xero_income_account, quickbooks_expense_account, quickbooks_income_account, xero_tenant_id, xero_connected, qb_realm_id, quickbooks_connected from public.user_credentials');
select pg_temp.t('authenticated', :'a', 'Home and Workspaces read what they need', 'rows 1', 'select folder_mapping, user_spreadsheet_id, root_folder_id, xero_connected, quickbooks_connected from public.user_credentials');
select pg_temp.t('authenticated', :'a', 'account codes can be saved', 'rows 1', format($$update public.user_credentials set xero_expense_account='430', quickbooks_income_account='1' where user_id=%L$$, :'a'));
select pg_temp.t('authenticated', :'a', 'another user''s codes cannot be changed', 'rows 0', format($$update public.user_credentials set xero_expense_account='430' where user_id=%L$$, :'b'));
select pg_temp.t('authenticated', :'a', 'browser cannot write a token', 'denied', $$update public.user_credentials set xero_refresh_token='x'$$);
select pg_temp.t('authenticated', :'a', 'browser cannot insert a row', 'denied', format($$insert into public.user_credentials(user_id, google_refresh_token) values (%L,'x')$$, :'a'));
select pg_temp.t('authenticated', :'a', 'browser cannot delete the row', 'denied', 'delete from public.user_credentials');
update public.user_credentials set xero_refresh_token='x', xero_tenant_id='t', quickbooks_refresh_token='q', qb_realm_id='r';
select pg_temp.t('authenticated', :'a', 'connected flags follow the tokens', 'rows 1', 'select 1 from public.user_credentials where google_connected and xero_connected and quickbooks_connected');
select pg_temp.t('authenticated', :'a', 'disconnect ' || p, 'rows 1', format('select public.disconnect_provider(%L)', p)) from unnest(array['google','xero','quickbooks']) p;
select case when (select bool_and(case when user_id = :'a' then not (google_connected or xero_connected or quickbooks_connected) else google_connected and xero_connected and quickbooks_connected end) from public.user_credentials) then 'ok   ' else 'FAIL ' end || 'only the caller was disconnected';
select pg_temp.t('service_role', '', 'workflows still read tokens', 'rows 2', 'select google_refresh_token, xero_refresh_token, quickbooks_refresh_token from public.user_credentials');
select pg_temp.t('service_role', '', 'workflows still save renewed tokens', 'rows 2', $$update public.user_credentials set xero_refresh_token='n', quickbooks_refresh_token='n'$$);
insert into public.profiles(user_id, email) select id, email from auth.users on conflict do nothing;
select pg_temp.t('authenticated', :'a', 'agreement is recorded', 'rows 1', $$select public.accept_terms('v1')$$);
select case when (select count(*) from public.profiles where terms_version = 'v1' and terms_accepted_at is not null) = 1 then 'ok   ' else 'FAIL ' end || 'for the caller only';
select pg_temp.t('anon', '', 'signed-out visitor denied: ' || x, 'denied', format('select 1 from public.%I', x)) from unnest(array['user_credentials','alert_dismissals','audit_events','feedback','invoices','ledger_entries','scan_schedules','assistant_usage']) x;
select pg_temp.t('authenticated', :'a', 'browser cannot touch the message counter', 'denied', 'delete from public.assistant_usage');
select case when command not like '%FAKE%' and command like '%jsonb_build_object(''Content-Type'', ''application/json'', ''x-cron-secret'', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = ''cron_secret''))%' and (select secret from vault.secrets) = 'FAKE-key_1+/=' then 'ok   ' else 'FAIL ' end || 'scheduled-scan key moved to the vault' from cron.job where jobname = 'run-scheduled-scans';
rollback;
