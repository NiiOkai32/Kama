-- Additive upgrade: existing Duet commands and payment logic remain intact.
alter table public.duet_rooms
  add column if not exists host_answer text check (char_length(host_answer) <= 1200),
  add column if not exists guest_answer text check (char_length(guest_answer) <= 1200);

create or replace function public.duet_clear_answers() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.card_id is distinct from old.card_id or new.status = 'closed' then
    new.host_answer := null; new.guest_answer := null;
  end if;
  return new;
end;
$$;
revoke all on function public.duet_clear_answers() from public, anon, authenticated;
create trigger duet_clear_answers before update on public.duet_rooms
for each row execute function public.duet_clear_answers();

create or replace function public.duet_answer(p_actor uuid, p_action text, p_room uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r public.duet_rooms%rowtype; answer text;
begin
  -- Reuse room membership, expiry and entitlement checks, and its row lock.
  perform public.duet_command(p_actor, 'status', p_room, '{}'::jsonb);
  select * into strict r from public.duet_rooms where id=p_room for update;
  if p_action <> 'answer' or r.card_id is null
    or coalesce(p_payload->>'card_id','') <> r.card_id::text then
    raise exception 'This card changed. Use the current card.' using errcode='40001';
  end if;
  if not r.host_ready or not r.guest_ready then
    raise exception 'Both players must be ready.' using errcode='42501';
  end if;
  if r.outcome is not null then
    raise exception 'This round is finished. Draw another card.' using errcode='22023';
  end if;
  answer := btrim(p_payload->>'text');
  if jsonb_typeof(p_payload->'text') is distinct from 'string'
    or char_length(coalesce(answer,'')) not between 1 and 1200 then
    raise exception 'Write an answer of 1 to 1200 characters.' using errcode='22023';
  end if;
  update public.duet_rooms set
    host_answer=case when host_id=p_actor then answer else host_answer end,
    guest_answer=case when guest_id=p_actor then answer else guest_answer end,
    revision=revision+1, updated_at=now()
    where id=p_room returning * into r;
  return jsonb_build_object('room',to_jsonb(r)-'invite_hash','server_now',now());
end;
$$;
revoke all on function public.duet_answer(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.duet_answer(uuid,text,uuid,jsonb) to service_role;
