export type AgentEventType =
  | 'TOKEN'
  | 'TOOL_CALL'
  | 'TOOL_RESULT'
  | 'CONTEXT_SNAPSHOT'
  | 'PING'
  | 'STREAM_END'
  | 'ERROR';

export interface BaseEvent {
  type: AgentEventType;
  seq: number;
}

export interface TokenEvent extends BaseEvent {
  type: 'TOKEN';
  text: string;
  stream_id: string;
}

export interface ToolCallEvent extends BaseEvent {
  type: 'TOOL_CALL';
  call_id: string;
  tool_name: string;
  args: Record<string, unknown>;
  stream_id: string;
}

export interface ToolResultEvent extends BaseEvent {
  type: 'TOOL_RESULT';
  call_id: string;
  result: Record<string, unknown>;
  stream_id: string;
}

export interface ContextSnapshotEvent extends BaseEvent {
  type: 'CONTEXT_SNAPSHOT';
  context_id: string;
  data: Record<string, unknown>;
}

export interface PingEvent extends BaseEvent {
  type: 'PING';
  challenge: string;
}

export interface StreamEndEvent extends BaseEvent {
  type: 'STREAM_END';
  stream_id: string;
}

export interface ErrorEvent extends BaseEvent {
  type: 'ERROR';
  code: string;
  message: string;
}

export type AgentEvent =
  | TokenEvent
  | ToolCallEvent
  | ToolResultEvent
  | ContextSnapshotEvent
  | PingEvent
  | StreamEndEvent
  | ErrorEvent;

export type ToolCallChunk = {
  kind: 'tool_call';
  callId: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: Record<string, unknown>;
  seq: number;
};

export type TextChunk = {
  kind: 'text';
  text: string;
  seq: number;
};

export type MessageChunk = TextChunk | ToolCallChunk;

export interface ChatMessage {
  streamId: string;
  chunks: MessageChunk[];
  done: boolean;
}

export interface TimelineEntry {
  id: string;
  type: AgentEventType;
  seq: number;
  summary: string;
  raw: AgentEvent;
  timestamp: number;
}