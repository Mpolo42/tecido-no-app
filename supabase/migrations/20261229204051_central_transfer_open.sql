-- The hosted import used a temporary, time-limited writer for a specific corpus.
-- Deliberate no-op on replay. Other environments must not reopen this channel.
select 1;
