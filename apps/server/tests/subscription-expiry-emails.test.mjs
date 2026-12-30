// Tests for the client renewal reminder email and the admin expiry reports.
// Run: node tests/subscription-expiry-emails.test.mjs   (from apps/server)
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
// Fakes
// ---------------------------------------------------------------------------
function makeFakeDb(tables) {
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = 'select'; }
    select() { return this; }
    insert(row) { this.op = 'insert'; this.row = row; return this; }
    update(fields) { this.op = 'update'; this.fields = fields; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(c, v) { this.f.push((r) => r[c] === v); return this; }
    gte(c, v) { this.f.push((r) => r[c] >= v); return this; }
    lte(c, v) { this.f.push((r) => r[c] <= v); return this; }
    order() { return this; }
    maybeSingle() { this.single = true; return this; }
    run() {
      const rows = tables[this.t] ||= [];
      if (this.op === 'insert') {
        if (this.t === 'subscription_report_logs' && rows.some((r) => r.report_type === this.row.report_type && r.period_key === this.row.period_key))
          return {data: null, error: {code: '23505', message: 'duplicate'}};
        rows.push({...this.row}); return {data: null, error: null};
      }
      const hit = rows.filter((r) => this.f.every((fn) => fn(r)));
      if (this.op === 'update') hit.forEach((r) => Object.assign(r, this.fields));
      if (this.op === 'delete') tables[this.t] = rows.filter((r) => !hit.includes(r));
      return {data: this.single ? (hit[0] ?? null) : hit.map((r) => ({...r})), error: null};
    }
    then(res, rej) { try { res(this.run()); } catch (e) { rej(e); } }
  }
  return {from: (t) => new Q(t)};
}

const sentMail = [];
let mailFails = false;
let smtpSender = 'no-reply@bastionresearch.in';
const emailShim = {
  __esModule: true,
  default: async (opts) => { if (mailFails) throw new Error('SMTP down'); sentMail.push(opts); },
  getResolvedSmtpFromAddress: () => smtpSender,
};
const configShim = {config: {app_url: 'https://bastionresearch.in', roles: {core_subscriber: 'core_subscriber'}}};
const tables = {users: [], subscription_report_logs: [], membership_plans: [
  {plan_id: 2, plan_code: 'core_intro', plan_name: 'CORE 3 Months', price_amount: 6000},
  {plan_id: 3, plan_code: 'core_annual', plan_name: 'CORE Annual', price_amount: 18750},
]};
const db = makeFakeDb(tables);
const supabaseShim = {supabase: db};

const root = fileURLToPath(new URL('../src/', import.meta.url));
// Renewal quote with the real pricing rule (core-checkout.checkoutAmount) but no Cashfree.
const premiumShim = {CORE_INTRO_PLAN_ID: 2, AccessError: class extends Error {}, assertCorePurchaseAllowed: async () => {},
  calendarDate: (v) => (v ? String(v).slice(0, 10) : null), indiaToday: () => globalThis.__today};
const coreCheckout = load(root + 'services/core-checkout.service.ts', {
  '../supabase': supabaseShim, './cashfree-pg.service': {pgFetchOrder: async () => ({})}, './premium-access.service': premiumShim,
});
const quoteSvc = load(root + 'services/renewal-quote.service.ts', {
  '../supabase': supabaseShim, './core-checkout.service': coreCheckout, './premium-access.service': premiumShim,
});
const emailSvc = load(root + 'services/emailNotification.service.ts', {
  '../utils/email': emailShim, '../utils/config': configShim, '../supabase': supabaseShim,
});
const reports = load(root + 'automations/adminExpiryReports.ts', {
  '../supabase': supabaseShim, '../utils/email': emailShim, '../utils/config': configShim, '../services/renewal-quote.service': quoteSvc,
});

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('ok   -', name); } catch (e) { failures++; console.log('FAIL -', name, '\n      ', e.message); }
}
const ist = (s) => new Date(`${s}+05:30`); // local India time -> Date

