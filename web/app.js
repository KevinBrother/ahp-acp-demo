import { connect, watchChat, sendPrompt, confirm, cancel } from '../src/client.js';

const el = (id) => document.getElementById(id);
const fragment = new URLSearchParams(location.hash.slice(1));
const chat = fragment.get('chat');
const token = fragment.get('token');
const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
document.querySelector('a').href = location.href;
let client,
  state,
  online = false,
  generation = 0;
const showError = (error) => {
  el('error').textContent = error.message;
};

function node(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

function render() {
  const history = el('history');
  history.replaceChildren();
  const turns = [...(state?.turns ?? [])];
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
      if (call.status === 'pending-confirmation') {
        panel.append(node('div', '等待审批'));
        for (const [label, allowed] of [
          ['允许一次', true],
          ['拒绝', false],
        ]) {
          const button = node('button', label);
          button.disabled = !online;
          button.onclick = () => confirm(client, chat, turn.id, call.toolCallId, allowed);
          panel.append(button);
        }
      }
      article.append(panel);
    }
    if (turn.state === 'cancelled') article.append(node('p', '本轮已取消'));
    history.append(article);
  }
  el('send').disabled = !online || !!state?.activeTurn;
  el('cancel').disabled = !online || !state?.activeTurn;
}

async function join() {
  const current = ++generation;
  el('connection').disabled = true;
  el('status').textContent = '连接中';
  el('error').textContent = '';
  try {
    if (!chat || !token) throw new Error('请打开启动命令打印的完整链接。');
    const ws = new URL('/ahp', location.href);
    ws.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws.searchParams.set('tkn', token);
    client = await connect(ws, id);
    await watchChat(
      client,
      chat,
      (snapshot) => {
        if (current === generation) {
          state = snapshot;
          render();
        }
      },
      showError,
    );
    online = true;
    el('status').textContent = '已连接';
    el('connection').textContent = '断开';
    void (async () => {
      for await (const event of client.stateChanges()) {
        if (event.status === 'closed' && current === generation) disconnected();
      }
    })();
  } catch (error) {
    await client?.shutdown();
    disconnected();
    showError(error);
  }
  el('connection').disabled = false;
  render();
}
function disconnected() {
  online = false;
  el('status').textContent = '已断开';
  el('connection').textContent = '重新连接';
  render();
}
el('connection').onclick = async () => {
  if (!online) {
    await join();
    return;
  }
  generation++;
  await client.shutdown();
  disconnected();
};
document.querySelector('form').onsubmit = (event) => {
  event.preventDefault();
  const text = el('message').value.trim();
  if (text && online && !state?.activeTurn) sendPrompt(client, chat, text);
};
el('cancel').onclick = () => cancel(client, chat, state.activeTurn.id);
void join();
