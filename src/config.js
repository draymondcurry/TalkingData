import { resolve } from 'node:path';

export function getAgentConfig(env = process.env) {
  const required = ['AGENT_API_BASE_URL', 'AGENT_API_KEY', 'AGENT_MODEL'];
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length) {
    throw new Error('请填写 .env 中的 ' + missing.join('、'));
  }

  let baseUrl;
  try {
    baseUrl = new URL(env.AGENT_API_BASE_URL.trim());
  } catch {
    throw new Error('AGENT_API_BASE_URL 必须是有效的 HTTP 或 HTTPS 地址');
  }
  if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password) {
    throw new Error('AGENT_API_BASE_URL 必须是有效的 HTTP 或 HTTPS 地址');
  }

  return {
    baseUrl: baseUrl.href.replace(/\/$/, ''),
    apiKey: env.AGENT_API_KEY.trim(),
    model: env.AGENT_MODEL.trim(),
    codexHome: resolve(env.CODEX_HOME || resolve(env.DATA_DIR || 'data', 'codex')),
  };
}
