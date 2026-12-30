-- When a core was last seen in its shift. It writes entries only when something happens, so they do not
-- say how long it led after the last one before it died. All that worked in that time was at work.
alter table core.shifts add column seen timestamptz;
-- Of an earlier shift nothing more is known than that it began.
update core.shifts set seen = at;
alter table core.shifts
  alter column seen set default clock_timestamp(),
  alter column seen set not null;

-- This one field changes while the core leads. It says nothing about what was decided.
grant update (seen) on core.shifts to vizzori_core;
