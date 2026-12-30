// Tests for the free member WhatsApp welcome message.
// Run: node tests/free-member-whatsapp.test.mjs   (from apps/server)
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const require = createRequire(import.meta.url);
const ts = require('typescript');

function load(entry, shims = {}) {
  const cache = new Map();
  function evaluate(source, filename) {
    const output = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true}}).outputText;
    const m = {exports: {}};
    const localRequire = (specifier) => {
      if (shims[specifier]) return shims[specifier];
      if (specifier.startsWith('.')) {
        let target = path.resolve(path.dirname(filename), specifier);
        if (fs.existsSync(target + '.ts')) target += '.ts'; else target = path.join(target, 'index.ts');
        if (!cache.has(target)) cache.set(target, evaluate(fs.readFileSync(target, 'utf8'), target));
        return cache.get(target);
      }
      return require(specifier);
    };
    new Function('module', 'exports', 'require', output)(m, m.exports, localRequire);
    return m.exports;
  }
  return evaluate(fs.readFileSync(entry, 'utf8'), path.resolve(entry));
}

// ---------------------------------------------------------------------------
// In-memory fake of the parts of supabase-js the service uses
// ---------------------------------------------------------------------------
function makeFakeDb() {
  const tables = {users: [], whatsapp_message_jobs: []};
  let seq = 0;
  class Q {
    constructor(table) { this.table = table; this.filters = []; this.op = 'select'; this._limit = null; }
    select() { if (this.op === 'select') this.op = 'select'; this.returning = true; return this; }
    update(fields) { this.op = 'update'; this.fields = fields; return this; }
    upsert(row, opts) { this.op = 'upsert'; this.row = row; this.opts = opts; return this; }
    eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
    in(c, vs) { this.filters.push((r) => vs.includes(r[c])); return this; }
    lte(c, v) { this.filters.push((r) => r[c] <= v); return this; }
    lt(c, v) { this.filters.push((r) => r[c] != null && r[c] < v); return this; }
    order(c, o) { this.orderBy = [c, o?.ascending !== false]; return this; }
    limit(n) { this._limit = n; return this; }
    maybeSingle() { this.single = true; return this; }
    run() {
      const rows = tables[this.table];
      if (this.op === 'upsert') {
        const dup = rows.find((r) => r.user_id === this.row.user_id && r.campaign_key === this.row.campaign_key);
        if (!dup) rows.push({id: `job${++seq}`, attempts: 0, ...this.row});
        return {data: null, error: null};
      }
      let hit = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.op === 'update') { hit.forEach((r) => Object.assign(r, this.fields)); }
      if (this.orderBy) { const [c, asc] = this.orderBy; hit = [...hit].sort((a, b) => (a[c] < b[c] ? -1 : 1) * (asc ? 1 : -1)); }
      if (this._limit != null) hit = hit.slice(0, this._limit);
      const data = hit.map((r) => ({...r}));
      return {data: this.single ? (data[0] ?? null) : data, error: null};
    }
    then(res, rej) { try { res(this.run()); } catch (e) { rej(e); } }
  }
  return {tables, client: {from: (t) => new Q(t)}};
}

const sent = [];
let nextResponse = () => ({status: 200, data: {success: 'true', submitted_message_id: 'msg-1'}});
const fakeAxios = {post: async (url, body) => { sent.push({url, body}); const r = nextResponse(); if (r.throw) throw r.throw; return r; }};
const db = makeFakeDb();

const root = fileURLToPath(new URL('../src/', import.meta.url));
const svc = load(root + 'services/free-member-whatsapp.service.ts', {
  axios: fakeAxios,
  '../supabase': {supabase: db.client},
  '../utils/config': {config: {aisensy_endpoint: 'https://backend.aisensy.com/campaign/t1/api/v2'}},
});

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('ok   -', name); } catch (e) { failures++; console.log('FAIL -', name, '\n      ', e.message); }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
await test('normalizes Indian mobile numbers to +91', () => {
  for (const v of ['9876543210', '+91 98765 43210', '919876543210', '09876543210', '+91-98765-43210']) {
    assert.equal(svc.normalizeMobileToE164(v), '+919876543210', v);
  }
});
await test('rejects invalid numbers', () => {
  for (const v of ['', '12345', '5876543210', '+91 5876543210', 'abc', null, undefined, '98765432101234567']) {
    assert.equal(svc.normalizeMobileToE164(v), null, String(v));
  }
});
await test('accepts other countries only with +', () => {
  assert.equal(svc.normalizeMobileToE164('+447911123456'), '+447911123456');
  assert.equal(svc.normalizeMobileToE164('447911123456'), null);
});

