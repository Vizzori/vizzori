-- The journal of the core. The account `vizzori_core` adds to it and reads it, and nothing more:
-- what was decided and what came out cannot be rewritten, not even by the core.
create schema core;

-- One row for each time that a core begins to lead. The newest one leads.
create table core.shifts (
  number integer generated always as identity primary key,
  at timestamptz not null default clock_timestamp()
);

create table core.tasks (
  number integer generated always as identity primary key,
  -- What is worked on, in the words of whoever asks for it. The same work gives the same task.
  work text not null unique check (work <> ''),
  at timestamptz not null default clock_timestamp()
);

create table core.entries (
  task integer not null references core.tasks,
  number integer not null check (number > 0),
  at timestamptz not null default clock_timestamp(),
  entry jsonb not null check (entry ? 'kind'),
  primary key (task, number)
);

-- A task ends once. It is also how the open ones are found.
create unique index closed_once on core.entries (task) where entry ->> 'kind' = 'closed';

grant usage on schema core to vizzori_core;
grant select, insert on core.shifts, core.tasks, core.entries to vizzori_core;
