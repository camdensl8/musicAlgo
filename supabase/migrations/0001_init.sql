-- musicAlgo schema. Run once in the Supabase SQL editor (or with the Supabase CLI).
-- The app talks to these tables only from the server, using the service-role key,
-- so row level security is enabled with no public policies (nothing is readable
-- or writable with the public anon key).

-- Cached API responses (Deezer, Last.fm, MusicBrainz, Discogs).
create table if not exists api_cache (
  key text primary key,
  value jsonb not null,
  expires_at timestamptz not null
);
create index if not exists api_cache_expires_idx on api_cache (expires_at);

-- Station-building sessions. The whole pipeline state lives in one JSON blob,
-- so each serverless call can pick up where the last one stopped.
create table if not exists sessions (
  id uuid primary key,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Every yes / no / already-know-it answer, kept forever.
create table if not exists feedback (
  id bigserial primary key,
  session_id uuid,
  song_key text not null,          -- normalized "artist|title"
  artist text not null,
  title text not null,
  verdict text not null check (verdict in ('yes', 'no', 'known')),
  features jsonb,                  -- tag vectors at the time of the answer (for taste learning)
  created_at timestamptz not null default now()
);
create index if not exists feedback_song_idx on feedback (song_key);

-- Songs you already know (from "Already know it", yes answers, and seeds).
create table if not exists known_songs (
  song_key text primary key,
  artist text not null,
  title text not null,
  added_at timestamptz not null default now()
);

-- Artists that never appear.
create table if not exists blocklist (
  artist_key text primary key,     -- normalized artist name
  artist text not null,
  added_at timestamptz not null default now()
);

-- Every Noise at Once data (loaded by scripts/import-everynoise.ts once the data is obtained).
create table if not exists en_genres (
  genre text primary key,
  x double precision,              -- map position (left/right)
  y double precision,              -- map position (up = more mechanical, down = more organic)
  r smallint, g smallint, b smallint  -- map color (also encodes acoustic attributes)
);

create table if not exists en_artist_genres (
  artist_key text not null,
  artist text not null,
  genre text not null references en_genres (genre) on delete cascade,
  primary key (artist_key, genre)
);
create index if not exists en_artist_genres_genre_idx on en_artist_genres (genre);

-- Newer Supabase projects do not grant table access to service_role automatically.
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

alter table api_cache enable row level security;
alter table sessions enable row level security;
alter table feedback enable row level security;
alter table known_songs enable row level security;
alter table blocklist enable row level security;
alter table en_genres enable row level security;
alter table en_artist_genres enable row level security;

-- Starter blocklist
insert into blocklist (artist_key, artist) values ('shaboozey', 'Shaboozey'), ('sombr', 'sombr')
on conflict do nothing;
