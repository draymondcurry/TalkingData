import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { getAgentConfig } from './config.js';
import { startAgent } from './agent.js';

async function runTurn(config, options) {
  const child = await startAgent(config, options);
  let answer = '';
  let sessionId;
  const redact = (text) => text.split(config.apiKey).join('[已隐藏]');
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event.type === 'thread.started') sessionId = event.thread_id;
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
      answer = event.item.text;
    }
    if (event.type === 'error' || event.type === 'turn.failed') {
      const message = event.message || event.error?.message;
      if (message) console.error(redact(message));
    }
  });

  child.stderr.setEncoding('utf8');
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-6000); });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, 90_000);
  const { code, signal } = await new Promise((resolve, reject) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
    child.once('error', reject);
  }).finally(() => clearTimeout(timer));
  if (code !== 0 || !answer) {
    if (stderr.trim()) console.error(redact(stderr.trim()));
    if (timedOut) throw new Error('Codex 单轮运行超过 90 秒');
    throw new Error('Codex 未返回有效回复，退出状态 ' + (code ?? signal));
  }
  return { answer: redact(answer), sessionId };
}

async function verifyFile(file, expected) {
  const contents = await readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') throw new Error('Codex 没有实际创建 smoke.txt');
    throw error;
  });
  if (contents.trim() !== expected) {
    throw new Error('smoke.txt 的内容与本轮预期不一致');
  }
}

async function verifyLinuxSandbox(workdir, root, codexHome) {
  if (process.platform !== 'linux') throw new Error('此沙箱探针请在 Linux 容器内运行');
  await mkdir(codexHome);
  const result = spawnSync('codex', [
    '-c', 'sandbox_mode="workspace-write"',
    'sandbox', '--',
    'sh', '-c', 'printf ok > sandbox-probe.txt && ! (printf fail > "$1") 2>/dev/null',
    'probe', join(root, 'outside-workspace.txt'),
  ], {
    cwd: workdir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: codexHome },
    stdio: 'inherit',
    timeout: 10_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0 || await readFile(join(workdir, 'sandbox-probe.txt'), 'utf8') !== 'ok') {
    throw new Error('Linux 沙箱未通过写入与边界检查');
  }
  console.log('Linux 沙箱通过：工作区可写，工作区外的探针文件被拒绝');
}

async function main() {
  const dataDir = resolve(process.env.DATA_DIR || 'data');
  await mkdir(dataDir, { recursive: true });
  const root = await mkdtemp(join(await realpath(dataDir), 'workbench-smoke-'));
  const workdir = join(root, 'workspace');
  try {
    await mkdir(workdir);
    const codexHome = join(root, 'codex');
    if (process.argv.includes('--sandbox-only')) {
      await verifyLinuxSandbox(workdir, root, codexHome);
      return;
    }
    const scopedConfig = { ...getAgentConfig(), codexHome };
    if (!process.argv.includes('--write')) {
      const result = await runTurn(scopedConfig, { workdir, prompt: '只回复 OK，不修改文件。', sandbox: 'read-only' });
      console.log('收到真实模型回复 ' + result.answer);
      return;
    }

    const file = join(workdir, 'smoke.txt');
    const first = await runTurn(scopedConfig, {
      workdir,
      prompt: '在当前目录实际创建 smoke.txt，内容只写 FIRST。本会话的后续替换词是 SECOND-SESSION，本轮先别写替换词。完成后简短回复。',
    });
    await verifyFile(file, 'FIRST');
    if (!first.sessionId) throw new Error('没有收到 Codex 会话 ID');
    console.log('第一轮通过：Codex 已创建 smoke.txt，并返回会话 ID');

    await runTurn(scopedConfig, {
      workdir,
      sessionId: first.sessionId,
      prompt: '请把刚才创建的文件改成上一轮约定的替换词。整个文件只保留该词，实际写入后简短回复。',
    });
    await verifyFile(file, 'SECOND-SESSION');
    console.log('第二轮通过：Codex 已续接原会话并修改 smoke.txt');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