const START = new Date('2027-01-01T00:00:00Z');
const freeMember = {id: 'u1', first_name: 'Asha', last_name: 'Rao', phone: '9876543210', role: 'free_subscriber', status: 'active', created_at: '2027-02-01T00:00:00Z'};
await test('eligible new free member', () => {
  const e = svc.checkEligibility(freeMember, START);
  assert.deepEqual(e, {eligible: true, destination: '+919876543210', firstName: 'Asha', fullName: 'Asha Rao'});
});
await test('excludes old accounts, upgraded, inactive, bad number, no start date', () => {
  assert.equal(svc.checkEligibility({...freeMember, created_at: '2026-12-31T23:59:59Z'}, START).reason, 'created_before_start_date');
  assert.equal(svc.checkEligibility({...freeMember, created_at: null}, START).reason, 'created_before_start_date');
  assert.equal(svc.checkEligibility(freeMember, null).reason, 'start_date_not_set');
  assert.match(svc.checkEligibility({...freeMember, role: 'core_subscriber'}, START).reason, /^not_free_member/);
  assert.match(svc.checkEligibility({...freeMember, status: 'agreement_signed'}, START).reason, /^not_active/);
  assert.equal(svc.checkEligibility({...freeMember, phone: '123'}, START).reason, 'invalid_mobile_number');
  assert.equal(svc.checkEligibility(null, START).reason, 'member_not_found');
});
await test('start date: plain date is read as IST midnight', () => {
  process.env.FREE_MEMBER_WHATSAPP_START_DATE = '2027-01-05';
  assert.equal(svc.getStartDate().toISOString(), '2027-01-04T18:30:00.000Z');
  process.env.FREE_MEMBER_WHATSAPP_START_DATE = 'not a date';
  assert.equal(svc.getStartDate(), null);
  delete process.env.FREE_MEMBER_WHATSAPP_START_DATE;
});
await test('payload matches the AiSensy campaign exactly', () => {
  assert.deepEqual(svc.buildAiSensyPayload('KEY', {destination: '+919876543210', firstName: 'Asha', fullName: 'Asha Rao'}), {
    apiKey: 'KEY', campaignName: 'Free Member Registration Support', destination: '+919876543210', userName: 'Asha Rao',
    templateParams: ['Asha'], source: 'Bastion Research Website', tags: ['Bastion Free Members'],
  });
});
await test('classifies responses', () => {
  assert.equal(svc.classifySendResult({status: 200, data: {success: 'true', submitted_message_id: 'x'}}).kind, 'submitted');
  assert.equal(svc.classifySendResult({status: 200, data: {success: 'true', submitted_message_id: 'x'}}).messageId, 'x');
  assert.equal(svc.classifySendResult({status: 200, data: {success: 'false', message: 'opted out'}}).kind, 'failed');
  assert.equal(svc.classifySendResult({status: 400, data: {message: 'invalid number'}}).kind, 'failed');
  assert.equal(svc.classifySendResult({status: 429}).kind, 'retry');
  assert.equal(svc.classifySendResult({status: 503}).kind, 'retry');
  assert.equal(svc.classifySendResult({errorCode: 'ENOTFOUND', errorMessage: 'dns'}).kind, 'retry');
  assert.equal(svc.classifySendResult({errorCode: 'ECONNABORTED', errorMessage: 'timeout of 15000ms exceeded'}).kind, 'needs_review');
});
await test('retry backoff 1, 5, 15, 60 minutes then stop', () => {
  const t0 = new Date('2026-01-01T00:00:00Z');
  const mins = [1, 2, 3, 4].map((a) => (svc.nextRetryAt(a, t0) - t0) / 60000);
  assert.deepEqual(mins, [1, 5, 15, 60]);
  assert.equal(svc.nextRetryAt(5, t0), null);
});

// ---------------------------------------------------------------------------
// End-to-end with fake DB and fake AiSensy
// ---------------------------------------------------------------------------
process.env.AISENSY_API_KEY = 'test-key';
process.env.FREE_MEMBER_WHATSAPP_DELAY_MINUTES = '0';

const past = () => new Date(Date.now() - 1000).toISOString();
const addUser = (u) => db.tables.users.push(u);
const job = (uid) => db.tables.whatsapp_message_jobs.find((j) => j.user_id === uid);

await test('nothing is queued while the switch is off', async () => {
  delete process.env.FREE_MEMBER_WHATSAPP_ENABLED;
  await svc.queueFreeMemberWhatsapp('off1', '9876543210');
  assert.equal(job('off1'), undefined);
});

process.env.FREE_MEMBER_WHATSAPP_ENABLED = 'true';

await test('nothing is queued without a start date', async () => {
  await svc.queueFreeMemberWhatsapp('nostart', '9876543299');
  assert.equal(job('nostart'), undefined);
});
process.env.FREE_MEMBER_WHATSAPP_START_DATE = '2027-01-01T00:00:00Z';

