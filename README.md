# HomeServer

Raspberry Pi camera server: a live MJPEG stream, a timelapse, and a web UI, all served from one port.

```
apps/server      Fastify + TypeScript: camera (rpicam-vid), stream, timelapse, API, serves the UI
apps/web         Vite + React + TypeScript UI
packages/shared  API types shared by both
```

## Setup

Requires Node 20.12+ and pnpm (`corepack enable` sets up the pinned pnpm version).

```sh
pnpm install
cp .env.example .env   # then adjust
```

## Commands

| Command          | What it does                                                                 |
| ---------------- | ---------------------------------------------------------------------------- |
| `pnpm dev`       | Server (restarts on change) + Vite dev server with hot reload on port 5173.  |
| `pnpm build`     | Typechecks and builds the server and the UI.                                 |
| `pnpm start`     | Runs the built server, which also serves the built UI, on `PORT`.            |
| `pnpm typecheck` | Typechecks everything without building.                                      |

In production, point ngrok at `PORT` (default 5000): `ngrok http 5000`.

### Developing off the Pi

Set `CAMERA_MOCK=true` to stream a test image instead of running `rpicam-vid`.
On macOS, port 5000 is taken by AirPlay Receiver, so also set `PORT` to something else, e.g. `5050`.

## Endpoints

| Route                      | Description                                  |
| -------------------------- | -------------------------------------------- |
| `GET /stream/video`        | Live MJPEG stream (use as an `<img>` src)    |
| `GET /api/health`          | Server and camera status                     |
| `GET /api/snapshots`       | Recent snapshots (`?limit=`, `?before=`)     |
| `POST /api/snapshots`      | Save the current frame                       |
| `DELETE /api/snapshots/<name>` | Delete one snapshot                      |
| `POST /api/snapshots/delete`   | Delete several: `{"names": [...]}`       |
| `GET /api/settings`        | Settings and timelapse status                |
| `PATCH /api/settings`      | Change settings, e.g. `{"timelapseIntervalSeconds": 300}` (0 pauses) |
| `GET /api/detector`        | Parking-spot state, setup and recent changes |
| `PATCH /api/detector`      | Set the area and/or threshold: `{"region": {"x","y","width","height"}, "threshold": 20}` (0–1 coordinates) |
| `POST /api/detector/references` | Save a reference: `{"label": "Our car"}`, or add `"snapshot": "<name>"` to use a saved photo |
| `PATCH`/`DELETE /api/detector/references/<id>` | Rename (`{"label"}`) or delete a reference |
| `GET /snapshots/<name>`    | A saved snapshot                             |
| `GET /api/sensors[/<id>]`  | Sensor readings (none registered yet)        |

## Settings

The timelapse interval can be changed from the UI. The value is saved to
`data/settings.json` (see `DATA_DIR`) and survives restarts; `TIMELAPSE_INTERVAL` in
`.env` is only the default used until it's changed there.

## Parking spot detector

Watches one area of the frame and reports which saved reference it looks most like, e.g. "Our car",
"Neighbor's car" or "Empty". Set it up from the UI (Parking spot → Set up):

1. Drag on the image to mark where the car shows.
2. Save a reference for each state, from the live camera or from a saved photo. Several references can
   share a name (say, "Empty" by day and by night); the closest one wins.
3. Adjust the threshold if needed: a reference only counts as a match if its colour difference is at or
   below it; otherwise the spot shows "Not recognized".

The area is checked every 2 seconds, and the state changes after 3 matching checks in a row. Setup and
reference frames are saved in `data/detector/`. Moving the area re-measures every reference from its
saved frame, so references don't need to be redone.

## Adding a sensor

Implement the `Sensor` interface and `register()` it inside `initSensors()` in
`apps/server/src/sensors/index.ts`. Don't touch hardware at import time.
