import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const clientToolTypes = new Set(['function', 'custom']);
const allowedPaths = new Set(['/models', '/responses', '/responses/compact']);

export function normalizeTools(payload) {
  if (!Array.isArray(payload.tools)) return payload;

  const tools = payload.tools
    .filter((tool) => clientToolTypes.has(tool?.type))
    .map(({ defer_loading, ...tool }) => tool);
  let toolChoice = payload.tool_choice;
  if (toolChoice && typeof toolChoice === 'object' && !clientToolTypes.has(toolChoice.type)) {
    toolChoice = 'auto';
  }
  return { ...payload, tools, tool_choice: toolChoice };
}

function sendError(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ error: { message } }));
}

export async function openToolCompatibilityProxy(config) {
  const token = randomUUID();
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== 'Bearer ' + token) {
      sendError(response, 401, '无效的本地代理令牌');
      return;
    }
    const path = new URL(request.url, 'http://localhost');
    if (!allowedPaths.has(path.pathname) || !['GET', 'POST'].includes(request.method)) {
      sendError(response, 404, '不支持的模型接口路径');
      return;
    }

    const upstream = new URL(config.baseUrl);
    upstream.pathname = upstream.pathname.replace(/\/$/, '') + path.pathname;
    for (const [key, value] of path.searchParams) upstream.searchParams.append(key, value);
    const controller = new AbortController();
    response.once('close', () => controller.abort());

    let body;
    if (request.method === 'POST') {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        body = JSON.stringify(normalizeTools(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      } catch {
        sendError(response, 400, '无法解析 Codex 请求的 JSON');
        return;
      }
    }
    try {
      const result = await fetch(upstream, {
        method: request.method,
        headers: {
          authorization: 'Bearer ' + config.apiKey,
          'content-type': 'application/json',
          accept: request.headers.accept || '*/*',
        },
        body,
        redirect: 'error',
        signal: controller.signal,
      });
      response.writeHead(result.status, {
        'Content-Type': result.headers.get('content-type') || 'application/json',
      });
      if (result.body) await pipeline(Readable.fromWeb(result.body), response);
      else response.end();
    } catch {
      if (!response.headersSent) sendError(response, 502, '本地兼容代理无法连接考试模型服务');
      else response.destroy();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    baseUrl: 'http://127.0.0.1:' + server.address().port,
    token,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
