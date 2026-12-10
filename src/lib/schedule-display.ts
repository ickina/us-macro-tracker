import type { EconomicEvent } from './schedule';

const DAY_MS = 24 * 60 * 60 * 1000;

const japanDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export type ScheduleTiming = 'today' | 'completed' | 'tomorrow' | 'future';

export function getJapanDate(now: Date) {
  const parts = japanDateFormatter.formatToParts(now);
  const part = (type: string) => parts.find(item => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function dayNumber(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

export function getEventTimestamp(event: EconomicEvent) {
  const time = event.timeJST.match(/^(\d{2}):(\d{2})/);
  if (!time) return Number.NaN;
  return new Date(`${event.date}T${time[1]}:${time[2]}:00+09:00`).getTime();
}

export function getScheduleTiming(event: EconomicEvent, now: Date) {
  const today = getJapanDate(now);
  const daysUntil = dayNumber(event.date) - dayNumber(today);
  const eventTimestamp = getEventTimestamp(event);

  let timing: ScheduleTiming;
  if (daysUntil < 0 || (daysUntil === 0 && eventTimestamp <= now.getTime())) {
    timing = 'completed';
  } else if (daysUntil === 0) {
    timing = 'today';
  } else if (daysUntil === 1) {
    timing = 'tomorrow';
  } else {
    timing = 'future';
  }

  return { timing, daysUntil, eventTimestamp };
}

export function sortScheduleEventsForDisplay(events: EconomicEvent[], now: Date) {
  return [...events].sort((a, b) => {
    const dateDiff = a.date.localeCompare(b.date);
    if (dateDiff !== 0) return dateDiff;

    const aTiming = getScheduleTiming(a, now).timing;
    const bTiming = getScheduleTiming(b, now).timing;
    const aCompleted = aTiming === 'completed';
    const bCompleted = bTiming === 'completed';
    if (aCompleted !== bCompleted) return aCompleted ? 1 : -1;

    return getEventTimestamp(a) - getEventTimestamp(b);
  });
}
