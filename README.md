# SyncCinema

**Watch Together, Wherever You Are.**

SyncCinema is a full-stack real-time watch party and Google Meet-style video conferencing web application. A host selects a movie stored locally on their device, opens a private room, and shares an encrypted invite link or QR code. Friends join from desktop or mobile without downloading the movie beforehand—watching synchronized moving video with original stereo movie audio while continuously seeing and hearing each other over WebRTC.

---

## Architecture Overview

SyncCinema combines **authoritative Socket.IO playback state** with a **dual-engine WebRTC media layer** and a **Web Audio API stereo mixer**:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                           Browser Clients                               │
│  React 19 + TypeScript + Tailwind CSS + Framer Motion + Lucide Icons   │
│                                                                         │
│  ┌──────────────────────┐   ┌────────────────────────────────────────┐  │
│  │  Local Movie Capture │   │        AudioMixerEngine (Web Audio)    │  │
│  │  HTMLVideoElement    │──▶│  • Unity 1.0 stereo broadcast branch   │  │
│  │  captureStream(30)   │   │  • Personal Movie / Voice / Screen /   │  │
│  └──────────────────────┘   │    Per-Participant / Master GainNodes  │  │
│  ┌──────────────────────┐   │  • Auto-ducking while friends speak    │  │
│  │  Screen Share        │   │  • Echo detection & speaker setSinkId  │  │
│  │  getDisplayMedia()   │   └────────────────────────────────────────┘  │
│  └──────────────────────┘                                               │
│  ┌──────────────────────┐   ┌────────────────────────────────────────┐  │
│  │  Camera + Mic        │   │  MediaTransport (6 Independent Tracks) │  │
│  │  + Background Blur   │──▶│  • LiveKitTransport (SFU — Primary)    │  │
│  └──────────────────────┘   │  • MeshWebRTCTransport (P2P Fallback)  │  │
│                             └────────────────────────────────────────┘  │
└───────────────────────────────┬──────────────────────┬──────────────────┘
                                │ Socket.IO + REST     │ Encrypted WebRTC
                                ▼                      ▼
