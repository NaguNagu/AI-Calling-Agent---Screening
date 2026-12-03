-- Campaigns are no longer only for job screening: each campaign says what it is for,
-- and has its own opening line. The voice agent no longer adds four fixed interview
-- questions; it asks only the campaign's own questions.

alter table public.campaigns add column if not exists purpose text not null default 'other';
alter table public.campaigns add column if not exists call_opening text;
alter table public.campaigns drop constraint if exists campaigns_purpose_check;
alter table public.campaigns add constraint campaigns_purpose_check check (purpose in
  ('sales_leads', 'customer_feedback', 'appointments', 'payment_reminder', 'event_invite', 'recruitment', 'other'));

-- Existing campaigns were job screenings that relied on the four fixed questions.
-- Keep them working exactly as before by giving each one those questions explicitly.
do $$
declare c record;
begin
  for c in select id, workspace_id from public.campaigns where purpose = 'other' and call_opening is null loop
    update public.campaigns
      set purpose = 'recruitment',
          call_opening = 'I am calling about a job opportunity and have a few quick questions for you.'
      where id = c.id;
    update public.screening_questions set sort_order = sort_order + 4 where campaign_id = c.id;
    insert into public.screening_questions (campaign_id, workspace_id, question_text, sort_order, required, is_active)
    select c.id, c.workspace_id, q.text, q.ord, true, true
    from (values
      ('What date and time would be convenient for you for an interview?', 0),
      ('Would you prefer a face-to-face interview or a virtual interview?', 1),
      ('What is your last working day, or your notice period?', 2),
      ('What is the main reason you are looking for a job change?', 3)
    ) as q(text, ord)
    where not exists (select 1 from public.screening_questions s where s.campaign_id = c.id and s.question_text = q.text);
  end loop;
end $$;