await test('test mode queues only designated numbers', async () => {
  process.env.FREE_MEMBER_WHATSAPP_TEST_NUMBERS = '+91 90000 00001';
  await svc.queueFreeMemberWhatsapp('t-other', '9876500000');
  await svc.queueFreeMemberWhatsapp('t-mine', '9000000001');
  assert.equal(job('t-other'), undefined);
  assert.ok(job('t-mine'));
  delete process.env.FREE_MEMBER_WHATSAPP_TEST_NUMBERS;
});

await test('sends once, records message ID, duplicates do nothing', async () => {
  addUser({...freeMember, id: 'a'});
  await svc.queueFreeMemberWhatsapp('a', '9876543210');
  await svc.queueFreeMemberWhatsapp('a', '9876543210'); // duplicate registration
  assert.equal(db.tables.whatsapp_message_jobs.filter((j) => j.user_id === 'a').length, 1);
  job('a').next_attempt_at = past(); job('a').scheduled_at = past();
  sent.length = 0;
  await svc.processDueFreeMemberWhatsappJobs();
  await svc.processDueFreeMemberWhatsappJobs(); // second run must not resend
  const mine = sent.filter((s) => s.body.destination === '+919876543210');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].body.campaignName, 'Free Member Registration Support');
  assert.deepEqual(mine[0].body.tags, ['Bastion Free Members']);
  assert.equal(job('a').status, 'submitted');
  assert.equal(job('a').aisensy_message_id, 'msg-1');
});

await test('member upgraded before send time is skipped', async () => {
  addUser({...freeMember, id: 'b', phone: '9876543211', role: 'core_subscriber'});
  await svc.queueFreeMemberWhatsapp('b', '9876543211');
  job('b').next_attempt_at = past(); job('b').scheduled_at = past();
  sent.length = 0;
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(sent.length, 0);
  assert.equal(job('b').status, 'skipped');
  assert.match(job('b').skip_reason, /not_free_member/);
});

await test('account created before the start date is skipped (old member logging in)', async () => {
  addUser({...freeMember, id: 'c', phone: '9876543212', created_at: '2026-11-01T00:00:00Z'});
  await svc.queueFreeMemberWhatsapp('c', '9876543212');
  job('c').next_attempt_at = past(); job('c').scheduled_at = past();
  sent.length = 0;
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(sent.length, 0);
  assert.equal(job('c').skip_reason, 'created_before_start_date');
});

await test('AiSensy 503 is retried later, then sent', async () => {
  addUser({...freeMember, id: 'd', phone: '9876543213'});
  await svc.queueFreeMemberWhatsapp('d', '9876543213');
  job('d').next_attempt_at = past(); job('d').scheduled_at = past();
  nextResponse = () => ({status: 503, data: {message: 'busy'}});
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(job('d').status, 'retry');
  assert.equal(job('d').attempts, 1);
  nextResponse = () => ({status: 200, data: {success: 'true', submitted_message_id: 'msg-2'}});
  job('d').next_attempt_at = past();
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(job('d').status, 'submitted');
  assert.equal(job('d').aisensy_message_id, 'msg-2');
});

await test('timeout is not resent automatically', async () => {
  addUser({...freeMember, id: 'e', phone: '9876543214'});
  await svc.queueFreeMemberWhatsapp('e', '9876543214');
  job('e').next_attempt_at = past(); job('e').scheduled_at = past();
  nextResponse = () => ({throw: Object.assign(new Error('timeout of 15000ms exceeded'), {code: 'ECONNABORTED'})});
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(job('e').status, 'needs_review');
  sent.length = 0;
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(sent.length, 0);
});

await test('invalid number / opted out is not retried', async () => {
  addUser({...freeMember, id: 'f', phone: '9876543215'});
  await svc.queueFreeMemberWhatsapp('f', '9876543215');
  job('f').next_attempt_at = past(); job('f').scheduled_at = past();
  nextResponse = () => ({status: 400, data: {message: 'User has opted out'}});
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(job('f').status, 'failed');
});

await test('message queued more than a day ago is skipped as too late', async () => {
  addUser({...freeMember, id: 'g', phone: '9876543216'});
  await svc.queueFreeMemberWhatsapp('g', '9876543216');
  job('g').next_attempt_at = past(); job('g').scheduled_at = new Date(Date.now() - 25 * 3600e3).toISOString();
  sent.length = 0;
  await svc.processDueFreeMemberWhatsappJobs();
  assert.equal(sent.length, 0);
  assert.equal(job('g').skip_reason, 'too_late');
});

if (failures) { console.log(`\n${failures} test(s) failed`); process.exit(1); }
console.log('\nall free-member-whatsapp tests passed');
