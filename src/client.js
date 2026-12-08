import { AhpClient } from '@microsoft/agent-host-protocol/client';
import { WebSocketTransport } from '@microsoft/agent-host-protocol/ws';
import { chatReducer } from '@microsoft/agent-host-protocol';

export async function connect(url, clientId) {
  const client = new AhpClient(await WebSocketTransport.connect(url), { requestTimeoutMs: 8000 });
  client.connect();
  try {
    await client.initialize({ clientId, protocolVersions: ['1.1.0'] });
    return client;
  } catch (error) {
    await client.shutdown();
    throw error;
  }
}

export async function watchChat(client, chat, onState, onError = () => {}) {
  const { subscription, result } = await client.subscribe(chat);
  let { state, fromSeq } = result.snapshot;
  onState(state);
  async function consume() {
    for await (const event of subscription) {
      if (event.type !== 'action' || event.params.serverSeq <= fromSeq) continue;
      const { action, serverSeq, rejectionReason } = event.params;
      fromSeq = serverSeq;
      if (rejectionReason) {
        onError(new Error(rejectionReason));
        continue;
      }
      state = chatReducer(state, action);
      onState(state);
    }
  }
  void consume().catch(onError);
}

export function sendPrompt(client, chat, text) {
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  return client.dispatch(chat, {
    type: 'chat/turnStarted',
    turnId: id,
    startedAt: new Date().toISOString(),
    message: { text, origin: { kind: 'user' } },
  });
}
export function confirm(client, chat, turnId, toolCallId, approved) {
  return client.dispatch(chat, {
    type: 'chat/toolCallConfirmed',
    turnId,
    toolCallId,
    approved,
    ...(approved ? { confirmed: 'user-action' } : { reason: 'denied' }),
  });
}
export function cancel(client, chat, turnId) {
  return client.dispatch(chat, { type: 'chat/turnCancelled', turnId, duration: 0 });
}
