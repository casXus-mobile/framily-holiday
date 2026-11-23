// FRamily Hub — opt-in calendar layers: 🇩🇴 Dominican holidays + 🏫 Broward schools out.
// Broward dates come from the official BCPS 2026/27 synopsis (approved Dec 18 2025). Refresh each spring when the next year is approved.

export type Day = { date: string; en: string; es: string; kind?: string };

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
function easter(y: number) { // Gregorian (Meeus)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, mo - 1, da));
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);
const isoD = (d: Date) => iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
// Ley 139-97: Tue/Wed → previous Monday, Thu/Fri → next Monday; Sat/Sun/Mon stay.
function toMonday(d: Date) { const w = d.getUTCDay(); if (w === 2 || w === 3) return addDays(d, -(w - 1)); if (w === 4 || w === 5) return addDays(d, 8 - w); return d; }

export function drHolidays(y: number): Day[] {
  const E = easter(y);
  const fixed = (m: number, d: number, en: string, es: string, move = false): Day => { let dt = new Date(Date.UTC(y, m - 1, d)); if (move) dt = toMonday(dt); return { date: isoD(dt), en, es }; };
  return [
    fixed(1, 1, "New Year's Day", "Año Nuevo"),
    fixed(1, 6, "Three Kings Day", "Día de Reyes", true),
    fixed(1, 21, "Our Lady of Altagracia", "Día de la Altagracia"),
    fixed(1, 26, "Duarte Day", "Natalicio de Duarte", true),
    fixed(2, 27, "Independence Day", "Día de la Independencia"),
    { date: isoD(addDays(E, -2)), en: "Good Friday", es: "Viernes Santo" },
    fixed(5, 1, "Labor Day", "Día del Trabajo", true),
    { date: isoD(addDays(E, 60)), en: "Corpus Christi", es: "Corpus Christi" },
    fixed(8, 16, "Restoration Day", "Día de la Restauración", true),
    fixed(9, 24, "Our Lady of Mercedes", "Día de las Mercedes"),
    fixed(11, 6, "Constitution Day", "Día de la Constitución", true),
    fixed(12, 25, "Christmas", "Navidad"),
  ];
}

// Broward County Public Schools — days students are out (plus early release). Source: BCPS 2026/27 Calendar Synopsis.
export const BC_OUT: Day[] = [
  { date: "2026-08-10", en: "First day of school", es: "Primer día de clases", kind: "info" },
  { date: "2026-09-07", en: "No school · Labor Day", es: "Sin clases · Labor Day" },
  { date: "2026-09-21", en: "No school", es: "Sin clases" },
  { date: "2026-10-09", en: "Early release", es: "Salida temprano", kind: "early" },
  { date: "2026-10-12", en: "No school · teacher planning", es: "Sin clases · planificación" },
  { date: "2026-11-03", en: "No school · teacher planning", es: "Sin clases · planificación" },
  { date: "2026-11-11", en: "No school · Veterans Day", es: "Sin clases · Veterans Day" },
  { date: "2026-11-23", en: "Thanksgiving break", es: "Receso de Thanksgiving", kind: "break:2026-11-27" },
  { date: "2026-12-18", en: "Early release", es: "Salida temprano", kind: "early" },
  { date: "2026-12-21", en: "Winter break", es: "Receso de invierno", kind: "break:2027-01-01" },
  { date: "2027-01-04", en: "No school · teacher planning", es: "Sin clases · planificación" },
  { date: "2027-01-18", en: "No school · MLK Day", es: "Sin clases · MLK Day" },
  { date: "2027-02-12", en: "Early release", es: "Salida temprano", kind: "early" },
  { date: "2027-02-15", en: "No school · Presidents' Day", es: "Sin clases · Presidents' Day" },
  { date: "2027-03-10", en: "No school", es: "Sin clases" },
  { date: "2027-03-18", en: "Early release", es: "Salida temprano", kind: "early" },
  { date: "2027-03-19", en: "No school · teacher planning", es: "Sin clases · planificación" },
  { date: "2027-03-22", en: "Spring break", es: "Receso de primavera", kind: "break:2027-03-26" },
  { date: "2027-04-30", en: "Early release", es: "Salida temprano", kind: "early" },
  { date: "2027-05-28", en: "Last day of school · early release", es: "Último día de clases · salida temprano", kind: "early" },
];
