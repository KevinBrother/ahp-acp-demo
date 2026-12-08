# AHP ↔ ACP · 两个客户端，共用一个 Codex 编程会话

在窗口 A 让 Codex 改一段 TypeScript，在窗口 B 看它读文件、调用工具、等待许可和写回磁盘。页面展示的 diff 由 Host 在工作目录运行 Git 得到。真实模型只在 Host 上认证。

## 本地运行

准备 Node.js ≥ 22.18、pnpm 10.33、Git 和已登录的 Codex 账号。在运行 Host 的机器上用 Codex CLI 的 `codex login status` 确认登录状态，需要登录时运行 `codex login`。桥接器默认启动依赖中附带的 Codex App Server，真实请求会使用账号额度。

```sh
pnpm install --frozen-lockfile
pnpm start
```

1. 打开终端打印的完整链接，点「打开第二个客户端」。每个页面有自己的 AHP WebSocket 连接。
2. 在 A 发送预填的任务。Codex 会阅读并修改专用临时 Git 工作目录里的 `greet.ts`。在 B 观察工具调用，回合完成后查看「磁盘差异」。例：`greet("  小明  ")` 返回 `你好，小明！`。
3. 想试审批时，在 A 点「填入审批示例」，检查提示后发送。在 B 核对命令是 `node -e 'console.log("AHP_PAIR_OK")'`，选一次性允许。完成后的工具卡会显示「用户已批准」。具体工具是否要审批由 Codex 与 Host 策略决定，普通工作区编辑可以直接完成。
4. A 点击「断开」，B 继续发消息。A 重新连接时重新订阅快照，可以看到错过的对话。每次重启 Host 都会创建新的演示目录与会话；退出后临时目录仍可检查。

**用手机**：在受信任的同一 Wi-Fi 上运行 `LAN=1 pnpm start`，把链接里的 `127.0.0.1` 换成电脑的局域网 IP，保留端口和完整片段。默认只监听本机，`PORT=4174` 可换端口。完整链接授权访问有真实编码能力的 Host。局域网模式使用明文 HTTP/WS；跨网络使用受保护的隧道或 HTTPS/WSS。

## 协议在哪里

```text
浏览器 A ─ AHP / WebSocket ─┐
                           ├─ ahpd Host ─ ACP v1 / stdio ─ codex-acp ─ Codex App Server ─ 模型与工具
浏览器 B ─ AHP / WebSocket ─┘
```

- [src/server.ts](src/server.ts) 用 ahpd 的 Host 与 ACP 适配器启动 `@agentclientprotocol/codex-acp`，创建会话并获取默认聊天 URI。这里运行独立 Host，读写演示目录。
- [src/client.ts](src/client.ts) 用微软 AHP SDK 订阅快照和有序更新，以 turn ID、tool call ID 和选项 ID 提交审批。[web/app.ts](web/app.ts) 展示这些状态。
- [src/workspace.ts](src/workspace.ts) 初始化临时项目，保存起始版本到 Git 索引，用 `git diff -- greet.ts` 读取这份示例文件的工作区变更。

## 如何验证

```sh
pnpm test        # 严格类型检查 + 离线协议回归
pnpm test:live   # 使用本机 Codex 登录，实际发一个模型请求
```

[真实测试](test/codex.live.ts) 启动独立 Host、Codex 和两个客户端，要求同一回合出现工具调用、成功结束并留下磁盘差异。若运行时弹出权限请求，打开测试打印的链接，核对后手动处理。离线测试使用[确定性夹具](test/fixtures/counter.ts)，针对同时审批、拒绝、取消和重连做回归。

[AHP 官方文档](https://microsoft.github.io/agent-host-protocol/) · [AHP 与 ACP](https://microsoft.github.io/agent-host-protocol/guide/ahp-and-acp.html) · [Codex ACP 适配器](https://github.com/agentclientprotocol/codex-acp) · [ahpd](https://github.com/ahpio/ahpd)
