import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function loadScheduleModule() {
  const source = await readFile(new URL('../src/lib/schedule.ts', import.meta.url), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
      verbatimModuleSyntax: false,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`);
}

async function loadScheduleDisplayModule() {
  const source = await readFile(new URL('../src/lib/schedule-display.ts', import.meta.url), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
      verbatimModuleSyntax: false,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`);
}

const { generateUpcomingEvents } = await loadScheduleModule();
const { getScheduleTiming, sortScheduleEventsForDisplay } = await loadScheduleDisplayModule();
const events = generateUpcomingEvents(new Date(2026, 10, 18, 12));
const eventById = (id) => events.find(event => event.id === id);

test('adds the official November housing release as one combined event', () => {
  const housing = eventById('housing-2026-10');
  assert.ok(housing);
  assert.equal(housing.date, '2026-11-18');
  assert.equal(housing.timeJST, '22:30');
  assert.equal(housing.impact, 'High');
  assert.match(housing.title, /住宅着工件数・建設許可件数/);
});

test('shows FOMC minutes on the correct following day in Japan', () => {
  const minutes = eventById('fomc-minutes-2026-11-18');
  assert.ok(minutes);
  assert.equal(minutes.date, '2026-11-19');
  assert.equal(minutes.timeJST, '04:00');
  assert.equal(minutes.impact, 'Critical');
  assert.equal(minutes.period, '10月27–28日会合');
});

test('converts FOMC policy announcements and later minutes to Japanese dates', () => {
  const decision = eventById('fomc-2026-11');
  const minutes = eventById('fomc-minutes-2026-12-30');
  assert.ok(decision);
  assert.ok(minutes);
  assert.equal(decision.date, '2026-12-10');
  assert.equal(decision.timeJST, '04:00 (会見 04:30)');
  assert.equal(minutes.date, '2026-12-31');
  assert.equal(minutes.timeJST, '04:00');
});

test('matches the audited December inflation, consumption, trade, and GDP releases', () => {
  const trade = eventById('trade-2026-11');
  const ppi = eventById('ppi-2026-11');
  const retail = eventById('retail-2026-11');
  const gdp = eventById('gdp-2026-11');

  assert.ok(trade);
  assert.ok(ppi);
  assert.ok(retail);
  assert.ok(gdp);

  assert.equal(trade.date, '2026-12-08');
  assert.equal(trade.timeJST, '22:30');
  assert.equal(trade.period, '10月分');
  assert.equal(trade.impact, 'High');
  assert.match(trade.title, /米貿易収支/);

  assert.equal(ppi.date, '2026-12-15');
  assert.equal(ppi.timeJST, '22:30');
  assert.equal(retail.date, '2026-12-16');
  assert.equal(retail.timeJST, '22:30');
  assert.equal(gdp.date, '2026-12-23');
  assert.equal(gdp.timeJST, '22:30');
});

test('uses official January release dates when viewed from December', () => {
  for (const [id, day] of [['nfp', '08'], ['cpi', '13'], ['ppi', '14'], ['retail', '15']]) {
    const event = eventById(`${id}-2027-0`);
    assert.equal(event?.date, `2027-01-${day}`);
    assert.equal(event.timeJST, '22:30');
  }
});

test('marks elapsed same-day releases as completed and keeps upcoming releases first', () => {
  const decision = eventById('fomc-2026-11');
  const cpi = eventById('cpi-2026-11');
  const michigan = eventById('mich-2026-11');
  const now = new Date('2026-12-10T16:46:00+09:00');

  assert.ok(decision);
  assert.ok(cpi);
  assert.ok(michigan);
  assert.equal(getScheduleTiming(decision, now).timing, 'completed');
  assert.equal(getScheduleTiming(cpi, now).timing, 'today');
  assert.equal(getScheduleTiming(michigan, now).timing, 'tomorrow');

  const sorted = sortScheduleEventsForDisplay([decision, cpi, michigan], now);
  assert.deepEqual(sorted.map(event => event.id), [cpi.id, decision.id, michigan.id]);
});

test('adds the Philadelphia Fed survey and one combined weekly claims card', () => {
  const decemberEvents = generateUpcomingEvents(new Date(2026, 11, 17, 12));
  const phillyFed = decemberEvents.find(event => event.id === 'philly-fed-2026-11');
  const claims = decemberEvents.find(event => event.id === 'weekly-claims-2026-12-17');
  const decemberClaims = decemberEvents.filter(event => event.id.startsWith('weekly-claims-2026-12-'));

  assert.ok(phillyFed);
  assert.ok(claims);
  assert.equal(phillyFed.date, '2026-12-17');
  assert.equal(phillyFed.timeJST, '22:30');
  assert.equal(phillyFed.impact, 'High');
  assert.equal(claims.date, '2026-12-17');
  assert.equal(claims.timeJST, '22:30');
  assert.equal(claims.category, 'employment');
  assert.match(claims.title, /新規・継続/);
  assert.equal(decemberClaims.length, 5);
  assert.ok(decemberClaims.some(event => event.date === '2026-12-23' && event.timeJST === '22:30'));
  assert.ok(!decemberClaims.some(event => event.date === '2026-12-24'));
});

test('moves the Thanksgiving-week claims release to Wednesday', () => {
  const thanksgivingClaims = eventById('weekly-claims-2026-11-25');
  const thanksgivingThursday = eventById('weekly-claims-2026-11-26');

  assert.ok(thanksgivingClaims);
  assert.equal(thanksgivingClaims.timeJST, '22:30');
  assert.equal(thanksgivingThursday, undefined);
});
