// 测试专用：本地 Supabase 兼容运行时（Auth + PostgREST 子集）→ 真实 Postgres 引擎（PGlite）
// 仅用于 scripts/handoff 的本地端到端测试，不部署、不进入生产。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../supabase/migrations');
// 表白名单由实际迁移后的数据库结构决定（见 startLocalSupabase 中的 ALLOWED_TABLES 填充）
const ALLOWED_TABLES = new Set();
const IDENT = /^[a-z_][a-z0-9_]*$/;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, obj, headers) {
  const body = obj === undefined ? '' : (typeof obj === 'string' ? obj : JSON.stringify(obj));
  res.writeHead(status, Object.assign({ 'content-type': 'application/json; charset=utf-8' }, headers || {}));
  res.end(body);
}

export async function startLocalSupabase(port) {
  const db = new PGlite();
  await db.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;');
  await db.exec(`
    create schema if not exists alpha_radar;
    create table if not exists alpha_radar.snapshot_runs (
      id bigserial primary key, target_id text, url text, kind text, status text, http int, changed boolean,
      changed_counts jsonb, detail jsonb, created_at timestamptz default now()
    );
    grant usage on schema alpha_radar to service_role;
    grant all on all tables in schema alpha_radar to service_role;
    grant usage, select on all sequences in schema alpha_radar to service_role;
  `);
  // 按文件名顺序执行全部迁移（项目交接室 + AI 协作办公室 + 以后新增的）
  const migrationFiles = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of migrationFiles) await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
  const tblRes = await db.query("select table_name from information_schema.tables where table_schema in ('public','alpha_radar')");
  tblRes.rows.forEach((r) => ALLOWED_TABLES.add(r.table_name));

  const users = new Map(); // id -> user
  const byEmail = new Map();
  const tokens = new Map(); // access token -> user id
  const refreshTokens = new Map();
  const mails = [];

  function userOut(u) {
    const o = Object.assign({}, u);
    delete o.password;
    return o;
  }
  function issueSession(u) {
    const at = 'at_' + crypto.randomBytes(18).toString('hex');
    const rt = 'rt_' + crypto.randomBytes(18).toString('hex');
    tokens.set(at, u.id);
    refreshTokens.set(rt, u.id);
    return { access_token: at, refresh_token: rt, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: userOut(u) };
  }
  function createUser(email, password, confirm, metadata) {
    email = String(email || '').trim().toLowerCase();
    if (!email || !password) return { error: 'missing' };
    if (byEmail.has(email)) return { error: 'exists' };
    const now = new Date().toISOString();
    const u = {
      id: crypto.randomUUID(), email, password: String(password),
      email_confirmed_at: confirm ? now : null, created_at: now,
      user_metadata: metadata && typeof metadata === 'object' ? JSON.parse(JSON.stringify(metadata)) : {},
      banned_until: null,
    };
    users.set(u.id, u); byEmail.set(email, u.id);
    return { user: u };
  }

  // 测试辅助方法（进程内直接调用）
  const helpers = {
    db,
    mails,
    createConfirmedUser(email, password, projects) {
      const r = createUser(email, password, true, { actnow_projects: projects || [], actnow_projects_updated_at: Date.now() });
      if (r.error) throw new Error('createConfirmedUser: ' + r.error);
      return r.user;
    },
    setProjects(userId, projects) {
      const u = users.get(userId);
      u.user_metadata = Object.assign({}, u.user_metadata, { actnow_projects: projects, actnow_projects_updated_at: Date.now() });
      return u;
    },
    signIn(email, password) {
      const u = users.get(byEmail.get(String(email || '').toLowerCase()));
      if (!u || u.password !== password) return null;
      if (!u.email_confirmed_at) return { needVerification: true };
      return issueSession(u);
    },
    setTokenFor(userId) {
      const u = users.get(userId);
      return issueSession(u).access_token;
    },
    confirmEmail(email) {
      const u = users.get(byEmail.get(String(email || '').toLowerCase()));
      if (u && !u.email_confirmed_at) u.email_confirmed_at = new Date().toISOString();
      return u || null;
    },
    getUserByEmail(email) {
      const u = users.get(byEmail.get(String(email || '').toLowerCase()));
      return u ? JSON.parse(JSON.stringify(u)) : null;
    },
    query(sql, params) { return db.query(sql, params || []); },
    dbClose() { return db.close(); },
  };

  // JSONB columns cache
  const jsonbCols = new Set();
  const colsRes = await db.query("select table_name, column_name from information_schema.columns where table_schema in ('public','alpha_radar') and data_type = 'jsonb'");
  colsRes.rows.forEach((r) => jsonbCols.add(r.table_name + '.' + r.column_name));

  function schemaOf(req, url) {
    let schema = req.headers['content-profile'] || req.headers['accept-profile'] || 'public';
    schema = (Array.isArray(schema) ? schema[0] : String(schema)).split(',')[0].trim();
    if (!IDENT.test(schema)) throw new Error('bad schema');
    return schema;
  }

  function parseFilters(searchParams, values) {
    const clauses = [];
    for (const [key, raw] of searchParams.entries()) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(key)) continue;
      if (!IDENT.test(key)) throw new Error('bad filter column');
      const m = /^([a-z]+)\.(.*)$/s.exec(raw);
      if (!m) throw new Error('bad filter ' + key);
      const op = m[1]; const val = m[2];
      const col = '"' + key + '"';
      if (op === 'eq') { values.push(val); clauses.push(col + ' = $' + values.length); }
      else if (op === 'neq') { values.push(val); clauses.push(col + ' <> $' + values.length); }
      else if (op === 'gt') { values.push(val); clauses.push(col + ' > $' + values.length); }
      else if (op === 'gte') { values.push(val); clauses.push(col + ' >= $' + values.length); }
      else if (op === 'lt') { values.push(val); clauses.push(col + ' < $' + values.length); }
      else if (op === 'lte') { values.push(val); clauses.push(col + ' <= $' + values.length); }
      else if (op === 'is' && val === 'null') { clauses.push(col + ' IS NULL'); }
      else if (op === 'not' && /^is\.null$/.test(val)) { clauses.push(col + ' IS NOT NULL'); }
      else if (op === 'in') {
        const inner = val.replace(/^\(/, '').replace(/\)$/, '');
        const items = inner.length ? inner.split(',').map((s) => s.replace(/^"|"$/g, '')) : [];
        if (!items.length) { clauses.push('FALSE'); continue; }
        const ph = items.map((it) => { values.push(it); return '$' + values.length; });
        clauses.push(col + ' IN (' + ph.join(', ') + ')');
      } else throw new Error('unsupported operator ' + op);
    }
    return clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  }

  async function handleRest(req, res, url) {
    const schema = schemaOf(req, url);
    const table = url.pathname.replace(/^\/rest\/v1\//, '').split('/')[0];
    if (!ALLOWED_TABLES.has(table)) return send(res, 404, { message: 'unknown table ' + table });
    const tableRef = '"' + schema + '"."' + table + '"';
    const method = req.method;
    const prefer = String(req.headers.prefer || '');
    try {
      if (method === 'GET') {
        const values = [];
        const where = parseFilters(url.searchParams, values);
        let sql = 'select * from ' + tableRef + where;
        const order = url.searchParams.get('order');
        if (order) {
          const parts = order.split(',').map((s) => {
            const [c, d] = s.trim().split('.');
            if (!IDENT.test(c)) throw new Error('bad order');
            return '"' + c + '" ' + (String(d || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC');
          });
          sql += ' ORDER BY ' + parts.join(', ');
        }
        const limit = parseInt(url.searchParams.get('limit') || '', 10);
        if (isFinite(limit) && limit >= 0) sql += ' LIMIT ' + limit;
        const offset = parseInt(url.searchParams.get('offset') || '', 10);
        if (isFinite(offset) && offset > 0) sql += ' OFFSET ' + offset;
        const r = await db.query(sql, values);
        return send(res, 200, r.rows);
      }
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : undefined;
      if (method === 'POST') {
        const rows = Array.isArray(body) ? body : [body || {}];
        const out = [];
        for (const row of rows) {
          const keys = Object.keys(row).filter((k) => IDENT.test(k));
          let sql;
          if (!keys.length) sql = 'insert into ' + tableRef + ' default values returning *';
          else {
            const cols = keys.map((k) => '"' + k + '"');
            const vals = keys.map((k, i) => '$' + (i + 1) + (jsonbCols.has(table + '.' + k) ? '::jsonb' : ''));
            sql = 'insert into ' + tableRef + ' (' + cols.join(', ') + ') values (' + vals.join(', ') + ') returning *';
          }
          const r = await db.query(sql, keys.map((k) => {
            const v = row[k];
            if (jsonbCols.has(table + '.' + k) && v !== null && typeof v === 'object') return JSON.stringify(v);
            return v === undefined ? null : v;
          }));
          out.push(...r.rows);
        }
        if (prefer.includes('return=representation')) return send(res, 201, out);
        return send(res, 201, undefined);
      }
      if (method === 'PATCH') {
        const values = [];
        const where = parseFilters(url.searchParams, values);
        if (!where) return send(res, 400, { message: 'refusing unfiltered update' });
        const keys = Object.keys(body || {}).filter((k) => IDENT.test(k));
        if (!keys.length) return send(res, 400, { message: 'empty patch' });
        // filter params were pushed first; append patch values after
        const patchVals = [];
        const setClauses = keys.map((k) => {
          patchVals.push(body[k]);
          const ph = '$' + (values.length + patchVals.length);
          return '"' + k + '" = ' + ph + (jsonbCols.has(table + '.' + k) ? '::jsonb' : '');
        });
        const allVals = values.concat(patchVals.map((v, i) => (jsonbCols.has(table + '.' + keys[i]) && v !== null && typeof v === 'object') ? JSON.stringify(v) : v));
        const sql = 'update ' + tableRef + ' set ' + setClauses.join(', ') + where + ' returning *';
        const r = await db.query(sql, allVals);
        if (prefer.includes('return=representation')) return send(res, 200, r.rows);
        return send(res, 204, undefined);
      }
      if (method === 'DELETE') {
        const values = [];
        const where = parseFilters(url.searchParams, values);
        if (!where) return send(res, 400, { message: 'refusing unfiltered delete' });
        const r = await db.query('delete from ' + tableRef + where + ' returning *', values);
        if (prefer.includes('return=representation')) return send(res, 200, r.rows);
        return send(res, 204, undefined);
      }
      return send(res, 405, { message: 'method' });
    } catch (e) {
      const emsg = String(e && e.message || e);
      const missing = (e && e.code === '42P01') || /does not exist/i.test(emsg);
      return send(res, missing ? 404 : 400, { message: emsg, code: missing ? 'PGRST205' : 'PGRST_EMU' });
    }
  }

  async function handleAuth(req, res, url) {
    const p = url.pathname;
    const raw = req.method === 'GET' ? '' : await readBody(req);
    let body = {};
    if (raw) { try { body = JSON.parse(raw); } catch (e) { return send(res, 400, { msg: 'bad json' }); } }
    if (p === '/auth/v1/admin/users' && req.method === 'GET') return send(res, 200, { users: Array.from(users.values()).map(userOut), aud: 'authenticated' });
    if (p === '/auth/v1/admin/users' && req.method === 'POST') {
      const r = createUser(body.email, body.password, body.email_confirm === true, body.user_metadata);
      if (r.error === 'exists') return send(res, 422, { msg: 'A user with this email address has already been registered', code: 422 });
      if (r.error) return send(res, 400, { msg: 'bad user' });
      return send(res, 200, userOut(r.user));
    }
    const um = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(p);
    if (um) {
      const u = users.get(um[1]);
      if (!u) return send(res, 404, { msg: 'User not found' });
      if (req.method === 'GET') return send(res, 200, userOut(u));
      if (req.method === 'PUT') {
        if (body.password !== undefined) u.password = String(body.password);
        if (body.email_confirm === true && !u.email_confirmed_at) u.email_confirmed_at = new Date().toISOString();
        if (body.user_metadata && typeof body.user_metadata === 'object') u.user_metadata = JSON.parse(JSON.stringify(body.user_metadata));
        if (body.ban_duration !== undefined) u.banned_until = body.ban_duration === 'none' ? null : new Date(Date.now() + 3600 * 1000).toISOString();
        return send(res, 200, userOut(u));
      }
      if (req.method === 'DELETE') { users.delete(u.id); byEmail.delete(u.email); return send(res, 200, {}); }
    }
    if (p === '/auth/v1/token' && req.method === 'POST') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const email = String(body.email || '').trim().toLowerCase();
        const u = users.get(byEmail.get(email));
        if (!u || u.password !== String(body.password || '')) return send(res, 400, { error_code: 'invalid_grant', msg: 'Invalid login credentials' });
        if (!u.email_confirmed_at) return send(res, 400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
        return send(res, 200, issueSession(u));
      }
      if (grant === 'refresh_token') {
        const uid = refreshTokens.get(String(body.refresh_token || ''));
        const u = uid ? users.get(uid) : null;
        if (!u) return send(res, 400, { error_code: 'invalid_grant', msg: 'Invalid Refresh Token' });
        return send(res, 200, issueSession(u));
      }
      return send(res, 400, { msg: 'unsupported grant' });
    }
    if (p === '/auth/v1/user' && req.method === 'GET') {
      const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
      const uid = m ? tokens.get(m[1].trim()) : null;
      const u = uid ? users.get(uid) : null;
      if (!u) return send(res, 401, { msg: 'invalid token' });
      return send(res, 200, userOut(u));
    }
    if (p === '/auth/v1/resend' && req.method === 'POST') {
      mails.push({ type: body.type, email: body.email, at: Date.now() });
      return send(res, 200, { msg: 'ok' });
    }
    return send(res, 404, { msg: 'unknown auth route ' + p });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/rest/v1/')) return await handleRest(req, res, url);
      if (url.pathname.startsWith('/auth/v1/')) return await handleAuth(req, res, url);
      return send(res, 404, { msg: 'not found' });
    } catch (e) {
      return send(res, 500, { message: String(e && e.stack || e) });
    }
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return Object.assign(helpers, {
    url: 'http://127.0.0.1:' + port,
    port,
    users, mails,
    close: async () => { await new Promise((r) => server.close(r)); await helpers.dbClose(); },
  });
}
