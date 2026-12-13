# musicAlgo

A personal music recommendation station. You describe the water, bait the hook with a few songs you love, and cast. The app deals you a hand of song cards over an oil-painted alpine lake: **keep** them into the creel or **toss** them into the lake. Songs you already know get **Already caught** (you like it: steers the station, stays out of the playlist) or **Already threw back** (you don't: counts as a toss and never comes back). It then reels in a full playlist built around what you kept, ready to paste into Apple Music.

It combines Pandora's approach (songs must match on musical attributes first) with Spotify's (co-listening finds the unexpected), and it costs $0 to run.

## Setup

Everything here has a free tier.

1. **API keys**
   - Last.fm API key: https://www.last.fm/api/account/create (only the API key is needed)
   - Discogs personal access token: https://www.discogs.com/settings/developers
   - A contact email (MusicBrainz and Last.fm ask every app to identify itself)
2. **Supabase**: create a project, open the SQL editor, and run `supabase/migrations/0001_init.sql`.
   Copy the project URL and the **service role** key (Project Settings > API). Keep the service role key secret.
3. **Vercel**: import this repo (Add New > Project). Under Settings > Environment Variables, add everything in `.env.example`:
   `LASTFM_API_KEY`, `DISCOGS_TOKEN`, `CONTACT_EMAIL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and an `APP_PASSCODE` so only you can use the site.
4. Deploy.

### Local development

```bash
npm install
cp .env.example .env.local   # fill in keys (Supabase optional locally)
npm run dev
```

Try it with no keys at all: `DEMO_MODE=1 npm run dev` uses a small built-in catalog (the Tony Bennett station).

```bash
npm test         # algorithm tests
npm run build    # production build
```

## How it works

```
seeds + prompt ─► candidates (Last.fm similar songs/artists, tag charts, Deezer related, Every Noise genres)
               ─► prefilter (artist-level tags)  ─► enrich (Deezer, Last.fm, MusicBrainz, Discogs)
               ─► gate + score ─► keep/toss round ─► update the station ─► playlist
```

The pipeline is a resumable state machine (`src/lib/pipeline.ts`). Each request does a few seconds of work and saves its place, so no serverless call has to run for minutes, and the APIs' rate limits are respected (MusicBrainz about 1 request per second, Discogs 60 per minute).

**Song vectors.** Every song gets three tag vectors: genre $\mathbf{g}$ (broad), style $\mathbf{s}$ (fine subgenres), and mood $\mathbf{m}$. Tags come from the song, its album, and its artist, weighted $1.0 / 0.7 / 0.4$, and by source trust (Discogs and MusicBrainz $1.0$, Last.fm $0.6$). Rare tags count more than common ones:

$$w_{\text{tag}} = w \cdot \left(\ln\frac{N+1}{\text{df}_{\text{tag}}+1} + 1\right)$$

**The gate (the Pandora part).** A candidate must match the station on genre and style before anything else counts. Mood never gates, because mood words cross genres ("smooth" fits both Dean Martin and Marvin Gaye):

$$\text{gate}(t) = 0.3\cos(\mathbf{g}_t, \mathbf{g}_P) + 0.7\cos(\mathbf{s}_t, \mathbf{s}_P) \ \ge\ \tau = 0.12$$

With Every Noise data loaded, its genre-map similarity joins the gate. Songs also have to fall in the station's era. That limit is only hard when both years are confirmed original release dates (from MusicBrainz), because reissue dates are common.

**The score.**

$$S(t) = 0.35\,\text{sim}_{\text{attr}} + 0.15\,\text{sim}_{\text{pers}} + 0.20\,\text{sim}_{\text{co}} + 0.20\,F(t) - 0.10\,K(t)$$

| Term | Meaning |
|---|---|
| $\text{sim}_{\text{attr}}$ | Weighted cosine across genre $0.15$, style $0.30$, mood $0.20$, and Every Noise $0.35$. Layers with no data drop out and the rest are renormalized. |
| $\text{sim}_{\text{pers}}$ | Shared people: arrangers, producers, conductors, writers, and the label in the same era (weighted Jaccard). |
| $\text{sim}_{\text{co}}$ | Co-listening: how strongly Last.fm listeners connect the song to your seeds. |
| $F(t)$ | Your long-term taste from every keep and toss you've ever made: $\cos(t, \text{kept}) - \cos(t, \text{tossed})$. |
| $K(t)$ | Tacky penalty: low replay depth (plays per listener under the pool median), one-hit concentration, genre tourism, and weak collector demand on Discogs. |

**Every Noise distance.** Neighboring microgenres score close even when the names differ:

$$\text{sim}_{\text{en}}(t,P) = \frac{1}{|E_t|}\sum_{i \in E_t}\max_{j \in E_P}\exp\!\left(-\frac{\lVert\mathbf{x}_i - \mathbf{x}_j\rVert^2}{\sigma^2}\right)$$

**After the round.** Keeps and tosses update the station (Rocchio):

$$\mathbf{v}_P' = \mathbf{v}_P + 0.6\,\overline{\mathbf{v}}_{\text{kept}} - 0.4\,\overline{\mathbf{v}}_{\text{tossed}}$$

Tossed artists leave the playlist. Everything you keep or have already caught joins your known-songs list, so it never comes back as "new."

**Variety.** The playlist is picked by maximal marginal relevance, with at most two songs per artist:

$$\text{next} = \arg\max_t \left[\lambda\,S(t) - (1-\lambda)\max_{u \in \text{picked}}\cos(t,u)\right],\quad \lambda = 0.8$$

All weights live in `src/lib/config.ts`.

## Every Noise at Once

The app can use Every Noise's genre map (about 6,000 microgenres with positions that encode how they sound). The site's robots.txt disallows automated access to the map, so nothing here crawls it. Once you have the data with permission, load it with `npm run import:everynoise` (format in `scripts/import-everynoise.ts`). Until then, that layer simply stays off.

## The painting

`public/scene/alpine-lake.jpg` is generated by `scripts/paint-scene.py`: the scene is composed from shapes, then repainted with about 155,000 brush strokes, from coarse to fine, and finished with canvas weave, impasto lighting, and a warm varnish. Run it with a different seed for a different painting: `python3 scripts/paint-scene.py 12`.

## Data sources

Deezer (catalog, ISRC, 30-second previews; no key), Last.fm (tags, similarity, play counts), MusicBrainz (genres, original release year), Discogs (styles, credits, collector stats). Their free terms are for non-commercial use; check them before turning this into a product. Last.fm attribution: powered by AudioScrobbler.
