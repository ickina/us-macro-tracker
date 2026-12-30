import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ts from 'typescript';

const execFileAsync = promisify(execFile);

const BLS_MONTH_URL = (year, month) =>
  `https://www.bls.gov/schedule/${year}/${String(month).padStart(2, '0')}_sched.htm`;
const BLS_ICAL_URL = 'https://www.bls.gov/schedule/news_release/bls.ics';
const BEA_DATES_URL = 'https://apps.bea.gov/API/signup/release_dates.json';
// The .json route currently returns the calendar page with the machine-readable
// g_cidrOutput payload embedded in it. The plain .html route omits that payload.
const CENSUS_CALENDAR_URL = 'https://www.census.gov/economic-indicators/calendar-listview.json';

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

async function fetchText(url) {
  const { stdout } = await execFileAsync('curl', [
    '--location',
    '--fail',
    '--silent',
    '--show-error',
    '--retry', '2',
    '--retry-max-time', '30',
    '--max-time', '20',
    '--user-agent', 'ichi-macro-schedule-audit/1.0',
    url,
  ], { maxBuffer: 2 * 1024 * 1024 });
  return stdout;
}

function parseBlsCalendar(ical, releaseName, monthKey, isUsDaylightSavingTime) {
  const entries = ical.replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1);
  const month = monthKey.replace('-', '');
  for (const entry of entries) {
    if (entry.match(/^SUMMARY:(.+)\r?$/m)?.[1].trim() !== releaseName) continue;
    const start = entry.match(/^DTSTART;TZID=US-Eastern:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}\r?$/m);
    if (!start || start[1] + start[2] !== month) continue;
    const [, year, releaseMonth, day, hour, minute] = start;
    const date = `${year}-${releaseMonth}-${day}`;
    const offset = isUsDaylightSavingTime(date) ? '-04:00' : '-05:00';
    return dateParts(new Date(`${date}T${hour}:${minute}:00${offset}`));
  }
  throw new Error(`BLS ${releaseName}: release was not found in the calendar for ${monthKey}`);
}

function dateParts(date, timeZone = 'Asia/Tokyo') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type) => parts.find(item => item.type === type)?.value;
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    time: `${part('hour')}:${part('minute')}`,
  };
}

