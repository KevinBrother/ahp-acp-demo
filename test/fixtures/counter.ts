// An ACP v1 agent with one deterministic tool. stdout belongs to JSON-RPC.
import { randomUUID } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentSideConnection, PROTOCOL_VERSION, ndJsonStream } from '@agentclientprotocol/sdk';

import type {
  Agent,
  CancelNotification,
  PromptRequest,
  PromptResponse,
  SessionUpdate,
  ToolCall,
} from '@agentclientprotocol/sdk';

class CountingAgent implements Agent {
  private readonly connection: AgentSideConnection;
  private readonly sessions = new Map<string, { controller: AbortController | null; runs: number }>();
  constructor(connection: AgentSideConnection) {
    this.connection = connection;
  }

  async initialize() {
    return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}, authMethods: [] };
  }

  async authenticate() {
    return {};
  }

  async newSession() {
    const sessionId = randomUUID();
    this.sessions.set(sessionId, { controller: null, runs: 0 });
    return { sessionId };
  }

  async cancel({ sessionId }: CancelNotification) {
    this.sessions.get(sessionId)?.controller?.abort();
  }

  async prompt({ sessionId, prompt }: PromptRequest): Promise<PromptResponse> {
    const session = this.sessions.get(sessionId);
    if (!session || session.controller) throw new Error('Session missing or busy');
    const controller = new AbortController();
    session.controller = controller;
    const update = (event: SessionUpdate) => this.connection.sessionUpdate({ sessionId, update: event });
    const say = (text: string) =>
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    try {
      const input = prompt
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('');
      await say('已收到消息。');
      await delay(60, undefined, { signal: controller.signal });
      await say('准备统计字符数，等待批准。');
      const toolCall = {
        toolCallId: randomUUID(),
        title: '统计消息字符数',
        kind: 'other',
        status: 'pending',
      } satisfies ToolCall;
      await update({ sessionUpdate: 'tool_call', ...toolCall });
      const { outcome } = await this.connection.requestPermission({
        sessionId,
        toolCall,
        options: [
          { optionId: 'allow', kind: 'allow_once', name: '允许一次' },
          { optionId: 'deny', kind: 'reject_once', name: '拒绝' },
        ],
      });
      if (controller.signal.aborted || outcome.outcome === 'cancelled')
        return { stopReason: 'cancelled' };
      const allowed = outcome.optionId === 'allow';
      if (allowed) session.runs++;
      const result = allowed
        ? '字符数 ' + [...input].length + ' · 累计执行 ' + session.runs + ' 次'
        : '已拒绝，工具未执行。';
      await update({
        sessionUpdate: 'tool_call_update',
        toolCallId: toolCall.toolCallId,
        status: allowed ? 'completed' : 'failed',
        rawOutput: result,
      });
      await say(result);
      return { stopReason: 'end_turn' };
    } catch (error) {
      if (controller.signal.aborted) return { stopReason: 'cancelled' };
      throw error;
    } finally {
      session.controller = null;
    }
  }
}
new AgentSideConnection(
  (connection) => new CountingAgent(connection),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
);
