# HomeServer

A Raspberry Pi with a USB camera: a live MJPEG stream, a timelapse, a parking-spot detector and a web UI.

The camera can be on a Pi that only does capture, with everything else on a second machine that
reaches the Pi over [Tailscale](https://tailscale.com):

```
        Pi (apps/infra)                                   Server machine (apps/server + apps/web)
 USB camera → ffmpeg capture ──── Tailscale (tailnet only) ────→ detector, timelapse, photos, UI
 sensors                          http://<pi>:5100               served on PORT (point ngrok here)
```

Or it can be plugged straight into the server machine, with no Pi at all. See [Camera](#camera).

```
apps/infra       Runs on the Pi: camera capture and sensors, served on the Tailscale address only
apps/server      Fastify + TypeScript: the camera (its own or the Pi's), detector, timelapse, API, serves the UI
apps/web         Vite + React + TypeScript UI
packages/camera  Camera adapters (USB, Pi camera module, test image, remote Pi) behind one interface
packages/mjpeg   MJPEG parsing and streaming, used by camera, infra and server
packages/shared  API types shared by all of the above
```

With a camera on the Pi, to keep traffic from the Pi low, the server holds the Pi's full-rate stream open only while someone is
watching the live view. The rest of the time it fetches one frame a second, which is all the detector
and timelapse need.

## Setup

Requires Node 22.13+ (pnpm 11 needs it) and pnpm (`corepack enable` sets up the pinned pnpm version). Each machine gets its
own checkout and its own `.env`:

```sh
cp .env.example .env   # then adjust: the Pi reads the "Pi" and "Camera" sections, the server "Server" and "Camera"
```

### On the Pi

1. Install Tailscale and log in: `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --ssh`
   (`--ssh` lets you manage the Pi with `ssh pi@<pi-name>` from any tailnet device; it isn't needed for the stream).
2. Install ffmpeg, which reads the USB camera: `sudo apt install ffmpeg v4l-utils`. Plug the camera in and
   check it's seen: `v4l2-ctl --list-devices`. See [Camera](#camera) for choosing its resolution.
3. Install and build only the capture service. This skips the server's and UI's dependencies, such as `sharp` and Vite:
   ```sh
   pnpm install --filter @homeserver/infra...
   pnpm build:infra
   ```
4. Run it as a service (edit `User`/`WorkingDirectory` in the unit first if needed):
   ```sh
   sudo cp apps/infra/deploy/homeserver-infra.service /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now homeserver-infra
   journalctl -u homeserver-infra -f
   ```

The service listens only on the Pi's Tailscale address (`INFRA_HOST=tailscale`), so the camera can't be
reached from the LAN or the internet, only from your tailnet. At boot it waits for Tailscale to connect.

### On the server machine

1. With the camera on a Pi: install Tailscale and log in to the same tailnet. Check you can reach the Pi:
   `curl http://<pi-name>:5100/status`, then set `CAMERA_URL=http://<pi-name>:5100` in `.env` (the Pi's
   MagicDNS name, or its `tailscale ip -4`).
2. With the camera plugged into this machine instead: set `CAMERA_SOURCE=usb` (or `rpicam`) in `.env` and
   install what captures it, as in step 2 on the Pi. Without a camera at all, set `CAMERA_ENABLED=false`.
3. `pnpm install && pnpm build && pnpm start`, then point ngrok at `PORT` (default 5000): `ngrok http 5000`.
4. On Linux, run it as a service so it comes back after a crash or reboot (edit `User`/`WorkingDirectory`
   in the unit first):
   ```sh
   sudo cp apps/server/deploy/homeserver.service /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now homeserver
   journalctl -u homeserver -f
   ```
   ngrok can run as a service too: `ngrok service install --config <path to ngrok.yml>`.

## Commands

| Command            | What it does                                                                     |
| ------------------ | -------------------------------------------------------------------------------- |
| `pnpm dev`         | Server (restarts on change) + Vite dev server on port 5173.                      |
| `pnpm build`       | Typechecks and builds everything.                                                |
| `pnpm start`       | Runs the built server, which also serves the built UI, on `PORT`.                |
| `pnpm build:infra` | Builds only the Pi capture service (and the packages it uses).                   |
| `pnpm start:infra` | Runs the built Pi capture service (systemd does this on the Pi).                 |
| `pnpm typecheck`   | Typechecks everything without building.                                          |
| `pnpm test`        | Runs the tests.                                                                  |

### Developing off the Pi

Set `CAMERA_SOURCE=mock` and `pnpm dev` streams a test image with no Pi or camera, or `usb` to use a
webcam on your computer (needs ffmpeg). To try the capture service too, run it with
`pnpm --filter @homeserver/infra dev` (it listens on `127.0.0.1:5100` in development, which is also
the server's default `CAMERA_URL`) and set `CAMERA_SOURCE=remote` for the server. On macOS, port 5000 is taken by AirPlay Receiver, so also
set `PORT` to something else, e.g. `5050`.

## Endpoints

| Route                      | Description                                  |
| -------------------------- | -------------------------------------------- |
| `GET /stream/video`        | Live MJPEG stream (use as an `<img>` src)    |
| `GET /api/health`          | Server and camera status (`camera` is null with `CAMERA_ENABLED=false`) |
| `GET /api/snapshots`       | Recent snapshots (`?limit=`, `?before=<name or timestamp>`)     |
| `GET /api/snapshots/<name>/thumb` | A small version of a snapshot, cached in `DATA_DIR/thumbnails` |
| `POST /api/snapshots`      | Save the current frame                       |
| `DELETE /api/snapshots/<name>` | Delete one snapshot                      |
| `POST /api/snapshots/delete`   | Delete several: `{"names": [...]}`       |
| `GET /api/settings`        | Settings and timelapse status                |
| `PATCH /api/settings`      | Change settings, e.g. `{"timelapseIntervalSeconds": 300}` (0 pauses) |
| `GET /api/detector`        | Parking-spot state, setup and recent changes |
| `PATCH /api/detector`      | Set the area and/or threshold: `{"region": {"x","y","width","height"}, "threshold": 20}` (0–1 coordinates) |
| `POST /api/detector/references` | Save a reference: `{"label": "Our car"}`, or add `"snapshot": "<name>"` to use a saved photo |
| `PATCH`/`DELETE /api/detector/references/<id>` | Rename (`{"label"}`) or delete a reference |
| `GET /api/push`            | The public key browsers subscribe with       |
| `GET`/`PUT`/`DELETE /api/push/devices/<id>` | A device's notification settings: `{"subscription", "events": ["spot", "unknown", "offline"]}`; `<id>` is the SHA-256 of its push endpoint |
| `POST /api/push/devices/<id>/test` | Send that device a test notification |
| `GET /snapshots/<name>`    | A saved snapshot                             |
| `GET /api/sensors[/<id>]`  | Sensor readings from the Pi (none registered yet) |

### Pi capture service (apps/infra, tailnet only)

| Route              | Description                                                   |
| ------------------ | ------------------------------------------------------------- |
| `GET /stream`      | Live MJPEG stream                                             |
| `GET /frame.jpg`   | The newest frame (503 while the camera is down)               |
| `GET /status`      | Camera status and uptime                                      |
| `GET /sensors[/<id>]` | Sensor readings                                            |

## Settings

The timelapse interval can be changed from the UI. The value is saved to
`data/settings.json` (see `DATA_DIR`) and survives restarts; `TIMELAPSE_INTERVAL` in
`.env` is only the default used until it's changed there.

## Storage

Snapshots are deleted after `SNAPSHOT_RETENTION_DAYS` (default 7). To also cap their total size, set
`SNAPSHOT_MAX_MB`: the oldest are deleted while they take more. Both are applied hourly, so the folder
can briefly go over the cap. If the disk has less than `SNAPSHOT_MIN_FREE_MB` free (default 500),
nothing is deleted to make room: the timelapse skips its photos and the Snapshot button reports why,
until space is freed. Settings → Storage shows the current use.

## Parking spot detector

Watches one area of the frame and reports which saved reference it looks most like, e.g. "Our car",
"Neighbor's car" or "Empty". Set it up from the UI (Parking spot → Set up):

1. Drag on the image to mark where the car shows.
2. Save a reference for each state, from the live camera or from a saved photo. Several references can
   share a name (say, "Empty" by day and by night); the closest one wins.
3. Adjust the threshold if needed: a reference only counts as a match if its colour difference is at or
   below it; otherwise the spot shows "Not recognized".

The area is checked every 2 seconds, and the state changes after 3 matching checks in a row.
Frames must be missing for about 15 seconds before it shows as offline, so a short dropout doesn't reset it. Setup,
reference frames and recent changes are saved in `data/detector/`, so a restart keeps them.
Moving the area re-measures every reference from its
saved frame, so references don't need to be redone.

## Camera

`CAMERA_SOURCE` in `.env` chooses the camera, on the Pi and on the server alike:

| `CAMERA_SOURCE` | Camera                                                                  | Default for   |
| --------------- | ----------------------------------------------------------------------- | ------------- |
| `usb`           | A USB webcam plugged into this machine, captured with ffmpeg           | the Pi        |
| `rpicam`        | A Raspberry Pi camera module, captured with `rpicam-vid`                |               |
| `mock`          | A test image, for development without a camera                         |               |
| `remote`        | Server only: the camera on a Pi, through its capture service at `CAMERA_URL` | the server |

So the camera can sit on a Pi (`remote` on the server, `usb` or `rpicam` on the Pi), or be plugged
straight into the server (`usb` or `rpicam` there, and no Pi service). `CAMERA_ENABLED=false` runs the
server with no camera: the camera code isn't loaded, and the UI shows only photos and settings.

Each kind of camera is an adapter in `packages/camera` behind one `Camera` interface, which is all the
server and the Pi service use. To add one, write a class implementing `Camera` (extending `FrameSource`
does most of the work), add its name to `CameraSource` and a line to `ADAPTERS` in
`packages/camera/src/index.ts`.

### USB cameras

Captured with ffmpeg. Most webcams send MJPEG, which is passed straight through, so capture uses almost no CPU.

- **Which camera:** the first one in `/dev/v4l/by-id/`, looked up each time capture starts, so it can be
  plugged in after boot or replugged. To pick one, set `CAMERA_DEVICE` to its path there (more stable
  than `/dev/video0`, whose number can change).
- **Resolution and frame rate:** `CAMERA_WIDTH`, `CAMERA_HEIGHT` and `CAMERA_FPS` must be a mode the
  camera offers as MJPEG. List them with `v4l2-ctl -d /dev/video0 --list-formats-ext` (look under
  `'MJPG'`). 1280x720 at 30 fps suits most webcams.
- **A camera without MJPEG** (only `'YUYV'` in that list): set `CAMERA_FORMAT=raw` and ffmpeg encodes
  the frames. That costs CPU, so keep the resolution or frame rate modest on a Pi.
- **A Raspberry Pi camera module:** set `CAMERA_SOURCE=rpicam` to use `rpicam-vid` (in `rpicam-apps`,
  which Raspberry Pi OS includes).

If the camera doesn't come up, the status shows the last error, with a hint for the common ones (ffmpeg
missing, camera unplugged or busy, no permission, unsupported mode): hover the status in the UI, or
`curl http://<pi-name>:5100/status` on the Pi. The service's user must be in the `video` group (`pi` is
by default; otherwise `sudo usermod -aG video <user>`).

## Notifications

Each phone or browser can get a notification when the parking spot changes (a saved reference such as
"Our car" or "Empty"), when something unrecognized is in it, and when the camera goes offline or comes
back. Turn them on in Settings → Notifications on each device, and use "Send a test" to check.

> **TODO:** sending isn't built yet. Devices can turn notifications on and choose events, and are saved,
> but nothing is delivered ("Send a test" says so) until the sender in `apps/server/src/push.ts` is
> written (see `notImplemented` there). The `web-push` library that sent them was removed because it
> broke the build.

- They need HTTPS, so open the UI through the ngrok address, not the server's IP.
- On iPhone and iPad (iOS 16.4+), first add HomeServer to the Home Screen (Share → Add to Home Screen)
  and open it from there; Safari tabs can't receive them.
- At most one is sent per minute: if the spot flickers, you get the latest state once the minute is up,
  or nothing if it ended where it was. The camera must be offline for 2 minutes before you're told,
  so a quick Pi reboot goes unnoticed. Editing the parking setup never notifies.
- They're sent with Web Push, through the browser maker's push service (Google, Apple, Mozilla). The
  server's keys and the list of devices are in `data/push/`. Deleting `vapid.json` makes new keys,
  after which each device has to turn notifications on again.
- If iPhone notifications don't arrive, set `PUSH_SUBJECT` to your own `mailto:` address; Apple rejects
  some placeholder contacts.

## Adding a sensor

Implement the `Sensor` interface and `register()` it inside `initSensors()` in
`apps/infra/src/sensors/index.ts`. Don't touch hardware at import time.
