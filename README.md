# AHP ↔ ACP 共享会话 Demo

在桌面输入一句话，等 Agent 请求权限，再用手机允许或拒绝。两个窗口显示同一次工具调用。自带的 ACP Agent 只统计这句话的 Unicode 码点数，并报告本次会话累计执行了几次。运行演示无需模型账户或 API key。

Host、ACP Agent、浏览器客户端和端到端测试均使用 TypeScript。

## 运行

需要 Node.js 22.18 或更新版本，以及 pnpm 10.33。打开项目目录后运行：

```sh
pnpm install --frozen-lockfile
pnpm start
```

打开终端打印的完整链接，点「打开第二个客户端」。每个页面都会建立独立的 WebSocket 连接。每次启动服务会创建一个新会话和随机访问令牌；刷新页面或重新连接会回到当前会话，重启服务会开始新的演示。

1. 在第一个窗口发送 `A🌲中`。第二个窗口可以在出现「等待审批」之后再打开。
2. 在第二个窗口点「允许一次」。两边都会显示「字符数 3 · 累计执行 1 次」。
3. 第一个窗口点「断开」。第二个窗口再发一条消息并拒绝权限。回到第一个窗口点「重新连接」，可以看到刚才错过的整轮对话。
4. 再发一条消息，在等待审批时选择「取消本轮」，随后仍可发起下一轮。

**真机局域网体验**：让手机和电脑连到同一受信任的 Wi-Fi，用 `LAN=1 pnpm start` 启动。将终端链接中的 `127.0.0.1` 换成电脑的局域网 IP，再在手机浏览器打开，保留端口和完整片段。系统防火墙须允许该端口。默认只监听本机。局域网模式使用明文 HTTP/WS，持有完整链接的人可接入本次 Host；跨不受信任网络请使用受保护的隧道或 HTTPS/WSS。用 `PORT=4174 pnpm start` 可改端口。

## 哪一段实现了什么

```text
客户端 A ── AHP / WebSocket ─┐
                            ├── 同一个 ahpd Host ── ACP v1 / stdio ── 字符计数 Agent
客户端 B ── AHP / WebSocket ─┘
```

| 入口 | 职责 |
| --- | --- |
| [src/server.ts](src/server.ts) | 组装 `@ahpd/sdk` 的 Host 与 `@ahpd/agent-acp` 的适配器，创建共享会话，为浏览器提供受令牌保护的 AHP WebSocket。 |
| [src/agent.ts](src/agent.ts) | 通过 ACP SDK 接收 prompt、流式发送文本、请求权限，在获批后计算结果。子进程只用 stdio 交换协议消息。 |
| [src/client.ts](src/client.ts) | 使用微软 AHP 1.1.0 客户端订阅快照、消费有序动作，调用官方 reducer 更新状态。审批引用原来的 turn ID 和 tool call ID。 |
| [web/app.ts](web/app.ts) | 渲染聊天和待审批工具，发送允许、拒绝、取消。手动重连会重新握手并订阅完整快照。 |
| [test/bridge.test.ts](test/bridge.test.ts) | 用两个独立 AHP 连接和真实 ACP 子进程验证完整流程。 |

审批转换由开源适配器 `@ahpd/agent-acp` 负责。ACP Agent 等待一个 `session/request_permission` 回应，Host 向订阅者发布待确认工具状态。一个客户端提交有效的 `chat/toolCallConfirmed` 后，同一次调用的后续审批会被 Host 拒绝。浏览器只渲染 Host 确认的变化。

## 验证与范围

```sh
pnpm test
```

测试覆盖分段文本、迟加入的客户端、同时审批、拒绝、等待权限时取消、取消后继续、离线期间另一端推进以及重新订阅后两端历史一致。会话存于 Host 内存；演示范围是文本与工具审批。运行的是仓库提供的确定性 ACP Agent，以及独立的 AHP Host。连接桌面 VS Code 现有会话、后台推送、跨进程重启持久化和协议全量合规检测属于不同场景。

[AHP 官方指南](https://microsoft.github.io/agent-host-protocol/) · [AHP 与 ACP 的分工](https://microsoft.github.io/agent-host-protocol/guide/ahp-and-acp.html) · [ACP v1](https://agentclientprotocol.com/protocol/v1/prompt-turn) · [ahpd 源码](https://github.com/ahpio/ahpd)
