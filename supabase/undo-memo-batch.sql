-- Apply after sync-schema.sql, before deploying the client that calls this RPC.
begin;

select id, content, category, priority, tags, "createdAt", "targetDate",
       completed, "userId", folder, "order", "deletedAt", "updatedAt"
from public.memos limit 0;

create or replace function public.undo_memo_batch(expected_rows jsonb, original_inbox jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor text := auth.uid()::text;
  memo_keys constant text[] := array[
    'id', 'content', 'category', 'priority', 'tags', 'createdAt', 'targetDate',
    'completed', 'userId', 'folder', 'order', 'deletedAt', 'updatedAt'
  ];
  inbox public.memos;
  locked record;
  saved jsonb;
  actual jsonb;
  undo_target jsonb;
  visible_rows jsonb := '[]'::jsonb;
  affected_rows jsonb;
  batch_size integer;
  can_undo boolean := true;
  already_undone boolean := true;
  undo_version bigint;
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if jsonb_typeof(expected_rows) is distinct from 'array' then
    raise exception 'invalid memo batch' using errcode = '22023';
  end if;
  batch_size := jsonb_array_length(expected_rows);

  if batch_size = 0 or exists (
    select 1 from jsonb_array_elements(expected_rows) as item(memo)
    where not (item.memo ?& memo_keys)
       or item.memo->>'userId' is distinct from actor
       or item.memo->>'updatedAt' is null
       or item.memo->>'deletedAt' is not null
  ) or batch_size <> (
    select count(distinct expected.id)
    from jsonb_populate_recordset(null::public.memos, expected_rows) as expected
  ) then
    raise exception 'invalid memo batch' using errcode = '22023';
  end if;

  if nullif(original_inbox, 'null'::jsonb) is not null then
    inbox := jsonb_populate_record(null::public.memos, original_inbox);
    if not (original_inbox ?& memo_keys) or inbox."userId"::text is distinct from actor
      or inbox."deletedAt" is not null or not exists (
        select 1 from jsonb_populate_recordset(null::public.memos, expected_rows) as expected
        where expected.id = inbox.id and expected."createdAt" = inbox."createdAt"
      ) then
      raise exception 'invalid original inbox' using errcode = '22023';
    end if;
  end if;

  undo_version := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  -- Compare exactly the rows locked by this query. A row that appears later
  -- cannot be counted as a match without first acquiring its lock.
  for locked in
    select memo as current_row, expected as saved_row
    from jsonb_populate_recordset(null::public.memos, expected_rows) as expected
    join public.memos as memo on memo.id = expected.id and memo."userId"::text = actor
    order by memo.id
    for update of memo
  loop
    actual := to_jsonb(locked.current_row);
    saved := to_jsonb(locked.saved_row);
    visible_rows := visible_rows || jsonb_build_array(actual);
    undo_version := greatest(undo_version, (saved->>'updatedAt')::bigint + 1, (saved->>'createdAt')::bigint + 1);

    can_undo := can_undo and not exists (
      select 1 from unnest(memo_keys) as key(name)
      where actual->key.name is distinct from saved->key.name
    );

    -- A retry after a lost reply can recognize the completed batch.
    if inbox.id is not null and actual->>'id' = inbox.id::text then
      undo_target := to_jsonb(inbox);
      already_undone := already_undone and actual->>'deletedAt' is null;
    else
      undo_target := saved;
      already_undone := already_undone and actual->>'deletedAt' is not null
        and actual->>'deletedAt' = actual->>'updatedAt';
    end if;
    already_undone := already_undone
      and ((actual->>'updatedAt')::bigint > (saved->>'updatedAt')::bigint) is true
      and not exists (
        select 1 from unnest(memo_keys) as key(name)
        where key.name not in ('updatedAt', 'deletedAt')
          and actual->key.name is distinct from undo_target->key.name
      );
  end loop;

  if jsonb_array_length(visible_rows) <> batch_size then
    return jsonb_build_object('status', 'conflict', 'rows', visible_rows);
  end if;
  if already_undone then
    return jsonb_build_object('status', 'undone', 'rows', visible_rows);
  end if;
  if not can_undo then
    return jsonb_build_object('status', 'conflict', 'rows', visible_rows);
  end if;

  with changed as (
    update public.memos as memo set
      content = case when memo.id = inbox.id then inbox.content else memo.content end,
      category = case when memo.id = inbox.id then inbox.category else memo.category end,
      priority = case when memo.id = inbox.id then inbox.priority else memo.priority end,
      tags = case when memo.id = inbox.id then inbox.tags else memo.tags end,
      "targetDate" = case when memo.id = inbox.id then inbox."targetDate" else memo."targetDate" end,
      completed = case when memo.id = inbox.id then inbox.completed else memo.completed end,
      folder = case when memo.id = inbox.id then inbox.folder else memo.folder end,
      "order" = case when memo.id = inbox.id then inbox."order" else memo."order" end,
      "deletedAt" = case when memo.id = inbox.id then null else undo_version end,
      "updatedAt" = undo_version
    where memo."userId"::text = actor and memo.id in (
      select expected.id from jsonb_populate_recordset(null::public.memos, expected_rows) as expected
    )
    returning memo.*
  )
  select jsonb_agg(to_jsonb(changed)) into affected_rows from changed;

  if coalesce(jsonb_array_length(affected_rows), 0) <> batch_size then
    raise exception 'incomplete memo undo';
  end if;
  return jsonb_build_object('status', 'undone', 'rows', affected_rows);
end
$$;

revoke all on function public.undo_memo_batch(jsonb, jsonb) from public, anon;
grant execute on function public.undo_memo_batch(jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
