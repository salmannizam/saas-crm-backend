export function localDateTime(value: string | Date, timezone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

export function dateTimeToUtc(value: string, timezone: string): string {
  if (!value) return '';
  if (/Z$|[+-]\d\d:\d\d$/.test(value)) return new Date(value).toISOString();
  const normalized =
    value.length === 10
      ? `${value}T00:00:00`
      : value.length === 16
        ? `${value}:00`
        : value;
  const wallTime = Date.parse(`${normalized}Z`);
  if (!Number.isFinite(wallTime))
    throw new Error('Enter a valid date and time');
  let instant = wallTime;
  for (let i = 0; i < 4; i++) {
    const represented = Date.parse(
      `${localDateTime(new Date(instant), timezone)}Z`,
    );
    const adjustment = wallTime - represented;
    if (!adjustment) return new Date(instant).toISOString();
    instant += adjustment;
  }
  throw new Error(
    'This time does not exist in the company timezone. Choose another time.',
  );
}
