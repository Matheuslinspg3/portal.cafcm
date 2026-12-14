-- Run on a disposable Supabase database with the recruitment migrations.
begin;
do $$
declare
  campaign uuid;
  view_key uuid;
  path text;
  payload jsonb := '{"name":"Teste Talentos","phone":"+55 (13) 99999-0000","email":"talent-test@example.invalid",
    "city":"Santos","neighborhood":"Centro","education":"Ensino médio completo","interest":"Logística","consent":"2026-12-14"}';
  person uuid;
  report jsonb;
begin
  assert not has_table_privilege('anon','public.talent_views','select');
  assert not has_table_privilege('authenticated','public.talent_registrations','insert');
  assert not has_function_privilege('authenticated','public.talent_register(uuid,jsonb,text,integer)','execute');
  assert not has_function_privilege('anon','public.talent_open(text,jsonb)','execute');
  assert (select not public from storage.buckets where id = 'cafcm-recruitment');
  assert public.talent_rate_limit('test-key',1);
  assert not public.talent_rate_limit('test-key',1);

  insert into public.talent_campaigns (name,slug,channel,city)
    values ('Campanha de teste','test-talentos','Escola','Santos') returning id into campaign;
  assert public.talent_open('sem-campanha','{}') is null;
  for n in 1..3 loop
    view_key := (public.talent_open(case when n = 2 then null else 'test-talentos' end,
                 '{"utm_source":"Feira"}')->>'viewId')::uuid;
    path := 'talentos/' || view_key || '/' || gen_random_uuid() || '.pdf';
    insert into storage.objects(bucket_id,name) values ('cafcm-recruitment',path);
    if n = 2 then
      update public.candidates set status='contacted' where id=person;
      payload := payload || '{"name":"Não alterar","phone":"13999990000","email":"TALENT-TEST@example.invalid"}';
    elsif n = 3 then
      payload := payload || '{"email":"outro-talento@example.invalid"}';
    end if;
    assert public.talent_register(view_key,payload,path,1024) = 'saved';
    assert public.talent_register(view_key,payload,path,1024) = 'received';
    if n = 1 then
      select candidate_id into person from public.talent_registrations where view_id=view_key;
    end if;
  end loop;
  assert (select count(*)=2 from public.talent_registrations where candidate_id=person);
  assert (select status='contacted' and full_name='Teste Talentos' from public.candidates where id=person);
  assert (select count(*)=2 from public.candidate_documents where candidate_id=person);
  assert (select count(*)=2 from public.talent_candidates(null,null,campaign::text,'99999',null,'santos',true,0,25));
  assert (select count(*)=1 from public.talent_candidates(null,null,'direct','Teste Talentos','contacted',null,true,0,25));
  report := public.talent_dashboard(null,null,campaign::text);
  assert report->>'candidates'='2' and report#>>'{campaigns,0,entries}'='2';
  assert report#>>'{campaigns,0,visits}'='2' and report#>>'{campaigns,0,converted}'='2';
  assert public.talent_dashboard('2100-01-01',null,campaign::text)->>'candidates'='0';
  view_key := (public.talent_open('test-talentos','{}')->>'viewId')::uuid;
  update public.talent_campaigns set active=false where id=campaign;
  assert public.talent_open('test-talentos','{}') is null;
  assert public.talent_register(view_key,payload,path,1024)='expired';
end $$;
rollback;
