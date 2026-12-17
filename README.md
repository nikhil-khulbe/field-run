<div align="center">

# 🚜 FieldRun

**An offline-first field-service app with a web dispatcher dashboard.**

![React Native](https://img.shields.io/badge/React_Native-Expo-000020?style=flat-square&logo=expo&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?style=flat-square&logo=mongodb&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-Outbox-003B57?style=flat-square&logo=sqlite&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)

[🌐 Live demo](https://fieldrun-api.onrender.com) · [📱 Download APK](https://github.com/nikhil-khulbe/field-run/releases/latest/download/FieldRun.apk) · [🐛 Report an issue](https://github.com/nikhil-khulbe/field-run/issues)

</div>

---

## 📌 Project Description

**FieldRun** is built for agents who work where the network does not: basements, rural sites, lifts and moving vehicles. An agent can start a job, add notes, check in at the site, capture a photo and a signature, and complete the job entirely offline. When the connection returns, the app syncs the queued work and the server applies every action **exactly once**, even if a reply is lost or a request is retried.

**Core objectives**

- Never block an agent on the network: every screen reads from local SQLite and every action is a local transaction.
- Make sync safe: a SQLite outbox on the phone plus an idempotent API on the server means no duplicate or lost work.
- Give dispatchers a live view: a web dashboard to assign jobs, follow agents and review proof of work.
- Be easy to try: a public demo where each visitor gets a private sandbox, no account needed.

## ✨ Key Features

- 📴 **Offline-first sync:** SQLite outbox with an idempotent API, so offline work syncs exactly once.
- 📍 **Geofenced check-in:** a 100 m radius check validated on the device and again on the server.
- 📸 **Proof of work:** photo and signature capture with retrying background uploads.
- 🛰️ **Background GPS tracking** so dispatchers can see where agents are.
- 🧭 **Clear conflict handling:** cancelled, reassigned or out-of-order jobs are surfaced for review instead of silently overwritten.
- 🖥️ **Web dispatcher dashboard** served by the API.
- 🧪 **86 automated tests and CI**, including a chaos run with lost replies and a server restart.
- 🌐 **Public demo mode** with a private sandbox per visitor, deleted after 24 hours.

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Mobile app | React Native (Expo), TypeScript, SQLite |
| Backend API | Node.js, Express |
| Database | MongoDB (Atlas in production) |
| Media storage | Cloudinary (local disk fallback in development) |
| Shared code | A shared package for op schemas, the job state machine and the distance check |
| Builds and CI | EAS Build (Android APK), GitHub Actions |
| Hosting | Render |

## 🖼️ Live Demo and Visuals

- **Try it now:** open the [live demo](https://fieldrun-api.onrender.com) and click **Try the demo**. No account is needed.
- **On your phone:** install the [Android APK](https://github.com/nikhil-khulbe/field-run/releases/latest/download/FieldRun.apk), tap **Try the demo**, and the sample jobs are placed around your location so check-in works where you are.
- ⏳ The demo runs on free hosting, so the first load can take up to a minute.

---

## 🧭 Overview

An offline-first app for field agents. Agents start jobs, add notes, check in within 100 m of
the site, capture a photo and signature, and complete the job, all without a network. The work
syncs when the connection returns, and the server applies every action exactly once.

```
apps/api         Express + MongoDB API, and the dispatcher web page
apps/mobile      Expo (React Native) app
packages/shared  Op schemas, job state machine and distance check, used by both
```

## How it works

```mermaid
flowchart LR
  subgraph Phone
    UI[Screens] -->|read| DB[(SQLite)]
    UI -->|one transaction| DB
    BG[Background location] --> DB
    DB <--> E[Sync engine]
  end
  E <-->|push ops, pull changes| API[Express API]
  E -->|signed upload| IMG[(Cloudinary)]
  API --> M[(MongoDB replica set)]
  D[Dispatcher page] --> API
```

### Sync

```mermaid
sequenceDiagram
  participant P as Phone
  participant S as Server
  participant C as Image store
  P->>P: Update job + insert outbox row (one transaction)
  P->>S: Sign upload
  P->>C: Upload photo and signature
  P->>S: POST /sync/push (up to 50 ops, in order)
  loop each op, in its own transaction
    S->>S: Insert opId, check owner and state, apply, take next rev
  end
  S-->>P: Result and server copy per op
  P->>S: GET /sync/pull?cursor=rev
  S-->>P: Jobs changed since the cursor
```

### Design decisions

- **The screens read only SQLite.** The network never blocks a tap.
- **Every action is one local transaction:** the job row and an outbox row with a new `opId`.
- **The server is idempotent by `opId`,** so a lost reply is safe to retry.
- **The server decides what is legal.** The app is optimistic and shows rejections for review.
- **No last-write-wins.** State changes are checked and notes are append-only.
- **`rev` comes from a counter written in the same transaction,** so a pull cursor never skips a change.
- **Skipped rows hold the cursor back.** Jobs with unsent work are not overwritten by a pull.
- **A blocked completion waits for its uploads** without holding up other jobs.

### Conflicts

| Situation | Server answer | What the agent sees |
| --- | --- | --- |
| Job cancelled while offline | `JOB_CANCELLED` | Listed under Review; photos stay on the phone |
| Job reassigned | `NOT_ASSIGNED` | Job disappears, with a banner |
| Step out of order | `ILLEGAL_TRANSITION` | Listed under Review |
| Check in too far or inaccurate | `OUT_OF_RANGE` | The button was already disabled |
| Earlier step on the job rejected | `DEPENDENCY_FAILED` | Listed under Review |
| Same `opId` again | `duplicate` | Nothing |
| Notes | Always kept | Nothing |

## ⚙️ Setup and Installation

### Run the server

Needs Node 22.13 or newer.

```bash
npm install
npm run db      # terminal 1: MongoDB replica set on port 27018
npm run seed    # once: users and 10 jobs
npm run api     # terminal 2: http://localhost:4000
```

`docker compose up -d` can replace `npm run db`.

To put the jobs near you: `SEED_LAT=.. SEED_LNG=.. npm run seed -- --reset`.

| Account | Password | Use |
| --- | --- | --- |
| `agent1@fieldrun.test` | `password123` | The app (8 jobs) |
| `agent2@fieldrun.test` | `password123` | The app (2 jobs) |
| `dispatcher@fieldrun.test` | `password123` | The web page at `http://localhost:4000` |

Without Cloudinary keys, uploads are saved to `apps/api/.uploads`.

### Run the app on Android

The app uses native modules, so Expo Go will not work. Build a development APK once, and again
after any native config change:

```bash
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest build --profile development --platform android
```

Install it, connect the phone over USB with USB debugging on, then:

```bash
adb reverse tcp:8081 tcp:8081
adb reverse tcp:4000 tcp:4000
npm run mobile    # from the repository root
```

`adb reverse` keeps the development connection working in airplane mode. The app itself does not
sync while Android reports no network, so airplane mode still behaves as offline.

## Public demo mode

For a copy that anyone may try. Set `DEMO_MODE=true` on the server and the sign-in page gets a
**Try the demo** button. Build the app with `EXPO_PUBLIC_DEMO=true` to get the same button there.

- Each visitor gets a private sandbox: a dispatcher, two agents and sample jobs. Sandboxes cannot
  see each other or the real accounts.
- In the app, the sample jobs are placed around the visitor, so check-in works where they are.
- A sandbox is deleted after 24 hours, with its jobs, locations and uploads.
- Limits: 10 new sandboxes per hour from one address, 300 at a time, 30 jobs in each.

Leave it off (the default) for real use. `render.yaml` turns it on.

## Checks

```bash
npm run lint
npm run typecheck
npm test          # the first run downloads a MongoDB binary
```

The tests cover the state machine, the geofence boundary, idempotent and parallel pushes,
conflicts, pull paging, the sync engine's retry and crash recovery, and an automated chaos run:
the phone's real database code against the real server with lost replies and a restart.

## Known limitations

- Some Android phone makers stop background services aggressively.
- GPS spoofing is only partly handled: Android's "mocked" flag is rejected.
- Location points upload only while the app's sync is running, so the dispatcher's view of an
  agent can lag.
- Map tiles that were never loaded stay blank offline. Pins and distance still work.
- iOS is untested.
- With Cloudinary, proof image links have no expiry: anyone who is given one can open it. Only a
  signed-in dispatcher can ask for the links.