// ---------------------------------------------------------------------------
// Renewal amount
// ---------------------------------------------------------------------------
await test('intro CORE plan renews to CORE Annual; others to their own plan', () => {
  assert.equal(quoteSvc.renewalPlanIdFor(2), 3);
  assert.equal(quoteSvc.renewalPlanIdFor(3), 3);
  assert.equal(quoteSvc.renewalPlanIdFor(null), null);
});
await test('CORE Annual member inside the renewal window is quoted ₹15,000', async () => {
  globalThis.__today = '2027-01-10';
  const q = await quoteSvc.getRenewalQuote({id: 'u', plan_id: 3, subscription_end_date: '2027-01-15'});
  assert.equal(q.amount, 15000);
  assert.equal(quoteSvc.formatInr(q.amount), '₹15,000');
});
await test('CORE Annual member outside the window is quoted the plan price', async () => {
  globalThis.__today = '2027-01-01';
  const q = await quoteSvc.getRenewalQuote({id: 'u', plan_id: 3, subscription_end_date: '2027-01-15'});
  assert.equal(q.amount, 18750);
});
await test('intro member is quoted the CORE Annual price (no renewal discount)', async () => {
  globalThis.__today = '2027-01-10';
  const q = await quoteSvc.getRenewalQuote({id: 'u', plan_id: 2, subscription_end_date: '2027-01-15'});
  assert.deepEqual([q.planId, q.planName, q.amount], [3, 'CORE Annual', 18750]);
});
await test('unknown plan gives no quote instead of a guess', async () => {
  assert.equal(await quoteSvc.getRenewalQuote({id: 'u', plan_id: 99, subscription_end_date: '2027-01-15'}), null);
});

// ---------------------------------------------------------------------------
// Client renewal email
// ---------------------------------------------------------------------------
await test('client email has the renewal link and amount', () => {
  const e = emailSvc.buildSubscriptionRenewalReminderEmail({to: 'a@b.c', firstName: 'Asha', planName: 'CORE 3 Months',
    subscriptionEndDate: '2027-01-15', reminderType: 'one_week_before', renewalPlanName: 'CORE Annual', renewalAmountLabel: '₹18,750'}, 'https://bastionresearch.in');
  assert.match(e.html, /href="https:\/\/bastionresearch\.in\/user\/app\/account\/subscription"/);
  assert.match(e.html, /Renew now/);
  assert.match(e.html, /₹18,750/);
  assert.match(e.html, /Plan on renewal: CORE Annual/);
  assert.match(e.text, /Renew here: https:\/\/bastionresearch\.in\/user\/app\/account\/subscription/);
  assert.equal(e.subject, 'Your Bastion Research membership expires in 7 days');
});
await test('client email without an amount leaves the amount line out', () => {
  const e = emailSvc.buildSubscriptionRenewalReminderEmail({to: 'a@b.c', reminderType: 'expiry_day'}, 'https://x.in');
  assert.doesNotMatch(e.html, /Renewal amount/);
  assert.match(e.html, /x\.in\/user\/app\/account\/subscription/);
});
await test('a failed client email throws, so it is recorded as failed', async () => {
  mailFails = true;
  await assert.rejects(emailSvc.sendSubscriptionRenewalReminderEmail({to: 'a@b.c', reminderType: 'expiry_day'}), /SMTP down/);
  mailFails = false;
  smtpSender = null;
  await assert.rejects(emailSvc.sendSubscriptionRenewalReminderEmail({to: 'a@b.c', reminderType: 'expiry_day'}), /not configured/);
  smtpSender = 'no-reply@bastionresearch.in';
});

