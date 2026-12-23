-- Run after duet-answers.sql inside a transaction, then ROLLBACK.
do $$
declare h uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 r uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); result jsonb;
begin
 insert into auth.users(id) values(h),(g),(outsider);
 insert into public.duet_rooms(id,host_id,guest_id,host_name,guest_name,invite_hash,access_until,free_trial,card_id,card,host_ready,guest_ready)
 values(r,h,g,'Test host','Test guest',repeat('a',64),now()+interval '1 hour',true,c,'{"s":60}',true,true);
 perform public.duet_answer(h,'answer',r,jsonb_build_object('card_id',c,'text','Host answer'));
 result:=public.duet_answer(g,'answer',r,jsonb_build_object('card_id',c,'text','Guest answer'));
 assert result->'room'->>'host_answer'='Host answer';
 assert result->'room'->>'guest_answer'='Guest answer';
 assert not (result->'room' ? 'invite_hash');
 begin
  perform public.duet_answer(outsider,'answer',r,jsonb_build_object('card_id',c,'text','No'));
  raise exception 'Outsider accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform public.duet_answer(h,'answer',r,jsonb_build_object('card_id',gen_random_uuid(),'text','Stale'));
  raise exception 'Stale card accepted';
 exception when serialization_failure then null; end;
 update public.duet_rooms set card_id=gen_random_uuid() where id=r;
 assert (select host_answer is null and guest_answer is null from public.duet_rooms where id=r);
 update public.duet_rooms set host_ready=false where id=r;
 begin
  perform public.duet_answer(h,'answer',r,jsonb_build_object('card_id',(select card_id from public.duet_rooms where id=r),'text','Too early'));
  raise exception 'Unready answer accepted';
 exception when insufficient_privilege then null; end;
 assert not has_function_privilege('anon','public.duet_answer(uuid,text,uuid,jsonb)','execute');
 assert not has_function_privilege('authenticated','public.duet_answer(uuid,text,uuid,jsonb)','execute');
end;
$$;
