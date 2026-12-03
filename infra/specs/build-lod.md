# Spec — `build-lod.sh`: a tile's level-of-detail tree, as a paged `.rad`

Status: **revision 7, approved 2026-12-02**: the
arguments change. With **no argument** it builds every stale tile and
prunes `lod/` (what `--all` did at revision 6); **`--all`** builds every
tile, stale or not (what `--all --force` did); `--force` is gone. Tiles by
name and `--adopt` are unchanged. And every file it leaves in `lod/` belongs
to the user who ran it (*File ownership*). See *Changes from revision 6*.
**Revision 6, approved 2026-12-01**: every tree records a
**stamp** of the tile and tool it was built from, and `--all` builds only
the trees that are **stale** (their tile changed, or the tool did);
`--all --force` builds every tile, and `--adopt` stamps the trees built
before this revision without rebuilding them. Written with
`splat-mosaic.md` revision 4 (incremental mosaic runs). See *Stamps* and
*Changes from revision 5*. **Revision 5, approved 2026-10-30**: Spark's `build-lod` moves
to tag `v2.4.0`, with the app's Spark (`app/src/layers/splat/specs/spec.md`
revision 14); see *Changes from revision 4*. Revision 4 (approved
2026-10-29, with `specs/splat-mosaic.md`): the trees are built from the mosaic's tiles, `tiles/<tile>.ply`, not from
`source/<scan>.spz`, and `--all` builds every tile; see *Changes from
revision 3*. Revision 3 (approved 2026-10-23) moved the script to
`infra/scripts/`; see *Changes from revision 2*. Revision 2 made the output
chunked (`--rad-chunked`). Revision 1 wrote one `.rad` read by byte ranges. Approved
with `app/src/layers/splat/specs/spec.md` revision 5 (paged LoD), which is
where the measurements behind it are.

## What it is

A script in `infra/scripts/` that builds each tile of the mosaic
(`specs/splat-mosaic.md`) into a level-of-detail tree offline and writes it
as the `.rad` file the app draws. Spark streams a
`.rad` page by page into a fixed-size pool, so the app holds only what the
view needs. Before this script, the app built the tree in the browser from the
whole `.spz` on every load, and kept every splat.

```bash
./scripts/build-lod.sh 32651-352600-2770000   # tiles/<tile>.ply → lod/<tile>-lod.rad + -lod-<n>.radc
./scripts/build-lod.sh A B C                  # several tiles, one after another
./scripts/build-lod.sh                        # every stale tile in tiles/, then lod/ pruned to them
./scripts/build-lod.sh --all                  # every tile, stale or not, then lod/ pruned to them
./scripts/build-lod.sh --adopt                # once: stamp the trees built before revision 6, building nothing
```

## Where files live

```
data/3dgs/tiles/<tile>.ply           a tile of the mosaic (splat-mosaic.mjs) — read, never written
data/3dgs/lod/<tile>-lod.rad         its LoD tree's header: the chunks' names, offsets and sizes
data/3dgs/lod/<tile>-lod-<n>.radc    one file per 64 K-splat chunk, n = 0, 1, …
data/3dgs/lod/<tile>-lod.stamp.json  what the tree was built from (revision 6, *Stamps*)
                                     — all written only by build-lod.sh
```

The header names its chunks by file name, relative to itself, so they must
sit beside it. That is why the layout is flat.

The `files` service serves `lod/` at `/3dgs-lod/`, beside `tiles/` at
`/3dgs/`. `04_splats.sql` (`splats_lod_dir`) requires `<stem>-lod.rad` for
every capture, where `<stem>` is its `File` less the extension. The "never
modify `data/`" rule has an exception for it: `build-lod.sh` owns
`data/3dgs/lod/`, which is derived from `tiles/` and can always be rebuilt.

## Inputs

| input | default | meaning |
| --- | --- | --- |
| `<tile>…` | — | one or more bare tile ids; the script reads each `tiles/<tile>.ply` |
| *(no argument)* | — | every stale `tiles/*.ply` (*Stamps*), then prune `lod/` (step 7) |
| `--all` | — | alone: every `tiles/*.ply`, stale or not, then prune `lod/` (step 7) |
| `--adopt` | — | alone: stamp every tree in `lod/` that has a tile and no stamp, building nothing (*Stamps*) |
| `SPLATS_TILES_DIR` | `data/3dgs/tiles` | env: where the mosaic's tiles are |
| `SPLATS_LOD_DIR` | `data/3dgs/lod` | env: where the trees are written |

The two directories are variables for the same reason the loader's inputs
are: the test suite points the real script at a scratch directory.

There are no other options. The method is fixed (below), so every tile gets
the same tree from one command.

## What it does

