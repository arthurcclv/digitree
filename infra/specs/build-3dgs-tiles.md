# Spec — `build-3dgs-tiles.sh`: bring the tiles and trees in line with `original/`, in one command

Status: **revision 3, approved 2026-12-03**: under `--rebuild` a scan
with a clean file is labelled `rebuild`, not `changed` (*Which scans need
cleaning*). Nothing else changes. **Revision 2, approved 2026-12-02**: follows
`build-lod.md` revision 7's arguments: an update runs `build-lod.sh` with no
argument (the stale trees), a rebuild `build-lod.sh --all` (every tree).
Nothing else changes. **Revision 1, approved 2026-12-02.** Written with
`splat-mosaic.md` revision 5 (`original/` decides which scans are in the
mosaic) and `build-lod.md` revision 6, whose incremental runs it relies on.

## What it is

A script in `infra/scripts/` that makes the served splats match
`data/3dgs/original/`, the single control point:

- a scan folder added to `original/` is cleaned and joins the mosaic;
- a scan whose folder changed (a new capture, a new config) is cleaned again;
- a scan folder deleted from `original/` leaves the mosaic.

Nobody names a scan. The script finds what changed, then runs the three
build steps in order:

1. `scripts/process-splat.sh <scan>` for each scan that needs cleaning;
2. `node scripts/splat-mosaic.mjs`;
3. `scripts/build-lod.sh` (no argument: the stale trees).

It adds no processing of its own. Each step keeps its own spec, its own
output and its own way of failing; the wrapper decides which scans to clean
and what arguments to pass, runs the steps in order and stops at the first
one that fails.

```bash
./scripts/build-3dgs-tiles.sh              # update: clean what changed in original/, then mosaic + trees
./scripts/build-3dgs-tiles.sh --dry-run    # say what an update would clean, and stop
./scripts/build-3dgs-tiles.sh --rebuild    # rebuild: clean every scan, every tile, every tree
./scripts/build-3dgs-tiles.sh --load       # … either one, finishing with ./load.sh
```

Like every script here it runs from `infra/`.

## Which scans need cleaning

The scans are the folders of `original/`; a name starting with `.` is not
a scan. For each one the wrapper compares the folder with a **source stamp**,
`clean/<scan>.source.json`, which it writes after cleaning the scan:

```json
{ "scan": "KZ0918-075047",
  "files": [ { "path": "point_cloud.ply", "sha256": "9f2c…", "bytes": 4810233119, "mtime_ns": "1764543210123456789" },
             { "path": "process_splat_config.json", "sha256": "41ab…", "bytes": 38, "mtime_ns": "1764543299000000000" } ] }
```

`files` lists every file under `original/<scan>/`, at any depth, by its path
inside the folder, in byte order of path; a file or folder whose name starts
with `.` is skipped (`.DS_Store`).

**The hash decides.** A scan's folder matches its stamp when both list the
same paths with the same SHA-256 each. Size and mtime only decide whether a
file must be hashed again, the way the mosaic fingerprints a clean file
(`splat-mosaic.md` *Incremental runs*):

- a file whose size and mtime are the stamp's keeps the stamp's hash, unread;
- any other file is hashed. Same hash: it is unchanged, and the stamp's
  mtime is brought up to date (written atomically) so it is not hashed again
  next run (`--dry-run` hashes the same way but writes nothing). Different
  hash: the scan is `changed`;
- `--rehash` hashes every file whatever its size and mtime, for a copy that
  kept the old mtime and size but not the old bytes.

So a file that was only touched, or copied over with the same bytes, costs
one hash and no clean. Hashing reads the file once, in 4 MB chunks; an
original of a few GB takes some seconds.

A scan **needs cleaning** when:

| case | label |
| --- | --- |
| it has no `clean/<scan>.ply` | `new` |
| it has a clean file and a stamp, and a file was added, deleted, or has a different SHA-256 | `changed` |
| it has a `clean/<scan>.source.pending` marker (a clean that did not finish, *What it does*) | `changed` |
| `--rebuild`, and it has a clean file (whatever its stamp or marker says) | `rebuild` |

Under `--rebuild` no scan is `changed`, `adopted` or up to date: each is
`new` or `rebuild`, so the plan does not claim a folder changed when only
the tools did.

