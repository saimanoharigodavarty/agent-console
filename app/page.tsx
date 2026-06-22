'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { useAgentSocket } from '@/hooks/useAgentSocket';
import {
  AgentEvent,
  ChatMessage,
  TimelineEntry,
  MessageChunk
} from '@/types/protocol';

export default function Home() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [input, setInput] = useState('');
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'disconnected'>('disconnected');
  const [context, setContext] = useState<Record<string, unknown> | null>(null);
  const timelineEndRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const sendToolAckRef = useRef<((callId: string) => void) | null>(null);
  const pendingAcks = useRef<string[]>([]);

  const timelineCounter = useRef(0);

  const addTimelineEntry = useCallback((event: AgentEvent, summary: string) => {
    timelineCounter.current += 1;
    setTimeline(prev => [...prev, {
      id: `${event.seq}-${timelineCounter.current}`,
      type: event.type,
      seq: event.seq,
      summary,
      raw: event,
      timestamp: Date.now()
    }]);
  }, []);

  const handleEvent = useCallback((event: AgentEvent) => {
    switch (event.type) {

      case 'TOKEN':
        setConnectionStatus('connected');
        setMessages(prev => {
          const existing = prev.find(m => m.streamId === event.stream_id);
          if (existing) {
            return prev.map(m => {
              if (m.streamId !== event.stream_id) return m;
              const chunks = [...m.chunks];
              const last = chunks[chunks.length - 1];
              if (last && last.kind === 'text') {
                chunks[chunks.length - 1] = {
                  ...last,
                  text: last.text + event.text
                };
              } else {
                chunks.push({ kind: 'text', text: event.text, seq: event.seq });
              }
              return { ...m, chunks };
            });
          } else {
            return [...prev, {
              streamId: event.stream_id,
              chunks: [{ kind: 'text', text: event.text, seq: event.seq }],
              done: false
            }];
          }
        });
        addTimelineEntry(event, `Token: "${event.text.slice(0, 30)}"`);
        break;

      case 'TOOL_CALL':
        console.log('TOOL_CALL received:', event.call_id);
        setMessages(prev => {
          const existing = prev.find(m => m.streamId === event.stream_id);
          if (existing) {
            return prev.map(m => {
              if (m.streamId !== event.stream_id) return m;
              return {
                ...m,
                chunks: [...m.chunks, {
                  kind: 'tool_call' as const,
                  callId: event.call_id,
                  toolName: event.tool_name,
                  args: event.args,
                  seq: event.seq
                }]
              };
            });
          } else {
            return [...prev, {
              streamId: event.stream_id,
              chunks: [{
                kind: 'tool_call' as const,
                callId: event.call_id,
                toolName: event.tool_name,
                args: event.args,
                seq: event.seq
              }],
              done: false
            }];
          }
        });
        // try to send ack immediately, queue if not ready
        if (sendToolAckRef.current) {
          console.log('Sending TOOL_ACK immediately for', event.call_id);
          sendToolAckRef.current(event.call_id);
        } else {
          console.log('Queuing TOOL_ACK for', event.call_id);
          pendingAcks.current.push(event.call_id);
        }
        addTimelineEntry(event, `Tool call: ${event.tool_name}`);
        break;

      case 'TOOL_RESULT':
        setMessages(prev => prev.map(m => ({
          ...m,
          chunks: m.chunks.map(c =>
            c.kind === 'tool_call' && c.callId === event.call_id
              ? { ...c, result: event.result }
              : c
          )
        })));
        addTimelineEntry(event, `Tool result: ${event.call_id}`);
        break;

      case 'STREAM_END':
        setMessages(prev => prev.map(m =>
          m.streamId === event.stream_id ? { ...m, done: true } : m
        ));
        addTimelineEntry(event, `Stream ended: ${event.stream_id}`);
        break;

      case 'CONTEXT_SNAPSHOT':
        setContext(event.data);
        addTimelineEntry(event, `Context snapshot: ${event.context_id}`);
        break;

      case 'PING':
        addTimelineEntry(event, `Ping: ${event.challenge}`);
        break;

      case 'ERROR':
        if (event.code === 'DISCONNECTED') {
          setConnectionStatus('disconnected');
        }
        addTimelineEntry(event, `Error: ${event.message}`);
        break;
    }
  }, [addTimelineEntry]);

  const { sendMessage, sendToolAck } = useAgentSocket(handleEvent);

  // set ref and flush any pending acks
  useEffect(() => {
    sendToolAckRef.current = sendToolAck;
    // flush queued acks
    if (pendingAcks.current.length > 0) {
      pendingAcks.current.forEach(callId => {
        console.log('Flushing pending TOOL_ACK for', callId);
        sendToolAck(callId);
      });
      pendingAcks.current = [];
    }
  }, [sendToolAck]);

  // auto scroll
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [timeline]);

  const handleSend = () => {
    if (!input.trim()) return;
    setMessages(prev => [...prev, {
      streamId: `user-${Date.now()}`,
      chunks: [{ kind: 'text', text: input, seq: -1 }],
      done: true
    }]);
    sendMessage(input);
    setInput('');
  };

  return (
    <div className="flex h-screen bg-gray-950 text-gray-100 overflow-hidden">

      {/* Chat Panel */}
      <div className="flex flex-col flex-1 border-r border-gray-800">
        <div className="p-3 border-b border-gray-800 flex items-center gap-2">
          <div className={`w-2 h-2 rounded-full ${connectionStatus === 'connected' ? 'bg-green-400' : 'bg-red-400'}`} />
          <span className="text-sm font-mono">
            {connectionStatus === 'connected' ? 'Connected' : 'Reconnecting...'}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.map((msg, i) => (
            <MessageBubble key={msg.streamId + i} message={msg} isUser={msg.streamId.startsWith('user-')} />
          ))}
          <div ref={chatEndRef} />
        </div>

        <div className="p-3 border-t border-gray-800 flex gap-2">
          <input
            className="flex-1 bg-gray-900 border border-gray-700 rounded px-3 py-2 text-sm outline-none focus:border-blue-500"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSend()}
            placeholder='Try: "hello", "report", "analyze"'
          />
          <button
            onClick={handleSend}
            className="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded text-sm font-medium"
          >
            Send
          </button>
        </div>
      </div>

      {/* Timeline Panel */}
      <div className="w-72 flex flex-col border-r border-gray-800">
        <div className="p-3 border-b border-gray-800 text-sm font-semibold">Timeline</div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1 font-mono text-xs">
          {timeline.map(entry => (
            <div key={entry.id} className={`p-1.5 rounded ${timelineColor(entry.type)}`}>
              <span className="opacity-50">#{entry.seq} </span>
              <span>{entry.summary}</span>
            </div>
          ))}
          <div ref={timelineEndRef} />
        </div>
      </div>

      {/* Context Panel */}
      <div className="w-72 flex flex-col">
        <div className="p-3 border-b border-gray-800 text-sm font-semibold">Context</div>
        <div className="flex-1 overflow-y-auto p-2">
          {context ? (
            <pre className="text-xs text-green-400 whitespace-pre-wrap break-all">
              {JSON.stringify(context, null, 2)}
            </pre>
          ) : (
            <p className="text-xs text-gray-500">No context yet. Send a message.</p>
          )}
        </div>
      </div>

    </div>
  );
}