function stripHtml(value) {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseBlsRelease(html, releaseName, year, month, isUsDaylightSavingTime) {
  for (const match of html.matchAll(/<td id="d(\d{4})">([\s\S]*?)<\/td>/g)) {
    const cellText = stripHtml(match[2]);
    if (!cellText.includes(releaseName)) continue;
    const day = match[1].slice(-2);
    const timeMatch = cellText.match(/(\d{1,2}):(\d{2})\s+(AM|PM)/i);
    if (!timeMatch) throw new Error(`BLS ${releaseName}: release time was not found`);
    let hour = Number(timeMatch[1]) % 12;
    if (timeMatch[3].toUpperCase() === 'PM') hour += 12;
    const date = `${year}-${String(month).padStart(2, '0')}-${day}`;
    const easternOffset = isUsDaylightSavingTime(date) ? '-04:00' : '-05:00';
    const easternIso = `${date}T${String(hour).padStart(2, '0')}:${timeMatch[2]}:00${easternOffset}`;
    return dateParts(new Date(easternIso));
  }
  throw new Error(`BLS ${releaseName}: release was not found in ${year}-${String(month).padStart(2, '0')}`);
}

function extractCensusCalendar(html) {
  const match = html.match(/let g_cidrOutput = (\{[\s\S]*?\});\s*<\/script>/);
  if (!match) throw new Error('Census calendar data was not found');
  return JSON.parse(match[1]);
}

function parseCensusDate(value) {
  const normalized = value.replace(/(\d+)(st|nd|rd|th)/, '$1');
  const date = new Date(`${normalized} 12:00:00 UTC`);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid Census date: ${value}`);
  return date.toISOString().slice(0, 10);
}

function assertEvent(events, titlePart, expected, source) {
  const event = events.find(item => item.title.includes(titlePart));
  if (!event) throw new Error(`${source}: app event containing “${titlePart}” is missing`);
  if (event.date !== expected.date || (expected.time && event.timeJST !== expected.time)) {
    throw new Error(
      `${source}: ${titlePart} is ${expected.date} ${expected.time ?? ''}, ` +
      `but the app has ${event.date} ${event.timeJST}`,
    );
  }
  console.log(`✓ ${titlePart}: ${event.date} ${event.timeJST}`);
}

const auditDate = process.env.SCHEDULE_AUDIT_DATE
  ? new Date(`${process.env.SCHEDULE_AUDIT_DATE}T12:00:00+09:00`)
  : new Date();
const { date: japanToday } = dateParts(auditDate);
const [year, month] = japanToday.split('-').map(Number);
const monthKey = `${year}-${String(month).padStart(2, '0')}`;
const { generateUpcomingEvents, isUsDaylightSavingTime } = await loadScheduleModule();
const events = generateUpcomingEvents(new Date(year, month - 1, 15, 12));

async function fetchBlsSchedule() {
  try {
    const calendar = await fetchText(BLS_ICAL_URL);
    return (name) => parseBlsCalendar(calendar, name, monthKey, isUsDaylightSavingTime);
  } catch (error) {
    console.warn(`BLS calendar download failed. Trying official monthly page. ${error.message.trim()}`);
    const html = await fetchText(BLS_MONTH_URL(year, month));
    return (name) => parseBlsRelease(html, name, year, month, isUsDaylightSavingTime);
  }
}

const [bls, beaSource, censusSource] = await Promise.allSettled([
  fetchBlsSchedule(), fetchText(BEA_DATES_URL), fetchText(CENSUS_CALENDAR_URL),
]);
const discrepancies = [];
const unavailable = [];

function check(source, verify) {
  try {
    verify();
  } catch (error) {
    discrepancies.push(`${source}: ${error.message}`);
    console.error(discrepancies.at(-1));
  }
}

function auditSource(name, result, verify) {
  if (result.status === 'rejected') {
    unavailable.push(name);
    console.warn(`::warning::${name} audit unavailable for ${monthKey}. ${result.reason.message.trim().split('\n')[0]}`);
    return;
  }
  check(name, () => verify(result.value));
}

const blsChecks = [
  ['Employment Situation', '米雇用統計'],
  ['Consumer Price Index', '消費者物価指数'],
  ['Producer Price Index', '生産者物価指数'],
];
auditSource('BLS', bls, (parseRelease) => {
  for (const [officialName, appTitle] of blsChecks) {
    check('BLS', () => assertEvent(events, appTitle, parseRelease(officialName), 'BLS'));
  }
});

const beaChecks = [
  ['U.S. International Trade in Goods and Services', '米貿易収支'],
  ['Gross Domestic Product', '米実質GDP'],
  ['Personal Income and Outlays', '個人消費支出'],
];
auditSource('BEA', beaSource, (payload) => {
  const bea = JSON.parse(payload);
  for (const [officialName, appTitle] of beaChecks) check('BEA', () => {
    const releaseIso = bea[officialName]?.release_dates?.find(value => value.startsWith(monthKey));
    if (!releaseIso) throw new Error(`${officialName}: release was not found in ${monthKey}`);
    assertEvent(events, appTitle, dateParts(new Date(releaseIso)), 'BEA');
  });
});

const censusChecks = [
  ['MARTS', '米小売売上高'],
  ['RESCONST', '米住宅着工件数・建設許可件数'],
];
auditSource('Census', censusSource, (payload) => {
  const census = extractCensusCalendar(payload);
  for (const [series, appTitle] of censusChecks) check('Census', () => {
    const nextDate = census[series]?.nextRelDate;
    if (!nextDate) throw new Error(`${series}: next release date was not found`);
    const date = parseCensusDate(nextDate);
    if (!date.startsWith(monthKey)) {
      console.log(`- ${appTitle}: Census next release is outside ${monthKey}; skipped`);
      return;
    }
    assertEvent(events, appTitle, { date }, 'Census');
  });
});

if (discrepancies.length || unavailable.length === 3) {
  process.exitCode = 1;
} else if (unavailable.length) {
  console.log(`Official schedule audit partial for ${monthKey}. Unavailable: ${unavailable.join(', ')}.`);
} else {
  console.log(`Official schedule audit passed for ${monthKey}.`);
}
