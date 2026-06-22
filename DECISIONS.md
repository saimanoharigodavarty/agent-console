# Decisions

## 1. Seq-based ordering and deduplication

I used a `Map<number, AgentEvent>` as a reorder buffer and a `Set<number>` to track processed sequence numbers.

When a message arrives, I check if its seq is already in the Set — if yes, skip it (duplicate). If no, add it to the Map and try to drain the buffer in order starting from `nextExpected`.

I chose Map over an array because lookup is O(1) — when chaos mode sends bursts of out-of-order messages, I can check and insert instantly without scanning.

One non-obvious problem I hit: the server resets seq numbers to 1 for each new conversation script. My dedup Set remembered seq numbers from the previous conversation, so new messages were being thrown away as duplicates. I fixed this by detecting when seq 1 arrives after we've already processed higher numbers — that signals a new session, so I clear the Set, clear the buffer, and reset nextExpected to 1.

## 2. Preventing layout shift during tool call interruptions

Each message is stored as an array of chunks — either `{ kind: 'text' }` or `{ kind: 'tool_call' }`. When a TOOL_CALL arrives mid-stream, I push a tool_call chunk onto the existing message's chunk array. The text chunks before it are already rendered and don't move — React only appends the new chunk below. When TOOL_RESULT arrives, I find the matching chunk by call_id and update it in place. No reflow, no flicker.

I send TOOL_ACK immediately inside the event handler using `setTimeout(..., 0)` — not in a useEffect. useEffect runs after React repaints the screen, which was too slow and caused TOOL_ACK_TIMEOUT violations. The setTimeout pushes the send to the next microtask but before any repaint delay.

## 3. Reconnection state recovery

I track `lastSeq` as the seq of the last event passed to `processEvent` — after reordering, not when the socket receives it. This is the critical distinction: the DOM has consumed everything up to lastSeq.

On reconnection, the first message sent is always RESUME with last_seq set to this value. The server replays everything after it. Replayed events go through the same dedup Set, so already-processed events are silently skipped and new events are stitched into the existing state.

If a connection drops mid-tool-call (after TOOL_CALL but before TOOL_RESULT), the tool card stays visible with "Waiting for result..." state. When the server replays TOOL_RESULT after reconnection, the card updates correctly.

## 4. What I would change for 50 concurrent agent streams

The current architecture keeps all state in a single React component. For 50 streams I would:
- Move WebSocket management to a shared React context so each stream has its own hook instance
- Virtualize the timeline and chat panels — only render what's visible, not all events
- Batch React state updates across streams to avoid 50 simultaneous re-renders
- Use a Web Worker for the reorder buffer so message processing doesn't block the main thread

## 5. What I would change for 100x longer responses

For full document generation (thousands of tokens):
- Store the full text in a ref, not in React state — state updates on every token cause too many re-renders
- Only update React state every 50-100ms using a debounced flush
- Virtualize the chat panel so only the visible portion of the document is in the DOM
- For the context panel, use lazy tree expansion — only render top-level keys by default

## 6. The TOOL_ACK race condition

There is a race condition in the protocol: if the connection drops after the client receives TOOL_CALL but before it sends TOOL_ACK, the server will log a protocol violation and send TOOL_RESULT anyway after 5 seconds. On reconnection, the server replays TOOL_CALL. The client must detect that this tool call is already rendered (chunk exists in state) and send TOOL_ACK immediately for it — otherwise it will timeout again.

A secondary race: if TOOL_RESULT arrives before the client has sent TOOL_ACK (possible in chaos mode with rapid tool calls), the server has already moved on. The client should still send TOOL_ACK for completeness to avoid the violation log, even if the result is already there.