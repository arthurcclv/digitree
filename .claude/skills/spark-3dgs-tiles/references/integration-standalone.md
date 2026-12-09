# Standalone three.js page

A z-up, true-metre east-north-up (ENU) scene centred on one origin point: no Web Mercator
correction. Uses `templates/splat-tiles.ts`, `templates/residency.ts`, `templates/spark-config.ts`.

## Install

```bash
npm install @sparkjsdev/spark@2.4.0 three@^0.186.0   # Spark needs three >= 0.180.0
npm install @mapbox/vector-tile pbf                  # to read the MVT index
```

Spark is ~2.6 MB minified: import it dynamically the first time a capture is due, so pages that
never show splats skip it (`await import("@sparkjsdev/spark")`).

## Skeleton

```ts
import * as THREE from "three";
import { sparkOptions } from "./spark-config";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createSplatTiles } from "./splat-tiles";

const renderer = new THREE.WebGLRenderer({ antialias: false }); // MSAA halves Spark's fps
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// PerspectiveCamera, not THREE.Camera: otherwise lodRenderScale is ignored.
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 5000);
camera.up.set(0, 0, 1); // z is up in the splat files
camera.position.set(-150, -150, 120);
camera.lookAt(0, 0, 0);

const spark = await import("@sparkjsdev/spark");
const sparkRenderer = new spark.SparkRenderer({
  renderer,
  ...sparkOptions(spark, { priority: "balanced" }), // TODO(intake)
});
scene.add(sparkRenderer);

const tiles = createSplatTiles({
  spark,
  scene,
  sparkRenderer,
  camera,
  source: {
    tiles: "http://<host>:3001",               // TODO(intake) Martin base, or "/tiles" behind a proxy
    files: "http://<host>:3080",               // TODO(intake) file server base, "https://<host>:3443", or "/files"
    layer: "splats",                           // TODO(intake)
    lodPath: (stem) => `/3dgs-lod/${stem}-lod.rad`, // TODO(intake)
  },
  origin: { lng: 121.5384, lat: 25.043 },      // the scene's (0, 0, 0)
});

const controls = new OrbitControls(camera, renderer.domElement);
controls.addEventListener("end", () => tiles.plan());  // plan when the camera stops
tiles.plan();

renderer.setAnimationLoop(() => {
  renderer.render(scene, camera); // the drawn set changes only on plan() and finished loads
});
```

## Notes

- `enu()` in `splat-tiles.ts` converts lng/lat to true metres east/north of the origin with WGS 84
  radii (mm-exact within a few km). Past ~20 km from the origin, rebuild the frame at a new origin
  when the view settles.
- `new SplatMesh(...)` returns at once; `await mesh.initialized` waits for the `.rad` header.
  Spark streams chunks by itself as the camera moves.
- Resize: update `camera.aspect`, call `camera.updateProjectionMatrix()` (fine here: the matrix
  is not overridden), and `renderer.setSize`.