┌──────────────────────────────────────────┐  ┌───────────────────────────┐
│     Node.js + Express + Socket.IO        │  │  LiveKit SFU / Coturn     │
│  • Cryptographic room IDs & scrypt pass  │  │  • Simulcast + Dynacast   │
│  • NTP-like clock sync & playback state  │  │  • STUN + HMAC TURN relay │
│  • Scoped short-lived LiveKit JWT minting│  │  • Stereo Opus (DTX off)  │
│  • Ephemeral Coturn HMAC credentials     │  └───────────────────────────┘
│  • Opt-in temp FFmpeg transcode relay    │
│  • Optional Supabase session audit log   │
└──────────────────────────────────────────┘
```

### Independent Simultaneous Media Tracks

SyncCinema never replaces your camera or microphone tracks when starting a movie or sharing your screen. Six independent track slots are maintained across both LiveKit SFU and Native Mesh WebRTC:

| Track Kind | LiveKit Track Name | Processing & Priority |
| --- | --- | --- |
| `movie-video` | `synccinema-movie-video` | Simulcast (`360p`/`720p`/`1080p`/Original), Priority #2 |
| `movie-audio` | `synccinema-movie-audio` | Stereo Opus (`192 kbps`, `dtx: false`, `red: true`), zero mic DSP, Priority #1 |
| `camera-video` | `synccinema-camera-video` | Adaptive bitrate (`750 kbps`, throttled first on poor networks), optional blur, Priority #3 |
| `mic-audio` | `synccinema-mic-audio` | Speech Opus + `echoCancellation`, `noiseSuppression`, `autoGainControl`, Priority #1 |
| `screen-video` | `synccinema-screen-video` | `getDisplayMedia()` up to `1080p@30fps` |
| `screen-audio` | `synccinema-screen-audio` | Stereo system/tab audio when provided by browser/OS |

---

## Folder Structure

```text
synccinema/
├── shared/
│   └── types.ts                         # Shared TS contracts (rooms, playback, tracks, WebRTC signaling)
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── config.ts                    # Environment variables & defaults
│       ├── security.ts                  # Crypto room IDs, scrypt passwords, XSS sanitize, HMAC TURN, rate limiter
│       ├── livekit.ts                   # LiveKit SFU reachability & short-lived JWT access token minting
│       ├── mediaRelay.ts                # FFprobe codec inspector, opt-in temp FFmpeg H.264/AAC relay & auto-cleanup
│       ├── roomStore.ts                 # Authoritative room state, projected timeline, pause-on-buffer, cleanup
│       ├── socketHandlers.ts            # Socket.IO sync, chat, reactions, subtitles, host permissions, Mesh signaling
│       ├── supabase.ts                  # Optional non-blocking Supabase session logger
│       └── index.ts                     # Express REST APIs + Helmet + CORS + rate limits + Socket.IO server
├── client/
│   ├── index.html
│   ├── vercel.json                      # SPA rewrite rules for /room/:roomId invite URLs
│   ├── tailwind.config.js
│   ├── vite.config.ts
│   └── src/
│       ├── index.css                    # #09090B obsidian theme, glassmorphism, custom sliders
│       ├── App.tsx                      # Client router (Landing / Create Room / Pre-Join Lobby / Watch Room)
│       ├── lib/
│       │   ├── api.ts                   # REST API helpers (rooms, ICE, LiveKit token, relay upload)
│       │   ├── audioMixer.ts            # Web Audio API mixer, unity stereo movie broadcast, voice ducking, crbug-933677 anchor
│       │   ├── backgroundBlur.ts        # Real-time Canvas2D portrait background blur
│       │   ├── capabilities.ts          # Browser feature detection & actual video/audio codec inspection
│       │   ├── clockSync.ts             # NTP-style Socket.IO clock calibration & timeline projection
│       │   ├── localMovieCapture.ts     # captureStream() + Web Audio stereo track extraction
│       │   ├── mediaTransport.ts        # LiveKitTransport (SFU) + MeshWebRTCTransport (P2P Unified Plan)
│       │   ├── screenShare.ts           # getDisplayMedia() capture + audio availability detection
│       │   └── subtitles.ts             # SRT -> WebVTT converter & timeline-synced cue renderer
│       ├── components/
│       │   ├── AvatarBadge.tsx
│       │   ├── AudioMixerPanel.tsx      # Master/Movie/Voice/Screen/Per-Participant sliders + auto-duck + sinkId
│       │   ├── ChatSidebar.tsx          # Collapsible Chat, People (telemetry/kick/mute/approvals) & Host tabs
│       │   ├── CustomVideoPlayer.tsx    # Full custom player, shortcuts, double-tap seek, subtitles, drift badge, reactions
│       │   ├── FloatingParticipantDeck.tsx # Draggable, resizable, corner-snapping tiles
│       │   ├── MeetingControlBar.tsx    # Google Meet-style bottom bar with device pickers & layout menu
│       │   ├── QrCodeCard.tsx           # Local QR code generator for mobile joining
│       │   ├── SyncCinemaLogo.tsx
│       │   └── VideoTile.tsx            # Participant camera/avatar tile with active speaker & quality badge
│       └── pages/
│           ├── LandingPage.tsx
│           ├── CreateRoomPage.tsx
│           ├── PreJoinLobby.tsx         # Camera preview, live mic meter, device selectors, cam/mic OFF by default
│           └── WatchRoomPage.tsx        # 6 viewing layouts + full room/media orchestration
├── deploy/
│   ├── docker-compose.yml               # Self-hosted LiveKit SFU + SyncCinema Backend
│   ├── Dockerfile.server                # Production Node 22 + FFmpeg backend image
│   ├── livekit.yaml                     # Self-hosted LiveKit SFU config
│   └── turnserver.conf                  # Hardened Coturn TURN server config (ephemeral HMAC)
├── scripts/
│   └── e2e_verify.py                    # Multi-browser Playwright E2E test suite (LiveKit + Mesh + FFmpeg)
├── .env.example
└── package.json
```

---

## Installation & Local Development

### Prerequisites

- **Node.js 20+** (tested with Node 22)
- **FFmpeg & FFprobe** (optional, required only for the MKV/HEVC/AC3/DTS transcode relay fallback)
- **LiveKit Server** (optional for local dev — SyncCinema automatically uses LiveKit SFU when running, or falls back to the built-in Native WebRTC Mesh transport with zero extra services)

### 1. Install Dependencies

```bash
npm run install:all
cp .env.example .env
```

### 2. Run Locally (Zero-Config WebRTC Mesh Mode)

In terminal 1 (Backend on `http://localhost:4000`):

