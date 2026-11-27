# 云端 Agent 助手工作台

在浏览器里交给 Codex CLI 一项任务，查看执行进度，再下载实际生成的文件。每个会话拥有独立的工作目录和 Codex 会话 ID。追加消息会继续原来的 Codex 会话，刷新或重新打开页面后仍可查ß看历史、材料和产物。

![会议会话恢复后的消息、上传材料、运行进度和产物](demo/meeting-session.png)

## 功能

- **会话与续接**。创建、切换和回访会话。每个会话同时接受一次运行，不同会话可以并行。
- **实时进度**。通过浏览器事件流显示 Codex 的启动、文件或命令操作以及完成状态。浏览器断开时，后台任务继续执行。
- **上传和下载**。上传 Markdown、文本或 CSV 作为输入。Agent 在当前会话中读取 `inputs/`，把交付文件写入 `outputs/`，页面提供下载链接。
- **持久化**。SQLite 保存会话、消息和执行事件。Docker 命名卷同时保存工作文件与 Codex 的续接状态。

## 环境要求

| 平台 | Docker 启动环境 | 命令所在终端 |
| --- | --- | --- |
| Linux | Docker Engine 和 Docker Compose 插件，使用可连接该 Engine 的账号 | Bash 或其他兼容 shell |
| macOS | Docker Desktop，安装与 Apple Silicon 或 Intel 对应的版本 | Terminal 的 zsh 或 Bash |
| Windows | Docker Desktop，使用 WSL 2 后端和 Linux 容器 | PowerShell |
| Windows 的 WSL 2 发行版 | 在 Docker Desktop 中为该发行版启用 WSL Integration | 发行版内的 Bash，使用 Linux 命令 |

