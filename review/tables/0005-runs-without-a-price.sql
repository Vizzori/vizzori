-- After a restart the core asks again what runs cost that ended without a price, also in tasks that are
-- over. Most runs have one, so without this it would read every entry there ever was.
create index without_a_price on core.entries (task)
  where entry ->> 'kind' = 'ended' and not (entry -> 'outcome' ? 'microDollars');