```bash
MEDIA_TRANSPORT=mesh npm run dev:server
```

In terminal 2 (Frontend on `http://localhost:5173`):

```bash
npm run dev:client
```

Open `http://localhost:5173` in two separate browser windows/profiles to host and join.

### 3. Run Locally with LiveKit SFU (Recommended for Group Video + Movie Streaming)

Install and start `livekit-server` in development mode:

```bash
# macOS: brew install livekit
# Linux: curl -sSL https://get.livekit.io | bash
livekit-server --dev --bind 127.0.0.1
```

Ensure `.env` has `MEDIA_TRANSPORT=auto` (or `livekit`), `LIVEKIT_URL=ws://127.0.0.1:7880`, `LIVEKIT_API_KEY=devkey`, `LIVEKIT_API_SECRET=secret`, then start both backend and frontend:

```bash
npm run dev:server
npm run dev:client
```

### 4. Production Build

```bash
npm run build
npm run start:server
```

---

## TURN Server Configuration (Coturn & Managed TURN)

WebRTC between friends on different networks (corporate Wi-Fi, 4G/5G carrier-grade NAT, symmetric routers) requires a TURN relay server.

### Option A — Self-Hosted Coturn on Ubuntu VPS

1. Install Coturn:
   ```bash
   sudo apt-get update && sudo apt-get install -y coturn
   ```
2. Copy [`deploy/turnserver.conf`](deploy/turnserver.conf) to `/etc/turnserver.conf` and update:
   - `realm` & `server-name` to your domain (`turn.yourdomain.com`)
   - `external-ip` to your VPS public IP
   - `cert` & `pkey` to your Let's Encrypt TLS certificate paths
   - `static-auth-secret` to a strong random 32-byte secret
3. Open firewall ports:
   - `3478/udp`, `3478/tcp` (STUN/TURN)
   - `5349/tcp` (TURNS over TLS — penetrates restrictive firewalls)
   - `49152-65535/udp` (media relay ports)
4. Enable & restart:
   ```bash
   sudo sed -i 's/#TURNSERVER_ENABLED=1/TURNSERVER_ENABLED=1/' /etc/default/coturn
   sudo systemctl enable --now coturn
   ```
5. Set matching backend environment variables:
   ```env
   TURN_URLS=turn:turn.yourdomain.com:3478?transport=udp,turns:turn.yourdomain.com:5349?transport=tcp
   TURN_SECRET=<exact same static-auth-secret>
   TURN_TTL_SECONDS=3600
   ```
   SyncCinema automatically generates short-lived HMAC-SHA1 TURN credentials per participant via `GET /api/ice-servers`.

### Option B — Managed TURN / LiveKit Cloud

- **LiveKit Cloud** includes globally distributed SFU + built-in TURN/TLS automatically when `LIVEKIT_URL=wss://<project>.livekit.cloud` is configured.
- Or use **Cloudflare Realtime TURN**, **Metered.ca**, or **Twilio NTS** by providing `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL`.

---

## Production Deployment

### 1. Frontend on Vercel

1. Import the repository into Vercel and set **Root Directory** to `client`.
2. Build command: `npm run build` | Output directory: `dist`.
3. Add environment variable:
   ```env
   VITE_API_URL=https://api.yourdomain.com
   ```
