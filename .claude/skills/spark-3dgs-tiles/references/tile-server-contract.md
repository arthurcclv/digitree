# Tile server contract

The server side is two origins: Martin (the MVT index) and a static file server (the LoD files).
`<host>` and the ports below are the reference deployment's defaults; always use the values
from intake.

## Contents
- Endpoints
- Feature properties
- Splat frame
- CORS and caching
- HTTPS frontends
- Server checks

## Endpoints

| URL | Returns | Notes |
|---|---|---|
| `<martin>/catalog` | JSON | Martin's sources, as keys of `tiles` (`{"tiles": {"splats": {...}}}`) |
| `<martin>/splats` | TileJSON 3.0.0 | Do **not** take tile URLs from its `tiles` field: Martin reports the host it was asked on |
| `<martin>/splats/{z}/{x}/{y}` | MVT, `application/x-protobuf` | Layer `splats`, zoom 14–20; `204` where no tile. Read z14 only |
| `<files>/3dgs-lod/<stem>-lod.rad` | binary, ~70 KB | LoD header; `Range` requests answer `206` |
| `<files>/3dgs-lod/<stem>-lod-<n>.radc` | binary, ~1.1 MB | One 65,536-splat chunk, fetched whole |
| `<files>/3dgs/<file>` | binary `.ply` | The full capture; not needed for display |

- `<stem>` = the feature's `file` minus its extension, URL-encoded.
- A tile id is `<EPSG>-<E0>-<N0>`: its UTM south-west corner in metres (e.g. `32651-351900-2770400`).
- Paths outside `/3dgs/` and `/3dgs-lod/` on the file server return `404`.
- Reference build: Spark 2.4.0 `build-lod --quality --rad-chunked`. Tiles are 100 m squares.

## Feature properties

One point per capture, at its centre.

| Property | Type | Meaning |
|---|---|---|
| `splat_id` | text | Tile id; dedupe key |
| `file` | text | `<splat_id>.ply` |
| `bytes` | int8 | Size of the `.ply` |
| `lng`, `lat` | float8 | Exact WGS 84 origin. Use these, not the geometry (snapped up to 0.27 m) |
| `ground_z` | float8 | Local z of the ground (ellipsoidal height, ~25 m in Taipei); draw this z at map ground |
| `heading_deg` | real | Bearing of the file's +y axis, clockwise from true north (~359.38°) |
| `scale` | real | True metres per file unit (~1.00013) |
| `scans` | text | The scans the tile was built from, `;`-separated, most voxels won first; `''` when unknown. Display only (e.g. name them when a tile is clicked) |

Reject a feature with any placement property missing or invalid rather than draw it in the
wrong place. `scans` is display only: a client that does not show scans can treat a missing
`scans` as `''` (`featureOf` in `templates/splat-tiles.ts`).

Example (`14/13723/7014`):

```json
{"splat_id":"32651-351900-2770400","file":"32651-351900-2770400.ply","bytes":2271707,
 "lng":121.53244597189193,"lat":25.042442011638826,"ground_z":25.258,
 "heading_deg":359.378662109375,"scale":1.0001293420791626,"scans":"<scan>;<scan>"}
```

## Splat frame

Each file is metric and z-up, centred at the origin, +y grid north, z = WGS 84 ellipsoidal
height. SH degree 0, trained anti-aliased (so `blurAmount: 0.3`).

Placement in a true-metre east-north-up scene:

```
position = enu(lng, lat) + (0, 0, -ground_z * scale)
rotation.z = -heading_deg * PI / 180
scale = scale (uniform)
```

Adjacent tiles each lowered by their own `ground_z` can show small steps at shared edges. To
avoid them, lower every tile by one shared height: the median `ground_z` of the mosaic (25.85 m
for the Taipei captures, which leaves each tile within ~0.8 m of map ground).

## CORS and caching

- Martin echoes the request's `Origin` in `Access-Control-Allow-Origin`.
- The file server sends, on every `/3dgs/` and `/3dgs-lod/` response (incl. `206`, `304`, `404`):
  `Access-Control-Allow-Origin: *`,
  `Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, ETag`,
  `Access-Control-Allow-Methods: GET, HEAD, OPTIONS`,
  `Access-Control-Allow-Headers: Range, If-None-Match, If-Modified-Since`,
  `Access-Control-Max-Age: 86400`. `OPTIONS` → `204`.
- Files carry an ETag and `Cache-Control: no-cache`: browsers revalidate and get `304`.
- No authentication on either server.

## HTTPS frontends

A page served over HTTPS cannot call `http://` origins (mixed content).

- **Files: use the HTTPS listener when the server has one.** The reference file server can also
  listen with TLS and HTTP/2 (`https://<host>:3443`, beside `http://<host>:3080`), serving the
  same paths and CORS headers. It needs an operator-supplied certificate that names the host the
  browser uses and that the browser trusts. HTTP/2 also lifts the 6-connection limit that chunk
  fetches share over HTTP/1.1. Check it with
  `curl -sI --http2 https://<host>:3443/3dgs-lod/<stem>-lod.rad` (status line `HTTP/2 200`).
- **Martin stays HTTP/1.1, plain HTTP**: proxy it from the frontend's own server.
- **No HTTPS listener on files**: proxy it too.

```nginx
location /tiles/ { proxy_pass http://<host>:3001/; }
location /files/ { proxy_pass http://<host>:3080/; }   # only without the HTTPS listener
```

Use relative bases for proxied origins (`tiles: "/tiles"`, `files: "/files"`). The trailing `/`
strips the prefix. Keep the `Range` header (nginx passes it by default): Spark needs it for every
`.rad` header. A proxy speaks HTTP/1.1 upstream, so a proxied files origin keeps the connection
limit. In Vite dev, `server.proxy` with a `rewrite` that strips the prefix does the same.

## Server checks

`scripts/check-server.sh` runs these. Failures and fixes for the reference deployment (run on the
server host, from the deployment's `infra/` directory):

| Failure | Cause | Fix |
|---|---|---|
| Connection refused on either port | infra started without `PUBLISH_ADDR`, so both listen on `127.0.0.1` | `PUBLISH_ADDR=0.0.0.0 MARTIN_PORT=3001 ./load.sh` |
| Worked, then refused after a `docker compose` command | Compose recreated services without `PUBLISH_ADDR` | Pass `PUBLISH_ADDR` and `MARTIN_PORT` to every compose command |
| `.rad` blocked by CORS | File server runs an older config | Re-run `./load.sh` |
| Range request returns `200`, not `206` | A proxy strips `Range` | Fix the proxy |
| File server not on 3080 | Port taken; infra used another `FILES_PORT` | Use that port |
| Preflight lacks `Range` in `Access-Control-Allow-Headers` | File server or proxy config without the CORS set above | Add `Range` to the allowed headers |
| HTTPS listener refuses or resets on 3443 | No certificate in the TLS directory, so TLS is off | Supply `cert.pem` + `key.pem` and re-run `./load.sh` |