1. **Refuses**, before building anything: no argument or `--all` with no
   tiles in `tiles/`; `--all` with anything else; `--adopt` with anything
   else; any other option (`--force` included); a tile that is not a bare
   name (`/`, `.`, `..`, or a leading `-`); a tile with no
   `tiles/<tile>.ply`; and a host without `docker` or `node` (step 4 reads
   the `.rad` header with `node`, which the mosaic, the step before, already
   needs).
2. **Builds** with Spark's own `build-lod` (`rust/build-lod` in the Spark
   repo) at **tag `v2.4.0`**, the version `app/package.json` pins. The `.rad`
   format is read by the app's Spark, so the writer is held to it. It runs
   in **`rust:1.88-bookworm`**, with nothing installed on the host for it but
   Docker. The first run clones the tag and compiles the tool, in about a
   minute. The tool and cargo's downloads are kept in the Docker volume
   `splat-build-lod-v2.4.0`, so later runs skip that step. The crate is
   compiled with `--no-default-features`: the default `gpu` feature only
   clusters spherical harmonics and needs a GPU the container lacks, and the
   captures have none.
3. **Runs** `build-lod --quality --rad-chunked` on the tile's `.ply`, as it
   is: Spark's `build-lod` reads PLY itself (its `MultiDecoder` detects the
   format from the content), so nothing converts it first. `--quality`
   is `bhatt-lod`, Spark's recommended method for trees built offline and
   streamed. `--rad-chunked` writes a header and one `.radc` per chunk. Spark
   fetches each chunk file whole, so a chunk is cached and revalidated on its
   own (ETag), and the server needs no byte ranges beyond the header.
4. **Checks** that the header is non-empty and starts with the magic `RAD0`,
   and that every chunk file it names was written, non-empty. `build-lod`
   reports an input it cannot read and still exits 0, so this check is what
   fails such an input. The script then prints the tail of the tool's log.
5. **Replaces** the tile's tree. Everything is built in a temporary directory inside
   `lod/`, so a failed run leaves the previous tree, and no partial file, in
   place. On success, the old stamp is removed first, the old `<tile>-lod-*.radc` are removed, the new chunks
   are renamed in, the header is renamed in, and the new stamp is written
   last (*Stamps*). A run stopped part-way through the swap leaves a tree
   with no stamp, which the next run with no argument rebuilds. A set of files cannot be
   swapped atomically. For the moment between the steps, a reader can see the
   old header with missing chunks, which fails its fetch, and never a new
   header with old chunks.
6. **Reports** the input's splats, the tree's nodes, the number of chunks and
   their total size. Steps 2–6 run for each tile in turn; a failure stops
   the run there, with the tiles already built kept and the failing one's
   previous tree in place.
7. **Prunes**, with no argument or `--all` (never when tiles are named):
   after every tile is built, each
   `<x>-lod.rad`, `<x>-lod-<n>.radc` and `<x>-lod.stamp.json` in `lod/` whose `tiles/<x>.ply` no
   longer exists is removed, and the count reported. Those two runs own `lod/`;
   a run naming tiles never touches another tile's files.

## File ownership

Revision 7. Spark's `build-lod` runs as root in its container, so the
`.rad` and `.radc` files it wrote were root's, mode `0644`: the operator
could not change them, and deleting them meant `rm -f` past a prompt, or
`sudo` on a host that copied them.

- **New trees.** The container's last command hands what it wrote in the
  work directory (every file but the read-only mounted tile) to the user
  running the script, `chown <uid>:<gid>`, and sets their mode from that
  user's umask (`0666 & ~umask`, so `0664` under the usual `002`). The swap
  then moves files the operator owns.
- **Trees from before.** Every run that writes `lod/` (no argument,
  `--all`, tiles by name, `--adopt`) first looks for files in `lod/` not
  owned by that user. If there are any, one container run hands them over
  the same way, and the script prints `==> <n> files in lod/ handed to
  <user>`. With none, no container runs for it.
- A run refused in step 1 changes nothing, ownership included.

The stamps were always written by the script itself, so they were already
the operator's.

## Stamps

Revision 6. A tile's tree takes minutes to build, and after an incremental
mosaic run (`splat-mosaic.md` revision 4) most tiles have not changed. So
each tree records what it was built from, and a run with no argument
skips a tree that still matches.

**The stamp**, `lod/<tile>-lod.stamp.json`, written after the tree is
swapped in:

```json
{ "tile_bytes": 51358463, "tile_mtime_ns": "1764567890123456789",
  "tile_sha256": "4be1…", "spark_tag": "v2.4.0", "method": "--quality --rad-chunked" }
```

**A tile is stale**, and a run with no argument builds it, when any of these holds:

