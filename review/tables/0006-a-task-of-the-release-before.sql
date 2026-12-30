-- The release before 0004 does not know what a task may cost as a field, and it can be put back at any
-- time. So the field may be empty. Then the first entry of the task says it, or else nobody does, and
-- the task counts with all that may be spent in a day.
alter table core.tasks alter column micro_dollars drop not null;
