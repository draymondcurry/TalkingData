import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, createReadStream, fstatSync, lstatSync, mkdirSync,
  openSync, readFileSync, readdirSync, realpathSync, writeFileSync,
} from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream';
import { openStore } from './store.js';
import { executeRun } from './run.js';

const pages = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
].map(([path, [file, type]]) => [
  path, [readFileSync(new URL('./public/' + file, import.meta.url)), type + '; charset=utf-8'],
]));

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readBody(request, limit, tooLarge) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw problem(413, tooLarge);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw problem(415, '请发送 JSON 请求。');
  }
  const body = await readBody(request, 64 * 1024, '请求正文过长。');
  try {
    return JSON.parse(body);
  } catch {
    throw problem(400, '请求正文不是有效的 JSON。');
  }
}

function sessionDirectory(workdir, name) {
  const path = join(workdir, name);
  try {
    if (realpathSync(path) === path && lstatSync(path).isDirectory()) return path;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw error;
  }
  return null;
}

function sessionFiles(workdir, directory) {
  const dir = sessionDirectory(workdir, directory);
  if (!dir) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile())
    .flatMap(({ name }) => {
      const info = lstatSync(join(dir, name), { throwIfNoEntry: false });
      return info?.isFile() && info.nlink === 1
        ? [{ id: Buffer.from(name).toString('base64url'), name, size: info.size }]
        : [];
    });
}

const uploadTypes = new Set(['.md', '.txt', '.csv']);

async function upload(request, workdir) {
  if (request.headers['content-type'] !== 'application/octet-stream') {
    throw problem(415, '请上传文件。');
  }
  let name;
  try {
    name = decodeURIComponent(request.headers['x-file-name'] || '');
  } catch {
    throw problem(400, '文件名无效。');
  }
  if (!name || Buffer.byteLength(name) > 255 || /[/\\\x00-\x1f\x7f]/.test(name)) {
    throw problem(400, '文件名无效。');
  }
  if (!uploadTypes.has(extname(name).toLowerCase())) {
    throw problem(415, '只支持 .md、.txt 和 .csv 文件。');
  }
  const body = await readBody(request, 1024 * 1024, '单个文件不能超过 1 MiB。');
  const dir = sessionDirectory(workdir, 'inputs');
  if (!dir) throw problem(409, '会话材料目录不可用。');
  try {
    writeFileSync(join(dir, name), body, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw problem(409, '同名文件已存在，请改名后上传。');
    throw error;
  }
  return { name, size: body.length };
}

function download(response, workdir, id) {
  const name = Buffer.from(id, 'base64url').toString();
  const dir = sessionDirectory(workdir, 'outputs');
  const missing = () => problem(404, '产物不存在。');
  if (!dir || !name || name === '.' || name === '..' || /[/\x00]/.test(name) ||
      Buffer.from(name).toString('base64url') !== id) throw missing();

  let fd;
  try {
    const file = join(dir, name);
    if (realpathSync(file) !== file) throw missing();
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw missing();
    const filename = encodeURIComponent(name).replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': "attachment; filename*=UTF-8''" + filename,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    const stream = createReadStream(null, { fd });
    fd = undefined;
    pipeline(stream, response, () => {});
  } catch (error) {
    if (['ENOENT', 'ELOOP', 'ENOTDIR'].includes(error.code)) throw missing();
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function subscribe(request, response, store, run) {
  const last = Number(request.headers['last-event-id'] || 0);
  let cursor = Number.isSafeInteger(last) && last > 0 ? last : 0;
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  const send = () => {
    if (response.writableNeedDrain) return;
    for (const event of store.events(run.id, cursor)) {
      cursor = event.id;
      if (!response.write('id: ' + cursor + '\ndata: ' + JSON.stringify(event) + '\n\n')) return;
    }
    if (store.run(run.id).status !== 'running') response.end();
  };
  const timer = setInterval(send, 250);
  response.once('close', () => clearInterval(timer));
  send();
}

export function createWorkbenchServer(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  dataDir = realpathSync(dataDir);
  const sessionsDir = join(dataDir, 'sessions');
  mkdirSync(sessionsDir, { recursive: true });
  const store = openStore(dataDir);
  const running = new Set();

  async function route(request, response) {
    const { pathname } = new URL(request.url, 'http://localhost');
    const { method } = request;
    if (method === 'GET' && pages.has(pathname)) {
      const [body, type] = pages.get(pathname);
      response.writeHead(200, { 'Content-Type': type });
      return response.end(body);
    }
    if (method === 'GET' && pathname === '/api/health') {
      store.health();
      return json(response, 200, { status: 'ok' });
    }
    if (pathname === '/api/sessions') {
      if (method === 'GET') return json(response, 200, store.list());
      if (method === 'POST') {
        const body = await readJson(request);
        const title = typeof body?.title === 'string' ? body.title.trim() : '';
        if (title.length > 100) throw problem(400, '会话名称最多 100 个字符。');
        const id = randomUUID();
        const dir = join(sessionsDir, id);
        mkdirSync(join(dir, 'inputs'), { recursive: true });
        mkdirSync(join(dir, 'outputs'));
        return json(response, 201, store.create(id, title || '新会话'));
      }
    }
    const sessionPath = /^\/api\/sessions\/([^/]+)(?:\/(messages|uploads|artifacts\/([\w-]+)))?$/.exec(pathname);
    if (sessionPath) {
      const [, id, action, fileId] = sessionPath;
      const session = store.session(id);
      if (!session) throw problem(404, '会话不存在。');
      const dir = join(sessionsDir, id);
      if (!action && method === 'GET') {
        const { codexId, ...publicSession } = session;
        return json(response, 200, {
          ...publicSession, ...store.detail(id),
          uploads: sessionFiles(dir, 'inputs'), artifacts: sessionFiles(dir, 'outputs'),
        });
      }
      if (action === 'uploads' && method === 'POST') return json(response, 201, await upload(request, dir));
      if (fileId && method === 'GET') return download(response, dir, fileId);
      if (action === 'messages' && method === 'POST') {
        const body = await readJson(request);
        const message = typeof body?.message === 'string' ? body.message.trim() : '';
        if (!message) throw problem(400, '请输入消息。');
        const run = store.start(id, message);
        if (!run) throw problem(409, '此会话已有任务正在运行。');
        json(response, 202, { runId: run.id });
        const task = executeRun(store, run, store.session(id), dir, message, dataDir)
          .catch(() => store.finish(run, 'failed', { error: '任务处理失败，请重试。' }))
          .finally(() => running.delete(task));
        running.add(task);
        return;
      }
    }
    const runPath = /^\/api\/runs\/([\da-f-]+)\/events$/.exec(pathname);
    if (method === 'GET' && runPath) {
      const run = store.run(runPath[1]);
      if (!run) throw problem(404, '运行不存在。');
      return subscribe(request, response, store, run);
    }
    throw problem(404, '页面不存在。');
  }

  const server = createServer((request, response) => {
    route(request, response).catch((error) => {
      if (response.headersSent) return response.destroy();
      json(response, error.status || 500, { error: error.status ? error.message : '服务暂时无法处理此请求。' });
    });
  });
  server.once('close', () => Promise.allSettled(running).then(() => store.close()));
  return server;
}

if (import.meta.main) {
  const server = createWorkbenchServer(resolve(process.env.DATA_DIR || 'data'));
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  server.listen(port, host, () => {
    console.log('工作台服务已启动，端口 ' + server.address().port);
  });
}
