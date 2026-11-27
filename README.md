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
| `GET /snapshots/<name>`    | A saved snapshot                             |
| `GET /api/sensors[/<id>]`  | Sensor readings (none registered yet)        |

## Settings

The timelapse interval can be changed from the UI. The value is saved to
`data/settings.json` (see `DATA_DIR`) and survives restarts; `TIMELAPSE_INTERVAL` in
`.env` is only the default used until it's changed there.

## Adding a sensor

Implement the `Sensor` interface and `register()` it inside `initSensors()` in
`apps/server/src/sensors/index.ts`. Don't touch hardware at import time.
