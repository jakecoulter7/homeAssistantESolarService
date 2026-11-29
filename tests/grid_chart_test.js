const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'esolarservice', 'WebPages.h'), 'utf8');
const scripts = [...source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
assert.ok(scripts.length > 0);
scripts.forEach((script) => new vm.Script(script[1]));

const context = vm.createContext({
  chHead2: () => '', chHead: () => '', chMsg: () => '', ovSeg: () => '',
  chWidth: () => 600, dayName: () => '', chHours: () => {},
  f: (value, decimals) => value.toFixed(decimals),
  ovPeriod: 'd', curW: null, curD: null, calendarWindow: null,
});
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
vm.runInContext(section('function overviewBars(', 'function weekChart('), context);
vm.runInContext(section('var tariffDays=', 'function wHasBefore('), context);
vm.runInContext(section('var MON=', 'var tariffDays='), context);
vm.runInContext(section('function gridChart(', 'function batChart('), context);
const renderOverview = context.overviewBars;

function bars(html) {
  return [...html.matchAll(/<rect class="wb (ci|ce)(?: (cid|cin))?" x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/g)]
    .map((match) => ({ kind: match[1], tariff: match[2], x: Number(match[3]), width: Number(match[5]), height: Number(match[6]) }));
}

function checkPair(pair, importGreater) {
  assert.equal(pair.length, 2);
  const [imp, exp] = pair;
  assert.equal(imp.kind, 'ci');
  assert.equal(exp.kind, 'ce');
  assert.ok(imp.x < exp.x);
  assert.ok(Math.abs((imp.x + imp.width - exp.x) / imp.width - 0.5) < 0.01);
  assert.equal(imp.height > exp.height, importGreater);
}

for (const [imp, exp] of [[8, 3], [3, 8]]) {
  const items = Array.from({ length: 7 }, (_, i) => ({ t: i === 0 ? { i: imp, e: exp } : null }));
  checkPair(bars(context.overviewBars(items, '', false, false, '', 'week', '', false, context.PERIOD_SERIES.grid)), imp > exp);
  for (const n of [1, 288]) {
    const data = { s: Array(n).fill(null), i: Array(n).fill(null), e: Array(n).fill(null), step: 5, slot: -1 };
    data.s[0] = 0;
    data.i[0] = imp * 1000;
    data.e[0] = exp * 1000;
    context.chDay = () => ({ d: data, day: 0, iv: false, msg: '' });
    checkPair(bars(context.gridChart()), imp > exp);
  }
}

const single = context.overviewBars([{ t: { i: 2, e: null } }], '', false, false, '', 'week', '', false, context.PERIOD_SERIES.grid);
assert.deepEqual(bars(single).map((bar) => bar.kind), ['ci']);

for (const [day, start, end] of [[20261128, 1, 8], [20260701, 2, 9], [20260329, 2, 9], [20261025, 1, 8]]) {
  const win = context.tariffWindow(day);
  assert.equal(win.start, start);
  assert.equal(win.end, end);
}
const readings = Array(24).fill(1000);
const winter = context.tariffSplit(20261128, readings, 60);
const summer = context.tariffSplit(20260701, readings, 60);
assert.equal(winter.day, 17);
assert.equal(winter.night, 7);
assert.equal(summer.day, 17);
assert.equal(summer.night, 7);
assert.equal(context.tariffSplit(20261025, readings, 60), null);
assert.equal(context.tariffSplit(20261128, Array(24).fill(null), 60), null);
const hourlyEnergy = context.tariffSplit(20261128, Array(24).fill(1), 60, null, true);
assert.equal(hourlyEnergy.day, 17);
assert.equal(hourlyEnergy.night, 7);
assert.equal(context.standingDays(20261122, 20261128, 20261128), 7);
assert.equal(context.standingDays(20261101, 20261130, 20261128), 28);
assert.equal(context.standingDays(20240101, 20241231, 20241231), 366);
assert.equal(context.standingDays(20260328, 20260330, 20261231), 3);
assert.equal(context.standingDays(20261201, 20261231, 20261128), 0);
const cost = context.billingValues({ id: 3, inight: 7 }, 7);
assert.ok(Math.abs(cost.bd + cost.bn + cost.bs - 3.2311) < 1e-9);
assert.equal(context.billingValues({ id: null, inight: 7 }, 1), null);
assert.match(context.billingLegend(context.billingValues({ id: 0, inight: 0 }, 1)), /Estimated cost <b>£0\.13/);
const items = [{ n: 20261128, t: { i: 10, e: 2, id: 3, inight: 7 }, chargeDays: 7 }];
const cleanGrid = context.overviewBars(items, '', false, false, '', 'week', '', false, context.PERIOD_SERIES.grid, 7);
const splitImport = bars(cleanGrid);
assert.deepEqual(splitImport.map((bar) => bar.tariff), ['cid', 'cin', undefined]);
assert.equal(splitImport[0].x, splitImport[1].x);
assert.equal(splitImport[0].width, splitImport[1].width);
assert.ok(Math.abs(splitImport[0].height / splitImport[1].height - 3 / 7) < .01);
checkPair([{ ...splitImport[0], height: splitImport[0].height + splitImport[1].height }, splitImport[2]], true);
assert.doesNotMatch(cleanGrid, /cday|cnight|Estimated cost|rate-breakdown/);
assert.match(cleanGrid, /Daytime import <b>3\.0 kWh \(30%\)/);
assert.match(cleanGrid, /Nighttime import <b>7\.0 kWh \(70%\)/);
const partialGrid = context.overviewBars([
  items[0], { t: null },
], '', false, false, '', 'month', '', true, context.PERIOD_SERIES.grid, 8);
assert.match(partialGrid, /3\.0 kWh \(30%\)/);
assert.match(partialGrid, /7\.0 kWh \(70%\)/);
assert.match(partialGrid, /Available data only/);
const unknownGrid = context.overviewBars([
  items[0], { t: { i: 1, e: 0, id: null, inight: null } },
], '', false, false, '', 'year', '', false, context.PERIOD_SERIES.grid, 8);
assert.match(unknownGrid, /Tariff breakdown unavailable/);
assert.doesNotMatch(unknownGrid, /30%|70%/);
assert.match(context.importLegend(0, 0, 0), /0\.0 kWh \(–\)/);
assert.doesNotMatch(context.importLegend(null, null, null), /NaN|Infinity|0\.0/);
const stacked = context.overviewBars(items, 'Billing', false, false, '', 'week', '', false, context.PERIOD_SERIES.billing, 7);
assert.match(stacked, /class="wb cday"/);
assert.match(stacked, /class="wb cnight"/);
assert.match(stacked, /class="wb cstanding"/);
assert.match(stacked, /Estimated cost <b>£3\.23/);
assert.match(stacked, /data-series="billing"/);
assert.doesNotMatch(stacked, /kWh|2026 rates/);
const partialBill = context.overviewBars([
  items[0], { n: 20261127, t: null, chargeDays: 1 },
], 'Billing', false, false, '', 'week', '', false, context.PERIOD_SERIES.billing, 8);
assert.match(partialBill, /Estimated cost <b>£3\.36/);
assert.match(partialBill, /Available data only/);
assert.equal((partialBill.match(/class="wb cstanding"/g) || []).length, 2);
const missingRates = context.overviewBars([
  items[0], { n: 20261127, t: { i: 1, id: null, inight: null }, chargeDays: 1 },
], 'Billing', false, false, '', 'week', '', false, context.PERIOD_SERIES.billing, 8);
assert.match(missingRates, /Tariff breakdown unavailable/);
assert.doesNotMatch(missingRates, /Estimated cost/);
const daily = { s: Array(24).fill(0), i: Array(24).fill(1000), e: Array(24).fill(0), step: 60, slot: -1 };
context.chDay = () => ({ d: daily, day: 20261128, iv: false, msg: '' });
const graph = context.gridChart();
assert.doesNotMatch(graph, /cday|cnight|Estimated cost/);
assert.equal((graph.match(/class="rate-cut"/g) || []).length, 2);
assert.deepEqual(bars(graph).map((bar) => bar.tariff),
  Array.from({ length: 24 }, (_, hour) => hour >= 1 && hour < 8 ? 'cin' : 'cid'));
assert.match(graph, /01:00/);
assert.match(graph, /08:00/);
assert.match(graph, /Daytime import <b>17\.0 kWh \(71%\)/);
assert.match(graph, /Nighttime import <b>7\.0 kWh \(29%\)/);
context.chDay = () => ({ d: daily, day: 20260701, iv: false, msg: '' });
const summerGrid = context.gridChart();
assert.deepEqual(bars(summerGrid).map((bar) => bar.tariff),
  Array.from({ length: 24 }, (_, hour) => hour >= 2 && hour < 9 ? 'cin' : 'cid'));
assert.match(summerGrid, /02:00/);
assert.match(summerGrid, /09:00/);
context.chDay = () => ({ d: daily, day: 20261025, iv: false, msg: '' });
assert.equal(bars(context.gridChart())[1].tariff, undefined);
context.chDay = () => ({ d: daily, day: 20261128, iv: false, msg: '' });
const bill = context.billingChart();
assert.equal((bill.match(/class="rate-cut"/g) || []).length, 2);
assert.equal((bill.match(/class="wb cnight"/g) || []).length, 7);
assert.equal((bill.match(/class="wb cday"/g) || []).length, 17);
assert.equal((bill.match(/class="wb cstanding"/g) || []).length, 1);
assert.match(bill, /Estimated cost <b>£7\.54/);
assert.match(bill, /01:00/);
assert.match(bill, /08:00/);
assert.doesNotMatch(bill, /2026 rates/);
assert.ok(Math.abs(context.billingSlot(20261128, daily.i, 60, 1, true).bn - .1719) < 1e-9);
assert.ok(Math.abs(context.billingSlot(20261128, daily.i, 60, 8, true).bd - .3649) < 1e-9);
const missingMidnight = context.billingSlot(20261128, [null, 1000], 60, 0, true);
assert.equal(missingMidnight.bd, null);
assert.equal(missingMidnight.bn, null);
assert.equal(missingMidnight.bs, .1333);
context.chDay = () => ({ d: { ...daily, i: Array(24).fill(null) }, day: 20261128, iv: false, msg: '' });
assert.doesNotMatch(context.billingChart(), /Estimated cost/);
context.chDay = () => ({ d: daily, day: 20261025, iv: false, msg: '' });
assert.match(context.billingChart(), /Tariff breakdown unavailable/);
assert.doesNotMatch(context.billingChart(), /Estimated cost/);

vm.runInContext(section('function weekChart(', 'function summaryFor('), context);
vm.runInContext(section('function periodChart(', 'function consChart('), context);
context.hist = { day: 20261128, days: [] };
context.localStorage = { getItem: (key) => key === 'calendarRange' ? '20261101,20261120' : null };
context.calendarStart = 0;
context.calendarEnd = 0;
context.calendarDefaults();
assert.equal(context.calendarStart, 20261101);
assert.equal(context.calendarEnd, 20261120);
context.localStorage = { getItem: (key) => key === 'calendarRange' ? '20260230,20261120' : null };
context.calendarStart = 0;
context.calendarEnd = 0;
context.calendarDefaults();
assert.equal(context.calendarStart, 20261122);
assert.equal(context.calendarEnd, 20261128);
context.wEnd = 0;
context.monthView = 0;
context.yearView = 0;
context.dayTot = () => null;
context.wHasBefore = () => false;
context.summaryFor = () => ({ loading: false, days: {} });
context.overviewBars = (...args) => args[9];
assert.equal(context.weekChart('grid'), 7);
context.ovPeriod = 'm';
assert.equal(context.periodChart('grid'), 28);
context.monthView = 20240201;
assert.equal(context.periodChart('grid'), 29);
context.ovPeriod = 'y';
assert.equal(context.periodChart('grid'), 332);

context.calendarStart = 20261230;
context.calendarEnd = 20270102;
context.hist = { day: 20270102, days: [] };
context.summaryYears = {
  2026: { days: { 20261230: { p: 2, c: 3, i: 4, e: 1, id: 1, inight: 3 } } },
  2027: { days: { 20270101: { p: 5, c: 6, i: 2, e: 0, id: 2, inight: 0 } } },
};
context.dayTot = () => ({ p: 1, c: 2, i: 1, e: 0, id: 0, inight: 1 });
context.overviewBars = (...args) => args;
let calendar = context.calendarChart('grid');
assert.equal(calendar[0].length, 4);
assert.deepEqual(Array.from(calendar[0], (item) => item.n), [20261230, 20261231, 20270101, 20270102]);
assert.equal(calendar[0][0].t.i, 4);
assert.equal(calendar[0][1].t, null);
assert.equal(calendar[0][3].t.inight, 1);
assert.equal(calendar[7], true);
assert.equal(calendar[9], 4);

context.calendarStart = 20261101;
context.calendarEnd = 20270102;
calendar = context.calendarChart('grid');
assert.equal(calendar[0].length, 3);
assert.equal(calendar[0][1].t.i, 4);
assert.equal(calendar[0][2].t.i, 3);
assert.equal(calendar[0][2].chargeDays, 2);
assert.equal(calendar[9], 63);

context.summaryYears[2027].days[20270101].p = null;
calendar = context.calendarChart('p');
assert.equal(calendar[0][2].t.p, 1);
assert.equal(calendar[7], true);
context.dayTot = () => ({ p: null, c: 2, i: 1, e: 0, id: 0, inight: 1 });
calendar = context.calendarChart('p');
assert.equal(calendar[0][2].t.p, null);
context.summaryYears[2027].days[20270101].id = null;
calendar = context.calendarChart('billing');
assert.equal(calendar[0][2].t.id, null);
assert.equal(calendar[0][2].t.inight, null);
context.calendarStart = 20240101;
context.summaryYears[2024] = { loading: true };
calendar = context.calendarChart('grid');
assert.equal(calendar[6], 'Loading…');
assert.ok(calendar[0].every((item) => item.t === null));
context.summaryYears[2024] = { error: true, at: Date.now() };
calendar = context.calendarChart('grid');
assert.equal(calendar[6], 'Unable to load history');
context.summaryYears[2024] = { days: {} };
context.summaryYears[2025] = { days: {} };
calendar = context.calendarChart('grid');
assert.equal(calendar[0].length, 4);
assert.equal(calendar[0][3].t.i, 3);

const storage = new Map();
context.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
context.lastData = null;
context.billingMinute = () => 1320;
context.calendarSet(20261101, 20261103, 0, 0);
const savedCalendar = storage.get('calendarSelection');
for (const [today, start, end] of [
  [20261129, 20261104, 20261204],
  [20261201, 20261104, 20261204],
  [20261204, 20261204, 20270104],
  [20260303, 20260204, 20260304],
  [20240303, 20240204, 20240304],
]) {
  context.hist.day = today;
  context.currentBill();
  assert.equal(context.billingCycle(context.billingConfig, today, 1320).first, start);
  assert.equal(context.billingCycle(context.billingConfig, today, 1320).last, end);
  assert.equal(context.ovPeriod, 'cycle');
  assert.equal(storage.get('calendarSelection'), savedCalendar);
  assert.equal(storage.get('ovMode'), 'cycle');
}
context.calendarStart = 0;
context.calendarEnd = 0;
context.hist.day = 20261129;
context.calendarDefaults();
assert.equal(context.calendarStart, 20261101);
assert.equal(context.calendarEnd, 20261102);
assert.equal(context.calendarWindow.endDay, 20261103);
assert.equal(context.calendarWindow.startTime, 0);
assert.equal(context.calendarWindow.endTime, 0);
assert.equal(context.calendarValid(20261101, 20261101, 0, 0), false);
assert.equal(context.calendarValid(20261101, 20261101, 0, 60), true);
assert.equal(context.calendarValid(20261101, 20261102, 60, 0), true);
context.calendarSet(20261101, 20261103, 600, 900);
assert.equal(context.calendarWindow.last, 20261103);
assert.equal(context.calendarWindow.startTime, 600);
assert.equal(context.calendarWindow.endTime, 900);
context.calendarStart = 0;
context.calendarEnd = 0;
context.calendarDefaults();
assert.equal(context.calendarWindow.startTime, 600);
assert.equal(context.calendarWindow.endTime, 900);
context.calendarSet(20261128, 20261129, 0, 0);
assert.equal(context.calendarEnd, 20261128);
assert.equal(context.calendarWindow.endDay, 20261129);
context.calendarDraftStart = 20240204;
context.calendarDraftEnd = 20240303;
assert.match(context.calendarPanel('start', 20240201, 20240204), /From 29 Feb 2024/);
assert.match(context.calendarPanel('end', 20240301, 20240303), /To 3 Mar 2024" aria-pressed="true"/);

context.hist.day = 20261230;
context.currentBill();
context.summaryYears = { 2026: { days: {} } };
context.summaryFor = (year) => { throw new Error(`Unexpected summary request for ${year}`); };
context.dayTot = () => ({ p: 1, c: 2, i: 1, e: 0, id: 0, inight: 1 });
calendar = context.calendarChart('billing');
assert.equal(calendar[6], '');
assert.equal(calendar[9], 26);
assert.equal(calendar[0].length, 32);
assert.equal(calendar[0][calendar[0].length - 1].chargeDays, 0);

const custom = { startDay: 4, endDay: 15, monthOffset: 0, startTime: 600, endTime: 900 };
assert.equal(context.billingValid(custom), true);
assert.equal(context.billingValid({ ...custom, endDay: 31 }), true);
assert.equal(context.billingValid({ ...custom, endDay: 32 }), false);
assert.equal(context.billingCycle(custom, 20261204, 599).first, 20261104);
assert.equal(context.billingCycle(custom, 20261204, 600).first, 20261204);
assert.equal(context.billingCycle(custom, 20261220, 600).endDay, 20261215);
assert.equal(context.billingCycle({ ...custom, endDay: 2, monthOffset: 1 }, 20261220, 600).endDay, 20270102);
const shared = { startDay: 4, endDay: 4, monthOffset: 1, startTime: 600, endTime: 600 };
assert.equal(context.billingCycle(shared, 20261204, 600).endDay, 20270104);
assert.equal(context.billingCycle(shared, 20261204, 600).skipFirst, true);
assert.equal(context.billingCycle({ ...shared, endTime: 0 }, 20261204, 600).last, 20270103);
assert.equal(context.billingCycle({ ...shared, endTime: 0 }, 20261204, 600).skipFirst, false);
assert.equal(context.billingCycle({ ...shared, endTime: 900, monthOffset: 0 }, 20261204, 600).endDay, 20261204);
const acrossMonths = { startDay: 4, endDay: 5, monthOffset: 1, startTime: 0, endTime: 0 };
assert.equal(context.billingCycle(acrossMonths, 20261129, 0).first, 20261104);
assert.equal(context.billingCycle(acrossMonths, 20261129, 0).endDay, 20261205);
assert.equal(context.billingCycle(acrossMonths, 20261229, 0).endDay, 20270105);
const monthEnd = { startDay: 31, endDay: 31, monthOffset: 1, startTime: 0, endTime: 0 };
assert.equal(context.billingCycle(monthEnd, 20240228, 0).first, 20240131);
assert.equal(context.billingCycle(monthEnd, 20240229, 0).first, 20240229);
assert.equal(context.billingCycle(monthEnd, 20240229, 0).endDay, 20240331);
assert.equal(context.billingCycle(monthEnd, 20250228, 0).endDay, 20250331);
context.billingDraftStart = 20261104;
context.billingDraftEnd = 20261205;
context.billingStartDay = 4;
context.billingEndDay = 5;
const draftForm = { elements: { startTime: { value: '00:00' }, endTime: { value: '00:00' } } };
assert.equal(context.billingDraftConfig(draftForm).monthOffset, 1);
context.billingDraftStart = 20250228;
context.billingDraftEnd = 20250331;
context.billingStartDay = 31;
context.billingEndDay = 31;
assert.equal(context.billingDraftConfig(draftForm).startDay, 31);
context.billingDraftStart = 20250204;
context.billingDraftEnd = 20250301;
context.billingEndDay = 1;
context.billingLegacyEnd = { shown: 20250301, day: 31 };
assert.equal(context.billingDraftConfig(draftForm).endDay, 31);
assert.equal(context.billingDraftConfig(draftForm).endTime, 1440);
assert.equal(context.billingDraftConfig(draftForm).monthOffset, 0);
draftForm.elements.endTime.value = '22:00';
assert.equal(context.billingDraftConfig(draftForm).endDay, 1);
assert.equal(context.billingDraftConfig(draftForm).endTime, 1320);
assert.equal(context.billingDraftConfig(draftForm).monthOffset, 1);
storage.set('billingCycle', JSON.stringify({ startDay: 4, endDay: 5, startTime: 0, endTime: 0 }));
assert.equal(context.billingLoad().monthOffset, 0);
storage.set('billingCycle', JSON.stringify({ startDay: 4, endDay: 3, startTime: 0, endTime: 1440 }));
assert.equal(context.billingLoad().monthOffset, 1);
storage.delete('billingCycle');
assert.equal(context.billingLoad().endDay, 4);
assert.equal(context.billingLoad().startTime, 1320);
assert.equal(context.billingLoad().endTime, 1320);
assert.equal(context.billingCycle(context.billingLoad(), 20261204, 1319).first, 20261104);
assert.equal(context.billingCycle(context.billingLoad(), 20261204, 1320).first, 20261204);
context.billingConfig = { startDay: 30, endDay: 31, monthOffset: 0, startTime: 0, endTime: 0 };
context.hist.day = 20250228;
context.billingMinute = () => 0;
let warning = '';
context.alert = (message) => { warning = message; };
context.currentBill();
assert.match(warning, /no duration/);
context.billingConfig = context.billingLoad();
vm.runInContext(section('function ovSeg(', 'function chWidth('), context);
let openedCalendars = 0;
let openedCycles = 0;
context.calendarDialog = () => { openedCalendars++; };
context.billingSettings = () => { openedCycles++; };
context.ovMode('calendar');
context.ovMode('calendar');
context.ovMode('cycle');
context.ovMode('cycle');
context.ovMode('d');
assert.equal(openedCalendars, 2);
assert.equal(openedCycles, 2);
assert.match(context.ovSeg(), /Billing Cycle/);
assert.doesNotMatch(context.ovSeg(), /Show Billing Cycle|Billing cycle settings/);

const sample = { step: 60, s: Array(24).fill(1000), b: Array(24).fill(1000),
  g: Array(24).fill(500), p: Array(24).fill(2000), i: Array(24).fill(1000), e: Array(24).fill(200) };
let sliced = context.calendarSlice(20261128, sample, 30, 150);
assert.equal(sliced.p, 4);
assert.equal(sliced.c, 5);
assert.equal(sliced.i, 2);
assert.equal(sliced.e, .4);
assert.equal(sliced.id, .5);
assert.equal(sliced.inight, 1.5);
assert.equal(context.calendarSlice(20261025, sample, 60, 120).id, null);
assert.equal(context.calendarSlice(20261128, { ...sample, s: Array(24).fill(null) }, 30, 150), null);
assert.match(renderOverview([{ t: { i: 1, e: 0, id: .5, inight: .5 }, chargeDays: 1, approximate: true }],
  '', false, false, '', 'week', '', false, context.PERIOD_SERIES.grid, 1), /Boundary times estimated/);

context.hist = { ...sample, day: 20261129, days: [20261128] };
context.hOld = { 20261128: sample };
context.summaryYears = { 2026: { days: { 20261128: { p: 48, c: 60, i: 24, e: 4.8, id: 17, inight: 7 } } } };
context.dayTot = () => ({ p: 48, c: 60, i: 24, e: 4.8, id: 17, inight: 7 });
context.calendarStart = 20261128;
context.calendarEnd = 20261129;
context.ovPeriod = 'calendar';
context.calendarWindow = { first: 20261128, last: 20261129, endDay: 20261129,
  startTime: 30, endTime: 150, skipFirst: true };
calendar = context.calendarChart('billing');
assert.equal(calendar[0][0].chargeDays, 0);
assert.equal(calendar[0][1].chargeDays, 1);
assert.equal(calendar[9], 1);
assert.equal(calendar[0][0].t.i, 23.5);
assert.equal(calendar[0][1].t.i, 2.5);
assert.equal(calendar[0][0].approximate, true);
assert.equal(calendar[0][1].approximate, true);
context.calendarWindow = context.calendarMakeWindow(20261128, 20261129, 0, 0);
context.calendarStart = context.calendarWindow.first;
context.calendarEnd = context.calendarWindow.last;
calendar = context.calendarChart('billing');
assert.equal(calendar[0].length, 1);
assert.equal(calendar[0][0].t.i, 24);
assert.equal(calendar[9], 1);
console.log('Grid chart tests passed');
