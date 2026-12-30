-- What a task may cost, in millionths of a dollar. It is in its first entry, too. But the money of the day
-- has to be counted also when this release cannot read the entries.
alter table core.tasks add column micro_dollars bigint check (micro_dollars >= 0);
update core.tasks set micro_dollars = (
  select (entry #>> '{terms,microDollars}')::bigint from core.entries where task = tasks.number and entries.number = 1
);
alter table core.tasks alter column micro_dollars set not null;