- it has no `<tile>-lod.rad`, or no stamp, or a stamp that cannot be read;
- the stamp's `spark_tag` or `method` is not this script's;
- its `tiles/<tile>.ply`'s content is not the stamp's `tile_sha256`.

The content is hashed only when it might differ: a tile whose size and
mtime equal the stamp's is taken to match without reading it. One whose
mtime changed but whose content did not (a mosaic re-run rewrites a tile
only when it rebuilds it, but a copy may not keep mtimes) is hashed, found
to match, and not rebuilt; its stamp's mtime is updated.

A run with no argument reports, before building, how many tiles are stale
and how many are up to date, and builds the stale ones in id order. Naming
tiles explicitly builds each of them, stale or not, as before. `--all`
builds every tile.

**`--adopt`**, for the trees built before this revision, which have no
stamp: for each `lod/<tile>-lod.rad` whose `tiles/<tile>.ply` exists and
that has no stamp, it writes one for the tile as it is now, building
nothing, and reports how many it stamped. It trusts the operator that
those trees were built from the current tiles with this script's tool
(true after `--all` at revision 5 and no mosaic run since, or a revision 4
mosaic run that rewrote the same tiles). It never overwrites a stamp. Run
once, it saves rebuilding every tree to learn they were already current.

## Output contract

- `lod/<tile>-lod.rad`: a `.rad` header with `lodTree: true`, naming
  `<tile>-lod-0.radc` … `<tile>-lod-<N−1>.radc`, which together hold every
  input splat as a leaf plus the interior nodes. Built per scan, KZ0918 came
  to 1.48× the splats, in 294 and 411 chunks of 64 K splats.
- No `<tile>-lod-*.radc` beyond those the header names: a rebuild with fewer
  chunks leaves none behind.
- Coordinates as stored in the tile, in its own frame. The step-0 spike found
  a drawn capture within 0.26 px (about 0.15 m) of the file drawn without LoD,
  so the tile's placement from `georef.csv` holds for its tree.
- The header records the build's durations, so a re-run is not identical byte
  for byte. The tree is.
- `lod/<tile>-lod.stamp.json` beside them (*Stamps*). The `files` service
  serves it with the rest of `lod/`; the app never fetches it, and the
  loader does not read it.
- Nothing else in `lod/` is written, and other tiles' files are untouched,
  except by `--all`'s pruning. `tiles/` is never written.

Measured per scan, from its `.spz`, on an Apple M4 with 8 GB for Docker
(revision 3; a tile holds fewer splats than a whole scan):

| scan | splats | time | peak memory | tree |
| --- | --- | --- | --- | --- |
| KZ0918-090946 | 12,965,333 | 2 min 28 s | 3.6 GB | 339 MB |
| KZ0918-075047 | 18,621,308 | 3 min 42 s | 5.0 GB | 474 MB |

(Measured as one `.rad`; chunked, the same bytes are split across files.)

## Tests

`test/build-lod.sh` runs at the end of `test/run.sh` and can also run on its
own. It generates a 108,000-Gaussian grid, and a 3,000-Gaussian one, with
splat-transform's `.mjs` generator input and saves them as `<tile>.ply` in a
scratch directory, so no binary fixture is checked in. It asserts:

- the script reads `tiles/<tile>.ply` and writes `lod/<tile>-lod.rad`, a RAD header that says `lodTree`,
  holds at least the input's splats and names chunk files, every one of which
  is in `lod/`, non-empty;
- it reports the counts;
- it leaves the tile unchanged and nothing in `lod/` but the header and its
  chunks;
- a re-run replaces the tree with one of the same node count, and stale
  chunks beyond the new count are removed;
- another tile's tree in `lod/` is untouched, including a tile whose name
  starts with this one's;
- several tiles named build each; `--all` builds every tile in `tiles/`,
  stale or not,
  removes the trees of tiles not there (and says how many files), and leaves
  only the tiles' headers and chunks;
- it refuses a missing tile (alone, or among others, before building any), a
  path, an option given as a tile, `--all` with a tile, and no argument or
  `--all` with no tiles;
- it fails on a file `build-lod` cannot read, and leaves no output or
  temporary file behind;
- **stamps** (revision 6): a build writes a stamp with the tile's size,
  mtime and hash; a run with no argument then builds nothing and says every
  tile is up to date; after one tile's `.ply` changes, it builds only that
  one;
  a tile touched (mtime changed, content not) is not rebuilt and its
  stamp's mtime is updated; a tree with no stamp, a stamp naming another
  `spark_tag`, or a missing `-lod.rad` is rebuilt; `--all` builds
  every tile, up to date or not; naming an up-to-date tile builds it; `--adopt` stamps the
  unstamped trees of existing tiles, leaves an existing stamp and a tree
  with no tile alone, builds nothing, and a following run with no argument
  builds nothing; `--force` (alone or with `--all`), `--adopt` with a tile
  and `--all --adopt` are refused; pruning removes a gone tile's stamp too,
  with no argument and with `--all`;
