const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

async function loadEnvFile() {
  try {
    const contents = await fs.readFile(path.join(__dirname, '.env'), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const separator = trimmed.indexOf('=');
      if (separator < 1) continue;
      const key = trimmed.slice(0, separator).trim();
      let value = trimmed.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && process.env[key] === undefined) process.env[key] = value;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

loadEnvFile().then(startServer).catch(error => { console.error('Could not load .env:', error); process.exitCode = 1; });

function startServer() {
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = process.env.TODO_FILE || path.join(__dirname, 'todos.json');
const HISTORY_FILE = `${DATA_FILE}.history.json`;
const PUBLIC_DIR = path.join(__dirname, 'public');
let writeQueue = Promise.resolve();

async function writeTodos(todos) {
  await fs.writeFile(DATA_FILE, `${JSON.stringify(todos, null, 2)}\n`, { mode: 0o600 });
}
async function readHistory() {
  try { const history = JSON.parse(await fs.readFile(HISTORY_FILE, 'utf8')); return { undo: Array.isArray(history.undo) ? history.undo : [], redo: Array.isArray(history.redo) ? history.redo : [] }; }
  catch (error) { if (error.code === 'ENOENT') return { undo: [], redo: [] }; throw error; }
}
async function recordChange(before, after) {
  const history = await readHistory();
  history.undo.push({ id: (after || before).id, before, after });
  history.redo = [];
  await fs.writeFile(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`, { mode: 0o600 });
}

async function readTodos() {
  try {
    const data = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
    return Array.isArray(data) ? data.filter(t => t && typeof t.id === 'string' && typeof t.text === 'string').map((todo, index) => {
      // Older files may not have a creation timestamp; preserve their file order as a fallback.
      if (typeof todo.createdAt !== 'string') todo.createdAt = new Date(Date.now() - index).toISOString();
      return todo;
    }) : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function bodyJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 16_384) throw new Error('Request too large');
  }
  return JSON.parse(raw || '{}');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/api/todos' && req.method === 'GET') return send(res, 200, await readTodos());
    if (url.pathname === '/api/todos' && req.method === 'POST') {
      const { text } = await bodyJson(req);
      if (typeof text !== 'string' || !text.trim()) return send(res, 400, { error: 'Todo text is required.' });
      if (text.trim().length > 500) return send(res, 400, { error: 'Todo must be 500 characters or fewer.' });
      const todos = await readTodos();
      const todo = { id: require('node:crypto').randomUUID(), text: text.trim(), done: false, createdAt: new Date().toISOString() };
      todos.unshift(todo);
      writeQueue = writeQueue.then(async () => { await writeTodos(todos); await recordChange(null, todo); });
      await writeQueue;
      return send(res, 201, todo);
    }
    const match = url.pathname.match(/^\/api\/todos\/([\w-]+)$/);
    if (match && req.method === 'PATCH') {
      const updates = await bodyJson(req);
      if (updates.done !== undefined && typeof updates.done !== 'boolean') return send(res, 400, { error: 'Done must be true or false.' });
      if (updates.text !== undefined && (typeof updates.text !== 'string' || !updates.text.trim() || updates.text.trim().length > 500)) return send(res, 400, { error: 'Todo text must be 1 to 500 characters.' });
      if (updates.done === undefined && updates.text === undefined) return send(res, 400, { error: 'No todo changes provided.' });
      const todos = await readTodos();
      const todo = todos.find(item => item.id === match[1]);
      if (!todo) return send(res, 404, { error: 'Todo not found.' });
      const before = { ...todo };
      if (updates.done !== undefined) todo.done = updates.done;
      if (updates.text !== undefined) todo.text = updates.text.trim();
      if (JSON.stringify(before) === JSON.stringify(todo)) return send(res, 200, todo);
      writeQueue = writeQueue.then(async () => { await writeTodos(todos); await recordChange(before, todo); });
      await writeQueue;
      return send(res, 200, todo);
    }
    if (match && req.method === 'DELETE') {
      const todos = await readTodos();
      const deleted = todos.find(item => item.id === match[1]);
      const remaining = todos.filter(item => item.id !== match[1]);
      if (remaining.length === todos.length) return send(res, 404, { error: 'Todo not found.' });
      writeQueue = writeQueue.then(async () => { await writeTodos(remaining); await recordChange(deleted, null); });
      await writeQueue;
      return send(res, 200, deleted);
    }
    if (url.pathname === '/api/todos/restore' && req.method === 'POST') {
      const todo = await bodyJson(req);
      if (!todo || typeof todo.id !== 'string' || typeof todo.text !== 'string' || typeof todo.done !== 'boolean' || typeof todo.createdAt !== 'string' || todo.text.trim().length < 1 || todo.text.length > 500) return send(res, 400, { error: 'Invalid todo.' });
      const todos = await readTodos();
      if (todos.some(item => item.id === todo.id)) return send(res, 409, { error: 'Todo already exists.' });
      todos.push({ id: todo.id, text: todo.text, done: todo.done, createdAt: todo.createdAt });
      writeQueue = writeQueue.then(async () => { await writeTodos(todos); await recordChange(null, todo); });
      await writeQueue;
      return send(res, 201, todo);
    }
    if (url.pathname === '/api/history' && req.method === 'GET') {
      const history = await readHistory();
      return send(res, 200, { canUndo: history.undo.length > 0, canRedo: history.redo.length > 0 });
    }
    if ((url.pathname === '/api/history/undo' || url.pathname === '/api/history/redo') && req.method === 'POST') {
      const history = await readHistory();
      const undoing = url.pathname.endsWith('/undo');
      const source = undoing ? history.undo : history.redo;
      const target = undoing ? history.redo : history.undo;
      const action = source.pop();
      if (!action) return send(res, 409, { error: undoing ? 'Nothing to undo.' : 'Nothing to redo.' });
      const todos = await readTodos();
      const index = todos.findIndex(todo => todo.id === action.id);
      const nextState = undoing ? action.before : action.after;
      if (nextState === null) { if (index >= 0) todos.splice(index, 1); }
      else if (index >= 0) todos[index] = nextState;
      else todos.push(nextState);
      target.push(action);
      writeQueue = writeQueue.then(async () => { await writeTodos(todos); await fs.writeFile(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`, { mode: 0o600 }); });
      await writeQueue;
      return send(res, 200, { ok: true, canUndo: history.undo.length > 0, canRedo: history.redo.length > 0 });
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return send(res, 200, await fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && ['/manifest.webmanifest', '/service-worker.js', '/favicon.png', '/icon-192.png', '/icon-512.png'].includes(url.pathname)) {
      const file = path.join(PUBLIC_DIR, url.pathname.slice(1));
      const type = url.pathname.endsWith('.webmanifest') ? 'application/manifest+json; charset=utf-8' : url.pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'image/png';
      return send(res, 200, await fs.readFile(file), type);
    }
    return send(res, 404, { error: 'Not found.' });
  } catch (error) {
    if (error instanceof SyntaxError || error.message === 'Request too large') return send(res, 400, { error: 'Invalid request.' });
    console.error(error);
    return send(res, 500, { error: 'Something went wrong.' });
  }
});

server.listen(PORT, HOST, () => console.log(`Simple Todo listening on http://${HOST}:${PORT}`));
}
