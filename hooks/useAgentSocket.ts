'use client';

import { useEffect, useRef, useCallback } from 'react';
import { AgentEvent } from '@/types/protocol';

const WS_URL = 'ws://localhost:4747/ws';

export function useAgentSocket(onEvent: (event: AgentEvent) => void) {
  const wsRef = useRef<WebSocket | null>(null);
  const lastSeqRef = useRef<number>(0);
  const processedSeqs = useRef<Set<number>>(new Set());
  const buffer = useRef<Map<number, AgentEvent>>(new Map());
  const nextExpected = useRef<number>(1);
  const reconnectDelay = useRef<number>(500);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEventRef = useRef(onEvent);
  const isConnecting = useRef<boolean>(false);
  onEventRef.current = onEvent;

  const processEvent = useCallback((event: AgentEvent) => {
    lastSeqRef.current = event.seq;
    onEventRef.current(event);
  }, []);

  const drainBuffer = useCallback(() => {
  while (buffer.current.has(nextExpected.current)) {
    const event = buffer.current.get(nextExpected.current)!;
    buffer.current.delete(nextExpected.current);
    nextExpected.current++;
    if (event.type !== 'TOOL_CALL') {
      processEvent(event);
    } else {
      lastSeqRef.current = event.seq;
    }
  }
}, [processEvent]);

const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
const pendingCalls = useRef<Set<string>>(new Set());

const scheduleFlush = useCallback(() => {
  if (flushTimer.current) clearTimeout(flushTimer.current);
  flushTimer.current = setTimeout(() => {
    if (buffer.current.size > 0) {
      // find the lowest seq in buffer and jump to it
      const keys = Array.from(buffer.current.keys()).sort((a, b) => a - b);
      console.log('Flush timeout — skipping to seq', keys[0]);
      nextExpected.current = keys[0];
      drainBuffer();
    }
  }, 1500);
}, [drainBuffer]);

const handleIncoming = useCallback((event: AgentEvent) => {
  if (event.seq === 1 && nextExpected.current > 1) {
    console.log('New session detected, resetting seq tracking');
    processedSeqs.current.clear();
    buffer.current.clear();
    nextExpected.current = 1;
    if (flushTimer.current) clearTimeout(flushTimer.current);
  }

  console.log('Incoming:', event.type, 'seq:', event.seq, 'nextExpected:', nextExpected.current);
  if (processedSeqs.current.has(event.seq)) {
    console.log('Duplicate, skipping:', event.seq);
    return;
  }
  processedSeqs.current.add(event.seq);
  buffer.current.set(event.seq, event);

  if (event.type === 'TOOL_CALL') {
    if (pendingCalls.current.size > 0) {
      console.log('RAPID TOOL CALLS detected — overlapping call_ids:', Array.from(pendingCalls.current), 'new:', event.call_id);
    }
    pendingCalls.current.add(event.call_id);
    console.log('TOOL_CALL fast-path dispatch');
    onEventRef.current(event);
  }

  if (event.type === 'TOOL_RESULT') {
    pendingCalls.current.delete(event.call_id);
  }

  if (event.type === 'CONTEXT_SNAPSHOT') {
    const size = JSON.stringify(event.data).length;
    console.log('CONTEXT_SNAPSHOT size:', size, 'bytes');
    if (size > 500000) {
      console.log('OVERSIZED CONTEXT SNAPSHOT DETECTED');
    }
  }

  drainBuffer();
  
  // if buffer still has items, schedule a flush in case a seq is permanently lost
  if (buffer.current.size > 0) {
    scheduleFlush();
  }
}, [drainBuffer, scheduleFlush]);   


  const send = useCallback((msg: object) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const connect = useCallback(() => {
    // prevent multiple simultaneous connections
    if (isConnecting.current) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    if (wsRef.current?.readyState === WebSocket.CONNECTING) return;

    isConnecting.current = true;
    console.log('Attempting connection...');

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log('Connected');
      isConnecting.current = false;
      reconnectDelay.current = 500;

      if (lastSeqRef.current > 0) {
        ws.send(JSON.stringify({
          type: 'RESUME',
          last_seq: lastSeqRef.current
        }));
      }
    };

    ws.onmessage = (e) => {
      let parsed: AgentEvent;
      try {
        parsed = JSON.parse(e.data) as AgentEvent;
      } catch {
        console.error('Failed to parse message:', e.data);
        return;
      }

      if (parsed.type === 'PING') {
        const challenge = parsed.challenge;
        if (!challenge) return;
        ws.send(JSON.stringify({ type: 'PONG', echo: challenge }));
        onEventRef.current(parsed);
        return;
      }

      handleIncoming(parsed);
    };

    ws.onclose = (e) => {
      isConnecting.current = false;
      console.log('Disconnected, code:', e.code);

      onEventRef.current({
        type: 'ERROR',
        seq: -1,
        code: 'DISCONNECTED',
        message: 'Connection lost. Reconnecting...'
      });

      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      reconnectTimer.current = setTimeout(() => {
        reconnectDelay.current = Math.min(reconnectDelay.current * 2, 10000);
        connect();
      }, reconnectDelay.current);
    };

    ws.onerror = (e) => {
      console.error('WebSocket error', e);
      isConnecting.current = false;
      ws.close();
    };
  }, [handleIncoming]);

  useEffect(() => {
    const timer = setTimeout(() => {
      connect();
    }, 100);
    
    return () => {
  clearTimeout(timer);
  if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
  if (flushTimer.current) clearTimeout(flushTimer.current);
  isConnecting.current = false;
  if (wsRef.current) {
    wsRef.current.onclose = null;
    wsRef.current.close();
    wsRef.current = null;
  }
};
  }, []); // empty deps — connect once on mount

  const sendMessage = useCallback((content: string) => {
    send({ type: 'USER_MESSAGE', content });
  }, [send]);

  const sendToolAck = useCallback((callId: string) => {
  console.log('Sending TOOL_ACK for', callId);
  send({ type: 'TOOL_ACK', call_id: callId });
}, [send]);

  return { sendMessage, sendToolAck };
}