A scan with a clean file and no stamp (cleaned before this script, or by
`process-splat.sh` run by hand) is taken as current: the wrapper writes its
stamp without cleaning it and labels it `adopted`. So the first run after
upgrading cleans nothing that is already clean, but it hashes every
original once to write the stamps. To clean such a scan again,
`--rebuild`, or run `process-splat.sh` by hand.

A `clean/<scan>.ply` whose original folder is gone is **gone**: the mosaic
leaves it out (`splat-mosaic.md` revision 5), and the wrapper lists it.
The wrapper never deletes it; `rm clean/<scan>.*` reclaims the space.

The wrapper prints the plan before the first step, one line per non-empty
group, names in byte order:

```
==> new: KZ1201-090000
==> changed: KZ0918-075047
==> adopted: KZ0918-080112, KZ0918-081530
==> gone (left out of the mosaic): KZ0910-070000
==> 41 scans up to date
```

and under `--rebuild`, `==> rebuild: <every scan with a clean file>`, with
`0 scans up to date`.

## Modes

**Update** (the default). Cleans the `new` and `changed` scans; the mosaic
and `build-lod.sh` then rebuild only what the change requires: the
tiles a new, changed or gone scan reaches, and the trees whose tile changed
(`splat-mosaic.md` *Incremental runs*, `build-lod.md` *Stamps*). With
nothing to clean, steps 2 and 3 still run: they find any change made by
hand in `clean/` and, with none, change nothing. With no previous
`mosaic.json` the mosaic falls back to a full run on its own and says why,
so update is always safe to run.

**Rebuild** (`--rebuild`). Every scan in `original/` is cleaned, step 2 runs
with `--full` and step 3 with `--all`: everything is built again
from the originals. It is for a change to a tool (`process-splat.sh`, the
align step, Spark), which no stamp records. It takes as long as the whole
pipeline.

**Dry run** (`--dry-run`). Prints the plan and the steps that would run,
writes nothing (not even an `adopted` stamp) and exits 0.

## Arguments

```
./scripts/build-3dgs-tiles.sh [--rebuild] [--dry-run] [--rehash] [--load]
```

| argument | meaning |
| --- | --- |
| `--rebuild` | Rebuild mode (above). |
| `--dry-run` | Dry run (above); combines with `--rebuild`. |
| `--rehash` | Hash every original file, not only those whose size or mtime changed (*Which scans need cleaning*). Combines with the others; with `--rebuild` it changes nothing, since every scan is cleaned. |
| `--load` | After step 3, run `./load.sh`. Without it the script ends by printing `next: ./load.sh`. Ignored by `--dry-run` except in the printed steps. |

Anything else, a scan name included, exits 2 with the usage. The data
folders are the ones the steps use, with their environment overrides:
`SPLATS_ORIGINAL_DIR` and `SPLATS_CLEAN_DIR` (default `data/3dgs/original`,
`data/3dgs/clean`). The wrapper sets no environment of its own; whatever is
set reaches every step.

## What it does

1. Works out the plan (*Which scans need cleaning*) and prints it. With no
   scan in `original/`, it fails (exit 1) before anything runs.
2. Writes the stamps of the `adopted` scans.
3. Cleans each scan to clean, in byte order, printing
   `==> [i/n] process-splat.sh <scan>` before each, and writes the scan's
   stamp after its clean succeeds. Before the clean it writes a marker,
   `clean/<scan>.source.pending`; after the clean it writes the stamp (to a
   temporary file, renamed into place) and deletes the marker. A scan with
   a marker is `changed` whatever its stamp says, so a clean that failed or
   was interrupted is never taken as current. The stamp records the folder
   as it was when the clean **started**, so a file changed during the clean
   leaves the scan `changed` for the next run.
4. Prints `==> splat-mosaic.mjs` (or `splat-mosaic.mjs --full`) and runs it.
5. Prints `==> build-lod.sh` (or `build-lod.sh --all`) and runs it.
6. With `--load`, prints `==> load.sh` and runs it.

Each step's own output passes through unchanged, so the mosaic still says
which scans changed and which tiles it rebuilt, and `build-lod.sh` how many
trees were stale.

