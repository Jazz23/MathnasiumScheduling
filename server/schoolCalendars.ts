// School calendars (decided 2026-12-22): the days off school and the minimum
// days of the districts most of the center's students go to, so a student is
// expected less often on their own school's days off (server/prediction.ts).
// Radius' School Report gives each student's school (fetchStudentSchools()).
//
// Read by hand from each district's published student calendar, once a year:
//   - Pajaro Valley Unified, 2026-27: https://www.pvusd.net/documents/Staff/Calendars/2026-2027-Student-Instructional-Calendar.pdf
//   - Soquel Union Elementary, 2026-27: the elementary and middle school calendars linked from
//     https://www.suesd.org/calendars
// Fridays' weekly early release (Soquel Union) isn't listed: the center is closed on Fridays.
// Other districts (Live Oak, Santa Cruz City Schools) have only a few of the center's students;
// add them here when that changes.

/** A run of days, inclusive. "off": no school for students. "early": a minimum day. */
export interface SchoolDays {
  start: string;
  end: string;
  kind: "off" | "early";
  label: string;
}

export interface SchoolCalendar {
  name: string;
  /**
   * The schools it applies to, as the start of their names in Radius once lowercased with
   * punctuation as spaces ("rio del mar" matches "Rio Del Mar Elementary").
   */
  schools: string[];
  days: SchoolDays[];
}

const off = (start: string, end: string, label: string): SchoolDays => ({ start, end, kind: "off", label });
const early = (start: string, end: string, label: string): SchoolDays => ({ start, end, kind: "early", label });

const PVUSD_OFF: SchoolDays[] = [
  off("2026-09-07", "2026-09-07", "Labor Day"),
  off("2026-10-12", "2026-10-12", "Recess"),
  off("2026-11-11", "2026-11-11", "Veterans Day"),
  off("2026-11-23", "2026-11-27", "Thanksgiving break"),
  off("2026-12-21", "2027-01-11", "Winter break"),
  off("2027-01-18", "2027-01-18", "Martin Luther King Jr. Day"),
  off("2027-02-08", "2027-02-08", "Lincoln's Birthday"),
  off("2027-02-15", "2027-02-15", "Washington's Birthday"),
  off("2027-04-05", "2027-04-09", "Spring break"),
  off("2027-05-31", "2027-05-31", "Memorial Day"),
  early("2027-06-04", "2027-06-04", "Last day of school"),
];

const SUESD_OFF: SchoolDays[] = [
  off("2026-09-07", "2026-09-07", "Labor Day"),
  off("2026-10-12", "2026-10-13", "No school"),
  off("2026-11-11", "2026-11-11", "Veterans Day"),
  off("2026-11-23", "2026-11-27", "Fall break"),
  off("2026-12-21", "2027-01-05", "Winter break"),
  off("2027-01-18", "2027-01-18", "Martin Luther King Jr. Day"),
  off("2027-02-12", "2027-02-12", "Lincoln Day"),
  off("2027-02-15", "2027-02-16", "Presidents' Day"),
  off("2027-03-15", "2027-03-15", "No school"),
  off("2027-04-05", "2027-04-12", "Spring break"),
  off("2027-05-31", "2027-05-31", "Memorial Day"),
];

export const SCHOOL_CALENDARS: SchoolCalendar[] = [
  {
    name: "Pajaro Valley Unified, elementary",
    schools: [
      "rio del mar",
      "mar vista",
      "valencia",
      "bradley",
      "ann soldo",
      "landmark",
      "freedom",
      "starlight",
      "calabasas",
      "hall district",
      "amesti",
      "macquiddy",
      "radcliff",
      "mintie white",
      "ohlone",
    ],
    days: [...PVUSD_OFF, early("2026-11-16", "2026-11-20", "Parent conferences")],
  },
  {
    name: "Pajaro Valley Unified, secondary",
    schools: [
      "aptos high",
      "aptos jr",
      "aptos junior",
      "pajaro valley high",
      "watsonville high",
      "lakeview",
      "cesar chavez",
      "e a hall",
      "pajaro middle",
      "rolling hills",
      "renaissance high",
    ],
    days: PVUSD_OFF,
  },
  {
    name: "Soquel Union, elementary",
    schools: ["main street", "soquel elementary", "santa cruz gardens"],
    days: [
      ...SUESD_OFF,
      early("2026-10-05", "2026-10-09", "Parent conferences"),
      early("2027-02-01", "2027-02-05", "Parent conferences"),
      early("2027-05-27", "2027-05-27", "Last day of school"),
    ],
  },
  {
    name: "Soquel Union, middle school",
    schools: ["new brighton"],
    days: [
      ...SUESD_OFF,
      early("2026-10-05", "2026-10-08", "Parent conferences"),
      early("2027-03-08", "2027-03-11", "Parent conferences"),
      early("2027-05-27", "2027-05-27", "Last day of school"),
    ],
  },
];

const normalize = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The calendar of a school, by its name in Radius, or null when none applies. */
export function calendarOf(school: string, calendars: SchoolCalendar[] = SCHOOL_CALENDARS): SchoolCalendar | null {
  const n = normalize(school);
  for (const c of calendars) if (c.schools.some((s) => n === s || n.startsWith(s + " "))) return c;
  return null;
}

/** A student's school day: "off", "early" (a minimum day), or null for an ordinary day or when unknown. */
export type SchoolDayOf = (studentId: number, date: string) => { kind: "off" | "early"; label: string } | null;

/** Looks up students' school days from their schools (Radius' School Report). */
export function schoolDaysFor(schools: Map<number, string>, calendars: SchoolCalendar[] = SCHOOL_CALENDARS): SchoolDayOf {
  const byStudent = new Map<number, SchoolCalendar>();
  for (const [id, school] of schools) {
    const c = calendarOf(school, calendars);
    if (c) byStudent.set(id, c);
  }
  return (studentId, date) => {
    const c = byStudent.get(studentId);
    if (!c) return null;
    // An "off" day wins over an "early" one on the same date.
    let found: SchoolDays | null = null;
    for (const d of c.days) if (date >= d.start && date <= d.end && (!found || d.kind === "off")) found = d;
    return found ? { kind: found.kind, label: found.label } : null;
  };
}
