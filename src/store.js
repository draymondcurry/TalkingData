import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export function openStore(dataDir) {
  const db = new DatabaseSync(join(dataDir, 'workbench.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL, codexId TEXT
    );
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions(id),
      status TEXT NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT, error TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_run ON runs(sessionId) WHERE status = 'running';
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions(id),
      runId TEXT NOT NULL REFERENCES runs(id), role TEXT NOT NULL, body TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS run_events (
      id INTEGER PRIMARY KEY, runId TEXT NOT NULL REFERENCES runs(id),
      createdAt TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS run_event_order ON run_events(runId, id);
  `);
  const now = () => new Date().toISOString();
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const write = (sql, ...args) => db.prepare(sql).run(...args);

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = action();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function event(runId, message, status = 'running') {
    write('INSERT INTO run_events (runId, createdAt, status, message) VALUES (?, ?, ?, ?)',
      runId, now(), status, message);
  }

  function finish(run, status, { answer = '', error = null } = {}) {
    transaction(() => {
      const time = now();
      if (answer) {
        write('INSERT INTO messages (sessionId, runId, role, body, createdAt) VALUES (?, ?, ?, ?, ?)',
          run.sessionId, run.id, 'assistant', answer, time);
      }
      write('UPDATE runs SET status = ?, endedAt = ?, error = ? WHERE id = ?', status, time, error, run.id);
      write('UPDATE sessions SET updatedAt = ? WHERE id = ?', time, run.sessionId);
      event(run.id, error || 'Codex 已完成', status);
    });
  }

  for (const run of all("SELECT * FROM runs WHERE status = 'running'")) {
    finish(run, 'interrupted', { error: '服务重启，原任务已中断。可以重新发送消息。' });
  }

  return {
    close: () => db.close(),
    health: () => get('SELECT 1'),
    list: () => all('SELECT id, title, createdAt, updatedAt FROM sessions ORDER BY updatedAt DESC, rowid DESC'),
    session: (id) => get('SELECT * FROM sessions WHERE id = ?', id),
    run: (id) => get('SELECT * FROM runs WHERE id = ?', id),
    detail: (id) => ({
      messages: all('SELECT * FROM messages WHERE sessionId = ? ORDER BY id', id),
      run: get('SELECT * FROM runs WHERE sessionId = ? ORDER BY rowid DESC LIMIT 1', id) || null,
    }),
    create(id, title) {
      const time = now();
      write('INSERT INTO sessions (id, title, createdAt, updatedAt) VALUES (?, ?, ?, ?)', id, title, time, time);
      return { id, title, createdAt: time, updatedAt: time };
    },
    start(sessionId, body) {
      return transaction(() => {
        if (get("SELECT id FROM runs WHERE sessionId = ? AND status = 'running'", sessionId)) return null;
        const run = { id: randomUUID(), sessionId };
        const time = now();
        write('INSERT INTO runs (id, sessionId, status, startedAt) VALUES (?, ?, ?, ?)',
          run.id, sessionId, 'running', time);
        write('INSERT INTO messages (sessionId, runId, role, body, createdAt) VALUES (?, ?, ?, ?, ?)',
          sessionId, run.id, 'user', body, time);
        write('UPDATE sessions SET updatedAt = ? WHERE id = ?', time, sessionId);
        event(run.id, '准备启动 Codex');
        return run;
      });
    },
    saveCodexId: (id, codexId) => write('UPDATE sessions SET codexId = ? WHERE id = ?', codexId, id),
    events: (id, after) => all('SELECT * FROM run_events WHERE runId = ? AND id > ? ORDER BY id', id, after),
    event,
    finish,
  };
}
