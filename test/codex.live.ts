// Opt-in: this makes a real model request using the operator's Codex login.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ChatState } from '@microsoft/agent-host-protocol';
import { connect, sendPrompt, watchChat } from '../src/client.ts';
import { startDemo } from '../src/server.ts';
import { greetingDiff } from '../src/workspace.ts';

const demo = await startDemo();
const clients: Awaited<ReturnType<typeof connect>>[] = [];
console.log('工作区', demo.directory);
console.log('需要人工审批时打开', demo.link);
try {
  const desktop = await connect(demo.url, 'live-desktop');
  clients.push(desktop);
  const phone = await connect(demo.url, 'live-phone');
  clients.push(phone);
  const states = new Map<string, ChatState>();
  for (const [id, client] of [
    ['desktop', desktop],
    ['phone', phone],
  ] as const) {
    await watchChat(client, demo.chat, (snapshot) => states.set(id, snapshot), console.error);
  }
  const original = await readFile(join(demo.directory, 'greet.ts'), 'utf8');
  sendPrompt(
    desktop,
    demo.chat,
    '实际修改 greet.ts，保留 greet 导出，修剪名字首尾空白并改为中文问候。greet("  小明  ") 应返回 "你好，小明！"。',
  );
  const deadline = Date.now() + 180_000;
  while (!states.get('desktop')?.turns.length || !states.get('phone')?.turns.length) {
    if (Date.now() >= deadline)
      throw new Error('真实 Codex 回合超时。请检查认证、网络或是否仍有待批准的操作。');
    await delay(200);
  }
  const [turn] = states.get('desktop')!.turns;
  const [other] = states.get('phone')!.turns;
  assert.equal(turn.id, other.id);
  assert.equal(
    turn.state,
    'complete',
    JSON.stringify(turn.responseParts.filter((part) => part.kind === 'error')),
  );
  assert.ok(
    turn.responseParts.some((part) => part.kind === 'toolCall'),
    'Codex emitted a tool call',
  );
  assert.notEqual(await readFile(join(demo.directory, 'greet.ts'), 'utf8'), original);
  const diff = await greetingDiff(demo.directory);
  assert.match(diff, /diff --git a\/greet.ts b\/greet.ts/);
  // Run generated code only after review. This smoke check inspects the file as text.
  assert.match(diff, /^\+.*你好/m);
  console.log(diff, '两个独立 AHP 客户端已观察到同一个真实 Codex 回合。');
} finally {
  await Promise.all(clients.map((client) => client.shutdown()));
  await demo.close();
}
