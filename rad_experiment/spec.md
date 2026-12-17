# Spec — one RAD tree, aerial above and merged below (prototype)

Status: **draft 2, 2026-12-16**. Draft 1 plus the two requirements the user
then gave: the result goes in `hybrid/`, and the switch is at about **30 m**.
At 30 m draft 1's graft does not work, so *The graft* is new (*Why 30 m changed
the graft*). Built at the user's request as an experiment on one tile; the
design itself is still for the user to approve. If it works, the production
change is specified separately (*After the prototype*).

## Goal

One `.rad` + `.radc` set for tile `32651-352100-2770900` in which:

- the **upper part** of the tree, drawn from far away, comes only from the
  aerial scans;
- the **lower part**, drawn close up, comes only from the merged tile;
- Spark 2.4.0 streams and draws it as any other paged tree, unmodified.

The prototype answers one question: **does the change from aerial to merged,
at about 30 m, look acceptable as the camera approaches?**

Out of scope: other tiles, the mosaic, `build-lod.sh`, the loader, the app,
and colour matching.

## Inputs

Both are existing `build-lod --quality --rad-chunked` trees (v2.4.0) and are
read-only here.

| | `aerial/` | `merged/` |
| --- | --- | --- |
| scans | `jg_brewery_aerial`, `ntut_east_aerial` | `kp_01_0921`, `kp_02_0921`, `kp_03_K2`, `kp_03_0921`, `jg_brewery_aerial` |
| leaves | 1,358,826 | 8,921,164 |
| all nodes | 1,957,102 | 12,418,305 |
| chunks | 30 | 190 |
| leaf size p50 / p90 / p99 | 0.11 / 0.27 / 0.74 m | 0.04 / 0.10 / 0.30 m |
| `GROUNDZ` | 25.278 | 25.175 |

Both have EPSG 32651 and offset (352150, 2770950, 0), so they share a frame.
The merged tile already contains aerial splats where no merged scan reaches,
so it has no holes there.

## How Spark chooses what to draw

A node is drawn, or replaced by **all** its children. The traversal opens the
node with the largest `size / distance` first (× view weights × the mesh's
`lodScale`), and stops at whichever comes first: the node is under the pixel
limit, the splat budget is spent, or the children's chunk is not loaded.

`size` is not stored. Spark derives it from the splat:
`2 × mean(scales) × expansion(opacity)`. This spec uses **size** in exactly
that sense. Three consequences:

- **The format has no switch distance.** A node opens at
  `size × lodScale / pixel limit`, so each splat has its own distance,
  proportional to its size.
- **`lodScale` moves every distance together.** To open a node of size `S` at
  distance `D`: `lodScale = D × pixel limit / S`. Computed from the live pixel
  limit, `D` does not depend on the resolution or the FOV.
- **The app has no pixel limit today.** The splat layer's camera is a plain
  `THREE.Camera`, for which Spark uses 0 (splat layer spec, *Level of
  detail*). Only the budget stops the traversal, so there is no switch
  distance there at all.

### Why 30 m changed the graft

At 1080 px and a 36.87° FOV one pixel at 30 m is 1.9 cm, and the median
aerial leaf is 11 cm: at `lodScale` 1 it opens at 180 m. Opening it at 30 m
needs `lodScale` of about 1/6 to 1/11, which, with draft 1's tree, would also
delay all of merged's detail by that factor and blur the close view. So the
graft keeps no merged LoD levels: a joint opens straight to merged's finest
splats, and `lodScale` then sets the switch and nothing else. The upper aerial
levels are thinned for the same reason.

## The graft

`S` is the **cut size** and `T` the **top size**, in metres.

1. **Read** both trees. Opacities are already LoD-encoded (1..2 above 1) and
   must not be encoded again on writing.
2. **Align** the aerial tree: add `dz` to every aerial centre. Merged is the
   reference and does not move.
3. **Cut aerial.** Descend from the root; stop at the first node that is a
   leaf or has size ≤ `S`. These are the **joints**. Drop what is below them.
4. **Thin the top.** Of the aerial nodes above the joints keep the root and
   those larger than `T`; a dropped node's children go to its nearest kept
   ancestor. So joints appear, all at once, far beyond the switch.
5. **Take merged's leaves only.** Every one is kept; every merged interior
   node is dropped.
6. **Attach** each merged leaf to the joint with the nearest centre, with no
   distance limit. Merged content unseen from the air (facades, under
   canopies) therefore appears only once its joint opens.
7. **Retire childless joints**, which would otherwise stay on screen close up
   as ghosts: give each one **blank** child, with opacity 0 and negligible
   size. The joint disappears when it opens, and one node replaces one, so the
   budget is unaffected. This assumes merged has no holes, which the mosaic
   ensures by filling them with aerial. (A first build kept the 485 joints
   with no merged leaf within 1 m; they were aerial floaters, and hung in the
   close view as white fog.)
8. **Order** the nodes: the root, the kept aerial nodes, the joints, then each
   joint's children, following the joints in Morton order, so one chunk covers
   one small area. Spark's `chunk_tree` is not used: it assumes small child
   counts and may not terminate on a node with more than 8,192.
9. **Write** with Spark's `RadEncoder`, chunked.

