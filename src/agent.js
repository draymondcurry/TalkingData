import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { openToolCompatibilityProxy } from './tool-compat.js';

export async function startAgent(config, { workdir, prompt, sessionId, sandbox = 'workspace-write' }) {
  mkdirSync(config.codexHome, { recursive: true });
  const proxy = process.env.AGENT_TOOL_COMPAT === '1' ? await openToolCompatibilityProxy(config) : null;
  const args = [
    'exec',
    '-c', 'model_provider="exam"',
    '-c', 'model_providers.exam.name="Exam API"',
    '-c', 'model_providers.exam.base_url=' + JSON.stringify(proxy?.baseUrl || config.baseUrl),
    '-c', 'model_providers.exam.env_key="AGENT_API_KEY"',
    '-c', 'model_providers.exam.wire_api="responses"',
    '-c', 'model_providers.exam.request_max_retries=1',
    '-c', 'web_search="disabled"',
    '--disable', 'apps',
    '--disable', 'image_generation',
    '--disable', 'multi_agent',
    '--disable', 'multi_agent_v2',
    '--disable', 'tool_suggest',
    '--disable', 'enable_request_compression',
    '-c', 'approval_policy="never"',
    '-c', 'sandbox_mode=' + JSON.stringify(sandbox),
    '-c', 'shell_environment_policy.exclude=["AGENT_API_KEY"]',
    '--model', config.model,
    '--skip-git-repo-check',
    '--json',
  ];
  if (sessionId) {
    args.push('resume', sessionId);
  }
  args.push('-');

  const env = {
    ...process.env,
    CODEX_HOME: config.codexHome,
    AGENT_API_KEY: proxy?.token || config.apiKey,
  };
  const child = spawn('codex', args, { cwd: workdir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.once('close', () => proxy?.close());
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  return child;
}
