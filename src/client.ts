import { AhpClient } from '@microsoft/agent-host-protocol/client';
import { WebSocketTransport } from '@microsoft/agent-host-protocol/ws';
import type { ChatAction, ChatState, Snapshot, StateAction } from '@microsoft/agent-host-protocol';
import {
  ActionType,
  MessageKind,
  ToolCallCancellationReason,
  ToolCallConfirmationReason,
  chatReducer,
} from '@microsoft/agent-host-protocol';

export async function connect(url: URL | string, clientId: string) {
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

function isChatState(state: Snapshot['state']): state is ChatState {
  return 'turns' in state && Array.isArray(state.turns);
}

function isChatAction(action: StateAction): action is ChatAction {
  return action.type.startsWith('chat/');
}

export async function watchChat(
  client: AhpClient,
  chat: string,
  onState: (state: ChatState) => void,
  onError: (error: Error) => void,
) {
  const { subscription, result } = await client.subscribe(chat);
  const snapshot = result.snapshot;
  if (!snapshot || snapshot.resource !== chat || !isChatState(snapshot.state)) {
    throw new Error('Expected a chat snapshot');
  }
  let state: ChatState = snapshot.state;
  let fromSeq = snapshot.fromSeq;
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
      if (!isChatAction(action)) continue;
      state = chatReducer(state, action);
      onState(state);
    }
  }
  void consume().catch(onError);
}

export function sendPrompt(client: AhpClient, chat: string, text: string) {
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  return client.dispatch(chat, {
    type: ActionType.ChatTurnStarted,
    turnId: id,
    startedAt: new Date().toISOString(),
    message: { text, origin: { kind: MessageKind.User } },
  });
}
export function confirm(
  client: AhpClient,
  chat: string,
  turnId: string,
  toolCallId: string,
  approved: boolean,
  selectedOptionId?: string,
) {
  return client.dispatch(chat, {
    type: ActionType.ChatToolCallConfirmed,
    turnId,
    toolCallId,
    selectedOptionId,
    ...(approved
      ? { approved: true as const, confirmed: ToolCallConfirmationReason.UserAction }
      : { approved: false as const, reason: ToolCallCancellationReason.Denied }),
  });
}
export function cancel(client: AhpClient, chat: string, turnId: string) {
  return client.dispatch(chat, { type: ActionType.ChatTurnCancelled, turnId, duration: 0 });
}