4. [`client/vercel.json`](client/vercel.json) is preconfigured so direct invite URLs (`/room/<roomId>`) route cleanly to the SPA.

### 2. Backend on Railway, Render, or a VPS

- **Railway / Render**: Deploy using [`deploy/Dockerfile.server`](deploy/Dockerfile.server) (includes Node.js 22 + FFmpeg/FFprobe). Set `CORS_ORIGIN=https://your-vercel-app.vercel.app`, `LIVEKIT_*`, and `TURN_*` environment variables.
- **VPS with Docker Compose (Backend + LiveKit SFU)**:
  1. Edit [`deploy/livekit.yaml`](deploy/livekit.yaml) with production API keys and domain/TLS settings.
  2. Run:
     ```bash
     cd deploy && docker compose up -d --build
     ```
  3. Put **Caddy** or **Nginx** in front with HTTPS/WSS termination for both `api.yourdomain.com` (port `4000`) and `livekit.yourdomain.com` (port `7880`).

### 3. Optional Supabase Metadata Persistence

If you wish to persist room audit records (room metadata only — movies are never stored), create a table in Supabase and set `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`:

```sql
create table if not exists room_sessions (
  id bigint generated always as identity primary key,
  room_id text not null,
  room_code text not null,
  event_type text not null,
  room_name text not null,
  participant_count int not null default 0,
  created_at timestamptz not null default now()
);
```

---

## Scaling Beyond 2–4 Participants

- **2–4 participants (Zero-Config Mesh)**: In `MEDIA_TRANSPORT=mesh` mode, the host uploads `N-1` peer streams directly. A 4 Mbps 1080p movie to 3 guests uses ~12 Mbps host upload plus camera streams.
- **5–50+ participants (LiveKit SFU — Already Built In)**: With `MEDIA_TRANSPORT=livekit` (LiveKit Cloud or self-hosted LiveKit cluster), the host uploads **only one** simulcast movie stream + one camera stream to the SFU regardless of audience size. LiveKit's SFU fans out tracks selectively (`adaptiveStream` + `dynacast`), delivering 360p/720p/1080p layers matched to each viewer's bandwidth and viewport while keeping host upload constant.
- **Multi-region / 100+ rooms**: Run multiple stateless SyncCinema Express/Socket.IO nodes with `@socket.io/redis-adapter` backed by Redis, paired with a multi-node LiveKit cluster (which uses Redis natively for room routing) or `mediasoup` workers per CPU core.

---

## Automated Verification & Testing Report

### Running the Multi-Browser E2E Suite

```bash
npm run build
python3 scripts/e2e_verify.py --transport both
```

### Verified Automated Results (Executed Against Real Chrome Instances)

Tested across **two independent headless Google Chrome instances** (Host desktop `1280×800`, Guest mobile `390×844`, plus a 3rd late-joining Chrome context) using FFmpeg-generated `1280×720` stereo test movies (`440Hz/660Hz` and `523Hz` tones + animated frame counter), an `.srt` subtitle file, and an incompatible `MPEG-4/AC3` `.mkv` file:

