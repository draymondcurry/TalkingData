import { createInterface } from 'node:readline';
import { startAgent } from './agent.js';
import { getAgentConfig } from './config.js';

export async function executeRun(store, run, session, workdir, message, dataDir) {
  let config;
  try {
    config = getAgentConfig({ ...process.env, DATA_DIR: dataDir });
  } catch (error) {
    store.finish(run, 'failed', { error: error.message });
    return;
  }

  let child;
  try {
    child = await startAgent(config, {
      workdir,
      sessionId: session.codexId,
      prompt: '当前目录是本会话工作区。材料在 inputs/，请把交付产物写入 outputs/。\n\n用户请求：\n' + message,
    });
  } catch (error) {
    const message = error.syscall === 'listen'
      ? '无法启动本地 Codex 兼容代理，请检查本机端口监听权限。'
      : '无法启动 Codex，请检查本机 CLI 和运行配置。';
    store.finish(run, 'failed', { error: message });
    return;
  }

  const redact = (text) => text.replaceAll(config.apiKey, '[已隐藏]');
  let answer = '';
  let stderr = '';
  let issue = '';
  let turnFailed = false;
  let spawnError;
  let timedOut = false;
  let forceStop;
  child.on('error', (error) => { spawnError = error; });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('line', (line) => {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event.type === 'thread.started' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(event.thread_id)) {
      store.saveCodexId(run.sessionId, event.thread_id);
    }
    if (event.type === 'turn.started') store.event(run.id, 'Codex 开始处理');
    if (event.type === 'item.started' && event.item?.type === 'command_execution') {
      store.event(run.id, '正在执行命令');
    }
    if (event.type === 'item.completed') {
      const item = event.item;
      if (item?.type === 'command_execution') store.event(run.id, '命令执行结束');
      if (item?.type === 'file_change') store.event(run.id, '文件操作结束');
      if (item?.type === 'agent_message' && typeof item.text === 'string' && item.text.trim()) {
        answer = redact(item.text);
        store.event(run.id, '收到 Codex 回复');
      }
    }
    if (event.type === 'error' || event.type === 'turn.failed') {
      issue = event.message || event.error?.message || issue;
    }
    if (event.type === 'turn.failed') turnFailed = true;
  });

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGTERM');
    forceStop = setTimeout(() => child.kill('SIGKILL'), 3000);
  }, 180_000);
  const code = await new Promise((resolve) => child.once('close', resolve));
  clearTimeout(timer);
  clearTimeout(forceStop);
  let error;
  if (timedOut) error = 'Codex 运行超过 3 分钟。';
  else if (spawnError) error = '无法启动 Codex（' + spawnError.code + '）。';
  else if (code !== 0 || turnFailed || !answer) {
    const diagnostic = redact(String(issue || stderr));
    const hint = /\b(?:401|403)\b/.test(diagnostic) ? '请检查 API 鉴权配置。'
      : /\b429\b/.test(diagnostic) ? 'API 请求受限，请稍后重试。'
      : /connection|network|stream disconnected/i.test(diagnostic) ? '请检查 API 地址和网络连接。'
      : '请检查模型及 API 配置后重试。';
    if (code !== 0) error = 'Codex 执行失败（退出状态 ' + (code ?? '中断') + '）。' + hint;
    else error = turnFailed ? 'Codex 本轮执行失败。' + hint : 'Codex 未返回最终回复。';
  }
  store.finish(run, error ? 'failed' : 'completed', error ? { error } : { answer });
}
