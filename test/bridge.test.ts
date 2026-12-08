import type { ActiveTurn, ChatState, Turn } from '@microsoft/agent-host-protocol';
import type { AhpClient } from '@microsoft/agent-host-protocol/client';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startDemo } from '../src/server.ts';
import { connect, watchChat, sendPrompt, confirm, cancel } from '../src/client.ts';

async function until<T>(read: () => T | undefined, label: string): Promise<T> {
  const end = Date.now() + 7000;
  do {
    const result = read();
    if (result) return result;
    await delay(15);
  } while (Date.now() < end);
  assert.fail('等待超时：' + label);
}
const text = (turn: ActiveTurn | Turn | undefined) =>
  turn?.responseParts
    .filter((p) => p.kind === 'markdown')
    .map((p) => p.content)
    .join('') ?? '';
function pending(state: ChatState) {
  const turn = state.activeTurn;
  if (!turn) return;
  for (const part of turn.responseParts) {
    if (part.kind === 'toolCall' && part.toolCall.status === 'pending-confirmation')
      return { turnId: turn.id, toolCallId: part.toolCall.toolCallId };
  }
}

test('离线夹具：两个 AHP 连接共享一个 ACP 权限请求', { timeout: 30000 }, async (t) => {
  const demo = await startDemo({ fixture: true });
  const clients = new Set<AhpClient>();
  t.after(async () => {
    await Promise.all([...clients].map((client) => client.shutdown()));
    await demo.close();
  });
  async function join(id: string) {
    const client = await connect(demo.url, id);
    clients.add(client);
    const updates: ChatState[] = [];
    const errors: string[] = [];
    const view = {
      client,
      updates,
      errors,
      get state() {
        const latest = updates.at(-1);
        assert.ok(latest, 'initial chat snapshot');
        return latest;
      },
    };
    await watchChat(
      client,
      demo.chat,
      (state) => {
        view.updates.push(state);
      },
      (err) => view.errors.push(err.message),
    );
    return view;
  }
  let desktop = await join('desktop');
  sendPrompt(desktop.client, demo.chat, 'A🌲中');
  const call = await until(() => pending(desktop.state), '第一轮审批');
  assert.ok(desktop.updates.some((s) => text(s.activeTurn) === '已收到消息。'));
  const phone = await join('phone');
  assert.equal(pending(phone.state)?.toolCallId, call.toolCallId);
  const turn = call.turnId;
  confirm(phone.client, demo.chat, turn, call.toolCallId, true);
  confirm(desktop.client, demo.chat, turn, call.toolCallId, true);
  await until(() => desktop.state.turns.length === 1 && phone.state.turns.length === 1, '同步完成');
  assert.match(text(desktop.state.turns[0]), /字符数 3 · 累计执行 1 次/);
  assert.equal(text(phone.state.turns[0]), text(desktop.state.turns[0]));
  await until(() => desktop.errors.length === 1 && phone.errors.length === 1, '重复审批被拒绝');

  await desktop.client.shutdown();
  clients.delete(desktop.client);
  sendPrompt(phone.client, demo.chat, '拒绝这次');
  const second = await until(() => pending(phone.state), '拒绝操作');
  confirm(phone.client, demo.chat, second.turnId, second.toolCallId, false);
  await until(() => phone.state.turns.length === 2, '拒绝后回合结束');
  assert.match(text(phone.state.turns[1]), /已拒绝/);
  desktop = await join('desktop');
  // Wire snapshots omit optional properties whose reducer value is undefined.
  assert.deepEqual(desktop.state.turns, JSON.parse(JSON.stringify(phone.state.turns)));

  sendPrompt(desktop.client, demo.chat, '取消这次');
  const third = await until(() => pending(phone.state), '等待审批时取消');
  cancel(phone.client, demo.chat, third.turnId);
  await until(() => desktop.state.turns.length === 3 && !desktop.state.activeTurn, '取消后清除待审批');
  assert.equal(desktop.state.turns[2].state, 'cancelled');

  sendPrompt(phone.client, demo.chat, '恢复后');
  const fourth = await until(() => pending(phone.state), '取消后可以继续');
  confirm(phone.client, demo.chat, fourth.turnId, fourth.toolCallId, true);
  await until(() => desktop.state.turns.length === 4, '再次执行成功');
  assert.match(text(desktop.state.turns[3]), /累计执行 2 次/);
});
