// A note's creation time, from the YYYYMMDDHHMM at the start of its id.

/** The creation time in a note id, or null if it doesn't start with a real timestamp. */
export function noteTime(id: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})-/.exec(id);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const date = new Date(y, mo - 1, d, h, mi);
  // Reject impossible dates (month 13 and the like) rather than letting them roll over.
  return date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** E.g. "Thu 19 Nov 2026, 16:23", the same whatever the machine's locale. */
export function formatNoteTime(date: Date): string {
  return `${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${two(date.getHours())}:${two(date.getMinutes())}`;
}