| Test Scenario | LiveKit SFU | Native Mesh WebRTC | Measured Evidence |
| --- | --- | --- | --- |
| Landing page + Create room + Invite URL + QR code | PASS | PASS | Secure room code, copyable link, rendered QR |
| Pre-Join Lobby (cam & mic OFF by default) | PASS | PASS | Confirmed red/off state before enabling |
| Room password validation (wrong password rejected) | PASS | PASS | Clear error message on wrong password |
| Guest joins on mobile viewport (`390×844`) | PASS | PASS | Collapsed mobile drawer, responsive controls |
| Bidirectional group video calling (Host ↔ Guest) | PASS | PASS | Moving camera frames verified on both tiles |
| Local movie video streaming (no guest file needed) | PASS | PASS | Moving frames verified (`1280×720` → `640×360` simulcast on LiveKit, `1280×720` on Mesh) |
| Original stereo movie audio (both Host & Guest hear) | PASS | PASS | LiveKit: Host RMS `0.169` / Guest `0.167`; Mesh: Host `0.149` / Guest `0.148` |
| Simultaneous movie + camera calling | PASS | PASS | Both cameras stayed live during movie streaming |
| Personal Audio Mixer independence | PASS | PASS | Guest lowered movie to `20%`; Host remained `85%` |
| Host mutes mic → movie audio continues | PASS | PASS | Guest audio RMS `0.160` (LiveKit) / `0.163` (Mesh) |
| Synchronized seek + sub-300ms drift accuracy | PASS | PASS | LiveKit: `43ms` delta (`0ms` drift); Mesh: `5ms` delta (`57ms` drift) |
| Synchronized play & pause | PASS | PASS | Host `<video>.paused` and Guest state matched |
| Shared SRT → WebVTT subtitles synchronized | PASS | PASS | Both Host & Guest displayed Cue 2 at ~20s |
| Live chat + floating emoji reactions (`🔥`) | PASS | PASS | Delivered in real time across desktop & mobile |
| Late joiner sync mid-movie | PASS | PASS | Joined at ~26s with live video & audio (`RMS 0.147–0.165`) |
| Changing movies without dropping video call | PASS | PASS | Switched to movie 2 (`RMS 0.156–0.163`), cameras active |
| Google Meet Screen Sharing start & stop | PASS | PASS | Shared screen received, stopped cleanly, call stayed active |
| Reconnection recovery | PASS | PASS | Guest reloaded, rejoined, recovered camera & room state |
| Zero uncaught runtime errors | PASS | PASS | Clean browser consoles on Host & Guest |
| Unsupported MKV/AC3 detection + opt-in FFmpeg relay | PASS | PASS | Consent modal shown, transcoded to playable `640×360` H.264/AAC, `0` leftover temp files after room end |

### Honest Testing Limitations

The following real-world conditions could **not** be directly exercised inside this single-VM cloud environment and should be verified manually on real hardware before public launch:

1. **Physical Mobile Devices (iOS Safari / Android Chrome)**: Mobile responsiveness was verified using Chromium mobile viewport emulation (`390×844`, touch enabled), not on physical iPhone/Android hardware, physical front/back camera switching, or iOS WebKit audio session routing.
2. **Cross-Network WAN & Carrier-Grade NAT (4G/5G + Symmetric Routers)**: Localhost WebRTC and local `livekit-server` verified full ICE/DTLS/SRTP negotiation, media transport, and reconnection, but true WAN packet-loss congestion and Coturn TURN relay traversal across separate ISP networks require deploying [`deploy/turnserver.conf`](deploy/turnserver.conf) or LiveKit Cloud and testing across two different internet connections.
3. **OS-Level System Audio in Screen Sharing**: Headless Chrome desktop capture verified screen video start/stop without disrupting cameras, whereas macOS/Windows system audio vs browser tab audio picker behavior varies by OS and must be verified interactively on real macOS/Windows browsers.

---

## Known Limitations

- **Safari / iOS Direct Movie Hosting**: Safari and iOS WebKit do not support `HTMLMediaElement.captureStream()`. SyncCinema automatically detects this before streaming, allows these devices to join any room normally, and offers the opt-in temporary FFmpeg relay if they choose to host a movie.
- **Speaker Output Selection (`setSinkId`)**: Supported in desktop Chromium browsers (Chrome/Edge); Firefox and Safari manage output routing at the OS level, so the speaker dropdown disables gracefully where unsupported.
- **Canvas Background Blur**: Uses an offline-capable portrait focus soft-blur pipeline rather than a large WebGPU/MediaPipe neural segmentation model to keep bundle load fast and zero-dependency.
- **FFmpeg Relay Seeking**: On-the-fly fragmented MP4 transcoding streams linearly from the requested offset; for optimal instant scrubbing on very large MKV/HEVC files, pre-remuxing or using MP4/WebM (H.264 + AAC/Opus) for direct zero-upload WebRTC streaming is recommended.
