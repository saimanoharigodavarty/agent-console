# Agent Console

A real-time AI agent interface built with Next.js that connects to a WebSocket-based agent backend, streams responses token by token, handles mid-stream tool calls, and survives connection drops gracefully.

## Architecture

The app has three layers:

- **`types/protocol.ts`** — TypeScript definitions for every WebSocket message type
- **`hooks/useAgentSocket.ts`** — WebSocket lifecycle management: connection, reconnection, seq-based reordering, deduplication, PING/PONG heartbeat, RESUME on reconnect
- **`app/page.tsx`** — UI: streaming chat panel, event timeline, context inspector

State flows one way: socket → hook → page. The hook never touches the DOM. The page never touches the socket directly.

## WebSocket State Machine

```
┌─────────────────────────────────────────────────────────┐
│                                                         │
│   IDLE ──(connect)──► CONNECTED ──(USER_MESSAGE)──►    │
│                           ▲                STREAMING    │
│                           │                    │        │
│                           │              (TOOL_CALL)    │
│                           │                    ▼        │
│                      RESUMING         TOOL_CALL_PENDING │
│                           ▲                    │        │
│                           │             (TOOL_RESULT)   │
│                      RECONNECTING          STREAMING    │
│                           ▲                    │        │
│                           └──(drop)────────────┘        │
│                                                         │
│   Any state → RECONNECTING on connection drop           │
│   RECONNECTING → RESUMING on successful reconnect       │
│   RESUMING sends RESUME with last_seq, then → CONNECTED │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

## Running the App

### 1. Start the agent server

```bash
cd agent-server
docker build -t agent-server .
docker run -p 4747:4747 agent-server
```

For chaos mode:
```bash
docker run -p 4747:4747 agent-server --mode chaos
```

### 2. Start the frontend

```bash
cd agent-console
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

### 3. Verify protocol compliance

After sending messages, check:
```
http://localhost:4747/log
```

All entries should show `"verdict": "ok"`. No violations.

## Test Keywords

| Type this | What it tests |
|-----------|--------------|
| `hello` | Basic streaming, no tool calls |
| `report` | One tool call mid-stream |
| `analyze` | Two sequential tool calls |
| `schema` | 500KB+ context snapshot |

## Screenshots

### Streamed response with tool call
(see screenshot in /screenshots/tool-call.png)

### Trace timeline
(see screenshot in /screenshots/timeline.png)

### Context inspector
(see screenshot in /screenshots/context.png)

## Chaos Mode Recording

[Link to recording](https://www.loom.com/share/5f11910721344b58ad76c0b5bd33acac)

Scenarios shown:
- Connection drop mid-stream → reconnects → continues
- Out-of-order messages reordered correctly
- Rapid tool calls both rendered correctly
- Oversized context snapshot without freezing
- Corrupt heartbeat handled without crash

## Tech Stack

- Next.js 14+ (App Router)
- TypeScript strict mode
- Tailwind CSS
- Native WebSocket API (no helper libraries)