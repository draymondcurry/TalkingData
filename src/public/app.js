const byId = (id) => document.getElementById(id);
const create = byId('create');
const send = byId('send');
const sendButton = send.querySelector('button');
const draft = byId('message');
const upload = byId('upload');
const uploadButton = upload.querySelector('button');
const material = byId('material');
const uploadStatus = byId('upload-status');
const errorBox = byId('error');
const progress = byId('progress');
const status = byId('status');
const labels = { running: '运行中', completed: '已完成', failed: '失败', interrupted: '已中断' };
const sessionPath = (id) => '/api/sessions/' + encodeURIComponent(id);
let selected = null;
let viewVersion = 0;
let listVersion = 0;
let stream;
let isRunning = false;
let isSending = false;
let isUploading = false;

function updateButtons() {
  sendButton.disabled = isRunning || isSending || isUploading;
  uploadButton.disabled = isSending || isUploading;
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败。'), { status: response.status });
  return data;
}

async function api(path, body) {
  const options = body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  return request(path, options);
}

function showError(message = '') {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

function showUploadStatus(message = '') {
  uploadStatus.textContent = message;
  uploadStatus.hidden = !message;
}

function renderUploads(files) {
  const rows = files.map(({ name, size }) => {
    const row = document.createElement('li');
    row.textContent = name + ' · ' + size + ' 字节';
    return row;
  });
  if (!rows.length) {
    const row = document.createElement('li');
    row.textContent = '暂无材料';
    rows.push(row);
  }
  byId('uploads').replaceChildren(...rows);
}

async function listSessions() {
  const version = ++listVersion;
  const sessions = await api('/api/sessions');
  if (version !== listVersion) return;
  byId('sessions').replaceChildren(...sessions.map(({ id, title }) => {
    const button = document.createElement('button');
    button.textContent = title;
    button.setAttribute('aria-current', String(id === selected));
    button.onclick = () => select(id);
    return button;
  }));
  return sessions;
}

function render(detail) {
  byId('title').textContent = detail.title;
  byId('messages').replaceChildren(...detail.messages.map(({ role, body }) => {
    const article = document.createElement('article');
    const name = document.createElement('strong');
    name.textContent = role === 'user' ? '你' : 'Codex';
    const text = document.createElement('p');
    text.textContent = body;
    article.append(name, text);
    return article;
  }));
  send.hidden = false;
  byId('results').hidden = false;
  isRunning = detail.run?.status === 'running';
  updateButtons();
  renderUploads(detail.uploads);
  status.textContent = detail.run ? labels[detail.run.status] : '等待发送消息';
  byId('artifacts').replaceChildren(...detail.artifacts.map(({ id, name, size }) => {
    const row = document.createElement('li');
    const link = document.createElement('a');
    link.href = sessionPath(detail.id) + '/artifacts/' + id;
    link.textContent = name;
    row.append(link, ' · ' + size + ' 字节');
    return row;
  }));
  if (!detail.artifacts.length) {
    const row = document.createElement('li');
    row.textContent = '暂无产物';
    byId('artifacts').append(row);
  }
}

function watch(run, id, version) {
  const source = new EventSource('/api/runs/' + run.id + '/events');
  stream = source;
  let last = 0;
  source.onmessage = async (message) => {
    if (stream !== source || version !== viewVersion) return;
    const eventId = Number(message.lastEventId);
    if (eventId <= last) return;
    last = eventId;
    const event = JSON.parse(message.data);
    const row = document.createElement('li');
    row.textContent = event.message;
    progress.append(row);
    status.textContent = labels[event.status];
    if (event.status === 'running') return;
    source.close();
    try {
      const detail = await api(sessionPath(id));
      if (version !== viewVersion) return;
      render(detail);
      if (detail.run?.id !== run.id) {
        progress.replaceChildren();
        watch(detail.run, id, version);
      }
      await listSessions();
    } catch (error) {
      if (version === viewVersion) {
        isRunning = false;
        updateButtons();
        showError(error.message);
      }
    }
  };
  source.onerror = () => {
    if (stream === source && version === viewVersion) status.textContent = '正在重新连接进度…';
  };
}

async function select(id) {
  const version = ++viewVersion;
  stream?.close();
  if (selected !== id) draft.value = '';
  upload.reset();
  showUploadStatus();
  isRunning = isUploading = isSending = false;
  updateButtons();
  selected = id;
  const url = new URL(location.href);
  url.searchParams.set('session', id);
  history.replaceState(null, '', url);
  for (const button of byId('sessions').children) button.setAttribute('aria-current', 'false');
  showError();
  send.hidden = true;
  byId('results').hidden = true;
  byId('title').textContent = '正在加载会话…';
  byId('messages').replaceChildren();
  progress.replaceChildren();
  try {
    const detail = await api(sessionPath(id));
    if (version !== viewVersion) return;
    render(detail);
    if (detail.run) watch(detail.run, id, version);
    await listSessions();
  } catch (error) {
    if (version !== viewVersion) return;
    if (send.hidden) byId('title').textContent = '选择或新建会话';
    showError(error.message);
  }
}

create.onsubmit = async (event) => {
  event.preventDefault();
  const button = create.querySelector('button');
  button.disabled = true;
  try {
    const session = await api('/api/sessions', { title: create.elements.title.value });
    create.reset();
    await select(session.id);
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
};

send.onsubmit = async (event) => {
  event.preventDefault();
  if (sendButton.disabled) return;
  const id = selected;
  const version = viewVersion;
  const message = draft.value.trim();
  if (!message) return showError('请输入消息。');
  showError();
  isSending = true;
  updateButtons();
  try {
    await api(sessionPath(id) + '/messages', { message });
    if (version !== viewVersion) return;
    draft.value = '';
    await select(id);
  } catch (error) {
    if (version !== viewVersion) return;
    if (error.status === 409) {
      await select(id);
      if (selected === id) showError(error.message);
      return;
    }
    isSending = false;
    updateButtons();
    showError(error.message);
  }
};

upload.onsubmit = async (event) => {
  event.preventDefault();
  if (uploadButton.disabled) return;
  const id = selected;
  const version = viewVersion;
  const file = material.files[0];
  if (!file) return showUploadStatus('请选择要上传的文件。');
  isUploading = true;
  updateButtons();
  showUploadStatus('正在上传…');
  try {
    await request(sessionPath(id) + '/uploads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
      body: file,
    });
    const detail = await api(sessionPath(id));
    if (version !== viewVersion) return;
    renderUploads(detail.uploads);
    upload.reset();
    showUploadStatus('已上传 ' + file.name);
  } catch (error) {
    if (version === viewVersion) showUploadStatus(error.message);
  } finally {
    if (version === viewVersion) {
      isUploading = false;
      updateButtons();
    }
  }
};

try {
  const sessions = await listSessions();
  const saved = new URL(location.href).searchParams.get('session');
  if (!selected) {
    const initial = saved || sessions?.[0]?.id;
    if (initial) await select(initial);
  }
} catch (error) {
  showError(error.message);
}