// ---------------------------------------------------------------------------
// Admin report periods (India time)
// ---------------------------------------------------------------------------
await test('nothing before 9 AM India time', () => {
  assert.deepEqual(reports.dueAdminReportPeriods(ist('2027-02-01T08:59:00')), []);
});
await test('1st of the month that is a Monday: monthly, weekly and daily', () => {
  const p = reports.dueAdminReportPeriods(ist('2027-02-01T09:00:00')); // 1 Feb 2027 is a Monday
  assert.deepEqual(p.map((x) => [x.type, x.startDate, x.endDate]), [
    ['monthly', '2027-02-01', '2027-02-28'], ['weekly', '2027-02-01', '2027-02-07'], ['daily', '2027-02-01', '2027-02-01']]);
});
await test('ordinary Wednesday: daily only', () => {
  assert.deepEqual(reports.dueAdminReportPeriods(ist('2027-02-03T15:00:00')).map((x) => x.type), ['daily']);
});
await test('just after midnight India time uses the India date, not UTC', () => {
  // 1 Mar 2027 09:30 IST; check also 00:10 IST is before 9 AM so nothing yet
  assert.deepEqual(reports.dueAdminReportPeriods(ist('2027-03-01T00:10:00')), []);
  assert.equal(reports.dueAdminReportPeriods(ist('2027-03-01T09:30:00'))[0].periodKey, '2027-03');
});
await test('leap-year February ends on the 29th', () => {
  assert.equal(reports.dueAdminReportPeriods(ist('2028-02-01T10:00:00'))[0].endDate, '2028-02-29');
});
await test('default recipient is subscription@bastionresearch.in', () => {
  delete process.env.SUBSCRIPTION_EXPIRY_REPORT_EMAIL; delete process.env.MONTHLY_SUBSCRIPTION_EXPIRY_REPORT_EMAIL;
  assert.equal(reports.getAdminReportRecipient(), 'subscription@bastionresearch.in');
});

// ---------------------------------------------------------------------------
// Admin report sending
// ---------------------------------------------------------------------------
const core = (id, end, extra = {}) => ({id, first_name: 'M' + id, last_name: 'X', email: `${id}@x.in`, phone: '+9198765' + id.padStart(5, '0'),
  plan_id: 3, subscription_end_date: end, status: 'active', role: 'core_subscriber', membership_plans: {plan_name: 'CORE Annual'}, ...extra});
tables.users.push(
  core('1', '2027-02-01'), core('2', '2027-02-05'), core('3', '2027-02-20'),
  core('4', '2027-02-01', {role: 'research_ally_subscriber'}), // not CORE: excluded
  core('5', '2027-02-01', {role: 'free_subscriber'}),
  core('6', '2027-03-02'), // other month
);

await test('Monday 1st: three reports with the right members, CORE only', async () => {
  globalThis.__today = '2027-02-01';
  sentMail.length = 0;
  await reports.runAdminExpiryReports(ist('2027-02-01T09:05:00'));
  assert.equal(sentMail.length, 3);
  assert.ok(sentMail.every((m) => m.to === 'subscription@bastionresearch.in'));
  const [monthly, weekly, daily] = sentMail;
  assert.match(monthly.subject, /February 2027: 3$/);
  assert.match(weekly.subject, /this week .*: 2$/);
  assert.match(daily.subject, /today .*: 1$/);
  assert.doesNotMatch(monthly.html, /M4 |M5 |M6 /);
  assert.match(daily.html, /₹15,000/);
});
await test('running again (e.g. after a restart) sends nothing new', async () => {
  sentMail.length = 0;
  await reports.runAdminExpiryReports(ist('2027-02-01T09:20:00'));
  assert.equal(sentMail.length, 0);
  assert.deepEqual(tables.subscription_report_logs.map((r) => r.status), ['sent', 'sent', 'sent']);
});
await test('empty day: no daily email, recorded as skipped', async () => {
  sentMail.length = 0;
  await reports.runAdminExpiryReports(ist('2027-02-03T09:00:00'));
  assert.equal(sentMail.length, 0);
  assert.equal(tables.subscription_report_logs.find((r) => r.period_key === '2027-02-03').status, 'skipped_empty');
});
await test('failed send is retried on the next run', async () => {
  mailFails = true;
  await reports.runAdminExpiryReports(ist('2027-02-05T09:00:00'));
  assert.equal(tables.subscription_report_logs.find((r) => r.period_key === '2027-02-05'), undefined);
  mailFails = false; sentMail.length = 0;
  await reports.runAdminExpiryReports(ist('2027-02-05T09:15:00'));
  assert.equal(sentMail.length, 1);
  assert.equal(tables.subscription_report_logs.find((r) => r.period_key === '2027-02-05').status, 'sent');
});
await test('empty week still sends the weekly email saying none', async () => {
  sentMail.length = 0;
  await reports.runAdminExpiryReports(ist('2027-02-08T09:00:00')); // Monday, nothing that week
  assert.equal(sentMail.length, 1);
  assert.match(sentMail[0].html, /No CORE subscriptions expire this week/);
});

if (failures) { console.log(`\n${failures} test(s) failed`); process.exit(1); }
console.log('\nall subscription-expiry-emails tests passed');