安装说明见 [Docker Engine](https://docs.docker.com/engine/install/)、[macOS Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/) 和 [Windows Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/)。

还需要可访问模型服务的网络、支持 OpenAI 兼容 **Responses API** 的模型和有效 API 密钥。构建时 Docker 需要访问 Node 基础镜像、Debian 软件包源和 npm。Docker 镜像内已安装 Node.js 24、Codex CLI 和 Bubblewrap。若仅使用 Docker，宿主机可以省去 Node 和 Codex 的安装。

## 获取源码与配置

通过 Git 克隆后进入项目目录。也可以在 GitHub 下载 ZIP，解压后进入含 `compose.yaml` 的目录。

```sh
git clone https://github.com/draymondcurry/TalkingData.git
cd TalkingData
```

按下方对应平台的步骤将 [配置模板](.env.example) 复制为 `.env`，再填写这些值。

| 配置项 | 用途 |
| --- | --- |
| `AGENT_API_BASE_URL` | 模型服务的 Responses API 基础地址。按供应商给出的格式填写，例如 `https://provider.example/v1`。Codex 会追加 `/responses`。 |
| `AGENT_MODEL` | 模型服务提供的模型 ID，需要支持 Responses 和 Agent 所需的工具调用。 |
| `AGENT_API_KEY` | 该模型服务的密钥，只保存在本地 `.env`。 |
| `AGENT_TOOL_COMPAT` | 可选，设为 `1` 启用本地兼容代理，转发 `function` 和 `custom` 类型工具。适用于拒绝其他工具类型并支持这两类工具的 Responses 服务。 |
| `NODE_BASE_IMAGE` | 可选，Compose 的构建参数，默认 `node:24-bookworm-slim`。以下启动命令给出了 Docker Hub 不通时使用 ECR Public 镜像的写法。 |
| `GITHUB_REPO_URL` | 模板中的仓库地址记录项，工作台运行时无需填写。 |

`.env` 已由 Git 和 Docker 构建上下文排除。Compose 在创建容器时读取环境配置。修改密钥或模型后，可执行 `docker compose up -d --force-recreate --wait`，它会重建容器进程并继续挂载同一数据卷。

## 启动

### Linux

安装 Docker Engine 和 Compose 插件。系统使用 systemd 时，若 Docker 尚未启动，可执行 `sudo systemctl start docker`。确认 `docker info` 能连接 Engine 后，在项目目录执行。

```bash
docker info
docker compose version
cp -n .env.example .env
${EDITOR:-vi} .env
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health
```

### macOS

打开 Docker Desktop，等 Engine 显示运行，再在 Terminal 的项目目录执行。也可用 `open -a Docker` 打开 Docker Desktop。

```zsh
docker info
docker compose version
cp -n .env.example .env
open -e .env
```

保存并关闭编辑窗口后执行。

```zsh
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health
open http://127.0.0.1:3000/
```

### Windows PowerShell

启动 Docker Desktop，确认 WSL 2 后端已就绪并使用 Linux 容器。可用 `wsl --status` 查看 WSL 状态。如果托盘菜单显示「Switch to Linux containers」，先切换到 Linux 容器。在项目目录打开 PowerShell。

```powershell
docker info
docker compose version
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

保存并关闭记事本后执行。

```powershell
docker compose up -d --build --wait
docker compose ps
Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' | ConvertTo-Json -Compress
Start-Process 'http://127.0.0.1:3000/'
```

如果选择在 WSL 2 发行版内操作，在 Docker Desktop 的 **Settings → Resources → WSL Integration** 启用该发行版。从发行版内的 Bash 使用上面的 Linux 命令，最后从 Windows 浏览器打开工作台。

三个平台的健康接口均应返回 `{"status":"ok"}`。浏览器入口统一为 **<http://127.0.0.1:3000/>**。首页应出现「Agent 工作台」和「新建会话」。健康接口能确认服务和 SQLite 可用，首条真实任务用于确认模型鉴权与沙箱写入。

### Docker Hub 无法拉取基础镜像

Linux 和 macOS 可对这一条命令临时指定 ECR Public 镜像。

```sh
NODE_BASE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim docker compose up -d --build --wait
```

Windows PowerShell 可用当前终端的环境变量传入构建参数。

```powershell
$env:NODE_BASE_IMAGE = 'public.ecr.aws/docker/library/node:24-bookworm-slim'
docker compose up -d --build --wait
Remove-Item Env:NODE_BASE_IMAGE
```

### 本机开发模式

Linux 和 macOS 上也可直接运行。先安装 Node.js 24 及以上版本和可从 PATH 调用的 Codex CLI，本项目验证的 CLI 版本为 `0.172.0`。Linux 上使用能运行 Codex 写入沙箱的环境。Windows 上使用 WSL 2 的 Linux 环境执行此流程，Windows 原生开发模式未做端到端验证。

```sh
node --version
codex --version
PORT=3104 npm start
```

该方式从 `.env` 加载配置，使用 <http://127.0.0.1:3104/> 和项目目录下的 `data/`。通过 `Ctrl+C` 停止服务。Docker 与本机方式分别保存数据。

## 数据卷与重启验收

Compose 将命名卷 `workbench-data` 挂载到容器的 `/data`。在目录名为 `TalkingData` 且未另设项目名时，Docker 中通常显示为 `talkingdata_workbench-data`。准确名称可在 Docker Desktop 的 Volumes 页面查看，也可用 `docker volume ls --filter label=com.docker.compose.volume=workbench-data` 列出。Linux Engine 管理卷的宿主机路径，macOS 和 Windows 的 Docker Desktop 在其 Linux 虚拟机内管理该卷。

| 容器路径 | 内容 |
| --- | --- |
| `/data/workbench.sqlite` | 会话列表、消息、运行状态和可回放的事件 |
| `/data/sessions/<会话 ID>/inputs/` | 当前会话的上传材料 |
| `/data/sessions/<会话 ID>/outputs/` | 当前会话的可下载产物 |
| `/data/codex/` | Codex CLI 的本地会话状态，用于续接 |

`docker compose stop` 停止容器并保留卷，`docker compose up -d --wait` 可再次启动。删除数据卷会清除该卷中的会话、文件和续接状态。

按以下步骤从干净副本验证一次完整的容器生命周期。命令在 Linux、macOS 和 Windows PowerShell 中相同。

1. 从一份完整源码的新副本开始，只从模板配置 `.env`。选一个从未使用的 Compose 项目名，例如 `talkingdata-verify`，以获得空数据卷。若 3000 端口已被其他实例占用，可在**测试副本**的 `compose.yaml` 中将 `127.0.0.1:3000:3000` 改为 `127.0.0.1:3307:3000`，然后通过 3307 访问。
2. 启动并查看容器。新工作台的会话列表应为空。

   ```sh
   docker compose -p talkingdata-verify up -d --build --wait
   docker compose -p talkingdata-verify ps
   docker compose -p talkingdata-verify exec -T workbench node --version
   docker compose -p talkingdata-verify exec -T workbench codex --version
   ```

3. 完成下面的**会议初版**，保留报告下载副本并记住会话名。可同时完成计时器示例来验证会话隔离。
4. 重启同一实例。等待 `ps` 再次显示 `healthy`，然后重新打开浏览器。

   ```sh
   docker compose -p talkingdata-verify restart workbench
   docker compose -p talkingdata-verify ps
   ```

5. 检查原消息、进度与材料能恢复，重新下载报告并与重启前版本对照。发送下面的续接请求，确认原文件实际更新，待确认事项单列。
6. 验收完成后可停止测试实例。数据卷会保留，便于接着核对。

   ```sh
   docker compose -p talkingdata-verify stop
   ```

如需逐字节核对，请将续接前的两次下载分别保存为 `action-items-before.md` 和 `action-items-after-restart.md`。同一报告在重启前后的 SHA-256 应一致，发送续接请求后下载的报告应发生变化。

| 平台 | 核对命令 |
| --- | --- |
| Linux | `sha256sum action-items-before.md action-items-after-restart.md` |
| macOS | `shasum -a 256 action-items-before.md action-items-after-restart.md` |
| Windows PowerShell | `Get-FileHash -Algorithm SHA256 -Path action-items-before.md,action-items-after-restart.md` |

## 演示一 · 开发倒计时工具

1. 新建「计时器」会话，发送以下请求。

   > 在 `outputs/index.html` 创建一个单文件倒计时工具。默认 10 秒，能开始和重置。页面可直接用浏览器打开。

2. 等运行显示「已完成」。下载并打开 `index.html`，点「开始」验证数字递减，点「重置」验证回到 10 秒。
3. 在同一会话继续发送。

   > 给刚才的工具加上或完善暂停和继续。暂停时保留剩余秒数，继续后从原数值倒计时。更新同一个文件。

4. 从同一产物入口重新下载。倒计时中点击暂停，等待几秒确认显示值保持不变。点继续，应该从该数值递减至 0。

[下载实际产物](demo/index.html)

![计时器会话中的 Codex 回复、运行进度和产物](demo/timer-session.jpg)

## 演示二 · 整理会议行动项

1. 新建「会议行动项」会话，选择并上传 [虚构会议记录](demo/meeting-notes.md)。在「会话材料」里确认文件名已出现。
2. 发送以下请求。

   > 读取 `inputs/` 里的会议记录，按事项、负责人、截止日期整理成表格，保存为 `outputs/action-items.md`。缺失信息标为待确认。

3. 等任务完成，下载报告并逐条对照。预期三条事项有明确负责人，第四条「整理培训签到表」的负责人为「待确认」，截止日期为 `2026-12-07`。
4. 切回「计时器」，检查历史和 HTML 仍在，会话材料中没有会议记录。关闭工作台标签页，再重新打开并返回「会议行动项」。
5. 在恢复后的会话发送以下请求。

   > 在刚才那份报告里，把待确认事项移到单独的「待确认事项」小节，保留事项、负责人和截止日期，更新原文件。其他三项保持原样。

6. 下载更新后的报告，确认主表仍有原来的三项，待确认项在单独的小节中。

[下载实际报告](demo/action-items.md) · [查看上传、续接和运行状态截图](demo/meeting-session.png)

## 已验证结果

| 场景 | 实际结果 |
| --- | --- |
| macOS 主机上的 Chrome 工作台 | 通过真实 Codex CLI 跑通两个演示。计时器暂停在 4 秒并从 4 秒继续至 0，会议报告经前后逐条比对，三项保持原样，待确认项成功单列。 |
| 浏览器切换和回访 | 关页重开后两条会话的历史与下载入口均能恢复，会议会话可继续修改原报告。两条会话材料彼此隔离。 |
| Linux 容器内的 CLI 验证 | 在 macOS Docker Desktop 上实测 Node `v24.22.3`、Codex CLI `0.172.0`。容器健康接口返回 200。此前已通过真实模型调用、工作区文件写入、同一 Codex ID 续接及 Bubblewrap 沙箱检查。 |
| 完整工作台的干净镜像与首次启动 | 在 macOS Docker Desktop 上用干净源码副本和 ECR Public 基础镜像构建，测试实例绑定 `127.0.0.1:3307`，独立命名卷从空白开始。容器为 Healthy，新工作台的会话列表为空，本次镜像内实测 Node `v24.22.3` 和 Codex CLI `0.172.0`。 |
| 容器同卷重启与真实续接 | 上传会议材料并由真实 Codex 生成报告。重启同一容器后健康接口返回 HTTP 200，历史、事件和材料恢复，重启前后下载的报告 SHA-256 一致。随后 Codex 从重启前的会话找回只存在于对话中的核验词，写入原报告，并将待确认项移入独立表格。 |

Linux 和 Windows 宿主机的启动步骤按各平台命令编写，完整容器生命周期在 macOS Docker Desktop 上实测。

## 已知限制与排障

- 工作台面向本机单用户，默认仅发布到回环地址，应用没有登录或账号隔离。
- 上传仅支持 `.md`、`.txt` 和 `.csv`，单文件上限 1 MiB。同名上传会被拒绝。产物列表显示 `outputs/` 顶层的普通文件。HTML 等产物以附件下载。
- 同会话运行中无法重复发送。单轮超过 3 分钟会标为失败。服务重启时，上一进程未结束的运行会标为中断，已有历史和文件可供下一轮使用。
- 看到「请检查 API 鉴权配置」时，核对模型服务、密钥是否有效、模型 ID 和 Responses 基础地址，然后重新创建容器以加载新配置。
- 页面连不上时，先用 `docker compose ps` 查看状态，再用 `docker compose logs --tail=100 workbench` 查看启动日志。3000 端口冲突时，释放端口或只修改宿主机映射，例如 `127.0.0.1:3307:3000`。容器内部仍监听 3000。
- Docker 启动配置为容器内的 Bubblewrap 提供所需的 `SYS_ADMIN`、seccomp 和 AppArmor 选项。若企业策略拒绝这些选项，文件写入或续接验收需要在允许该既有 Compose 配置的本机 Docker 环境中执行。可用以下命令分别核对沙箱以及真实模型写入和续接。

  ```sh
  docker compose exec -T workbench npm run smoke:agent -- --sandbox-only
  docker compose exec -T workbench npm run smoke:agent -- --write
  ```
