# FieldRun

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

## Run the server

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

## Run the app on Android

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