- **file ownership** (revision 7): every file a build leaves in `lod/` is
  owned by the user running the tests, with mode `0666 & ~umask`; a
  root-owned file put in `lod/` beforehand (written by a container) is the
  user's after the next run, which says how many files it handed over; a run
  with nothing to hand over says nothing about it.

`test/run.sh` covers the loader's side: a capture without its
`<stem>-lod.rad` fails the splat load, naming it. Every other splat fixture
has a stand-in `.rad` in `test/fixtures/splats/lod/`.

## Out of scope

- Running it from `load.sh`. Like `process-splat.sh`, it is an explicit step.
- Building from anything but the mosaic's `tiles/<tile>.ply`.
- Building tiles in parallel. One container at a time keeps the peak memory
  that of the largest tile.
- Spherical harmonics (`--cluster-sh`), which the captures do not have.

## Changes from revision 6

- No argument builds the stale tiles and prunes `lod/`, which was `--all`;
  before, no argument was refused.
- `--all` builds every tile, stale or not, and prunes, which was
  `--all --force`. A habit of typing `--all` now rebuilds every tree.
- `--force` is gone, and refused like any unknown option.
- Every file in `lod/` is the operator's (*File ownership*): new trees are
  handed over by the container that built them, and root-owned files from
  before by one container run at the start of the next run.
- Tiles by name, `--adopt`, stamps, staleness, the method and the tree are
  unchanged.
- `build-3dgs-tiles.sh` (its revision 2) runs `build-lod.sh` with no
  argument in an update and `--all` in a rebuild; `load.sh`'s hint names the
  new form.
- Tests: the cases above under the new arguments.
- Docs: `infra/CLAUDE.md`, `infra/README.md`, `app/ai/WORKFLOWS.md`, and a
  DECISIONS entry.

## Changes from revision 5

- Every build writes `lod/<tile>-lod.stamp.json` (*Stamps*), and `--all`
  builds only stale tiles; `--all --force` builds them all, as `--all` did.
- `--adopt` stamps the trees already built, once, so the first `--all`
  after this change does not rebuild all of them.
- Pruning also removes a gone tile's stamp.
- The method, the tool, the checks and the tree are unchanged.
- Tests: *stamps* (*Tests*).
- Docs: `infra/CLAUDE.md` (the layout block's `build-lod.sh` line and
  `data/3dgs/`'s `lod/` line), `infra/README.md` and `app/ai/WORKFLOWS.md`
  (the pipeline: `--all` is now cheap to re-run; `--adopt` once after
  upgrading), in the same change as `splat-mosaic.md` revision 4 and its
  DECISIONS entry.

## Changes from revision 4

- Spark's `build-lod` moves from tag `v2.3.1` to `v2.4.0`, the version the
  app now pins. The cache volume is named for the tag, so the first run
  after the change builds the new tool in `splat-build-lod-v2.4.0`; the old
  `splat-build-lod-v2.3.1` volume is no longer used and can be removed by
  hand (`docker volume rm splat-build-lod-v2.3.1`).
- 2.4.0 compresses RAD chunks with `flate2` instead of `zlib-rs` (~50%
  faster, ~2–5% smaller). The RAD format, the method (`--quality
  --rad-chunked`), the checks and the output contract are unchanged.
- The image stays `rust:1.88-bookworm`: the crate's `rust-version` at
  `v2.4.0` is 1.82.
- Every tile's tree is rebuilt with `./scripts/build-lod.sh --all`.
- Tests: none change; `test/build-lod.sh` runs against the new tool.

## Changes from revision 3

- The input is a tile of the mosaic, `tiles/<tile>.ply`, not a cleaned scan,
  `source/<scan>.spz`; Spark's `build-lod` reads the PLY directly.
  `SPLATS_SOURCE_DIR` becomes `SPLATS_TILES_DIR`.
- It takes one or more tiles, or `--all`, which builds every tile and then
  prunes `lod/` of the trees of tiles that are gone.
- Tests: the grids are written as `.ply`; new cases for several tiles,
  `--all` and its pruning, and its refusals.

## Changes from revision 2

- `build-lod.sh` moves from `infra/` to `infra/scripts/`, beside the other
  splat tools; run it from `infra/` as `./scripts/build-lod.sh <scan>`. Paths
  it reads and writes are still relative to `infra/`, and the loader's
  missing-LoD message names the new path. Nothing else changes.