function MessageBubble({ message, isUser }: { message: ChatMessage; isUser: boolean }) {
  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="bg-blue-600 rounded-lg px-4 py-2 max-w-xs text-sm">
          {message.chunks.map((c, i) => c.kind === 'text' ? <span key={i}>{c.text}</span> : null)}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 max-w-2xl">
      {message.chunks.map((chunk: MessageChunk, i: number) => {
        if (chunk.kind === 'text') {
          return (
            <div key={i} className="bg-gray-900 rounded-lg px-4 py-2 text-sm leading-relaxed">
              {chunk.text}
              {!message.done && i === message.chunks.length - 1 && (
                <span className="animate-pulse ml-1">▊</span>
              )}
            </div>
          );
        }
        if (chunk.kind === 'tool_call') {
          return (
            <div key={i} className="border border-yellow-600 rounded-lg p-3 text-xs font-mono">
              <div className="text-yellow-400 font-bold mb-1">⚙ {chunk.toolName}</div>
              <div className="text-gray-400 mb-2">Args: {JSON.stringify(chunk.args)}</div>
              {chunk.result ? (
                <div className="text-green-400">✓ Result: {JSON.stringify(chunk.result)}</div>
              ) : (
                <div className="text-yellow-600 animate-pulse">⏳ Waiting for result...</div>
              )}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

function timelineColor(type: string): string {
  switch (type) {
    case 'TOKEN': return 'bg-gray-800';
    case 'TOOL_CALL': return 'bg-yellow-900';
    case 'TOOL_RESULT': return 'bg-green-900';
    case 'PING': return 'bg-blue-900';
    case 'ERROR': return 'bg-red-900';
    case 'CONTEXT_SNAPSHOT': return 'bg-purple-900';
    default: return 'bg-gray-800';
  }
}