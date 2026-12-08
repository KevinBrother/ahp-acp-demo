import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { build } from 'esbuild';
import { createHost, createPeer, receive } from '@ahpd/sdk';
import { acpAgent } from '@ahpd/agent-acp';
import { ActionType } from '@microsoft/agent-host-protocol';
import { createWorkspace, greetingDiff } from './workspace.ts';
import { connect } from './client.ts';

const root = new URL('../', import.meta.url);
const file = (path: string) => fileURLToPath(new URL(path, root));

export async function startDemo({ port = 0, host = '127.0.0.1', fixture = false } = {}) {
  const token = randomBytes(24).toString('hex');
  const bundle = await build({
    entryPoints: [file('web/app.ts')],
    bundle: true,
    write: false,
    format: 'esm',
  });
  const assets = new Map<string, [string, Uint8Array]>([
    ['/', ['text/html; charset=utf-8', await readFile(file('web/index.html'))]],
    ['/style.css', ['text/css; charset=utf-8', await readFile(file('web/style.css'))]],
    ['/app.js', ['text/javascript', bundle.outputFiles[0].contents]],
  ]);
  const directory = await createWorkspace();
  const provider = fixture ? 'counter' : 'codex';
  const displayName = fixture ? '字符计数（测试夹具）' : 'OpenAI Codex';
  const agent = acpAgent({
    provider,
    displayName,
    command: process.execPath,
    cwd: directory,
    hostTools: false,
    args: [
      fixture
        ? file('test/fixtures/counter.ts')
        : fileURLToPath(import.meta.resolve('@agentclientprotocol/codex-acp')),
    ],
    env: fixture ? {} : { INITIAL_AGENT_MODE: 'read-only' },
  });
  const bridge = createHost({
    path: directory,
    agents: [agent],
    deltaWindowMs: 0,
    terminalAutoApproveDefaults: 'none',
  });
  const sockets = new WebSocketServer({ noServer: true });
  const http = createServer((req, res) => {
    if (req.url === '/workspace' && req.method === 'GET') {
      if (req.headers.authorization !== 'Bearer ' + token) {
        res.writeHead(403).end();
        return;
      }
      void greetingDiff(directory)
        .then((diff) => {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ provider, displayName, directory, diff }));
        })
        .catch(() => res.writeHead(500).end('读取工作区差异失败'));
      return;
    }
    const asset = assets.get(req.url ?? '');
    if (!asset || req.method !== 'GET') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': asset[0],
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(asset[1]);
  });
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ahp' || url.searchParams.get('tkn') !== token) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit('connection', ws));
  });
  sockets.on('connection', (ws) => {
    const peer = createPeer({
      send: (data) => ws.send(data),
      close: () => ws.close(),
      isOpen: () => ws.readyState === WebSocket.OPEN,
      buffered: () => ws.bufferedAmount,
    });
    const connection = bridge.accept(peer);
    ws.on('message', (data) => receive(data.toString(), peer, connection.handle));
    ws.on('close', () => {
      connection.close();
      peer.close();
    });
    ws.on('error', () => ws.terminate());
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, host, resolve);
  });
  const bound = http.address();
  if (!bound || typeof bound === 'string') throw new Error('Expected a TCP listener');
  const address = '127.0.0.1:' + bound.port;
  const url = 'ws://' + address + '/ahp?tkn=' + token;
  async function close() {
    for (const ws of sockets.clients) ws.terminate();
    await new Promise<void>((resolve, reject) =>
      http.close((error) => (error ? reject(error) : resolve())),
    );
    await bridge.close();
  }
  let setup;
  try {
    setup = await connect(url, randomUUID());
    const uri = pathToFileURL(directory).href;
    setup.dispatch('ahp-root://', {
      type: ActionType.RootConfigChanged,
      config: {
        workspaceTrust: { enabled: true, trustedUris: [uri] },
      },
    });
    const channel = provider + ':/' + randomUUID();
    await setup.request('createSession', {
      channel,
      provider,
      workingDirectories: [uri],
    });
    const { result } = await setup.subscribe(channel);
    const session = result.snapshot?.state;
    const chat = session && 'defaultChat' in session ? session.defaultChat : undefined;
    if (!chat) throw new Error('Host returned no default chat');
    return {
      url,
      directory,
      chat,
      close,
      address,
      link: 'http://' + address + '/#' + new URLSearchParams({ token, chat }),
    };
  } catch (error) {
    await close();
    throw error;
  } finally {
    await setup?.shutdown();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const demo = await startDemo({
    port: Number(process.env.PORT ?? 4173),
    host: process.env.LAN === '1' ? '0.0.0.0' : '127.0.0.1',
  });
  console.log('在两个标签页打开同一链接：\n' + demo.link);
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, async () => {
      await demo.close();
    });
}
