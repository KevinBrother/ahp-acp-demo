import { connect, watchChat, sendPrompt, confirm, cancel } from '../src/client.ts';

import type { ActiveTurn, ChatState, Turn } from '@microsoft/agent-host-protocol';
import type { AhpClient } from '@microsoft/agent-host-protocol/client';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, id?: string) {
  const selector = id ? tag + '#' + id : tag;
  const item = document.querySelector<HTMLElementTagNameMap[K]>(selector);
  if (!item) throw new Error('Missing element: ' + selector);
  return item;
}

const connection = element('button', 'connection');
const send = element('button', 'send');
const stop = element('button', 'cancel');
const status = element('span', 'status');
const errors = element('p', 'error');
const message = element('textarea', 'message');
const history = element('section', 'history');
const fragment = new URLSearchParams(location.hash.slice(1));
const chat = fragment.get('chat') ?? '';
const token = fragment.get('token');
const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
element('a').href = location.href;
let client: AhpClient | undefined;
let state: ChatState | undefined;
let online = false;
let generation = 0;
const showError = (error: unknown) => {
  errors.textContent = error instanceof Error ? error.message : String(error);
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

function render() {
  history.replaceChildren();
  const turns: (Turn | ActiveTurn)[] = [...(state?.turns ?? [])];
  if (state?.activeTurn) turns.push(state.activeTurn);
  for (const turn of turns) {
    const article = node('article', '');
    article.className = 'turn';
    article.append(node('h2', turn.message.text));
    for (const part of turn.responseParts) {
      if (part.kind === 'markdown') article.append(node('p', part.content));
      if (part.kind === 'error') article.append(node('p', part.error.message));
      if (part.kind !== 'toolCall') continue;
      const call = part.toolCall;
      const panel = node('aside', call.displayName || call.toolName);
      if ('confirmed' in call && call.confirmed === 'user-action')
        panel.append(node('small', '用户已批准'));
      if ('toolInput' in call && typeof call.toolInput === 'string')
        panel.append(node('pre', call.toolInput));
      if (call.status === 'pending-confirmation') {
        panel.append(node('div', '等待审批'));
        const options = call.options?.length
          ? call.options
          : [
              { id: undefined, label: '允许一次', kind: 'approve' },
              { id: undefined, label: '拒绝', kind: 'deny' },
            ];
        for (const option of options) {
          const button = node('button', option.label);
          button.disabled = !online;
          button.onclick = () => {
            if (client && online)
              confirm(client, chat, turn.id, call.toolCallId, option.kind === 'approve', option.id);
          };
          panel.append(button);
        }
      }
      article.append(panel);
    }
    if ('state' in turn && turn.state === 'cancelled') article.append(node('p', '本轮已取消'));
    history.append(article);
  }
  send.disabled = !online || !!state?.activeTurn;
  stop.disabled = !online || !state?.activeTurn;
}

async function refreshDiff() {
  if (!token) return;
  const response = await fetch('/workspace', { headers: { Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error('读取工作区失败 (' + response.status + ')');
  const info = await response.json();
  element('small', 'directory').textContent = info.displayName + ' · ' + info.directory;
  element('pre', 'diff').textContent = info.diff || '与启动时相比暂无修改。';
}
element('button', 'approval-example').onclick = () => {
  message.value = `请使用 exec_command 请求一次性人工审批（sandbox_permissions=require_escalated），只运行 node -e 'console.log("AHP_PAIR_OK")'，不要请求保存规则。此次用于验证另一个客户端能批准这条命令。`;
  message.focus();
};
element('button', 'refresh').onclick = () => void refreshDiff().catch(showError);

async function join() {
  const current = ++generation;
  connection.disabled = true;
  status.textContent = '连接中';
  errors.textContent = '';
  try {
    if (!chat || !token) throw new Error('请打开启动命令打印的完整链接。');
    const ws = new URL('/ahp', location.href);
    ws.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws.searchParams.set('tkn', token);
    const joined = await connect(ws, id);
    client = joined;
    await watchChat(
      client,
      chat,
      (snapshot) => {
        if (current === generation) {
          const ended = state?.activeTurn && !snapshot.activeTurn;
          if (!state || ended) void refreshDiff().catch(showError);
          state = snapshot;
          render();
        }
      },
      showError,
    );
    online = true;
    status.textContent = '已连接';
    connection.textContent = '断开';
    void (async () => {
      for await (const event of joined.stateChanges()) {
        if (event.status === 'closed' && current === generation) disconnected();
      }
    })();
  } catch (error) {
    await client?.shutdown();
    disconnected();
    showError(error);
  }
  connection.disabled = false;
  render();
}
function disconnected() {
  online = false;
  status.textContent = '已断开';
  connection.textContent = '重新连接';
  render();
}
connection.onclick = async () => {
  if (!online) {
    await join();
    return;
  }
  generation++;
  await client?.shutdown();
  disconnected();
};
element('form').onsubmit = (event) => {
  event.preventDefault();
  const text = message.value.trim();
  if (client && text && online && !state?.activeTurn) sendPrompt(client, chat, text);
};
stop.onclick = () => {
  if (client && online && state?.activeTurn) cancel(client, chat, state.activeTurn.id);
};
void join();