A node may have at most 65,535 children (`child_count` is a u16). The tool
fails if one exceeds it.

## The tool

A Rust program in `graft/`, using `spark-lib` at tag `v2.4.0`, built and run
in `rust:1.88-bookworm` as `build-lod.sh` does. Nothing but Docker is needed
on the host.

```bash
./graft.sh            # aerial/ + merged/ → hybrid/
./graft.sh --test     # the tool's own tests
```

| option | default | meaning |
| --- | --- | --- |
| `--cut` | `0.2` | `S`, metres |
| `--top` | `8` | `T`, metres |
| `--aerial-dz` | `-0.12` | `dz`, metres (*Measurements*) |
| `--tint` | off | colour aerial magenta, to see which source is drawn |
| `--out` | `hybrid` | output directory, inside `rad_experiment/` |

It writes `<tile>-lod.rad`, its `.radc` files, and `report.json`: the options
and the counts. It builds in a temporary directory beside the output, and
replaces the tile's previous files only on success.

## The viewer

`viewer/`: one local page with the app's installed Spark 2.4.0 and three, no
map; `node viewer/serve.mjs` serves it. It uses a `THREE.PerspectiveCamera` at
36.87°, so **the pixel limit applies**, with the app's `pagedExtSplats`, 5 M
budget and 512 pages.

- Switch between aerial, merged and hybrid, keeping the camera.
- Set the distance from the tile centre, and play a steady approach.
- Set the switch distance `D`, 30 m at first. For the hybrid the page sets
  `lodScale = D × pixel limit / S`; the other two keep 1.
- Show the drawn splat count.

## Measurements

Taken 2026-12-16 from the two input trees.

**Alignment.** Over 4,256 flat 1 m columns, merged is **0.12 m lower** than
aerial (median; p10–p90 −0.20 to −0.05). The two `GROUNDZ` values differ by
0.10 m in the same direction. Hence `dz`. Horizontal offset was not measured.

**Colour.** Against their nearest aerial leaf, merged leaves are about 0.10
darker per channel (median, 0..1 scale). Individual pairs vary by ±0.7, so
this is a rough indication only.

**Where the switch falls.** Joints are not all of size `S`: an aerial leaf may
be larger, and a node just under a large parent much smaller. At `S` 0.2 and
`D` 30 m, by share of the merged leaves:

| share revealed | 10% | 25% | 50% | 75% | 90% |
| --- | --- | --- | --- | --- | --- |
| once nearer than | 156 m | 60 m | 30 m | 22 m | 16 m |

So 30 m is the middle of a band, mostly 16–60 m, not a line. By drawn area the
middle is farther out, near 110 m, since large splats open first.

**Splats drawn**, in the viewer at 1280 × 1080, pitch 35°:

| distance | aerial | merged | hybrid |
| --- | --- | --- | --- |
| 15 m | 1.31 M | 5.00 M (budget) | 2.69 M |
| 60 m | 1.35 M | 5.00 M (budget) | 2.60 M |
| 300 m | 0.78 M | 1.80 M | 1.25 M |

## Acceptance

Automated, on small generated trees (`./graft.sh --test`):

1. Each node is reachable from the root exactly once, and the node total is
   the sum of the parts.
2. No merged node has children; every merged leaf is present, unchanged.
3. Every childless joint gets a blank.
4. `dz` and the tint change aerial nodes only.
5. A node larger than `T` is kept; a smaller one above the joints is dropped.
6. More than 65,535 children on a node fails.

On every real run the tool reads its output back and checks 1, and that every
chunk the header names exists at its stated size.

By eye, in the viewer, **for the user to judge**:

7. At street level the hybrid looks like merged only: no ghosts or doubles.
8. At 300 m it looks like aerial only.
9. During the approach: no holes, no flicker, no obvious moving boundary.

If 9 fails, the fallback is two separate trees, cross-faded by the app at an
exact distance.

## Decisions for you

1. **Is the 16–60 m band acceptable?** A sharp 30 m line is not possible in one
   RAD tree with unmodified Spark; it needs the two-tree fallback.
2. **Is merged always the better one up close?** On this tile the roofs look
   cleaner in aerial than in merged. Keeping aerial roofs close up would be a
   change to the mosaic's choice, not to this tool.

## After the prototype

Not part of this approval. Production would need:

- **The app**: a pixel limit for the splat layer, probably by making its camera
  a `THREE.PerspectiveCamera`, and the hybrid's `lodScale` per mesh. Without
  both, the hybrid does not switch at 30 m there. The pixel limit affects every tile, not only grafted ones,
  so it needs its own revision of the splat layer spec and its own measurement.
- **The mosaic**: an aerial-only version of each tile beside the current one.
- **`build-lod.sh`**: both trees and the graft, with both inputs in the stamp.
- **The budget**: the hybrid draws all of a tile's joints (0.7 M) out to about
  1.2 km, too many for a city of tiles; `T` and the top levels need a design.
- **`GROUNDZ`**: the merged tile's value, since merged is the reference.

## Files

`aerial/`, `merged/`, `hybrid/` and `hybrid-tint/` are large data and must be gitignored before
anything here is committed. Only this spec, `graft/`, `graft.sh` and `viewer/`
are source.
