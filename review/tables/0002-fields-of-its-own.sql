-- The code is not released, and no journal with real data exists. So this file changes the tables and
-- has no way for rows that are there: on a database that holds any it fails and changes nothing. After
-- the first release a file must bring the old rows along.

-- What is worked on, each part of it a field of its own: who asks for all tasks of a pull request or of
-- a repository must not have to cut them out of a text. All else about how a task began is in its
-- first entry.
alter table core.tasks
  drop column work,
  -- The code host, such as code.example.
  add column host text not null check (host <> ''),
  -- By the identifier the code host gives it. Its name can change, and can say too much.
  add column repository text not null check (repository <> ''),
  -- What it is about in there, such as pull-42.
  add column subject text not null check (subject <> ''),
  -- In which state, such as the hash of a commit.
  add column version text not null check (version <> ''),
  -- The first task for this version, or a later one. What may lead to a later one says journal.ts.
  add column attempt integer not null check (attempt > 0),
  add unique (host, repository, subject, version, attempt);

-- A core that lost its connection goes on in a new row, with a new tag. A run is known outside by the
-- tag of the row in which it was planned: after a restore from a backup the numbers here come again,
-- and whoever did the work must not take a new run for one they had before.
alter table core.shifts
  add column core text not null check (core <> ''),
  add column tag text not null unique check (tag <> '');

-- In which form it was written: a release leaves alone what a later one wrote in another form. And in
-- which shift: between two of them nobody knows how long nothing worked.
alter table core.entries
  add column form integer not null check (form > 0),
  add column shift integer not null references core.shifts;

-- Who a person is. The journal names them only by the id, which says nothing about them. So a name can
-- be changed here, and emptied, and the journal stays as it is.
create table core.people (
  id text primary key,
  account text unique,
  name text,
  at timestamptz not null default clock_timestamp()
);

grant select, insert, update (account, name) on core.people to vizzori_core;

-- So that the core can see whether the tables are those that its release needs.
grant usage on schema vizzori to vizzori_core;
grant select on vizzori.table_files to vizzori_core;
