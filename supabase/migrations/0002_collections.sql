-- Collections: off-site playlists that feed their own stations.
create table if not exists collections (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists collection_songs (
  collection_id uuid not null references collections (id) on delete cascade,
  song_key text not null,             -- normalized "artist|title"
  artist text not null,
  title text not null,
  album text,
  year int,
  cover text,
  deezer_id bigint,
  artist_deezer_id bigint,
  features jsonb,                      -- tag vectors (filled in as the app learns the song)
  source text,                         -- keep | catch | import
  added_at timestamptz not null default now(),
  exported_at timestamptz,             -- last time it was downloaded for Apple Music
  primary key (collection_id, song_key)
);

-- Songs tossed while fishing a collection (that collection's own "no" list).
create table if not exists collection_tosses (
  collection_id uuid not null references collections (id) on delete cascade,
  song_key text not null,
  artist text not null,
  features jsonb,
  strong boolean not null default false,
  added_at timestamptz not null default now(),
  primary key (collection_id, song_key)
);

grant all privileges on collections, collection_songs, collection_tosses to service_role;
alter table collections enable row level security;
alter table collection_songs enable row level security;
alter table collection_tosses enable row level security;