**Failure.** When a step exits non-zero the script stops there: no later
step runs. It prints `build-3dgs-tiles: <step> failed (exit <n>); <steps>
did not run` (the last clause left out when it was the last step) and
exits with that step's status. What earlier steps wrote
stands, and each step is atomic on its own, so running the same command
again is safe and resumes: scans already cleaned have their stamps and are
not cleaned again; the one that failed is `changed` (or `new`) still.

**Success.** It ends with `==> done in <m>m<s>s` and exits 0.

## Tests

`test/build-3dgs-tiles.sh`, run by `test/run.sh`. It copies the wrapper into
a scratch `infra/` whose `scripts/process-splat.sh`, `scripts/splat-mosaic.mjs`,
`scripts/build-lod.sh` and `load.sh` are stubs that log their arguments,
write a clean file where the real one would, and exit with a status the test
chooses. The real steps have their own suites; this one tests only what the
wrapper decides.

- first run with two original scans and no clean files: both `new`, both
  cleaned in byte order, stamps written, then mosaic and `build-lod.sh`
  with no argument;
  ends with `next: ./load.sh`;
- second run, nothing changed: nothing cleaned, `2 scans up to date`, mosaic
  and `build-lod.sh` still run;
- a scan folder added: only it is cleaned (`new`);
- a file in one scan's folder rewritten with other bytes: only that scan is
  cleaned (`changed`); a file added to or deleted from the folder, the same;
  a `.DS_Store` added: nothing;
- a file touched, or rewritten with the same bytes: hashed, not cleaned, and
  its stamp's mtime updated, so the run after does not hash it again;
- a file rewritten with other bytes of the same size and its old mtime put
  back: an update does not see it; `--rehash` does, and cleans the scan;
- a clean file with no stamp: `adopted`, its stamp written, not cleaned;
- a scan folder deleted: listed as `gone`, its clean file still there,
  nothing cleaned;
- `--rebuild`: every scan cleaned, the mosaic gets `--full`, `build-lod.sh`
  gets `--all`; the plan labels them `rebuild`, none `changed`, and
  `0 scans up to date`;
- `--dry-run`: the plan printed, no stub ran, no stamp or file written;
- `--load`: `load.sh` runs last;
- a failing clean of the second of three new scans: the first is cleaned and
  stamped, the third is not cleaned, mosaic and `build-lod.sh` did not run,
  the message names the step, the exit status is the stub's; the next run
  cleans the second (labelled `new`) and the third only;
- a failing clean of a `changed` scan: its marker stays, and the next run
  labels it `changed` again, not up to date;
- a failing mosaic: `build-lod.sh` and `load.sh` did not run;
- a scan name or unknown flag: exit 2, no stub ran; no scans in `original/`:
  exit 1, no stub ran;
- the environment overrides reach every step.

## Changes from revision 2

- Under `--rebuild`, a scan with a clean file is labelled `rebuild` (before:
  `changed`, though its folder matched its stamp). What runs is unchanged.

## Changes from revision 1

- Step 3 is `build-lod.sh` with no argument in an update and
  `build-lod.sh --all` in a rebuild, for `build-lod.md` revision 7 (before:
  `--all` and `--all --force`). What each builds is unchanged.

## Out of scope

- **Detecting a change to a tool.** The stamps record the originals, not
  the scripts; after changing `process-splat.sh` or the align step, run
  `--rebuild`.
- **Cleaning one named scan.** Run `process-splat.sh <scan>` by hand; its
  folder still matches its stamp, so the wrapper then takes it as current
  and goes on to the mosaic and trees.
- **Deleting a gone scan's clean files.** `clean/` is reproducible only
  from `original/`, which no longer has the scan; the wrapper lists them and
  leaves the choice to delete to you.
- **Passing flags to `process-splat.sh`.** A scan's cut settings belong in
  its `process_splat_config.json`, which is in its folder, so changing them
  marks the scan `changed`.

## Docs updated with it

`infra/CLAUDE.md` (layout and commands), `infra/README.md` (adding,
changing and removing a scan become: edit `original/`, run the one
command), `specs/process-splat.md` (a pointer: the wrapper owns
`clean/<scan>.source.json` and `.source.pending`), and a new top entry in
`app/ai/DECISIONS.md`.
