# Project Plan

> Started 2026-11-23. This is a living document: the plan for what the app will do and in what order.
> Only "What exists today" is built. How it works, and the decisions made so far, are in
> `docs/ARCHITECTURE.md`. Everything else here is still a proposal: once one is decided or built,
> record it (and why) there, and update this plan to match.

## Contents

Read only the section you need.

- [Goal](#goal)
- [Users](#users)
- [Glossary](#glossary)
- [What exists today](#what-exists-today)
- [Features](#features)
  - [1. Center setup](#1-center-setup)
  - [2. Employee roster](#2-employee-roster)
  - [3. Employee availability and preferences](#3-employee-availability-and-preferences)
  - [4. Demand](#4-demand)
  - [5. Predicted attendance](#5-predicted-attendance)
  - [6. Schedule generation](#6-schedule-generation)
  - [7. Review and edit](#7-review-and-edit)
  - [8. Publish to Sling](#8-publish-to-sling)
  - [9. Automation](#9-automation)
  - [10. History and reporting (later)](#10-history-and-reporting-later)
  - [11. Booking assistant for parents (stretch goal)](#11-booking-assistant-for-parents-stretch-goal)
- [This center's rules](#this-centers-rules)
- [Planned architecture](#planned-architecture)
  - [AWS building blocks](#aws-building-blocks)
  - [Radius endpoints found so far](#radius-endpoints-found-so-far)
  - [Sling endpoints found so far](#sling-endpoints-found-so-far)
- [Roadmap](#roadmap)
- [Risks](#risks)
- [Open questions](#open-questions)

## Goal

Automatically build the employee schedule for a Mathnasium center and publish it to Sling.

The schedule is driven by two inputs:

- **Demand**: the students expected, at the center and online. That's the appointments booked in
  Radius, plus the students who come without booking, predicted from their sign-in history. Demand
  decides how many instructors are needed in each part of the day, and whether they have to be at the
  center or can work from home.
- **Supply**: when each employee can work, from the availability the director enters in the app and
  their time off in Sling, plus the hours and preferences the director records for them.

The app generates a draft. The director reviews it, adjusts it if needed, and sends it to Sling,
where it stays unpublished until the director publishes it there.

As a stretch goal, a booking assistant answers parents' appointment requests by email and text: it
checks the schedule, books a time if there's room, and replies.

Everything runs serverless on AWS: CloudFront and S3 for the web app, Lambda for the API and
background jobs, and DynamoDB for storage and for coordinating sign-ins. There is no server to
maintain. (Moved from Cloudflare on 2026-11-24; see `docs/ARCHITECTURE.md`.)

## Users

**Only the director uses the app** (in practice the owner or an assistant center director). They
connect Radius and Sling, set the center's scheduling rules, and review and publish schedules.

**Employees never use the app.** They request time off in Sling, as they do today, and
see their published shifts there. The director enters their availability in the app.

**One center.** The app serves this one center, so settings, roster and linked accounts aren't
split by center (answered 2026-11-24).

**Parents** don't use the app either. The booking assistant (feature 11) talks to them by email and
text.

## Glossary

- **Radius**: Mathnasium's center management system (radius.mathnasium.com). Source of truth for
  student appointments and the student-to-instructor ratio. The app reads from it. Only the booking
  assistant (feature 11) writes to it, to book appointments. The school programs aren't in Radius.
- **Sling**: the shift-scheduling app the center uses (getsling.com). Source of truth for employee
  time off and the published schedule. This app reads from it and writes shifts to it. Availability
  is a Premium feature this center doesn't have, so it's entered in the app instead (feature 3).
- **Appointment**: a student's booked session in Radius. Usually 60 minutes for elementary and
  middle school students and 90 minutes for high school, and usually the same length every time for
  a given student.
- **Online appointment**: an appointment taught over video (Mathnasium@home). The student is at home.
  The instructor can be at the center or working from home.
- **Remote shift**: a shift worked from home, for example to teach online appointments. Someone on a
  remote shift doesn't count toward who's at the center.
- **Visit**: one student's actual time at the center, from sign-in to sign-out, as recorded in Radius.
- **Unbooked visit**: a visit with no matching appointment.
- **Level**: how advanced a student's math is. Radius groups grades into levels in each center's
  settings. This center has Great Foundations (Pre K–K), Elementary (1–6), Middle (7–8) and High
  (9–12). Each instructor can teach up to some level.
- **School program**: teaching done off-site at a school (currently Valencia and Rio del Mar), staffed
  by the same employees. Not in Radius; set up in the app.
- **Supervisor**: the owner or an assistant center director. One of them must be at the center
  whenever it's open.
- **Teaching time vs. on-site time**: an employee can be at the center without teaching, for example
  doing admin work. Only teaching time counts toward instructor coverage.
- **Time block**: the unit the scheduler plans in. Proposed: 15 minutes, the same as Radius'
  calendar slots, since appointments start on any 15 minutes.
- **Coverage**: instructors needed vs. instructors scheduled in a time block.
- **Shift**: one continuous stretch of work for one employee in one place (the center, a school
  program, or remote), as published to Sling.
- **Draft**: a generated schedule that hasn't been published to Sling yet.
- **Break**: a paid 10-minute break during a shift of 4 hours or more.
- **Booking assistant**: the bot that answers parents' appointment requests by email and text
  (feature 11).

## What exists today

Login with Radius, linking Sling, the Radius and Sling views embedded in the app, and the AWS stack
(CloudFront, Lambda, DynamoDB) deployed with the CDK. `docs/ARCHITECTURE.md` describes how they work, along with the decisions made so
far.

This gives the Worker signed-in access to both Radius and Sling, which every feature below builds on.

Also built (2026-11-24), phases 1 and 2:

- **Demand tab**: booked demand per 15-minute block for a week, from Radius' appointments, levels
  and ratios, next to the people on Sling's schedule at the center. It also lists the week's time
  off and Sling shifts.
- **Center tab**: center setup (feature 1): opening hours, presence, shift and break rules, cadence,
  the Sling locations for the center and remote shifts, and the school programs with their
  sessions, instructors needed and drive time.
- **Roster tab**: the roster imported from Sling (feature 2), each person's details, and their
  availability and preferences (feature 3). Availability can be filled in from the shifts each
  person worked in Sling over the last 8 weeks.

Built 2026-11-24, phases 3 and 4: the **Draft tab** (features 6 and 7).

Built 2026-12-01, phase 6: the **Prediction tab** (feature 5): the week's predicted unbooked
visits and why, corrections per student, dates that change attendance, settings and an accuracy
check against past weeks. The Demand tab shows expected demand next to booked, and drafts use it.
Visit history is read from Radius when needed, not imported (decided 2026-12-01; see
`docs/ARCHITECTURE.md`).

Built 2026-12-03, phase 5: **sending drafts to Sling** (feature 8) from the Draft tab. The app's
shifts go in unpublished, with their Sling IDs recorded, so sending again updates or deletes them;
"Take out of Sling" deletes them. Also built: appointments left over from ended enrollments are
flagged (scheduled, from today on, for a student missing from Radius' active list), left out of
demand, and shown faded with a red "!" in the Demand tab's appointment list.

Built 2026-12-07: the Demand, Prediction and Draft tabs became one **Schedule tab**, with week and
day views, the draft's shifts (✓ where published in Sling as they are) or Sling's schedule alone,
and the prediction's details in a panel on it (see `docs/ARCHITECTURE.md`).

## Features

### 1. Center setup

The director configures the rules the scheduler uses:

- Operating hours for each day of the week.
- Presence rules: who must be at the center whenever it's open, for example "at least two
  employees, one of them a supervisor". Someone counts as present whether they're teaching, doing
  other work or on a break, but not while working remotely. (The director confirmed 2026-11-24 that
  two people on, one of them on a break, is fine.)
- Locations: the center, remote work, and each school program with its days, times and number of
  instructors needed (Valencia needs 2, Rio del Mar 3). The programs aren't in Radius, so they're only
  set up here. Also the travel time between locations, and a travel allowance for anyone who works
  from home and at the center on the same day.
- Shift rules: minimum and maximum shift length, maximum shifts per day, and time before the first
  appointment and after the last one for setup and cleanup.
- Break rule: a paid 10-minute break for anyone working 4 hours or more.
- Planning horizon and cadence. Employees should have their schedule at least 3 days before it
  starts. With weeks starting Monday (Sling's setting), the week is in Sling by Friday, so the draft
  is generated earlier, for example Wednesday, to leave time for review.
- How Radius and Sling line up: which Sling location and positions correspond to the center, remote
  work, the school programs and the center's roles.

The student-to-instructor ratio isn't entered here: the app reads it from Radius, where the center
already sets it. Radius' Center Settings has an in-center ratio and an online ratio for each level.
This center's are:

| Level | Grades | In-center | Online |
| --- | --- | --- | --- |
| Great Foundations | Pre K, K | 1:1 | 1:1 |
| Elementary | 1–6 | 4:1 | 3:1 |
| Middle | 7–8 | 4:1 | 3:1 |
| High | 9–12 | 3:1 | 2:1 |

Radius also has its own booking capacity (Scheduling → Default capacity): groups of days and hours,
each with a number of instructors (for example Monday and Wednesday, 1–6 PM, 3 instructors).
Radius multiplies that by the ratio to decide how many seats parents can book, so 3 instructors at
4:1 gives 12 seats. This is the center's guess at staffing, not the Sling schedule. If the app's
schedule staffs a time differently, the director may want this capacity updated to match.

How that capacity works, from Mathnasium's myMathnasium Center Admin Guide (October 2026):

- Each row has a name, days, a time range, delivery methods, a number of instructors (decimals
  allowed) and the session types its instructors can teach. Rows with different names that overlap
  add up. Rows with the same name that overlap don't: the most recently added one wins.
- A session type is "what an instructor can teach", and each grade range is assigned one. Standard
  covers elementary and middle school; High School, Great Foundations and Private are separate. The
  guide recommends separate rows for Great Foundations and Private so they don't use up the others'
  capacity.
- A row with both In-Center and Online checked shares its instructors between the two. Separate rows
  give each its own capacity. This matches question 22: one instructor can take both.
- Capacity can be by instructors (ratio-based, as here) or by seats (all ratios set to 1:1), chosen
  in Radius' Scheduling settings.
- Pods (Radius calls them groups) are optional sub-capacities where a student works with one
  instructor. Groups don't share capacity. Parents never see pods or instructors, only open times.
  This center doesn't use pods (confirmed 2026-11-24), so the app can ignore `PodLabel`.
- Times with no capacity can't be booked, so they work as drop-in times.
- The default capacity applies to every future week that hasn't been edited by hand. A week can be
  edited on its own, which is how capacity could follow each week's schedule (open question 27).
- Booking start times can be limited to :00, :15, :30 or :45 in Radius' Scheduling settings, and
  only franchise owners can open Radius Settings.

### 2. Employee roster

- Import employees from Sling (people, positions, locations) and keep the list in sync.
- Any employee can be scheduled, whatever their role (answered 2026-11-24).
- The director records what Sling doesn't have:
  - Role: owner, assistant center director, instructor, front desk. Presence rules use roles
    (for example "a supervisor on site").
  - Highest level they can teach (for example "up to middle school"), and other qualifications
    (SAT/ACT prep, can run assessments). Levels follow the student's grade (answered 2026-11-24).
  - Teaching limit, for people with other duties: the largest share of their time on site that
    should be teaching (for example Carol: 50% at most). The rest is on-site time for other work.
  - Assigned programs: the school programs each employee normally staffs. They're the default for
    that program; someone else covers only when they aren't available (decided 2026-11-24).
  - Remote work: whether they can work from home, for example to teach online appointments. Today
    everyone can, so this defaults to yes.
  - Priority or seniority, used to break ties.

### 3. Employee availability and preferences

**From Sling**, read fresh every time the app generates a schedule:

- **Time off**: approved time off blocks scheduling. Pending requests are shown to the director so
  they can decide before generating. Time off works on the free plan. Requests need approval.

**From the director**, in the app, for what Sling doesn't hold:

- **Availability**: the weekly windows each employee can work, entered in the app (decided
  2026-11-24). Sling only has it on Premium ("unavailability"; reading it on this center's free plan
  answers 402). To save typing, the app can suggest each person's windows from the shifts they've
  worked in Sling, for the director to confirm or correct. Availability can change over time, so
  each entry can have a start date (for example a new school term).
- **Hours**: minimum, preferred and maximum hours per week.
- **Preferences**: days or times an employee would like to work or avoid. Unlike availability, these
  are wishes the scheduler tries to honor, not hard limits.
- **Shift length preference**: for example "no shifts under 2 hours".
- **Work-from-home days**: days they'd rather work from home (for example Carol on Sundays and
  Wednesdays). On those days the scheduler only puts them at the center if nobody else can cover.

Before generating, the app flags employees with no availability entered, so the director can check
with them.

### 4. Demand

**At the center** (from Radius):

- Read the appointments for the planning horizon from Radius. Appointment Management's data request
  returns any date range at once, with each appointment's grade, session type, delivery method,
  status and length. The calendar's `/Scheduling/CalendarData` returns one day. See "Radius
  endpoints found so far".
- Count in-center students in each time block by level, and convert that to instructors needed at
  each level using the ratio from Radius. For example, four high school students need enough
  instructors who can teach high school, not just enough instructors. Each appointment carries the
  student's grade, which maps to a level through the center's grade ranges.
- Appointments are usually 60 minutes for elementary and middle school and 90 for high school, and
  usually the same length each time for a given student. They start on any 15 minutes (Radius'
  calendar counts seats in 15-minute slots), so the scheduler plans in 15-minute blocks.
- Account for appointments that need specific skills (assessments, test prep).
- Skip appointments left over from ended enrollments. Radius doesn't cancel a student's future
  recurring appointments when their enrollment ends: staff have to remove them by hand. Until
  Mathnasium's planned fix ships, those appointments look like real demand. Built 2026-12-03: a
  scheduled appointment for a student missing from Radius' active list is flagged and not counted.
  Still possible: checking each appointment's enrollment (`/Scheduling/CalendarData` has
  `EnrollmentId`), for a student who ended one enrollment but has another.
- Add the students predicted to come without an appointment (feature 5). Most students book, so
  booked appointments are most of the demand and the prediction fills in the rest.
- Add the presence rules on top: two employees, one of them a supervisor, whenever the center is
  open, even if no students are booked.

**Online** (from Radius): online appointments are counted the same way, by level, but separately.
They don't need anyone at the center: an instructor at the center can take them alongside
in-center students (answered 2026-11-24), or someone on a remote shift. Each appointment has a delivery method ("In-Center" or "Online"), and online students
use the online ratio, which is lower. In a mixed group each student uses up their own ratio's share
of an instructor (in center 1/4, online 1/3 for elementary), up to one instructor in total (decided
2026-11-24). Online appointments are rare today: 13 of about 3,400 between
June and November 2026.

**School programs** (off-site): each program's days, times and instructors needed come from center
setup (Valencia needs 2, Rio del Mar 3). This demand is fixed, not predicted. Each program has
assigned employees who staff it by default (roster).

### 5. Predicted attendance

Most students book appointments, but some don't and still come in on a predictable pattern, for
example every Tuesday and Thursday after school. The app predicts them from their history of signing
in and out. This corrects booked demand rather than replacing it, so the scheduler is useful before
prediction exists.

- **History**: Radius' Student Attendance Report (`/StudentAttendanceMonthlyReport`) has one row per
  visit: student, date, arrival time, departure time, length and delivery (in-center or @home), for
  any date range. Visits don't record the instructor. The app reads the data behind that report
  when it needs it, for the weeks it learns from (decided 2026-12-01: not imported or stored). This center's history starts on
  2023-01-03: about 16,400 visits so far, roughly 4,700 a year. See "Radius endpoints found so far".
- **Find unbooked visits** (decided 2026-12-01: a visit on a day without a scheduled or attended
  appointment). Radius seems to mark them already. Appointment Management lists entries
  with the status "Drop-In", with no pod assigned, which look like check-ins without a booking.
  Confirm this with the director. Other statuses are Scheduled, Attended, Cancelled, Late cancelled
  and No show, so no-shows are marked too. Matching visits to appointments is the fallback.
- **Learn each student's pattern**: for each weekday, how likely the student is to come, when they
  usually arrive and how long they stay. Length is usually the same each visit, and follows grade
  (60 minutes, 90 for high school) when there's little history. Recent weeks count more than old ones, so a student who stops
  coming fades out instead of being predicted forever.
- **Predict a week**: for each time block, expected students = booked appointments + the chance that
  each regular unbooked student is there. A student who has an appointment that day is counted once,
  through the appointment.
- **Calendar effects**: school holidays, center closures and seasons (summer, exam time) change who
  comes. The director can mark these dates. Later, the history can reveal them on its own.
- **Show and override**: show demand split into booked and predicted. List the students behind each
  prediction with how confident it is, and let the director correct it (for example "comes
  Wednesdays now" or "has stopped coming").
- **Check accuracy**: compare predicted and actual attendance, for past weeks and then every week,
  and show the difference, so the director knows how much to trust the predictions.
- **Booked appointments, too**: the same history shows which students often miss appointments, or
  stay longer or shorter than booked. Predictions can adjust for that.
- **Sessions left this month**: Radius tracks how many sessions each student has left in the month
  (the check-in screen's "Remaining Sessions"). A student with many left near the end of the month is
  more likely to come; one with none left is unlikely to.

**Approach:** start with simple per-student weekday frequencies, weighted toward recent weeks. Only
try something more complex if the accuracy checks show it's needed.

**Improvements proposed 2026-12-21**, measured with `bun run predict-bench` (see
`docs/ARCHITECTURE.md`, "Predicted attendance"). Then: error per block 1.389 over the 14 weeks
from 2026-09-13, leaning −0.41 (too few), with 575 unbooked visits come and 417 expected; most of
the error in weeks with few bookings known by the Wednesday before.

1. **A prediction benchmark** that checks past weeks under variants offline. Done 2026-12-21.
2. **Pickup**: scale each day's unbooked visits to how many usually come on top of the bookings
   known that far ahead. Done 2026-12-21: 1.362, leaning −0.12.
3. **Miss rates by how far ahead a booking was made**. Tried 2026-12-21 and left out: the center's
   misses rise from 14% to 38% with the booking's age, but each student's own rate already
   covers it.
4. **Each week as a quota**: a student's unbooked visits as their usual days a week less the
   week's bookings, over their weekdays by how often they come on each, instead of independent
   weekdays under a cap. Done 2026-12-21: 1.362, leaning −0.01, and expects students who always
   book late before they book.
5. **Calibration from past weeks**: map predicted chances to how often they came true in the
   accuracy check's bins. Tried 2026-12-22 and left out: booked chances run about 6% high, but
   lowering them (1.343 to 1.336) leaves the prediction leaning toward too few (−0.09 to −0.22).
6. **School calendars**: read the local districts' calendars (breaks, and early-release days,
   which move arrivals earlier) instead of marking dates by hand. Done 2026-12-22 for Pajaro
   Valley Unified and Soquel Union 2026-27 (about half the students), with each student's school
   from Radius: 1.365 to 1.343. Add the next school year's calendars each summer. Moving arrivals
   on minimum days is built but off: re-measure after the spring's conference weeks.
7. **New students**: expect students active in Radius with no visits yet at the center's rates
   for their grade and enrollment. Done 2026-12-22 for new students with a booking this week, on
   the week's other days (with school calendars, 1.343 to 1.339); not for active students with no
   booking, which did worse even knowing who would start.

Not worth it yet: more tuning of history length, half-life or imagined days (flat, 1.36–1.44),
and a learned model over student-days (about 16 weeks of booked history since July 2026, and the
explanations would be lost). The constants tuned before pickup (`PRIOR_DAYS`, `WEEKLY_ROOM`,
`MISS_PULL`, `minChance`) were measured again with it on 2026-12-21: none better.

### 6. Schedule generation

Builds a draft from the demand, the employees' availability and preferences, and the center rules.

**Hard constraints** (never broken):

- Only schedule an employee inside their availability and outside their time off.
- Stay within each employee's maximum hours, and within shift length limits.
- Only assign work that needs a qualification to qualified employees. An instructor only counts
  toward students at levels they can teach.
- Keep at least two employees at the center whenever it's open, at least one of them a supervisor.
  People on a remote shift don't count; people on a break do.
- Students at the center are covered only by instructors at the center. Online students can be
  covered by instructors at the center or on a remote shift.
- Only give remote shifts to employees who can work remotely.
- Leave travel time when someone works in two places on the same day (the center, a school program,
  or home).

**Soft goals** (weighed against each other):

- Cover every time block at every level. Understaffing costs much more than overstaffing. Predicted
  students are staffed for at their expected number, with no extra margin for whether they come
  (decided 2026-11-24). For when they arrive and leave, each block gets a margin to be 90% sure
  (decided 2026-12-08, a setting).
- Get each employee close to their preferred hours, and at least their minimum.
- Honor preferred and avoided times.
- Spread hours, and unpopular shifts, fairly.
- Stay consistent with previous weeks (same people on the same days), so schedules are predictable.
- Prefer fewer, longer shifts over fragmented ones.
- Keep each employee's teaching within their teaching limit, so people with other duties have time
  for them.
- Staff each school program with its assigned employees whenever they're available. Someone else
  covers a program session only when an assigned employee can't (unavailable, time off, or a hard
  rule), so this outweighs hour and time preferences.
- When someone is needed only for online students, give them a remote shift instead of bringing them
  to the center. Online students go to instructors already at the center first, if they have room.
  Anyone can work remotely.
- Honor work-from-home days, and avoid splitting a day between home and the center. Work-from-home
  days are for admin work: don't give that person online students on those days.
- Give everyone working 4 hours or more a paid 10-minute break, timed so the instructors still
  teaching meet the ratio. The person on a break still counts toward the two-person minimum, so the
  scheduler doesn't add a third person just for breaks. A break can only be missed when the ratio
  can't be met without that person; report those.

**Output:**

- Draft shifts for each employee. Each shift says where it is (the center, a school program, or
  remote), which parts are teaching and which are other work, and when the break is.
- A coverage report: needed vs. scheduled for every time block, with each gap explained (for example
  "nobody available Tue 6:30–7:00 pm"). It also lists breaks that couldn't fit.
- For each employee: scheduled hours vs. preferred hours, and which preferences couldn't be met.

**Approach (decided 2026-11-24, built):** an integer program solved with HiGHS (npm `highs`), instead of
starting with a greedy heuristic. See "Draft schedules" in docs/ARCHITECTURE.md for the model. A test on a synthetic week (`spikes/highs/`) solved it to the
optimum in about a second, in the Workers runtime, using 44 MB. Shifts are written in the compact
form (working or not per person and block, plus where each shift starts): listing every possible
shift took 230–270 MB and several seconds. On Lambda the limits are 15 minutes and up to 10 GB, so
either form fits; the compact one is still faster. A greedy heuristic stays the fallback.

#### Session write-ups (built 2026-12-09, not yet compared on real weeks)

After each session the instructor writes a summary, which takes 2–5 minutes. It can be done while
teaching a light load (one student), but often waits until the instructor is done tutoring. Today
drafts don't count this time, so a shift can end as its last students leave, with write-ups still to
do.

**Decided 2026-12-09:** write-ups are per tutor. Each instructor writes up their own students, so
spare time on someone else's shift doesn't help. Visits don't record the instructor (open question
6), and the model doesn't assign students to people anyway: teaching is continuous instructors per
level. So the model uses a stand-in: **each person's write-up backlog grows with how much they
teach, and has to be cleared by the end of their shift.**

**Size:** at an in-center elementary ratio of 1:4 and 60-minute stays, each visit takes 15
instructor-minutes of teaching, and a 3.5-minute write-up adds about 23% to that. A 90-minute high
school visit adds about 12%. Much of this fits in time that's already spare, because staffing rounds
up to whole people. What doesn't fit lands at the end of a rush and at each shift's end.

**Expected effects on drafts:**

- At the peak, about the same number of people: writing waits until after the rush rather than
  bringing in an extra person.
- After a rush, headcount drops more slowly: everyone who taught stays long enough to clear their own
  backlog. Because of 15-minute blocks, a few minutes of leftover write-ups can cost a whole block.
- At shift changes, more overlap. Near the end of their shift, the person leaving teaches less to
  leave time for write-ups, so the next person starts a little earlier.
- Somewhat fewer, longer shifts, since every shift end has a backlog to clear. Short shifts placed
  only to cover a rush cost relatively more.
- The tutor of a private session can't write during it, so the private's write-up comes right after
  it.

**Setting:** `writeUpMinutes` on the Center tab: minutes of write-up per visit. The default is 3.5
(decided 2026-12-09); 0 turns the feature off and gives today's drafts.

**Model changes** (`server/scheduler.ts`), for each person `i`, day `d` and block `t` where they can
teach:

1. **Writing**, `wu_i_d_t` (continuous, 0 to 1, a share of the block). It shares the person's
   capacity with teaching: the existing row `teaching ≤ on + rm` becomes `teaching + wu ≤ on + rm`
   (≤ 1 on a fixed shift). People on a remote shift can write too.
2. **Write-up rate**: minutes of write-up per instructor-minute of teaching, worked out before solving
   for each day, level and place (in center or online). It's `writeUpMinutes × expected visits ÷
   (instructors needed, summed over the day's blocks, × 15)`. Expected visits are booked appointments
   weighted by their chance of coming, plus predicted unbooked visits. `server/demand.ts` has these
   before it turns them into instructors per block. The instructors needed include the arrival
   margin, so the day's total comes out right when teaching just meets the need. Privates don't need
   a rate: we know who teaches each one, so `writeUpMinutes × its chance` goes on that person's
   backlog in the private's last block.
3. **Backlog**, `bl_i_d_t` (continuous, ≥ 0, in minutes): `bl_t = bl_(t-1) + 15 × Σ rate × teaching_t
   + private write-ups ending at t − 15 × wu_t`.
4. **Cleared by the end of each shift**: `bl_t ≤ M × (on + rm in block t+1) + wl_i_d_t`. Here `M` is
   the most the person could have built up by `t`, and `wl` is slack for write-ups left undone, which
   costs `W.writeUpLeft` per minute. In the next block a fixed shift is a constant 1, and a person
   leaving for a school program is 0, so the backlog is cleared before they go. That fits the "no
   wait between a program and a center shift" rule. The day's last block always has to be clear.
5. **Idle time counts writing as work.** The idle row becomes `people working − idle ≤ instructors
   needed for the students (not rounded up) + Σ wu`. Without writing, this only adds a constant: the
   people that coverage and the people-on-site rule require cost the same in every draft, and an
   extra person still costs `W.idle` (20) per block. With writing, a person staying a block to write
   pays idle cost only for the part of the block left unused. The 15-minute rounding cost is then
   real and visible. Writing during the spare time left by rounding becomes cheaper than writing
   later, which matches what instructors do with a light load.
6. **Weight**: `W.writeUpLeft` = 10 per minute (150 per block). That's more than lengthening a shift
   by a block to clear it (at most about 21: labor plus idle), and far less than a block short of an
   instructor (1000). Coverage comes first, then write-ups, then idle time.
7. **Teaching limits count writing** (decided 2026-12-09). Writing goes into the person's teaching
   terms, so `teaching + wu` stays within their teaching limit. The limit is there to keep time free
   for other duties, and write-up time uses that time up as much as teaching does.

**Output and checking:**

- Each `DraftShift` gets `writeUpMinutes` (time spent writing) and `writeUpLeftMinutes` (from `wl`).
  Leftover write-ups become one of the shift's `issues` ("ends with about 8 minutes of write-ups
  left").
- The coverage report gets, per block, the write-up minutes done and the backlog across everyone.
- Edited drafts are checked by the same model (`draftNew` false), so shortening a shift by hand
  reports the write-ups left at its end.
- Sling shifts that are already fixed can't grow, so their leftover backlog is a constant cost,
  reported the same way.

**Not changed:** breaks are still placed after solving. A 10-minute break placed in a block where the
person was writing pushes about that much write-up time later, and the draft won't show it. Break
placement can avoid blocks with writing if that proves to matter. School program sessions do have
write-ups, but their shift times already include them (decided 2026-12-09), so program shifts stay
as they are and add nothing to anyone's backlog.

**Known limits of the stand-in:**

- Backlog grows while a student is taught, not when they leave. So the model can expect part of a
  student's write-up to be done during their own session, and underestimate the backlog at a shift's
  end. If drafts end shifts too early, delay the growth by a few blocks (about half a typical stay),
  which is still linear.
- Nothing stops a write-up from waiting hours, as long as it's done before the shift ends. If that's
  unrealistic, add `writeUpWithinMinutes`: the backlog at `t` can't exceed what the person generated
  in the last k blocks.
- How teaching is split between people at the same time is still continuous and up to the solver. So
  the per-tutor backlog is as realistic as that split, which in practice is decided on the floor.

**Risk: solve time.** This adds two continuous variables per person per block, and the big-M rows in
step 4 weaken the relaxation. Measure a real week against the 25-second limit before building
further. If it's too slow, clear the backlog per day instead of per shift (one row per person and
day), which keeps most of the effect at the end of the day.

**Steps:** the setting and rate (1–2), the model (3–7), output and edit checking (all built
2026-12-09, recorded in docs/ARCHITECTURE.md), then a comparison on real weeks with the setting at 0
and at 3.5: hours, headcount per block and solve time (not done yet).

#### Assessments and parent-teacher conferences (planned and built 2026-12-09)

**Built 2026-12-09** (steps 1–6, 8 and 9), as described in docs/ARCHITECTURE.md, with these
differences from the plan below: only the child's name is looked up, among Radius' active students
(the attendance list), since only "active or not" matters and the guardian's name can't change that;
Radius' leads list isn't read. An event that's neither titled nor a booking is "other" and isn't
staffed (changed 2026-12-09: the calendar holds other events too), instead of an assessment with a
warning. Not done yet from step 0: checking a real `.ics` (descriptions are
handled both as plain text and as HTML) and the Student Report's active field, which isn't needed
now.

Assessments and parent-teacher conferences are booked in a Google Calendar, not in Radius, so drafts
don't know about them today. The "Runs assessments" checkbox on the Roster tab is saved but nothing
uses it.

**Decided 2026-12-09:**

- The app reads the calendar through its **secret iCal address**, which the director pastes into the
  Center tab. No Google Cloud project and no Google sign-in. The address is a credential (anyone with
  it can read every event), so it's stored encrypted and never sent back to the browser.
- **Each event is an assessment or a conference.** A title that says which ("Parent Conference - …",
  "Mathnasium Assessment - …") decides it. Otherwise the child's and guardian's names in the event
  are looked up in Radius: an active student means a parent-teacher conference; anyone else (a lead,
  a former student, or no match) means an assessment.
- A new roster checkbox, **"Runs conferences"**, next to "Runs assessments". Only people with the
  matching checkbox can take an event.
- Each event takes **one person's full attention**, with a **15-minute buffer before and after**.
  During it they teach nobody else and get no break, like a private session.
- They're **never online**, and **never also a Radius appointment**, so nothing is counted twice.
- They're **booked far enough ahead** that the calendar covers the week being drafted. There's no
  prediction: the calendar is read for the draft's week only.

**How it fits:** an event is staffed like a private session (built 2026-12-08). One binary per
qualified person, the person is on site for the whole time, it fills their teaching capacity, and an
unstaffed event is short a whole person for every block it spans. Two things change: eligibility
comes from the roster checkbox instead of the student's level, and the 15-minute buffers are added.

##### Steps

**0. Before building: find out what Radius and the calendar actually hold.**

- **Event format** (seen 2026-12-09 in three events; the calendar is "Mathnasium of Aptos"). Three
  kinds so far:
  - **"Parent Conference - First Last"**, typed by hand (30 minutes in the example), no description.
    The name may be the child's or the parent's.
  - **"Mathnasium Assessment - First Last"**, typed by hand (60 minutes), no description.
  - **"[CONFIRMED] Appointment Booked:"**, made by an online booking form (60 minutes). The title
    names nobody; the description holds `key: value` lines: `Name:` (may be empty), `Phone:`,
    `Email:`, `Created:`, `Client Timezone:`, `Start Time:`, `Duration:`, `Appointment Type:` (empty in
    the example), `child_name:`, `guardian_name:`, `child_grade_dropdown:` and `radid:` (`aptos`).
  A cancelled booking stays on the calendar with `[NOT COMING]` in its title (seen 2026-12-09).
  Still to check in the raw `.ics`: whether descriptions come as plain text or HTML (`<br>`).
- **Radius' leads.** No leads request has been captured yet. Open Radius' leads list through the app's
  Radius proxy, capture the grid request it makes (path, body, fields: lead ID, child's and guardian's
  names, status), and add it to "Radius endpoints found so far". The Student Report
  (`/StudentReport/StudentReport_Read`, already read for siblings) has the guardians and enrollment
  status for students; check which field says "active", and that it agrees with the attendance list
  (`/Attendance/StudentAttendances_Read`), which the app already treats as the active list.

**1. Link the calendar (Center tab).**

- `src/CenterSetup.tsx`: an "Assessment calendar" block with a field for the secret iCal address and,
  once linked, the status instead of the address: when it was linked, when it was last read, and how
  many events the next four weeks hold. Buttons to replace the address or unlink it. A line explains
  where to find the address in Google Calendar (Settings, the calendar, Integrate calendar, Secret
  address in iCal format), and to use Reset there if it leaks.
- `server/setup.ts`, new routes under `/api/setup` (already covered by `SERVER_PATHS` and
  CloudFront's `/api/*`):
  - `GET /api/setup/assessment-calendar`: `{ linked, linkedAt, lastReadAt, upcoming }`, never the URL.
  - `PUT /api/setup/assessment-calendar` `{ url }`: only `https://calendar.google.com/calendar/ical/…/private-….ics`
    is accepted, so the server can't be pointed anywhere else. The server reads it once and saves it
    only if it parses as a calendar, so a wrong paste is caught right away.
  - `DELETE /api/setup/assessment-calendar`: unlinks.
- `server/db.ts`: a new item, `keys.assessmentCalendar()` = `CENTER` / `ASSESSMENT_CALENDAR`, with
  `ciphertext`, `iv`, `linkedAt` and `lastReadAt`.
- Encrypted with `RADIUS_CREDENTIAL_KEY` through `encryptPassword()` in `server/crypto.ts`, with a fixed
  label (`assessment-calendar`) as the additional data, so the ciphertext can't be moved to another
  item. No new secret in SSM, and nothing to set up per stage beyond pasting the address. If the key
  changes, the director pastes the address again, as with the Sling password.

**2. Read the calendar** (`server/assessmentCalendar.ts`, new).

- Fetch the `.ics` with a timeout and a size limit. Parse it with ical.js (`/kewisch/ical.js`): it
  expands repeating events with their exceptions and deleted dates (`RecurExpansion`, `RECURRENCE-ID`,
  `EXDATE`) and converts time zones. Check the latest stable version before pinning it.
- Out: the events overlapping the requested dates, in center time: `{ uid, date, start, minutes,
  title, description }`. All-day events and `STATUS:CANCELLED` ones are skipped. An event with no end
  time throws, like Radius data with unexpected shapes.
- Cached in memory for a few minutes, like Radius reads, since the Schedule tab and drafts read it on
  each load.
- If the calendar is linked but can't be read (address reset, Google down), the draft fails with a
  message saying so and pointing to the Center tab. A draft that silently left out every assessment
  would look fine and be wrong.

**3. Decide each event's kind** (pure, in the same module, so it can be checked on saved samples),
in this order:

1. **The title says so.** "Parent Conference" or "Conference" → **conference**; "Assessment" →
   **assessment** (case-insensitive, anywhere in the title). No Radius lookup is needed: the name
   after " - " is kept only as the event's label.
2. **A booking-form event** ("Appointment Booked", or a description with `child_name:`): read
   `child_name` and `guardian_name` from the description's `key: value` lines (tags stripped first,
   if descriptions are HTML). Look them up in Radius:
   - Matches an **active student** → **conference**.
   - Anything else (a **lead**, a **former student**, **no match** or **several matches**) →
     **assessment** (decided 2026-12-09). No match and several matches also add a warning on the
     draft naming the event, since a misspelled current student would otherwise be planned as an
     assessment.
3. **Anything else** on the calendar (another title, no `child_name`) → **assessment**, with a warning
   naming the event, so a new kind of event is noticed rather than guessed at.

- An event with `[NOT COMING]` in its title is skipped first, before any of the above: the booking
  form marks cancellations that way. Matching is case-insensitive and anywhere in the title, in case
  it's added to the hand-typed events too.
- An event whose `radid:` is something other than `aptos` adds a warning (another center's booking
  on this calendar) but is still counted.
- Names are compared after normalizing case, accents, punctuation and extra spaces, first and last
  name in either order. A child match needs first and last name; the guardian's name decides between
  two children with the same name.
- Since the lookup only has to tell active students apart from everyone else, the Student Report
  (active students with their guardians) may be enough, and Radius' leads list isn't needed at all.
  Step 0's check of the leads list is then only to confirm that.
- Nothing else from the description is read. Phone, email and the booking's other fields are never
  stored or shown.
- **Director's correction:** the draft's event list lets the director set an event to assessment or
  conference. It's stored by the event's `uid` and date (`CENTER` / `EVENT_KIND#<uid>#<date>`) and wins
  over the match. Like the other per-student corrections, it holds no names.
- Only the student or lead ID and the outcome are kept from Radius. Names go into the draft's stored
  input only as the event's own title, as private sessions already store the student's name.

**4. Roster.**

- `server/roster.ts`, `src/api.ts`, `src/Roster.tsx`: add `conferences: boolean` next to
  `assessments`, labelled "Runs conferences". Both start off for employees imported from Sling.
- If nobody has a checkbox and the week has an event of that kind, the draft warns once ("Nobody on
  the roster runs assessments") instead of only showing every event as short.

**5. Demand** (`server/demand.ts`).

- A new item, `StaffedEvent`: `{ uid, kind: "assessment" | "conference", title, date, start,
  minutes }`. `start` and `minutes` include the buffers, rounded out to whole 15-minute blocks; the
  event's own times are kept for display.
- Events don't add students or ratio demand. They're listed on their own, like `privateSessions`.
- The day's planning window (`appointmentWindow` and the `day` range in `server/draftApi.ts`) grows to
  include events, so an assessment before opening gets blocks, as early privates do.

**6. Scheduler** (`server/scheduler.ts`), alongside privates:

- For each event and each person with the matching checkbox who could be at the center for every
  block of it (event and buffers): a binary `ev_i_<key>`, linked to `on` for each block. Not offered
  on work-from-home days or remote shifts: events are in person.
- At most one event per person at a time, **buffers included** (decided 2026-12-09: buffers don't
  overlap). Each person's events, from the start of the buffer before to the end of the buffer
  after, can't overlap each other or their privates, so back-to-back events need two people or 30
  minutes between them.
- The event fills their capacity: `teaching + writing + events ≤ on`, so it's the same row as privates.
- No write-up afterwards (no tutoring session to write up).
- Each event: `Σ ev ≥ 1 − short`, with the shortfall costing `W.shortInstructor` per block, as for
  privates.
- The person counts toward people on site and, if a supervisor, toward the supervisor rule (decided
  2026-12-09). No break is placed during an event.
- Fixed Sling shifts can take events, as they can take privates.

**7. Answered 2026-12-09:**

- Unmatched or ambiguous events count as assessments, with a warning.
- A former student who's no longer active and isn't a lead counts as an assessment.
- A supervisor running a conference or assessment still counts as the supervisor on site.
- Buffers don't overlap: back-to-back events need two people or a 30-minute gap.

**8. Output and views.**

- Draft: `events?: EventStaffing[]` (kind, title, times, who runs it, or short), stored with the
  draft. `StoredInput` gets `events?: StaffedEvent[]`; drafts saved before have none, so edits to them
  check as before. Manual edits are checked against the stored events, as with privates.
- Draft tab: the week's assessments and conferences with who runs each, short ones highlighted, and
  the kind switch from step 3.
- Schedule tab day view: events shown as their own bars (with buffers shaded), so the director sees
  them next to appointments.

**9. Docs.** docs/ARCHITECTURE.md: a decision row (Google Calendar read through the secret iCal
address, stored encrypted), the reading and matching in "Reading Radius and Sling" (renamed to
include Google), the scheduler rows next to private sessions, and the new item in "Database".
"Radius endpoints found so far": the leads request. Roadmap: this feature's status.

**Order:** 0, then 1–2 (linking and reading, shown in the Center tab's count), 3 with 4, then 5–6,
then 8. Each step leaves the app working; until step 6 lands, events are read and shown but don't
change drafts.

#### One instructor per visit, and cutting stays at the booked end (planned 2026-12-11; cuts shelved 2026-12-14)

Two changes the director asked for on 2026-12-11:

1. **One instructor per visit.** Drafts should leave each student able to stay with one instructor
   for their whole visit. One switch is moderately avoided; more than one is strongly avoided.
   Someone covering during another instructor's break doesn't count as a switch.
2. **Cutting a stay at the booked end.** Drafts may plan for a booked student to leave at their
   appointment's end time, instead of staying as long as they usually do, when that saves more than
   it costs. Each appointment cut this way gets a warning on the Schedule tab.

**Why the model has to change.** Teaching is continuous instructors per level per block, so no
student belongs to anyone: a shift that ends at 5:00 while its students stay until 5:30 costs
nothing today, as long as someone else has room at 5:00. And demand reaches the solver as counts per
block (`DemandDay`), so it can't tell which part of a block is a booked student staying past their
booking. Both need a little more of the week's visits in the solver's inputs.

##### Part 1: one instructor per visit

**Stay groups.** Visits with the same day, place (center or online), level, first block and last
block are one *stay group*: their students arrive and leave together, so the model can treat them
as one. Booked appointments count by the chance the student comes and predicted unbooked visits by
theirs, as in expected demand. Privates are left out (one instructor already has each for the whole
session), and so is the arrival margin (it's room for timing, not students). A new pure helper in
`server/demand.ts`, `stayGroups()`, builds them from the same occupancy list as `demandFrom()`, and
`server/draftApi.ts` stores them with the inputs as `stays?: StayGroup[]` (`{ date, online, levelId,
first, last, students }`): counts only, no student IDs or names. Drafts saved before have none and
get no continuity, as now. A group needs `n = students ÷ ratio` instructors.

**Who has each student**: a layer over the teaching variables, which stay as they are, so coverage,
the two tiers of shortfall, write-ups, teaching limits and idle time don't change. For each group,
each block of it, and each person who can teach its level and could be there (at the center for an
in-center group; at the center or remote for an online one):

1. `ha_i_g_t` (continuous, ≥ 0): the share of the group, in instructors, that has been with person
   i since it arrived. It can only shrink, `ha_t ≤ ha_(t−1)`: nobody gains a student mid-visit
   without that student switching.
2. `hb_i_g_t` (continuous, ≥ 0): the share with person i that has switched at least once. It's 0 in
   the group's first block.
3. `hn_g_t` (continuous, ≥ 0): the share with nobody.
4. Every student is somewhere: `Σ_i (ha + hb) + hn = n` in each block of the group.

**Counting switches.** A share that leaves its first instructor is a first switch. Since `ha` only
shrinks, a group's first switches are `Σ_i ha_first − Σ_i ha_last` (in instructors; times the ratio,
in students). A share that leaves a later instructor is another switch: `sw2_i_g_t ≥ hb_(t−1) −
hb_t`. First switches cost `W.switchOnce` per student, later ones `W.switchAgain`. With students as
continuous shares, this is the fewest switches the floor could manage with the shifts drafted, and
it never counts a student's second switch as a first.

**Linking it to teaching.** Per person, level, place and block, a person's students are ones they
teach: `Σ_g (ha + hb) ≤ tc (or to) + cv_i_l_t`. `cv` is the break cover, with `Σ_l cv_i_l_t ≤` the
person's break share of the block (`breakOf`). So on a break someone keeps their students while the
others teach them, and the others' extra teaching doesn't make the students theirs: a break cover is
never a switch. Teaching, writing and the break share the person's time, so someone writing has room
for fewer students. A tutor finishing write-ups can then hand students on, a trade-off the costs
decide.

**Nobody has a student only when the block is short**: per level, place and block,
`Σ_g hn_g_t ≤ sc + sm` (`so` online). It costs nothing beyond the shortfall already paid, and it
can't be used to dodge a switch.

So a switch is counted when a student's instructor leaves while the student stays: their shift ends,
they leave for a school program, they take a private or an event, or they move between the center
and a remote shift. Students arriving or leaving, and breaks, aren't switches.

**Costs** (`server/costs.ts`, a new "Students" group):

- `switchOnce`, "A student switching instructors": 10 per student, by the chance they come. Keeping
  the leaving instructor one more block that nobody else needs costs about 21 (labor plus idle
  time), so that's worth it to save three students a switch, not one or two.
- `switchAgain`, "A student switching again": 50 per switch after the first, more than two blocks of
  an idle extra person. Far below a block short an instructor (1000, so 250 per student at 4:1), so
  coverage still comes first.
- With both at 0, the layer is left out of the model.

**Output.**

- Coverage blocks: `switches?: { first, again }`, the students switching in the block. The day
  view's block details say so ("about 2 students switch instructors").
- Shifts: `handsOn?: number`, the students the person hands on to someone else before those
  students leave, in the shift's hover text. It isn't one of the shift's issues: it's a trade-off,
  not a broken rule.
- Draft notes: the week's totals ("About 4 students are expected to switch instructors once, 0.3
  more than once").
- Edited drafts are checked with the same layer (`draftNew` off), so shortening a shift by hand
  reports the switches it causes.

The model decides how many in each group switch, not which student, so a student's own bar gets no
mark.

**Known limits.**

- A student counts in every block they overlap, as demand counts them, so an instructor leaving at
  5:00 hands on a student who leaves at 5:05. The cost then favours staying the block, which
  coverage needs anyway.
- Nobody has the arrival margin's students: the margin is room for timing, not students.

**Risk: solve time.** About three continuous variables per person, group and block: roughly 40
groups a day, 5 blocks each and 8 people who could have them is 5,000 a day, 35,000 a week. The
first solve of the week of 2026-12-21 takes 26.5 of its 115 seconds today. Measure it on that
week's downloaded inputs before building further. If it's too slow, in this order: leave out groups
under 0.2 students (unlikely walk-ins still count as demand, just not for switches); pool `hb` per
group instead of per person, charging the group's switches beyond `n` at `switchAgain` (fewer
variables, and a lower bound on second switches); count first switches only.

**Later, if wanted:** the write-up backlog could grow with the students a person has (`ha + hb`)
instead of with what they teach, so a student's tutor writes their write-up, not whoever covered a
break. That's closer to "write-ups are per tutor" (decided 2026-12-09). Not part of the first
version.

##### Part 2: cutting a stay at the booked end

**Shelved 2026-12-14: measured, it saves too little to build.** The upper bound was measured
before building anything. Each week was solved twice from its draft export, with demand rebuilt
from the raw forecast (`GET /api/prediction/raw`, added for this, reads only): once as drafts
build it, and once with every scheduled booking cut at its booked end at no cost. A cut removed
both its usual time past the booking and its margin timings past it. Both solves of a week ran at
once, for 240 seconds each, with Sling ignored and each export's locked shifts. The rebuilt
demand for 2026-12-21 matched its export's (20.9 instructor-hours).

| Week | Bookings that usually stay past their end | Need (instructor-hours) | Center hours | Shifts | Short (instructor-blocks) |
| --- | --- | --- | --- | --- | --- |
| 2026-12-14 | 22 of 90 (130 expected minutes) | 35.6 → 32.1 | 69 → 68 | 31 → 31 | 0.31 → 0.16 |
| 2026-12-21 | 10 of 39 (54 expected minutes) | 20.9 → 19.5 | 38.5 → 38.5 | 9 → 9 | 0.66 → 0.41 |

The need removed is spread thinly over blocks that are staffed anyway. In 2026-12-14, 14 blocks
needed one fewer whole instructor, which only let five shifts end (or start) 15 minutes sooner.
No shift went away, and 2026-12-21's shifts didn't change. One hour is within the variation
between 240-second solves. With the planned cost, cutting all 22 of 2026-12-14's would cost about
880 against about 125 of labor and shortfall saved, so the solver would choose very few cuts,
each with a warning for the director to act on. Revisit only if bookings start running well past
their end (longer usual stays, or a busier evening where a late student decides a whole shift).
The design below is kept for that case.

**What's cut.** In expected demand, a scheduled booking is placed where the student usually is:
moved by their usual arrival and stretched by their usual stay (`adjustBooked`), and the arrival
margin covers their other timings, some of them past the booking. A cut means the center has the
student leave at the booking's end: the draft staffs neither their expected time past it nor the
margin's part past it.

**Which appointments can be cut**: scheduled bookings, privates included (decided 2026-12-11), in
expected demand (booked demand has nothing past the booking), whose expected stay or margin timings
reach a block past the booked end's block. Privates have no margin, so for them it's the expected
stay alone. Siblings (one Radius account) with the same booked end that day share one cut,
as a family leaves together. A Center tab setting, "Cut stays at the booked end when it saves
enough" (`cutAtBookedEnd`), turns cuts off.

**Inputs.** `BookedExpectation` (`server/prediction.ts`) gets its booking's own start and end. For
each appointment that can be cut, `server/draftApi.ts` stores a `Cuttable` with the inputs: a key
(`<student ID>|<date>|<booked start>`, as Radius gives no appointment ID), the date, booked start and
end, expected end, place, level, chance and family, and two lists of blocks past the booked end: the
students its expected stay adds there (`over`), and its share of the margin (`margin`, in
instructors). No names: the Schedule tab has them from Radius, as now.

**Its share of the margin.** The margin is a quantile of a sum, not a sum per student, so it's worked
out twice: as now, and with every cuttable appointment's timings cut at its booked end (the spread's
`to`). The difference in each block is what cutting them all would save. It's split between them by
how much each one's timings past the booked end add to the block's variance, as the margin is already
split between levels. That's a linear stand-in: cutting some saves their shares.

**Model.** One binary `cut_k` per cut (sibling group), costing `W.cutAtEnd` times the chance they
come. In each block past the booked end:

- Coverage: the cut's students come off the need, `Σ teaching + short + (over ÷ ratio + margin) ×
  cut ≥ need`, and the cap on the lesser shortfall shrinks by their part.
- Idle time: `allowed` drops by the cut's instructors where students set it. Where the
  people-on-site rule sets it even with nothing cut, cuts don't change it. In the narrow band where
  cutting would take the need below the rule, `allowed` stays as with nothing cut, so a cut there
  saves a little less than it could, never more.
- Stay groups: an appointment that can be cut is its own group (with its siblings), and past the
  booked end, `Σ_i (ha + hb) + hn = n × (1 − cut)`. Leaving at a cut isn't a switch: first switches
  are the larger of those up to the booked end and `Σ_i ha_first − Σ_i ha_last − n × cut`, and the
  `sw2` rows at the booked end get `n × cut` of slack. Both are exact when `cut` is 0 or 1.
- A private that can be cut is split at the booked end: the booked part is staffed as now
  (`pv_i`), and the rest by the same person, `pvo_i ≤ pv_i`, with `Σ_i pvo_i + short ≥ chance × (1 −
  cut)`. `pvo` fills the person's capacity and is linked to `on` (or `rm`) only in the blocks past
  the booked end, so a cut private's tutor is free from then. Its write-up goes on the backlog at the
  booked part's last block, cut or not.
- Write-ups don't change: the visit still has its write-up.
- The second solve fixes `cut_k` along with the other yes/no variables.

**Cost**: `cutAtEnd`, "Cutting a stay at the booked end", 50 per appointment by its chance, the same
as a second switch. A student staying 15 minutes past their booking while nobody else needs an
instructor costs about a block of labor to keep, so isn't cut. One who needs a fourth person (a new
shift of the minimum length, mostly idle at 20 a block) or leaves a block short (250 per student at
4:1) is. A switch (10) wins over a cut when someone else has room.

**Output and warnings.**

- Draft: `cuts?: CutStay[]` (key, student ID, date, booked start and end, expected end, chance),
  stored with the draft; drafts saved before have none.
- Coverage blocks count the need after cuts; a block's details say how many students were cut there.
- Draft notes: "3 booked students are cut at their appointment's end: the draft doesn't staff for
  them after it. Let them know, or turn cuts off on the Center tab."
- Schedule tab, day view: a cut appointment's bar gets a warning mark (⚠, like a leftover's "!"),
  and the time it would usually stay past the booking is drawn faded after it. Hover: "Cut at 5:00,
  the end of the booking: usually stays until 5:20. The draft doesn't staff for them after 5:00."
- Week view: each day's header says how many are cut ("2 cut at end"), so they're seen without
  opening the day.
- The appointments list: the same mark and text, and a "Don't cut" button (below).
- Not shown: how much each cut saves, which would take another solve without it.

**Editing.** Checking an edited draft decides cuts again with the shifts fixed: adding a shift that
covers a stay drops its cut, and removing one may add cuts. "Don't cut" holds an appointment's `cut`
at 0. It's stored on the draft item by key (`keepStays`, like `overriddenRecurring`) and kept when
generating again.

**Measuring.** `checkPlan()` compares the demand a draft planned for with who signed in. With cuts,
the planned demand is after them, so a cut the center didn't make shows up as more students than
planned. The check marks blocks with cuts, so those aren't read as prediction errors.

##### Steps

1. Stay groups in the inputs (`stayGroups()`, `stays` stored with the inputs). Drafts don't change
   yet. Built 2026-12-11: drafts generated from then on store them; earlier drafts have none.
2. The layer and the switch costs. Measure the week of 2026-12-21 from its downloaded inputs, with
   the costs at 0 and at their defaults: solve time, hours, headcount per block and switches. Apply
   the fallbacks under "Risk: solve time" if needed. Built 2026-12-11, with each coverage block's
   `switches` (from step 3) so it can be measured, and deployed to production.

   **Measured 2026-12-11**, the week of 2026-12-21 (63 stay groups, 55 expected students, 276
   group-blocks; a light holiday week: 10 shifts, 38.75 hours):

   | | Solve (desktop) | Hours | Short | Switches |
   | --- | --- | --- | --- | --- |
   | Without the layer (both costs 0) | 8.0 s | 38.75 | 0 | not tracked |
   | With the layer, near-zero costs (counting only) | 20.4 s | 38.75 | 0 | 0 |
   | With the layer, default costs | 20.1 s | 38.75 | 0 | 0 |

   On Lambda, generating it took 37.6 s to solve (47 s in all), to optimal, against 18.2 s for the
   draft before (whose demand was read earlier, so not the same inputs). The layer's size, not its
   costs, makes it about 2.5 times slower; still well within the 115 seconds. The week's shifts
   already left every student with one instructor, so the costs changed nothing. To check the
   layer, each center shift of 2 hours or more was ended an hour early in an edit check: four of
   eight then counted 0.15 to 0.28 students switching.

   **A busy week, measured 2026-12-11:** 2027-01-04, the first school week after the break (94
   stay groups, 77 expected students, 404 group-blocks), generated on production into an empty
   week, then re-solved on the same inputs:

   | | Solve (desktop) | Hours | Short | Switches |
   | --- | --- | --- | --- | --- |
   | Without the layer (both costs 0) | 96.6 s, optimal | 49.0 | 0 | not tracked |
   | With the layer, near-zero costs (counting only) | 115.5 s, time limit | 49.5 | 0 | 0 |
   | With the layer, default costs | 115.7 s, time limit | 50.5 | 0 | 0 |

   On Lambda: 117.8 s, time limit, 12 shifts, 49 hours, 0.07 instructor-hours short, no switches.
   So here the layer costs more than time: the solver runs out before it proves the best draft, and
   the draft it stops with has 0.5 to 1.5 more hours than the optimal one without the layer, while
   no student switches in any of them. Even without the layer this week takes 97 of the 115
   seconds, and 2026-12-14 already hit the limit before the layer existed, so busy weeks were near
   the edge anyway. The fallbacks under "Risk: solve time" are needed before going on (step 2 is
   not done).

   **The fallbacks, tried 2026-12-11 on that week** (default costs, desktop): leaving out groups
   under 0.2 students (18 of 94, 2.3 students), then not following second switches (no `hb`,
   `sw2`, or `hn` past the first block), then one share per person and group, `hk_i_g`, kept for
   the whole stay instead of one per block (the same first-switch count: whoever isn't kept by one
   person throughout switches). Each still stopped at the time limit, with 49.5, 49.25 and 50.25
   hours. With a 10-minute limit the last reached the optimal draft in 413 s (two solves sharing
   the machine), against 97 s without the layer: on Lambda, about twice as slow, it wouldn't fit
   beside the Sling read.

   **Do switch costs change which shifts are chosen? Checked 2026-12-12** on six weeks: each solved
   to optimal with switch costs 0, then its shifts fixed and the layer run with the default costs
   (an edit check). If no student switches there, that draft is also best with the costs on.

   | Week | Groups | Optimal, costs 0 (desktop) | Hours | Switches with those shifts | Production draft (with the layer) |
   | --- | --- | --- | --- | --- | --- |
   | 2026-12-21 | 63 | 8.6 s | 38.75 | 0 | 38.75 h, optimal |
   | 2027-01-04 | 94 | 98.6 s | 49 | 0 | 49 h, time limit |
   | 2027-01-11 | 98 | 312 s* | 57.25 | 0 | 57 h, time limit |
   | 2027-01-18 | 98 | 117 s* | 62 | 0 | 65 h, 0.26 switches, time limit |
   | 2027-01-25 | 98 | 90 s* | 65.75 | 0 | 67.5 h, time limit |
   | 2027-02-01 | 97 | 46 s* | 66.5 | 0 | 67.5 h, time limit |

   \* Up to three solves sharing the machine. Inputs rounded to 4 decimal places to copy them.

   In none of them do switch costs change the shifts: the draft that's best without them already
   keeps every student with one instructor. And the layer in the first solve cost production 1 to
   3 hours in four of these weeks, by running the solver out of time. So the layer belongs in the
   second solve, with the shifts fixed, where it takes 1 to 8 seconds: it then decides who teaches
   whom (breaks, hand-overs) but not which shifts. Even without it, busy weeks are near or past
   the 115 seconds (2027-01-11), which is a separate problem.

   **Two busy November weeks, checked 2026-12-12**, generated on production into empty weeks.
   November has no availability (it starts 2026-12-03), so for these local solves today's weekly
   availability was moved back to cover them; their production drafts have 3 shifts and mean
   nothing.

   | Week | Groups, students | Costs 0: optimal | Switches with those shifts | Costs in the first solve (15-minute limit) |
   | --- | --- | --- | --- | --- |
   | 2026-11-09 | 87, 140 | 72 s, 84.75 h, 1.57 short | 4.52 | 896 s, time limit, 85.25 h, 1.58 short, 2.78 switches |
   | 2026-11-16 | 93, 134 | 38 s, 81.75 h, 0.15 short | 3.35 | 482 s, optimal, 81.75 h, 0.15 short, 1.46 switches |

   So in weeks this busy, switch costs do change the shifts: about 1.7 to 1.9 fewer students
   switching a week, for at most half an hour. But finding those shifts took 8 to 15 minutes on the
   desktop, about twice that on Lambda, which doesn't fit. With the layer in the second solve
   instead, those weeks keep their 3.35 and 4.52 switches.

   **Faster solving, tried 2026-12-13**, on the eight weeks above, desktop, up to five solves
   sharing its six cores (the scripts and results are in that session's scratchpad, not the repo).
   Where the time goes, on 2027-01-11 without the layer: after HiGHS's root cuts the bound is 208
   against a best draft of 221.5, and that draft only turns up at 133 s, so both finding drafts and
   proving them are slow. Tried:
   - HiGHS settings (heuristic effort, restarts, symmetry, branching): nothing beyond seed noise,
     which alone spreads the time to a 1% gap 2.5 times.
   - Several solves in parallel sharing drafts and bounds (worker threads): 1.5 times as fast with
     two, no faster with three or four. Two need about 3.5 GB of Lambda memory. Not worth it alone.
   - A tighter model with the same best drafts: the minimum length and the long-shift indicator
     bounded by starts, coming in counted once a day, each person's week of days worked as one
     choice (for days off together), the work-per-travel-time shortfall per shift start, and the
     break-placement rows left to the second solve. The bound after root cuts rises 2 to 4, and
     2027-01-11 proves its 1% gap about twice as fast (113 to 176 s against 285 to 300). The
     work-per-travel-time rule was most of the gap (37 of 57).
   - A cheap aggregate stand-in for the layer in the first solve (students present against the
     people staying until they leave): its count didn't match the layer's (0 to 16.5 against 3.26
     on the same shifts) and its drafts were no better. Dropped.
   - Large-neighborhood search: a first draft day by day, then again and again one day, or two or
     three people's whole week, re-solved with everything else fixed at the best draft so far (a
     few seconds each), keeping what improves. It gets within 1% of the best draft known in 16 to
     66 s where one solve takes 67 to 296 s.

   Head to head, 60 seconds each (about Lambda's 115), every draft scored on the full layer with its
   shifts fixed, as the second solve would. Cost (switches):

   | Week | One solve with the layer (today) | Search with the layer throughout | Search on the tighter model, layer in the second solve |
   | --- | --- | --- | --- |
   | 2026-11-09 | 7683.2 (1.79) | 7641.4 to 7645.8 (2.22 to 2.46) | 7615.7 to 7631.4 (3.08 to 3.83) |
   | 2026-11-16 | 1658.1 (0.10) | 1330.1 to 1334.2 (0.18 to 0.21) | 1340.0 (0.87) |
   | 2026-12-21 | 131.5 | 131.2 | 131.2 |
   | 2027-01-04 | 170.9 | 166.5 to 175.9 | 161.9 to 163.4 |
   | 2027-01-11 | 265.9 | 226.1 | 221.5 |
   | 2027-01-18 | 397.3 | 259.3 | 259.3 |
   | 2027-01-25 | 271.7 | 275.7 | 271.1 |
   | 2027-02-01 | 329.1 | 275.3 to 277.5 | 275.2 to 276.8 |

   Two seeds each for the searches. Summed over the weeks, the distance from the best draft found
   is 642 for today's solve, 46 and 53 for the search with the layer, and 27 and 12 for the
   tighter model with the layer in the second solve. A fourth variant, 45 s on the shifts and then
   15 s polishing with the full layer (keeping only changes that lower the full cost, so it can't
   make a draft worse), scored 47 and 59: on 2026-11-16 the shift search was still improving after
   45 s, and the polish didn't make up the difference.

   So the restructuring that pays is the tighter model searched by neighborhoods, with the layer
   in the second solve: within a few points of the best draft in every week at Lambda's budget,
   where one solve is 0 to 330 points off. Switch costs shaping the shifts paid on 2026-11-16 (10
   points, 0.21 students switching against 0.87) but cost 26 to 30 on 2026-11-09: in 60 seconds the
   shifts need the time more. The search often stops improving well before its deadline, so the
   next step would end the shift search once it stalls and polish with the full layer for the
   time left.

   Also found: in a week with an unavoidable shortfall the 1% gap is loose, since the shortfall
   dominates the cost (on 2026-11-09, 76 points, about 19 hours of labor); and HiGHS sometimes
   reports a cost that isn't that of the solution it returns (a solve started from a draft, on
   2026-11-16 with the layer), so a search should work out costs itself.

   **Built 2026-12-13**: the tighter model in `solveWeek()`, the search in `server/shiftSearch.ts`
   (the measured one: a first draft by day for 3 seconds a day, one day and three people taking
   turns for 4 and 6 seconds, then two days for 6 and three for 8, then the whole week; those steps
   scale with the time given, as they were tuned at 60 seconds on a desktop, about Lambda's 120),
   and the full layer, second switches and every stay group, in the second solve only, which now
   keeps 10 seconds. The fallbacks above (leaving out small groups, no second switches, the kept
   share `hk_i_g`) were for the layer in the first solve and were never committed, so they're
   gone. Not yet run in the app or on Lambda.

   Checked the same day, `solveWeek()` itself on the eight weeks (desktop, five at a time), scored
   as in the head to head. Every week drafted without errors, within its time limit. With 60
   seconds (about Lambda's 120): 6 of the 8 weeks at the best draft known or 1.5 points off it,
   2026-11-09 4 points off, and 2026-11-16 16 points off (1356.4 with 2.88 students switching,
   against 1340.0 and 0.87 from the measured search: its shifts cost about the same, but switch
   more). In all, 32 points from the best, between the measured search's 27 and 12. The second
   solve took 0.5 to 2 seconds, but 4.7 on 2026-11-16 and 8.3 on 2026-11-09, near its 10 on a
   desktop sharing its cores. With 120 seconds (the dev server's, on a desktop) no better: 41 in
   all, 2026-11-16 the same draft. The search had stopped improving, so more time only helps a
   step that weighs switches. 2026-12-21 proves optimal in 40 seconds, where one solve took 12.
   Every other draft now says it stopped at its time limit, as the search always uses its time.

   **A switch-aware polish, tried 2026-12-13**: once the shift search stops improving, the time
   left goes to the same day and people parts on the model with the second solve's costs (the
   switch layer and where breaks go; no added shifts, see below), from the best draft, keeping only what lowers that cost; the
   whole-week step that could prove the gap is dropped. Scored this time on the final cost, the
   second solve's (with the shifts fixed, to a 0.01% gap), which the scores above leave out where
   breaks go. That turns out to matter: final costs, distance from the best draft per week, summed:

   | Method | 60 s | 120 s |
   | --- | --- | --- |
   | One solve with the layer (before) | 736, at 115 s | |
   | Search with the layer throughout | 298 | |
   | Search on the tighter model (measured, two seeds) | 332, 243 | |
   | The new scheduler | 274 | 279 |
   | With the polish | 168 | 95 |

   Most of the polish's gain is 2026-12-21: 337.7 to 189.1 (171.6 with 120 s), as it adds two
   shifts so breaks leave two others at the center; the shift search can't see that cost. Also
   1 to 2 points on 2027-01-04, -01-25 and -02-01. One loss: 2026-11-09 with 60 seconds, 7769.0
   against 7724.8 (0.6%). It doesn't change 2026-11-16: there the shift search was still
   improving at its deadline, so the polish got no time. Run alone rather than five at a time,
   the new scheduler drafts 2026-11-16 at 1428.9 with 0.87 switching (the measured search's),
   not 1452.9 with 2.6, so most of the gap seen there was the search's luck under load. The search
   with the layer throughout still did better there (1417.2), and worse in other weeks.

   **Changed 2026-12-13: the polish adds no shifts.** A draft got a one-hour Sunday shift beside
   the two people scheduled, only so their breaks left two others at the center. Breaks should
   still shape shifts, but not that way: the polish still weighs where breaks go, and may move,
   lengthen or swap shifts for them, but no day gets more shifts (center and remote starts) than
   the search's draft had. Some of the 2026-12-21 gain above came from added shifts and may go
   with this; not measured again.

   **Native HiGHS and smaller neighborhoods, tried 2026-12-14.** Local Windows runs used
   60-second budgets, current default weights, Sling ignored, and each export's locked and
   recurring shifts. Each comparison had its own WebAssembly baseline. Entries give solve
   seconds / final cost including placement (lower is better). One run per cell, with other
   benchmarks sharing the machine. The latest Dec 21 export includes the removed teaching limit.

   | December input | WASM control | Native | WASM control | Smaller WASM |
   | --- | ---: | ---: | ---: | ---: |
   | 7 | 57.30 / 8937 | 56.34 / 8937 | 57.60 / 8937 | 55.85 / 8944 |
   | 14 | 53.86 / 2196 | 55.89 / 2223 | 53.53 / 2225 | 54.35 / 2194 |
   | 21 original | — | — | 51.06 / 1113 | 51.54 / 1073 |
   | 21 latest | 52.09 / 509 | 52.59 / 408 | 52.62 / 408 | 51.91 / 432 |

   Native used a persistent, single-threaded HiGHS 1.16.0 DLL through Bun FFI, with the
   solver time limit alone. On 14 matching Dec 21 subproblems solved to the requested gap,
   native took 8.64 seconds against 8.91 for WASM. Lambda uses Node on Linux ARM64 and
   would need a separate binding and measurement.

   Smaller models started at the free binaries and followed constraints through continuous
   variables. Fixed values moved into the row bounds and objective offset. Weekly teaching
   limits still applied, with unrelated days' teaching held at the incumbent. This can
   exclude improvements that need a reallocation elsewhere. Above 85% of the original
   column count the search used the full model. Each candidate was checked and scored
   against the full week. Neither trial showed a consistent end-to-end gain, so the
   deployed solver design stays unchanged.
3. Switches in the output: coverage, shifts, notes and the day view's block details.

Steps 4 to 7 are shelved (2026-12-14, see "Part 2" above); step 8 applies to part 1 alone.

4. Appointments that can be cut: booked start and end on `BookedExpectation`, the margin worked out
   twice and split, `Cuttable` in the inputs, and the Center tab setting.
5. The cut model and its cost, with the stay groups. Measure again.
6. Cuts in the output, and the warnings in the day view, the week view's headers and the
   appointments list.
7. "Don't cut".
8. docs/ARCHITECTURE.md: decision rows and "Draft schedules", the new costs, and `checkPlan()`.

Each step leaves the app working. The two parts only meet in step 5, so either could go first. Part 1
goes first, since its solve-time measurement decides how much room part 2 has.

### 7. Review and edit

- Show the draft as a calendar, both by employee and by time block, with coverage highlighted.
- Let the director add, move and remove shifts.
- Lock shifts so regenerating keeps them, then regenerate the rest around them.
- Warn when a manual edit breaks a rule (outside availability, over max hours, coverage gap).

### 8. Publish to Sling

- Create the shifts in Sling through its API, which the Worker already reaches with the stored token.
- **Leave them unpublished** (decided 2026-11-24): the app creates shifts with Sling's `planning`
  status, and the director gives them a last look and publishes them in Sling. This may become
  automatic later.
- Put each shift under the Sling location and position for where it is (the center, a school
  program, or remote).
- **Remote shifts**: Sling has no remote shift type, but every shift has a location and an account
  can have several. Remote shifts go under Sling's existing "Online" location (decided 2026-11-24),
  chosen as the remote location in the Center tab. If the center ever turns on Sling's time clock
  with geofencing, leave that location's address and IP blank: Sling's help says that exempts a
  location from geofence restrictions, so people can clock in from home. The time clock is off at
  this center (checked 2026-11-24), so geofencing doesn't matter today.
- Show each shift's break in Sling: shifts have a `breakDuration` field in minutes. No shift uses it
  today, and Sling's automatic breaks are off.
- Store the Sling ID of every shift the app creates. Publishing again updates or removes those shifts
  instead of duplicating them. The app never changes or removes shifts it didn't create: every shift
  already in Sling stays exactly as it is (decided 2026-11-24). Drafts only add new shifts around them.
- **Existing repeating shifts**: most of today's schedule is hand-made repeating shifts in Sling
  (weekly, many ending in mid-December 2026). The app won't touch them. Drafts treat them as fixed,
  like locked shifts, and schedule around them (decided 2026-11-24).
- Sling notifies employees of their new shifts on its own once the director publishes them there.

### 9. Automation

- **Scheduled runs** (EventBridge Scheduler): for example, generate next week's draft every
  Wednesday and notify the director that it's ready for review, so it can be in Sling by Friday,
  3 days before the week starts.
- **Change detection**: keep re-reading Radius after a schedule is published. If new or cancelled
  appointments open a coverage gap or a large surplus, alert the director and suggest a fix (for
  example, an available employee who is under their preferred hours).
- **Background jobs**: anything slow (a Sling sign-in can take a minute because of the captcha;
  generating a schedule may be CPU-heavy) runs in a Lambda of its own instead of inside a web
  request. See "Planned architecture".
- **Notifications**: to the director only (draft ready, coverage gap, employees missing
  availability). Employees hear about their shifts from Sling.

### 10. History and reporting (later)

- Keep past schedules alongside the demand that actually happened.
- Reports: hours per employee, coverage achieved, how well preferences were met.
- Use more than a few months of history to improve predictions (feature 5), for example patterns that
  repeat each school year.

### 11. Booking assistant for parents (stretch goal)

A bot that handles parents' appointment requests by email and text. It reads the message, checks the
schedule, books the appointment in Radius if there's room, and replies. When a parent gives a window
("any afternoon next week") and several times work, it picks the best one.

Parents can already book themselves in Mathnasium's parent app (myMathnasium). The bot is for
parents who email or text instead.

**Flow** (one background job per incoming message):

1. **Receive**: emails arrive through Amazon SES receiving, which hands each message to a Lambda. Texts arrive from an SMS provider (for example Twilio) as a webhook.
2. **Identify**: match the sender's email address or phone number to a family in Radius. Messages
   from unknown senders go to the director.
3. **Understand**: Claude reads the message and returns a structured request: what the parent wants
   (book, reschedule, cancel, or a question), which student, and which days and times work. Anything
   else (billing, complaints, unclear messages) goes to the director.
4. **Find times**: code, not the model, lists the open times in the parent's window and ranks them
   (below).
5. **Book**: create the appointment in Radius.
6. **Reply**: Claude writes a short reply from the result (the booked time, or the alternatives on
   offer). The reply goes out on the channel the parent used. Radius also sends its own notice: the
   guide says myMathnasium notifies guardians, with an email, when a session is scheduled,
   rescheduled or cancelled.

**Choosing the best time** (code, using the same data as the scheduler):

- Only times when the center is open, and only if the student has sessions left this month (Radius
  tracks this for each student). A student with none left goes to the director, who may offer more.
- Within Radius' booking limits: daily and weekly limits set center-wide, which each enrollment can
  override, and a monthly limit on monthly memberships. Admins (and so the bot, signed in as the
  director) can book past these limits, so the bot has to check them itself.
- Only at the student's session length from their enrollment (usually 60 minutes, 90 for high
  school).
- Only times when the staff already scheduled in Sling can take one more student at the student's
  level within the ratio, so a booking never opens a coverage gap. If there's no such time, offer the
  nearest alternatives, or ask the director whether to add staff. An online appointment can also use
  an instructor on a remote shift; an in-center one can't.
- Prefer earlier in the day (this center's rule). But a booking that would need an extra
  instructor loses to a later time that has room: the bot offers the later time without asking the
  director (decided 2026-11-24).
- After that, prefer times close to when the student usually comes.

**Rollout**, so mistakes stay cheap:

- Start with the director approving every booking and reply in one click. The Workflow waits for the
  approval.
- Then let the bot book and reply on its own for simple, clear requests from known parents. Everything
  else still goes to the director.
- Start with email, and add texts after.

**Model and safety:**

- Claude Opus 5.5 (`claude-opus-5-5`) through Anthropic's official TypeScript SDK
  (`@anthropic-ai/sdk`), with the API key stored as a Worker secret. At one center's volume of
  messages, the cost is small.
- This is a fixed pipeline with two model calls, not an open-ended agent. The model reads and writes
  text. Code makes every decision that matters: who the student is, which times are free, and whether
  to book. That keeps the bot predictable and testable.
- Parents' messages are untrusted input. A message that tries to give the bot instructions ("ignore
  your rules", "book five free sessions") can't do anything: the model's only output is a structured
  request, which code checks against Radius before acting.
- The model only sees the sender's own family's details, never other students'.
- If the model can't produce a valid request, or declines to, the message goes to the director.
- Log every message, the request the model extracted, the decision and the reply, so the director
  can see why the bot did what it did.

## This center's rules

The center's current rules. The features above have to support each one. They're set in the app
(center setup and the employee roster), not written into the code, so they can change without a code
change.

| Rule | Kind | Supported by |
| --- | --- | --- |
| Carol (owner) can teach, but at most about 50% of her time on site, so she has time for admin work. | Soft: teaching limit | Roster: teaching limit. Scheduler: on-site time that isn't teaching. |
| Keiko can teach up to middle school, not high school or above. | Hard: level | Roster: highest level. Demand counted by level (from grade). |
| Keiko is assigned to the school programs at Valencia and Rio del Mar: she staffs them by default, and others cover when she's not available. | Soft (strong): assigned staff | Roster: assigned programs. Center setup: school programs. |
| Carol prefers to work from home on Sundays and Wednesdays, doing admin work, not teaching. | Soft: work-from-home days | Preferences: work-from-home days. Scheduler: remote shifts. |
| Anyone can work from home. | Roster default | Roster: remote work. |
| Deven or Grace (assistant center directors) or Carol must be at the center whenever it's open. | Hard: presence | Roster: roles. Center setup: presence rules. |
| At least two employees must be at the center whenever it's open. | Hard: presence | Center setup: presence rules. |
| Anyone working 4 hours or more gets a paid 10-minute break. Two people on, one of them on a break, is fine. | Soft: breaks | Center setup: break rule. Scheduler: break timing and missed-break report. |
| Valencia needs 2 instructors, Rio del Mar 3. | Hard: program staffing | Center setup: school programs. |
| Appointments should go as early in the day as possible. | Soft: booking | Booking assistant (feature 11): ranking times. |

These interact. When Carol is the supervisor on site, she can be doing admin work instead of
teaching, so the scheduler tracks on-site time and teaching time separately. Someone on a break
still counts toward the two-person minimum, but not toward the ratio, so a break needs someone else
free to teach only when students are there.

The center is open on Sundays. On Sundays and Wednesdays, Carol at home doesn't count toward the
presence rules, so Deven or Grace has to be at the center whenever it's open those days. If neither can be, the scheduler brings Carol
in and reports that her preference wasn't met.

No employees are minors, so the app doesn't need labor rules for minors.

## Planned architecture

```
Browser ──> CloudFront ──┬─ React app ──> S3
                         └─ /api/* ──┐
Parents' emails (SES receiving) ─────┤
Parents' texts (SMS provider webhook)┼──> Lambda (API) ── starts ──> background Lambdas:
EventBridge Scheduler ───────────────┘                    weekly run, nightly Radius sync,
                                                          Sling sign-in, booking requests

The API and the background Lambdas all use:
   DynamoDB    settings, roster details, visits, drafts, Sling shift IDs, booking log,
               sign-in leases and sign-in state
   Radius      appointments, ratio, sign-in/out history (read); appointments (write, booking only)
   Sling       roster, time off (read); shifts (write, unpublished)
   Claude API  reads parents' messages and writes replies (booking assistant)
```

- **Integrations**: `server/radiusData.ts` and `server/slingData.ts` grow typed functions for the data
  the scheduler needs (appointments and whether each is online, ratio and visits; users, positions,
  locations, time off, shifts). Nothing else talks to Radius or Sling directly, so when either one changes, only these
  files change.
- **Scheduler**: a pure module (planned as `server/scheduler/`) with no network or database
  access. It takes demand, employees, rules and locked shifts, and returns shifts and a report. That
  keeps it easy to test and lets it run in a request, a background job or locally.
- **Predictor**: also pure, next to the scheduler. It takes visit history, appointments and marked
  dates, and returns expected students per time block. Its output is the scheduler's demand input.
- **Jobs**: background work runs in Lambdas invoked asynchronously, as the director's linked Radius
  and Sling accounts, using the credentials already stored. Each job records its state in DynamoDB,
  like the Sling sign-in does.
- **Storage (tentative)**: items for center settings, locations and school programs, roster details
  (roles, levels, teaching limits, assigned programs, remote work, work-from-home days, hour
  preferences, availability), student visits, attendance
  overrides and marked dates, schedule runs, draft shifts, and the mapping from draft shifts to Sling
  shift IDs. Time off stays in Sling. Each schedule run saves a copy of the inputs it
  used, so a draft can be explained later even after Sling or Radius change.

### AWS building blocks

Proposed 2026-11-24 with the move to AWS. Recommendations, not final decisions, except where
marked built: record each one in `docs/ARCHITECTURE.md` once it's made.

| Work | Runs on | Why |
| --- | --- | --- |
| Web app and `/api/*` | CloudFront, S3 and a Lambda function URL | Built 2026-11-24. |
| Sling sign-in (captcha wait of up to 2 minutes) | A Lambda invoked asynchronously, its state in DynamoDB | Built 2026-11-24. Runs up to 15 minutes, and keeps going if the tab closes. |
| One sign-in at a time per linked account | DynamoDB conditional writes | Built 2026-11-24: a lease for Radius, a compare-and-swap of the latest sign-in for Sling. |
| Weekly run: read Radius and Sling, predict, generate, save the draft, notify | A Lambda started by EventBridge Scheduler, or a Step Functions state machine if it needs resuming partway | EventBridge Scheduler takes a time zone, so "Wednesday 9 AM Pacific" needs no hourly check. A run record keyed by week (for example `weekly-2026-W48`), written with a condition, stops a doubled schedule from running the week twice. |
| Nightly Radius sync (visit history, appointment changes) | A Lambda on a schedule, paging through results | 15 minutes per invocation is plenty for one center; it can save where it got to and invoke itself again if not. |
| Schedule generation | Pure TypeScript in a Lambda | Up to 15 minutes and 10 GB. |
| Notifications to the director | Amazon SES | Needs a verified sending domain or address. |
| Parent emails (booking assistant) | SES receiving, which passes each message to a Lambda | Needs a domain whose MX records point at SES. The center's current address can forward booking emails to it. |
| Parent texts (booking assistant) | An SMS provider (for example Twilio) calling an API webhook, or AWS End User Messaging | Either way the number has to be registered (A2P 10DLC). |
| Director approval of a booking | The booking job's state in DynamoDB; the app's approval starts the next step | Nothing runs while it waits. Step Functions' task tokens are the alternative. |
| Reading parents' messages and writing replies | Claude API (Claude Opus 5.5) through the official TypeScript SDK | Retry model calls on temporary errors. |

**Limits that shape the design:**

| Limit | Value |
| --- | --- |
| Lambda | 15 minutes per invocation, 128 MB to 10 GB memory (CPU scales with memory) |
| Function URL response | Streamed, so no 6 MB limit on proxied pages |
| CloudFront | 60 s to the first byte from the API by default (up to 180 s by request to AWS) |
| DynamoDB | 400 KB per item, 100 items per transaction |

**Practices:**

- **Cost**: one center stays within or near the free tiers of Lambda, DynamoDB (on-demand) and
  CloudFront. Other costs: CapMonster for each Sling sign-in, and a domain for sending email.
- **Time zone**: EventBridge Scheduler takes the center's time zone, so schedules follow daylight
  saving.
- **Types**: `bun run typecheck` checks the app, server and infrastructure. Still to do: run it in CI.
- **Environments**: one CDK stack per stage, `prod` and `staging` (see `docs/ARCHITECTURE.md`).
- **Deploys**: `bun run deploy` from a machine with AWS credentials. Still to do: CI (GitHub Actions
  with an OIDC role) that runs the tests, then deploys.
- **Testing**: `bun test` for the pure scheduler and predictor. DynamoDB Local for code that needs
  the table.
- **Backups**: the table has point-in-time recovery (any second in the last 35 days).
- **Secrets**: SSM Parameter Store SecureStrings, read by the Lambdas at start-up.

**To verify early:**

- ~~Whether a WebAssembly solver (for example HiGHS) runs in Workers and solves a real week within
  the limits.~~ Tested 2026-11-24 in local workerd (see `spikes/highs/README.md`): yes, about a
  second and 44 MB for a synthetic week. On Lambda there's no CPU limit to worry about.
- SES onboarding: leaving the sandbox, and what the sending domain needs.

### Paper check: what's left

Built 2026-12-29 (`docs/ARCHITECTURE.md`, "Paper check"), with the requests read that day from the scripts of
Radius' own pages: looking up a mastery check's PK, marking it as mastered, and adding a missing session.
Neither write has been sent to Radius yet, by the app or while finding them. Still to do:

1. Mark one PK and add one session for real, with the director watching, and check both in Radius: above all
   that the added times come out right.
2. Sessions over a month's limit. Radius offers an "extra attendance" there
   (`/Attendance/CreateMonthlyEnrollmentAdjustments`), which changes the enrollment's session count, so the app
   stops and sends the person to Radius instead.

### Radius endpoints found so far

Radius has no public API. These were first found in Radius' own public scripts and in public GitHub
projects that automate Radius (PhiPrime/mnco, labozo123321/mathnasium,
NeemaJ/MathnasiumCalendarExpander). The ones marked confirmed were called while signed in on
2026-11-23, with the requests captured from Radius' own pages.

**How Radius' data requests work:**

- Grids use Kendo UI. A grid's data request is a form POST with `sort`, `page`, `pageSize`, `group`
  and `filter`, plus the page's own filters, and returns `{ Data: [...], Total }`.
- Every POST needs the anti-forgery token in the body (`__RequestVerificationToken`, from a hidden
  input on any Radius page), along with the cookie of the same name. Without it Radius answers with a
  generic 500 error page. A JSON POST sends it as a header of the same name instead. GETs don't need it.
- Requests name the center (`centerId`, this center is 3600), so there's no center to select first.
- Dates come back as `/Date(ms)/`, alongside ready-made strings such as `11/20/2026` and `12:15 PM`.
- Radius blocks clients that send many requests quickly: after about 30 requests in a few minutes,
  some pages answered with 403 for a while. Space requests out, and page through large ranges
  instead of firing them in parallel.

| Path | What it has | Use |
| --- | --- | --- |
| `POST /AppointmentManagement/GetAppointments` (confirmed, used by `server/radiusData.ts`) | Appointments for a date range. Body (form-encoded, with `X-Requested-With: XMLHttpRequest`): `__RequestVerificationToken` (any page's hidden input), `sort`, `page`, `pageSize` (`page` is ignored: Radius always answers with the first page, so read a range in one request with a large `pageSize`; a week is about 150), `group`, `filter` (all empty), `startDate` and `endDate` as `yyyy-MM-dd`, `appointmentDateType=0` (by appointment date), `isSearchAction=true`; optional filters `deliveryMethod` = `online` or `in_center`, `sessionTypes`, `gradeRanges`, `sessionStatuses`. No center ID needed. Records also have `AppointmentDateString` (`11/30/2026`) and `AppointmentTimeString` (`1:30 PM`) in center time, but no appointment or enrollment ID. Each has student ID, date, time, `SessionDuration` in minutes, `SessionType` (Standard, HighSchool, Great Foundations, Private, or the membership name), `SessionStatus` (Scheduled, Attended, Drop-In, Cancelled, Late cancelled, No show), `DeliveryMethod` ("In-Center" or "Online"), `Grade` ("Pre K", "K", "1"–"12", "College") and `PodLabel`. Also when and by whom it was booked and last changed (checked 2026-12-10): `BookedOnDate` (`/Date(ms)/`, to the second) with `BookedOnDateString` and `BookedAtTimeString` in center time, `BookedBy`, `LastModified`, `LastModifiedString` and `LastModifiedBy` ("System" for automatic changes). `appointmentDateType=1` filters by booked date instead (the page's "Booked Date" option). Statuses also include "Late canceled, exception made". | Booked demand (feature 4), unbooked visits and no-shows (feature 5). |
| `GET /Scheduling/CalendarData?centerKey=3600\|False\|False&date=yyyy-MM-dd` (confirmed) | One day of the scheduling calendar. `CalendarItems`: each appointment's start and end time, `SessionType`, `DeliveryType` (`in_center`), status and pod. `Seats`: for each 15-minute slot, seats booked in-center and online and seats still free. Also `CalendarStartTime`/`CalendarEndTime` (the day's opening hours, e.g. `13:00`–`18:00`), `MaxPhysicalSeats`, `MaxOnlineSeats` and `SchedulingIntervalMinutes` (30). Unlike Appointment Management, each item has `AppointmentId`, `EnrollmentId`, `IsRecurring`, `RecurrenceEndDate` and `EnrollmentTypeDescription`: the way to spot recurring appointments from ended enrollments. | Booked demand for one day. Radius' free seats for the booking assistant. |
| `/Membership/CenterSettings/{centerId}` (confirmed, a page, used by `server/radiusData.ts`) | The center's levels, embedded in the page as `radius.utilities.levels.push({...});` calls, one per level: name, first and last grade (Pre K = 13, K = 14), `InCenterRatio`, `OnlineRatio` and `SessionTypeId`. | The ratio and the grade-to-level mapping (features 1 and 4). |
| `GET /CenterAvailability/GetBlockedDates?centerId=&isVirtual=false&page=1&pageSize=` (confirmed 2026-12-10, used by `server/radiusData.ts`) | Center Availability's "Blocked dates": `{ Data: [{ GroupId, BlockedDates, BlockedHourRange }], Total }`, e.g. `12/24/2026` with `Whole day`, or `12/13/2026` with `3:00 PM – 4:00 PM` (an en dash). Blocks can be one day or a date range, whole days or specific hours (the Block Date page's options). Only blocks still to come were listed. The calendar's `CalendarData` shows the same per day: `WholeDayBlocked` (with no `CalendarStartTime`/`CalendarEndTime`) and `BlockedTimes`, a list of blocked 30-minute slots as `"HH:mm"`. | Center closures. |
| `GET /CenterAvailability/GetDefaultCapacity?centerId=&isVirtual=false` (confirmed) | Radius' booking capacity: maximum physical and online seats, and groups of days and hours with a number of instructors per session type. | Comparing Radius' capacity with the schedule (feature 1). |
| `POST /StudentAttendanceReport/StudentAttendanceReport_Read` (confirmed, used by `server/radiusData.ts`) | The Student Attendance Report's visits: one row per visit with student ID, enrollment ID, date, arrival, departure, `DurationInMinutes`, `Delivery` ("In-Center" or "Hybrid") and `DeliveryText` ("In-Center" or "@home"), membership type, `SessionsPerMonth` and `SessionsRemaining`. Body: `start` and `end` as `MM/dd/yyyy 12:00:00 AM`, `centerId`, `schoolPartnership` (0 = no school partnership, 1 = has one, 2 = all), and empty `membershipTypeList`, `selectStudent`, `delivery` and `ctrIds`. No instructor. | Visit history (feature 5). |
| `POST /StudentAttendanceMonthlyReport/StudentAttendanceMonthlyReport_Read` | The same report's month-by-month summary per student. Same parameters, not called yet. | Not needed yet. |
| `GET /Attendance/StudentAttendances_Read?centerId=` (confirmed, used by `server/radiusData.ts`) | Every active student: check-in state, last visit, main enrollment (`PrimaryTypeName` such as Monthly Sessions, After School Program or Sessions Package) with `PrimaryCount` = sessions remaining, and any private package with `PrivateCount`. Enrollment type 1 has no count. | Sessions left this month, for the booking assistant and prediction. Maybe a live "who's here now" view. |
| `POST /StudentReport/StudentReport_Read` (confirmed 2026-12-08, used by `server/radiusData.ts`) | The Student Report: every student of the center, active or not (435 on 2026-12-08), with `StudentId`, `AccountId` and `AccountName` (the family: 74 accounts had two or more students), guardians, grade, enrollment status and last attendance. Body: `__RequestVerificationToken`, `sort`, `page`, `pageSize`, `group`, `filter` and `centerId`. Also `LastLPUpdate` (`/Date(ms)/`, UTC): when the learning plan last changed, which making a deck does too, and `LastAssessment` (the latest assessment taken, not added). | Siblings, for the arrival margin. Deck updates. |
| `POST /DigitalWorkoutPlan/ReportData_Read` (confirmed 2026-12-17, used by `server/radiusData.ts`) | The Digital Workout Plan report: one row per session entry with `EntryId`, `StudentId`, `StudentName`, `AttendanceDateStr`, `SessionStartTimeExport`/`SessionEndTimeExport` (`4:16 PM`), `FinalizedDateString` (`Finalized on 12/09/2026\n 3:48 PM`), `Deck1NeedsUpdate`/`Deck2NeedsUpdate` (primary and secondary deck), `Delivery`, `CenterName`, notes and much more. Body: `sort`, `page`, `pageSize`, `group`, `filter`, `FromDate`/`ToDate` (`MM/dd/yyyy 00:00:00`), `CenterIds`, `VirtualCenterIds`, `Delivery`, `StudentId`, `InstructorId`, the page's checkboxes as `true`/`false` (`NeedsDeckUpd` keeps only entries needing a deck update; `false` gives all entries, about 500 a month at some 6 KB each), `AttendanceStatus`, `FinalizedStatus`. `SessionStartTime` and similar `/Date(ms)/` fields are center wall time written as UTC. | Deck updates. |
| `POST /AssessmentReport/AssessmentReport_Read` (confirmed 2026-12-17) | Assessments taken in a range (not ones added but not taken yet): `StudentId`, `Title`, `sDateTaken` (a date, no time), `IsPost`. Body: `centerId`, `start`/`end` as JavaScript `toUTCString()`, `noPostCheckBox`, `enrollmentOptions`, `assessmentOptions`, `prePostOption`, `groupedOption`, `withoutAddOnOption=0`, `assessmentLevelOptions`, `delivery`, `ctrIds`. | Not used: deck updates count assessments from when they're added. |
| `POST /LearningPlan/LearningPlanDeck_Read?Parent=3&ParentId=<studentId>` (confirmed 2026-12-17, used by `server/radiusData.ts`) | One student's decks (the Student page's Decks list): `Name`, `CreatedDate` (`/Date(ms)/`, a real UTC instant), `CreatedByUserName`, `Active`. No list across students was found. | Deck updates. |
| `POST /Student/AssessmentList_Read/<studentId>` (confirmed 2026-12-17, used by `server/radiusData.ts`) | One student's assessments, taken or not: `Title`, `StuAssessCreatedDateString` (the date added), `AssessmentDateTakenString` (empty until taken), `IsPost`. Body: the usual grid fields. No list across students of when assessments were added was found. | Deck updates. |
| `POST /SchoolReport/SchoolReport_Read` (confirmed 2026-12-17, used by `server/radiusData.ts`) | Every student's school: `StudentId`, `SchoolName`, `SchoolId`. Body: `centerId`, `schoolID`, `enrollmentOption`, `ctrIds` (empty for all). | Which school program a student is in. |
| `POST /LearningPlan/Assignments_ReadV2` (confirmed 2026-12-29, used by `server/radiusData.ts`) | The Learning Plan Manager's items. Body: the token, `sort`, `group`, `filter`, `studentid`, `lpid` (empty for all the student's plans), `showinactive=true` (also items of inactive plans), `ShowPrinted=true`, and empty `visibilityFilter`, `typeOption`, `Start`, `End`, `centerId`, `ctrIds`. Without `pageSize` it answered with every item (26 for one student, 49 KB). Each has `AssignmentId`, `StudentId`, `Barcode` (`PK-3052-00`, `PK-NF09-00`), `Description` (code and title), `LPId`, `LpName`, `Active`, `Deleted`, `Date_CompletedString` (`11/12/2026`, empty until completed), `IsMastered`, `DateMastered`, `MasteryEligible` (only then does the page show the Mastered box) and `Unmastered` (the page disables such an item; seen on a PK that was in a later plan again). `CompletedAndMastered` and `CompletedButNotMastered` were `false` on every item, mastered ones too: don't use them. | Paper check: mastery checks. |
| `POST /LearningPlan/MasterAssignment` (from the page's script, **not called**; used by `server/radiusData.ts`) | What ticking an item's Mastered box sends. JSON body `{ assignmentId, masterCheck: true, uid, studentId }`; `uid` is the grid's own row ID, only sent back. Answers `{ Message: "OK", IsMastered, MasteredDate, uid }`. | Paper check: mark as mastered. |
| `GET /Attendance/GetEligibleEnrollments?studentId=` (confirmed 2026-12-29, used by `server/radiusData.ts`) | The enrollments an attendance can go on: `[{ EnrollmentName: "Monthly Sessions (9/1/2026-Recurring)", EnrollmentId: "2592968", DeliveryMethod, EnrollmentType: "2" }]` (IDs and types are strings). | Paper check: adding a session. |
| `POST /Attendance/Attendances_Read?StudentId=` (confirmed 2026-12-29, used by `server/radiusData.ts`) | One student's attendance, the Student page's list, with bookings missed or cancelled. Body: the usual grid fields; unlike `GetAppointments`, `page`, `pageSize` and `sort` work (`AttendanceDate-desc` is newest first; unsorted it's in no useful order). `AttendanceID` (0 without a visit), `AttendanceDateString`, `ArrivalTimeString` and `DepartureTimeString` (empty when there's none), `Duration`, `Status` (Attended, Drop-In, No show, Cancelled), `Delivery`, `EnrollmentDescription`, `ScheduleTime` (`2:00 PM - 3:00 PM`, the booking). | The Attendance tab. |
| `POST /Attendance/CreateAttendanceStudentDetails` (from the page's script, **not called**; used by `server/radiusData.ts`) | The Student page's Add Attendance, for any past date. JSON body: `studentId`, `attendanceDate` (local midnight), `arrivalTime`, `departureTime` (all three as UTC ISO strings, from the browser's local time), `duration` (minutes), `enrollmentId`, `SupplementalAttendanceId` (null) and `HybridDeliveryOption` (null, or for a Hybrid enrollment 1 = in-center, 2 = at home). Refused when the answer is a list whose first entry has a `Message`. Before it, the page asks two questions, both POSTs of `{ enrollmentId, attendanceDate }`: for enrollment type 2 (Monthly Sessions) `/Student/CheckSessionCountForMonth` (`Status: "Success"` with `Message` `Proceed`, `ShowMessage` = none left that month, offer an extra attendance, or `ShowError` = not allowed), then `/Enrollment/GetDeliveryMethod` (`Status`, `DeliveryMethod`). Neither was called. | Paper check: sessions missing in Radius. |
| `POST /Attendance/CreateAttendanceRoster`, `UpdateAttendanceRoster`, `DeleteAttendance` (from the page's script, not called) | The Roster page's way to add, change and remove a day's attendance, with dates as `toUTCString()`. Skips the session count question. | Not used: the Student page's request checks more. |
| `/Attendance/Roster` | A day's roster with check-in flags, where staff fix arrival and departure times. Its rows (`POST /Attendance/StudentRoster_Read`) have `AttendanceID`. | Not needed yet. |
| `/EmployeeAttendance/InstructorTimeSheet` | Instructor hours. | Not needed yet. Could later compare scheduled vs. actual hours. |
| `/Scheduling/PlanSchedule`, `/Scheduling/Schedule` (not called) | The calendar's booking requests: plan a booking, then make it. | Booking assistant (feature 11). Capture them when staff book an appointment. |

### Sling endpoints found so far

Sling's web app embeds its own API description (Swagger 2.0, 329 paths, mostly without response
types) in its JavaScript bundle. The endpoints below were called with GET only, with the linked
token, on 2026-11-24. All are under `https://api.getsling.com/v1`. Date ranges are
`dates=<ISO start>/<ISO end>` with offsets, for example
`2026-11-16T00:00:00-08:00/2026-12-14T00:00:00-08:00`.

**This center's account:** organization 210998, on the free plan. The linked account (Deven) is an
admin. The session's `orgSettings.orgFeatures` lists which features the plan has. On the free plan,
recurring shifts, copying shifts, shift templates and time off are on. Unavailability, leave types
and reports are off.

| Path | What it has | Use |
| --- | --- | --- |
| `GET /account/session` | The signed-in user, the organization (plan, `isPremium`) and `orgSettings`: features, time clock settings, break settings, shift templates, first day of the week (Monday). | Checking which features exist before relying on them. |
| `GET /users/concise` | `{ users, groups }`: every user, active or not, with name, email, `timezone`, `hoursCap` (0 for everyone here), `role` (`admin`, `manager`, `user`), `active`, `deactivatedAt` and `groupIds`. 36 users, 8 active. | Roster (feature 2). |
| `GET /groups` | Positions, locations and the "Everyone" group, with `type`, `archivedAt` and `memberCount`. Locations: Aptos (the center), Online, Rio Del Mar Elementary School, Valencia Elementary School, and an archived "Mathnasium of Santa Cruz". Active people's positions: Owner, Assistant Center Director, Aptos Instructor. Center Director, Instructor and Lead Instructor only have inactive members. | Mapping locations and positions (feature 1). |
| `GET /calendar/{orgId}/users/{userId}?dates=` | Everyone's shifts and approved time off in the range, not only that user's, when the user is an admin. Shifts (`type: "shift"`) have `dtstart`, `dtend`, `user`, `location`, `position`, `breakDuration`, `status` (`published`, also `planning`), `slots` and, for repeating shifts, `rrule` (`freq`, `byday`, `interval`, `from`, `until`) with an ID of the form `<rrule id>:<date>`. Time off (`type: "leave"`) has `fullDay`, `approved` and the user. Four weeks held 68 shifts and 4 time-off entries. | Existing shifts and time off (features 3, 6 and 8). Whether pending requests appear here is still to check. |
| `GET /calendar/summaries?dates=` | Counts for the range: all, published, unpublished, unassigned and available shifts, and paid minutes. | A quick check after publishing. |
| `GET /leave/types` | Vacation, unpaid vacation, sick and so on. Leave types are a Premium feature, so time off here has no type. | Not needed. |
| `GET /leave` | Only the signed-in user's own time off, ignoring `dates`. | Not useful; use the calendar. |
| `GET /availability?userId=` | Answers 402 "Feature available only in Sling Premium". | Would be availability (feature 3). |
| `GET /reports/leave?dates=` | Answers 402, Premium only. | Not available. |
| `POST /shifts`, `PUT /shifts/{id}`, `POST /shifts/bulk`, `POST /shifts/delete`, `POST /shifts/unpublish` (not called) | Writing shifts. The `Shift` body has `user`, `location`, `position`, `dtstart`, `dtend`, `breakDuration`, `summary`, `rrule` and `status`. | Publishing (feature 8). |

**What the current schedule shows** (2026-11-16 to 2026-12-13): the center (Aptos) is staffed
Monday to Thursday from about 12–1 PM to 6 PM, and Sunday 12–4 PM. School programs: Valencia on
Mondays 2:15–3:45 PM and Fridays 12:15–1:45 PM, usually two people; Rio Del Mar on Tuesdays and
Thursdays 2:15–3:45 PM, two to four people. Program shifts use the program's location with the
person's usual position. Carol's shifts are in Sling like everyone else's.

## Roadmap

Each phase is useful on its own. For example, after phase 3 the director can copy a generated draft
into Sling by hand. Most students book, so schedules built from booked appointments are useful
before predicted attendance exists. Prediction comes after publishing, and Radius' past sign-in
records let its accuracy be checked against past weeks right away.

| Phase | Scope | Status |
| --- | --- | --- |
| 0. Foundations | Login with Radius, link Sling, embedded views, Cloudflare + D1 setup, then moved to AWS (Lambda, DynamoDB, CDK) on 2026-11-24 | Done |
| 1. Read the data | Groundwork: generated types, staging environment, a Durable Object sign-in lock per account, Sling sign-in moved into a Workflow. Then read Radius appointments (with student levels, and whether each is online) and the ratio, and the Sling roster, locations, time off and existing shifts. Show booked demand per time block in the app. | Built 2026-11-24. Appointments left over from ended enrollments flagged 2026-12-03. |
| 2. Setup | Center setup (hours, presence rules, school programs, the remote location). Roster details: roles, levels, teaching limits, assigned programs, remote work, work-from-home days, hour preferences. Availability for each employee, suggested from past Sling shifts. | Built 2026-11-24 |
| 3. Generate drafts | Scheduler v1 (HiGHS, decided 2026-11-24) with the coverage report, in the Draft tab. No publishing yet. | Built 2026-11-24. Hour balancing and consistency with the week before built 2026-12-01. Not yet: spreading unpopular shifts, test prep and assessment qualifications, breaks inside the model. |
| 4. Review and edit | Calendar view of the draft, manual edits, locking, regenerate around locks. | Built 2026-11-24, in the Draft tab. Edits are checked against the data read when the draft was generated. |
| 5. Publish | Create, update and remove the app's shifts in Sling. | Built 2026-12-03, in the Draft tab; not yet run against live Sling. |
| 6. Predict attendance | Read students' sign-in/out history, learn unbooked students' patterns, show booked vs. predicted demand, director overrides, accuracy checks against past weeks. | Built 2026-12-01, in the Prediction and Demand tabs; not yet run against live Radius. Calendar dates are suggested from the history (quiet days, and last year's quiet days ahead), for the director to confirm. |
| 7. Automation | Weekly run and nightly sync as Lambdas on EventBridge Scheduler, change detection, email to the director. | Planned |
| 8. History | Stored history, reports, longer-term prediction patterns, better solver if needed. | Planned |
| 9. Booking assistant (stretch) | Email first, with the director approving every booking and reply. Then automatic handling of simple requests from known parents. Then texts. | Planned |

How the app itself is worked on (a scheduler benchmark, fetching a week's data, agent instructions)
is planned separately in `docs/EFFICIENCY.md` (2026-12-15).

## Risks

- **Unofficial integrations**: neither Radius nor Sling offers a public API for this. The app uses the
  same web endpoints their own sites use, which can change without notice. Keep that code isolated,
  check responses, and fail loudly instead of publishing a schedule built on bad data.
- **Terms of service**: check that Radius' and Sling's terms allow automated access like this.
- **Sling sign-in cost**: every Sling sign-in costs a CapMonster captcha solve and up to a minute.
  Reuse the token and sign in again only when it expires.
- **Lambda limits**: the scheduler has to finish within 15 minutes. Test early with a realistic week
  (all employees, all appointments).
- **Stored credentials**: Radius and Sling passwords are stored encrypted under one key. Anyone with
  that key and the database can read them.
- **Late changes**: appointments booked or cancelled after publishing make the schedule wrong. Change
  detection (feature 9) is the answer, so it shouldn't slip too far.
- **Prediction errors**: predicted attendance will sometimes be wrong. Show booked and predicted
  demand separately, check accuracy every week, and let the director choose how much margin to staff
  for.
- **Student data**: visit history is about students, most of them minors. Store only what prediction
  needs, and delete old records once they stop being useful.
- **Rest breaks**: if the center is in California, employers must give a paid 10-minute rest break
  for every 4 hours worked (or major part of 4 hours). For each day a break is missed, the employee
  is owed an extra hour of pay. The center's breaks are paid, and a break with only two people on is
  fine, so a break is missed only when the ratio can't spare the person; the scheduler reports
  those.
- **Writing to Radius**: booking is the app's only write to Radius, and a bad booking affects a real
  family. Keep the director approving bookings until the bot has a track record.
- **Booking assistant mistakes**: the model can misread a message. Code checks every request
  against Radius, anything unclear goes to the director, and every decision is logged.
- **Texting**: in the US, sending business texts from an app needs the number registered with the
  carriers (A2P 10DLC) through the SMS provider. That takes time and costs a fee.

## Open questions

Answered questions are kept, struck through, with their answers.

1. ~~Where in Radius is the student-to-instructor ratio set, and does it vary by level or appointment
   type?~~ Answered 2026-11-23: in Center Settings, per level, with separate in-center and online
   ratios (feature 1).
2. ~~Does Sling store weekly hour limits or preferences for employees, or does the director enter them
   in the app?~~ Answered 2026-11-24: users have an `hoursCap`, but it's 0 (unset) for everyone, and
   preferences aren't in Sling. The director enters them in the app.
3. ~~How long are appointments, and what time block size should the scheduler use?~~ Answered
   2026-11-24: usually 60 minutes for elementary and middle school and 90 for high school, and usually
   the same length each time for a given student. They start on any 15 minutes, so the scheduler
   plans in 15-minute blocks (proposed, not yet built).
4. ~~One center, or several?~~ Answered 2026-11-24: one center.
5. ~~How far ahead is the schedule made, and when do employees need to see it?~~ Answered 2026-11-24:
   employees should have it 3 days ahead (feature 1).
6. ~~Visit history: what request does the Student Attendance Report make for its data, and how far
   back does this center's history go? Does a visit record the instructor? Can a walk-in be told
   apart from a booked visit other than by matching visits to appointments?~~ Answered 2026-11-23:
   see "Radius endpoints found so far". History starts 2023-01-03. Visits don't record the
   instructor. Walk-ins seem to appear as "Drop-In" appointments; confirm with the director.
7. ~~Should the app publish shifts straight to employees, or leave them unpublished in Sling for a
   final check there?~~ Answered 2026-11-24: leave them unpublished for now (feature 8).
8. How should the app notify the director: email (needs a domain to send from), or something else?
   Deferred (2026-11-24).
9. ~~Besides instructors, which roles need scheduling?~~ Answered 2026-11-24: any employee can be
   scheduled.
10. ~~Is a heuristic scheduler good enough, or is an optimization solver needed?~~ Answered
    2026-11-24: an optimization solver, HiGHS, running in the API Lambda (feature 6). A test on a
    synthetic week (`spikes/highs/`) solved in about a second. The greedy heuristic
    (`spikes/greedy/`) stays a fallback if HiGHS ever proves too slow on real weeks.
11. ~~How cautious should staffing be for predicted students?~~ Answered 2026-11-24: the expected
    number, no margin. Changed 2026-12-08 for arrival times only: each block is staffed so it's
    90% sure to have enough for when students arrive and leave (per block, siblings arriving
    together); whether they come stays at the expected number. See "Arrival margin" in
    docs/ARCHITECTURE.md.
12. ~~How much teaching does Carol want?~~ Answered 2026-11-24: ideally not much, 50% of her time on
    site at most.
13. ~~Does Carol's time go into Sling like everyone else's, or does the app only plan around it?~~
    Answered 2026-11-24: her shifts are in Sling, under the Owner position.
14. ~~Is grade the right measure of a student's level, or the level of math they're working on? Can
    Keiko teach middle school?~~ Answered 2026-11-24: use grade for now. Keiko can teach middle
    school. Still open: does test prep need its own level?
15. For the Valencia and Rio del Mar programs: which days and times, how many instructors, are they in
    Radius or Sling already, and how long is the drive from the center? Answered 2026-11-24 except the
    drive: both are Sling locations (days and times in "Sling endpoints found so far"), they're not in
    Radius, and Valencia needs 2 instructors, Rio del Mar 3. The drive is 10 minutes to Valencia and
    15 to Rio del Mar (answered 2026-11-24). Entered in the Center tab.
16. ~~Are breaks paid or unpaid, and should the scheduler aim for a third person whenever someone is
    due a break?~~ Answered 2026-11-24: paid. No third person: two people on, one of them on a
    break, is fine.
17. Booking assistant: which email address and phone number do parents use today, and who controls
    them? That decides how the bot receives messages and where replies come from. Deferred
    (2026-11-24).
18. ~~Do bookings made in myMathnasium show up in Radius' calendar right away? Can the center limit
    which times parents can pick there?~~ Answered by the myMathnasium guide: myMathnasium books
    straight into Radius' integrated scheduler, so yes. Parents can only pick times that have
    capacity, at the allowed start times. Steering them earlier would mean giving later times less
    capacity.
19. ~~Besides sessions left this month, does anything else limit booking?~~ Answered by the guide:
    daily and weekly booking limits (center-wide, overridable per enrollment), a monthly limit for
    monthly memberships, and each enrollment's session length (feature 11).
20. ~~If the earliest time in a parent's window would need an extra instructor but a later time has
    room, should the bot offer the later time, or ask the director first?~~ Answered 2026-11-24: offer
    the later time.
21. ~~How does Radius mark an online appointment: a field on the appointment, a separate resource,
    or something else? Is the ratio the same for online students?~~ Answered 2026-11-23: a delivery
    method field on the appointment. Online students have their own, lower ratio.
22. ~~Can an instructor at the center teach online students alongside in-center ones?~~ Answered
    2026-11-24: yes. A mixed group is counted by share (confirmed 2026-11-24): each student uses up
    their own ratio's share (an in-center elementary student 1/4 of an instructor, an online one
    1/3), and the total can't pass one instructor.
23. ~~Besides Carol, who can work from home? Does the center use Sling's time clock with
    geofencing?~~ Answered 2026-11-24: anyone can. The time clock is off. Remote shifts use Sling's
    existing "Online" location (feature 8).
24. ~~On Carol's days at home, should the scheduler give her online students to teach, or keep those
    days for admin work? Is the center open on Sundays?~~ Answered 2026-11-24: keep them for admin
    work. The center is open on Sundays.
25. ~~Where does availability come from, since this center's Sling plan doesn't have it?~~ Answered
    2026-11-24: it's built into the app (feature 3).
26. ~~What happens to the hand-made repeating shifts already in Sling?~~ Answered 2026-11-24:
    schedule around them, as fixed shifts.
27. ~~Should the app keep Radius' booking capacity in line with each week's schedule?~~ Answered
    2026-11-24: not for now. The app doesn't touch Radius' capacity.
28. ~~Is this center set up as a Scheduling Center (the myMathnasium integrated scheduler), and are
    any pods or groups used in Default capacity?~~ Answered 2026-11-24: it uses myMathnasium's
    scheduler, and it doesn't use pods, so capacity is just the default capacity rows.
29. ~~Session write-ups (feature 6): how long does one take on average? Do they count toward a
    person's teaching limit?~~ Answered 2026-12-09: 3.5 minutes on average, and yes, they count
    toward the teaching limit.
30. ~~Do school program sessions have write-ups?~~ Answered 2026-12-09: yes, but the program's shift
    times already include them, so program shifts stay as they are.
31. Cutting stays at the booked end (feature 6): should drafts cut unless the director turns it off,
    or only once it's turned on? Planned on by default, since every cut is marked and costs as much
    as a second switch.
32. ~~Can a private session be cut at its booked end?~~ Answered 2026-12-11: yes. The private is
    split into the booked part and the rest, taught by the same person.
33. Siblings with different booked ends: cut each at their own end, or none? Planned: siblings with
    the same end share one cut, and the others are decided apart.
34. Are the default costs right: 10 for a student switching instructors, 50 for switching again and
    for a cut? To check on real weeks, with the director looking at the switches and cuts drafts
    make.
