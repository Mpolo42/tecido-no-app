-- Keep the existing owner, MFA, target checks, advisory lock and hourly quota.
-- The same recipient may receive a replacement OTP after one minute.
create or replace function private.admin_invite_start(p_email text)
returns uuid language plpgsql volatile security definer set search_path = ''
as $$
declare
  address text;
  attempt uuid;
  owner_email text;
begin
  if not private.superadmin_access() then raise insufficient_privilege; end if;
  address:=private.admin_address(p_email);
  if address is null then return null; end if;
  perform pg_advisory_xact_lock(1787593302,3190532);
  if exists(select from auth.users u where lower(u.email)=address and
        (u.email_confirmed_at is not null or u.invited_at is null or u.deleted_at is not null
         or u.banned_until>now() or u.is_anonymous or u.is_sso_user
         or exists(select from private.admin_users where user_id=u.id)
         or exists(select from private.portal_links where user_id=u.id)
         or exists(select from private.training_reviewers where user_id=u.id)))
    or exists(select from private.admin_invitations where target_email=address and created_at>now()-interval '60 seconds')
    or (select count(*) from private.admin_invitations where created_at>now()-interval '1 hour')>=10
  then return null; end if;
  select u.email into strict owner_email from auth.users u where u.id=auth.uid();
  delete from private.admin_invitations where created_at<now()-interval '1 day';
  insert into private.admin_invitations(actor_id,actor_email,target_email)
    values(auth.uid(),owner_email,address) returning id into attempt;
  insert into private.admin_events(actor_id,actor_email,target_email,action)
    values(auth.uid(),owner_email,address,'invite_requested');
  return attempt;
end $$;
