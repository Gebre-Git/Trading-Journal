// PostgreSQL date + time without time zone represent the journal's wall clock.
export function journalClock(timeZone: string, instant = new Date()) {
  let formatter: Intl.DateTimeFormat;
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  };
  try {
    formatter = new Intl.DateTimeFormat('en-GB', { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  }
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

// Match fixed UTC windows. Resolve local date/time against offsets on both
// sides of a DST change. A gap has no matching instant, a fold uses the first.
export function tradeSession(date: string, time: string, zone: string) {
  const wall = Date.parse(`${date}T${time.slice(0, 5)}:00Z`);
  if (!Number.isFinite(wall)) return 'Off-Hours';
  for (const hours of [-24, 24]) {
    const probe = wall + hours * 3600000;
    const local = journalClock(zone, new Date(probe));
    const offset = Date.parse(`${local.date}T${local.time}:00Z`) - probe;
    const instant = new Date(wall - offset);
    const check = journalClock(zone, instant);
    if (check.date !== date || check.time !== time.slice(0, 5)) continue;
    const minutes = instant.getUTCHours() * 60 + instant.getUTCMinutes();
    if (minutes >= 1200) return 'Asian Range';
    if (minutes >= 120 && minutes < 300) return 'London Open';
    if (minutes >= 510 && minutes < 660) return 'NY AM Session';
    if (minutes >= 660 && minutes < 780) return 'NY Lunch Time';
    if (minutes >= 810 && minutes < 960) return 'NY PM Session';
    break;
  }
  return 'Off-Hours';
}
