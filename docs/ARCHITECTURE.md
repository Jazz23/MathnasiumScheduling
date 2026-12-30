# Architecture

The app's current design and the decisions behind it. Read this before making a major change.

This file only covers what is built or decided. What's planned, and the proposals that are still
open (including the AWS recommendations), are in `docs/PLAN.md`. When a proposal is decided
or built, record it here and update the plan to match.

## Contents

Read only the section you need.

- [Decisions](#decisions)
- [Overview](#overview)
  - [Routes](#routes)
- [Accounts and sessions](#accounts-and-sessions)
- [Sling link](#sling-link)
- [Reading Radius and Sling](#reading-radius-and-sling)
- [Center setup and roster](#center-setup-and-roster)
- [Draft schedules](#draft-schedules): the longest section. Its topics start with a bold name, so
  search for it: **The model**, **Daily staffing**, **Two tiers of shortfall**, **A person's own
  ratio**, **Private sessions**, **Assessments and conferences**, **Minimum shift length and
  programs**, **Costs and profiles**, **Cost by kind**, **No idle time**, **Session write-ups**, **Preferred most days
  a week**, **Days off together**, **Program priority tiers**, **Work time per travel time**,
  **Recurring shifts**, **Recurring shifts that give way to programs**, **Hour balancing**, **Consistency with last week**, **Editing**, **Shifts
  already in Sling**, **Breaks are in the model**.
- [Publishing to Sling](#publishing-to-sling)
- [Predicted attendance](#predicted-attendance)
- [Deck updates](#deck-updates)
- [Paper check](#paper-check)
- [Stored credentials](#stored-credentials)
- [Embedded views](#embedded-views)
- [Database](#database)
- [Secrets and configuration](#secrets-and-configuration)
- [Build and development](#build-and-development)
- [Known limitations](#known-limitations)

## Decisions

| Decision | Why |
| --- | --- |
| **Fully serverless on AWS** (moved from Cloudflare on 2026-11-24): CloudFront serves the app from S3 and sends the API and proxies to a Lambda; DynamoDB stores the data. Deployed with the AWS CDK in TypeScript, to us-east-2 (the only region the AWS account allows). | No server to maintain. Lambda has no CPU limit like Workers' (the scheduler needs seconds of CPU, see `spikes/highs/`), and runs up to 15 minutes. |
| **Only the director uses the app.** Employees keep using Sling, and parents never use the app. | Employees already request time off in Sling and see their shifts there. One user keeps the app simple. |
| **One center.** Settings, roster and linked accounts aren't split by center. | The app is for this center only (decided 2026-11-24). |
| **Radius and Sling stay the sources of truth.** Appointments, the student-to-instructor ratio, attendance history and sessions left this month come from Radius. Time off and the published schedule come from Sling. The app stores only what neither one has. | No second copy of data to keep in sync, and the center keeps working the way it does today. |
| **Employee availability is entered in the app**, by the director (decided 2026-11-24). | Availability is a Sling Premium feature, and the center is on the free plan, so Sling has none to read. |
| **The app only changes Sling shifts it created itself**, except when the director sends a draft that ignored the shifts made in Sling and chooses to delete them (decided 2026-12-03), after a confirmation listing them. | Shifts the director makes by hand in Sling are never overwritten without asking. |
| **The app's shifts go into Sling unpublished**; the director publishes them there (decided 2026-11-24). | A last check in Sling before employees are notified. |
| **App accounts are Radius accounts** ("Login with Radius"). | Radius has no OAuth, so there's nothing to sign in with except a Radius username and password. Everyone who would use the app already has one, so there's no separate password to manage. |
| **The app stores Radius and Sling passwords, encrypted.** | Radius has no refresh tokens, and Sling's token expires. To keep working without asking the director to log in again, the server signs in again itself. |
| **CapMonster solves Sling's login captcha.** | Sling's login API requires a reCAPTCHA token. |
| **Radius and Sling are shown in the app through same-origin proxies.** | Both refuse to be shown in another site's iframe. Proxying also keeps their cookies and tokens on the server. |
| **React built with Vite**, no framework. Bun is the package manager and script runner. The server is plain Fetch API code (`Request` in, `Response` out), run by Hono's Lambda adapter in production and by the Vite dev server in dev. | One dev server gives hot reload for both on one origin, and the server code doesn't depend on where it runs. |
| **DynamoDB, one table** (decided 2026-11-24). | Serverless with no VPC, and nearly free at one director's scale. The app's data is small and read whole (all programs, the whole roster), so it fits a few item types under one partition. |
| **One sign-in at a time per account, coordinated in DynamoDB** with conditional writes. | Requests that find an expired login together share one sign-in, instead of each signing in again (for Sling, each paying for a captcha). Requests can land in different Lambda instances, so the lock can't live in memory. |
| **Sling sign-in runs in its own Lambda, invoked asynchronously** (decided 2026-11-24). | It waits up to 2 minutes for the captcha, and keeps going if the tab closes. The simplest thing that fits a 2-minute job; Step Functions or durable functions would add little. |
| **Generating a draft runs in its own Lambda, invoked asynchronously, and the Schedule tab polls for it** (decided 2026-12-10). | Reading Radius and Sling and then solving for 45 seconds went past CloudFront's 60-second wait and got 504s. The same pattern as the Sling sign-in, rather than asking AWS to raise CloudFront's limit, so the solver's time isn't tied to a request. |
| **Visit history is read from Radius when needed, not stored** (decided 2026-12-01). | Radius stays the source of truth, and no data about students (most of them minors) is copied into the app. The Attendance Report returns any range in a request or two, and reads are cached in memory to stay under Radius' rate limit. Only the director's prediction settings, calendar dates and per-student corrections are stored. |
| **An unbooked visit is a visit on a day the student had no scheduled or attended appointment** (decided 2026-12-01; since 2026-12-10, none booked as of the day's lead: see below). | It doesn't depend on Radius creating a Drop-In entry for every walk-in, which isn't confirmed. |
| **Drafts go to Sling one shift at a time, and the app records the Sling ID of each shift it creates** (built 2026-12-03). Sending again matches by draft shift, then by person and day, and updates, creates or deletes to match. | Sling has no idempotency key, so the record is how sending twice updates instead of duplicating, and how the app knows which shifts are its own. Matching by person and day moves a regenerated draft's shifts instead of deleting and recreating them. |
| **An appointment is flagged as maybe left over from an ended enrollment when it's scheduled, from today on, for a student missing from Radius' active student list** (built 2026-12-03; since 2026-12-08 still demand until the director ignores the student). It's shown with a red "!", and faded once ignored. Not dropped automatically: Radius' active list can be wrong or late (a re-enrolling student, a trial). | Radius doesn't remove a student's future recurring appointments when their enrollment ends. The active list is one request, already read (and cached) for sessions left; checking each appointment's enrollment would take one calendar request per day. |
| **School program sessions aren't center demand or history** (decided 2026-12-04): the attendance report is read with `schoolPartnership=0` (no school partnership; 1 = has one, 2 = all), and appointments with "After School Program" as their session type are dropped (`server/radiusData.ts`). Drop-ins of students with a school partnership are dropped too (decided 2026-12-14): the appointments' drop-in dates are looked up in the report with `schoolPartnership=1`. | Those students are taught at the school, and no one books them appointments, so the prediction learned their check-ins as walk-ins and expected them at the center. Radius records a program check-in as a center drop-in under the student's usual session type ("Monthly Sessions"), so on 12/14 four program students showed as in-center elementary students. Radius' own filter is exact; a program student's booked center appointments still count, but an unbooked center visit of theirs is left out too. A program student without the school partnership set in Radius still counts. |
| **Appointments are read in one request** (decided 2026-12-04): `pageSize` 50,000, failing if Radius sends fewer than its `Total` (`server/radiusData.ts`). | Radius' GetAppointments ignores `page` and always answers with the first page. With 1,000 a page, a 25-week history (about 4,000 appointments) came back as the same first 1,000, all Drop-Ins, four times, so prediction learned from no booked appointments at all. The Attendance Report does page. |
| **Prediction learns from what was booked when the schedule is made, not from what was booked in the end** (decided 2026-12-10). For each date it predicts, the days ahead it is (the lead) decide which past bookings counted as known: one booked that many days or more before its own date. A visit booked later is learned as an unbooked visit, and a known booking cancelled later as a miss. Radius gives each appointment's booked date (`BookedOnDateString`) and last change (`LastModifiedString`, taken as when it was cancelled). | Over 12 weeks to 2026-12-09, about 40% of attended appointments were booked under a week ahead, so a draft made the Wednesday before couldn't see them. Learned from final statuses, those visits counted as booked, so a student who books a few days ahead had no chance of an unbooked visit and wasn't expected until they booked. This is booking pickup, as hotels and clinics forecast: what's booked now, plus what usually gets booked by the day, less what usually gets cancelled. It kept the model's form (and its "came 3 of the last 8" explanations) instead of replacing it. |
| **Only coverage needs can justify another employee on a day** (2026-12-14). Size the team using expected visits at usual times, required staffing and breaks. Apply hours preferences and arrival uncertainty within that headcount. | When two employees can cover the day, keeping one at their preferred weekly hours should never bring in a third. |
| **Assessments and parent-teacher conferences come from a Google Calendar, read through its secret iCal address** (built 2026-12-09), which the director pastes into the Center tab. It's stored encrypted with `RADIUS_CREDENTIAL_KEY` and never sent back to the browser. | They're booked there, not in Radius. The secret address needs no Google Cloud project, service account or Google sign-in, and nothing set up per stage. It's a credential (anyone with it can read every event), so it's kept like the passwords; if it leaks, the director resets it in Google Calendar and pastes the new one. |
| **Times blocked off in Radius are closed** (decided 2026-12-10): Radius' Center Availability → Blocked dates (`GET /CenterAvailability/GetBlockedDates`, one request) is read whenever a week's demand or draft is, and each blocked day or hour range is taken out of that day's opening hours (`openWindows()` in `server/closures.ts`). Not cached, so a block just added counts at once. A failed read leaves the hours as they are, with a note. | The director already blocks holidays and closures in Radius so parents can't book them; entering them again in the app would be a second copy to keep in sync. |
| **School programs have their own closed days** (decided 2026-12-10): date ranges stored on each program (`closedDates`), entered on the Center tab. Drafts don't staff the program's sessions on them, and recurring shifts at that program are left out. Center closures don't close programs, nor the reverse. | Programs follow their school's calendar (breaks, holidays), which isn't in Radius or Sling. |
| **Deck update requests come from Radius' Digital Workout Plan report, and are done by a deck made after the session ends, an assessment added that day or later, or the director's mark** (built 2026-12-17). Students are grouped by where they're taught: a student with a school partnership in Radius goes under the program whose name matches their school in Radius' School Report, and everyone else under the center. | Instructors already tick "Needs Primary/Secondary Deck update" in each session's DWP entry; Radius has no list of the open ones. An assessment is pages for the student to work through, so it stands in for a deck from when it's added, taken or not; Radius gives the date it was added but not the time, so one added the day of the request counts (the director's calls, 2026-12-17). |
| **Photographed papers are read by Claude, on the server, and not stored** (built 2026-12-29). Radius' active student list decides who the name fits, and a person confirms it. | Handwriting is beyond ordinary OCR. The photos show students' names and work, so they go only to the Claude API and are dropped after the answer. A misread name or date must not end up as someone's attendance. |
| **Responses are streamed** (function URL in `RESPONSE_STREAM` mode). | Sling's JavaScript bundles can be bigger than Lambda's 6 MB limit for buffered responses. |

## Overview

```
Browser ──> CloudFront
              ├─ /api/*, /radius*, /sling*, /signalr/* ──> API Lambda (server/lambda.ts → server/app.ts)
              └─ everything else ──> S3 (the React app; paths without a file extension get index.html)

API Lambda (server/app.ts)
  ├─ /api/auth/*, /api/sling ──> DynamoDB (accounts, sessions, stored logins)
  ├─ /api/setup/*, /api/roster/* ──> DynamoDB (center setup, roster) + Sling reads
  ├─ /api/demand ──> Radius reads + Sling reads + DynamoDB
  ├─ /api/drafts/* ──> Sling shift writes + DynamoDB; generating invokes the draft generation
  │                     Lambda asynchronously: Radius reads + Sling reads + HiGHS + DynamoDB
  ├─ /api/prediction/* ──> Radius reads (visit history, cached) + DynamoDB
  ├─ /api/paper/* ──> Claude API (reads the photo) + Radius (students, attendance, learning plans)
  ├─ /api/deck-updates/* ──> Radius reads (DWP entries, assessments, decks) + DynamoDB
  ├─ /radius/*   ── signed-in proxy ──> radius.mathnasium.com
  ├─ /sling/*    ── proxy ───────────> app.getsling.com
  └─ /sling/__api/* ── adds token ───> api.getsling.com

Sign-ins go through server/accountLock.ts:
  Radius: signs in itself, holding a lease in DynamoDB
  Sling:  invokes the Sling sign-in Lambda (server/slingSignIn.ts) asynchronously,
          which calls CapMonster (api.capmonster.cloud) to solve the captcha
```

The infrastructure is one CDK stack per stage (`infra/stack.ts`). CloudFront's paths for the API
Lambda have to match `SERVER_PATHS` in `server/app.ts`, which the dev server uses too. CloudFront
doesn't cache them, and passes on every header except `Host`.

### Routes

| Route | File | What it does |
| --- | --- | --- |
| `POST /api/auth/radius` | `server/auth.ts` | Log in with Radius. Creates or updates the account and starts an app session. |
| `DELETE /api/auth/radius` | `server/auth.ts` | Unlink Radius: deletes the account, its stored password and cookies, all its sessions and its Sling link. |
| `GET /api/auth/me` | `server/auth.ts` | The signed-in account, or 401. |
| `POST /api/auth/logout` | `server/auth.ts` | Ends this browser's session. Radius stays linked. |
| `GET`, `POST`, `DELETE /api/sling` | `server/sling.ts` | Whether Sling is linked; start linking Sling (202 with the sign-in's ID); unlink Sling, stopping a sign-in that's still running. |
| `GET /api/sling/sign-in/:id` | `server/sling.ts` | Whether a Sling sign-in is pending, done or failed. Only the account's own sign-ins. |
| `/radius/*` | `server/radiusProxy.ts` | Radius pages and requests, made as the signed-in account. |
| `/sling/*` | `server/sling.ts` | Sling's web app files. |
| `/sling/__api/*` | `server/sling.ts` | Sling's API, with the stored token added. |
| `/radius/__proxy-sw.js`, `/sling/__proxy-sw.js` | the proxy files | Service workers for the embedded views (see below). |
| `GET /api/demand?start=&days=` | `server/demandApi.ts` | Booked and expected demand per 15-minute block for up to 14 days, with the appointments (and each one's chance the student comes), the predicted unbooked visits, the people on Sling's schedule, time off (with each person's Sling ID and its part on each day, which the Schedule tab's week and day views show on their rows) and Sling's shifts (with their Sling IDs, people and places). Each day's `hours` are its opening hours less the times blocked off in Radius, which are also listed as `closures`. |
| `GET /api/setup` | `server/setup.ts` | Center settings, opening hours and school programs. |
| `PUT /api/setup/center` | `server/setup.ts` | Saves the settings and replaces the opening hours. |
| `GET /api/costs` | `server/costs.ts` | The costs drafts weigh (names, descriptions, units, defaults, ranges), the saved profiles and which one drafts use. |
| `POST /api/costs/profiles`, `PUT`, `DELETE /api/costs/profiles/:id` | `server/costs.ts` | Saved cost profiles: `{ name, weights }`. Deleting the active one goes back to the defaults. |
| `PUT /api/costs/active` | `server/costs.ts` | `{ id }`: the profile drafts use; null for the built-in defaults. |
| `GET /api/setup/sling-groups` | `server/setup.ts` | Sling's locations and positions, for mapping. |
| `POST /api/setup/programs`, `PUT`, `DELETE /api/setup/programs/:id` | `server/setup.ts` | School programs, their sessions and closed days. |
| `GET`, `PUT`, `DELETE /api/setup/assessment-calendar` | `server/setup.ts`, `server/assessmentCalendar.ts` | The assessment calendar's status (linked when, last read, events in the next four weeks; never the address); link it (`{ url }`, read once before it's saved); unlink it. |
| `GET /api/roster` | `server/roster.ts` | Everyone on the roster, with programs, availability and preferences. |
| `POST /api/roster/sync` | `server/roster.ts` | Imports people from Sling. |
| `PUT /api/roster/:slingUserId` | `server/roster.ts` | Saves a person's details and program priority tiers. |
| `PUT /api/roster/:slingUserId/availability` | `server/roster.ts` | Replaces one availability pattern (`effectiveFrom` and its windows). |
| `PUT /api/roster/:slingUserId/preferences` | `server/roster.ts` | Replaces a person's prefer/avoid times. |
| `PUT /api/roster/:slingUserId/recurring` | `server/roster.ts` | Replaces a person's recurring shifts. |
| `GET /api/roster/availability-suggestions?weeks=` | `server/roster.ts` | Each person's usual times from their past Sling shifts. |
| `GET /api/drafts/generating` | `server/draftApi.ts` | The weeks whose draft is generating now, each with its generation's state, so a page opened (or reloaded) meanwhile follows them all. |
| `GET /api/drafts/:weekStart` | `server/draftApi.ts` | The latest draft for the week starting that Monday (shown Monday to Sunday, like Sling), or null, the app's shifts in Sling for it (how many, when sent), and the latest generation (running, done or failed, with its message), or null. |
| `GET /api/drafts/:weekStart/download` | `server/draftApi.ts` | The stored draft, the inputs it was solved from and the overridden recurring shifts, as a file (`draft-<weekStart>.json`), for re-solving the week outside the app, e.g. to profile the solver. Linked from the Schedule tab's draft line. |
| `POST /api/drafts/:weekStart/generate` | `server/draftApi.ts` | Starts generating a new draft for the week in the background, keeping the last draft's locked shifts, and returns at once (202) with the generation's state. An existing job takes precedence. `slingMode` controls shifts already in Sling. |
| `PUT /api/drafts/:weekStart/shifts` | `server/draftApi.ts` | Replaces the draft's shifts with the edited list and checks them. |
| `PUT /api/drafts/:weekStart/events` | `server/draftApi.ts` | `{ uid, date, kind }`: the director's kind (assessment or conference) for one calendar event, remembered for later drafts; the draft is checked again with its shifts unchanged. |
| `POST /api/drafts/:weekStart/publish` | `server/draftApi.ts`, `server/publish.ts` | Sends the draft to Sling: creates, updates and deletes the app's shifts for the week to match, new ones unpublished. `{ deleteSling: true }` also deletes the shifts made in Sling that the draft ignored. |
| `DELETE /api/drafts/:weekStart/publish` | `server/draftApi.ts`, `server/publish.ts` | Deletes the app's shifts for the week from Sling. |
| `GET /api/prediction?start=` | `server/predictionApi.ts` | The 7 days' (from any day; the Schedule tab sends a Monday) predicted unbooked visits, the students behind them, booked appointments' expected show rate, settings and calendar dates. |
| `GET /api/prediction/raw?start=` | `server/predictionApi.ts` | The week's forecast as drafts build it, unprocessed: the week's appointments, levels, booked and unbooked visits with their spreads and timings, families and the arrival confidence. Reads only. For re-working demand outside the app (it measured cuts at the booked end, docs/PLAN.md). |
| `GET /api/prediction/accuracy?weeks=` | `server/predictionApi.ts` | Up to 8 past weeks, each predicted as of the Wednesday before it, from the history and bookings known then, and compared with the visits. |
| `PUT /api/prediction/settings` | `server/predictionApi.ts` | Saves the prediction settings. |
| `POST /api/paper/read` | `server/paperCheck.ts` | The mastery checks and workout plans in a photo (base64 JPEG, PNG or WebP), read by Claude, with the students each name fits. |
| `POST /api/paper/attendance` | `server/paperCheck.ts` | A workout plan's sessions compared with the student's visits in Radius. |
| `GET /api/paper/students`, `POST /api/paper/enter` | `server/paperCheck.ts` | Every student's name, active or not, and a mastery check typed in (name and PK number). |
| `POST /api/paper/history` | `server/paperCheck.ts` | 30 lines of a student's attendance, newest first, by page. |
| `POST /api/paper/mastery`, `POST /api/paper/enrollments` | `server/paperCheck.ts` | A PK in the student's learning plans, and the enrollments a session can go on. |
| `POST /api/paper/master`, `POST /api/paper/session` | `server/paperCheck.ts` | Change Radius: mark a PK as mastered, add a missing session. |
| `POST /api/prediction/calendar`, `PUT`, `DELETE /api/prediction/calendar/:id` | `server/predictionApi.ts` | Dates that change attendance (holidays, closures, seasons). |
| `PUT`, `DELETE /api/prediction/overrides/:studentId` | `server/predictionApi.ts` | The director's correction of a student's predicted visits. |
| `PUT`, `DELETE /api/prediction/ignored/:studentId` | `server/predictionApi.ts` | Ignores (or counts again) the appointments of a student not active in Radius. |
| `GET /api/deck-updates[?refresh=1]` | `server/deckUpdates.ts` | The last 60 days' deck update requests, the latest per student, open (with later sessions that said no update was needed) or how it was done, grouped by location; and how many students' decks are still to be read. `refresh=1` reads Radius again instead of using the last 5 minutes' read, open students' assessments included. |
| `PUT`, `DELETE /api/deck-updates/:studentId/done` | `server/deckUpdates.ts` | `{ through }`: marks a student's requests up to that time done (a later request opens it again); or undoes the mark. |
| `GET /api/db/health` | `server/app.ts` | Checks DynamoDB. |

Any other `/api/*` path returns 404 as JSON.

## Accounts and sessions

**Login with Radius** (`server/auth.ts`, `server/radius.ts`):

1. The app's own login form sends the Radius username and password to `POST /api/auth/radius`.
2. The server loads Radius' login page (`/Account/Login`) for its anti-forgery token and cookie, then
   posts the credentials. Radius redirects away from the login page on success and shows the form
   again on failure.
3. The server saves the Radius session cookies and the encrypted password on the account item. The
   username is unique and case-insensitive (a `USERNAME#` item points to the account), so logging
   in again updates the same account.
4. It starts an app session: a random 32-byte token in an `HttpOnly`, `Secure`, `SameSite=Lax`
   cookie named `session`, valid for 30 days. Only a SHA-256 hash of the token is stored. DynamoDB's
   TTL deletes expired sessions, and reads check the expiry too, since TTL can lag.

**Acting as the account in Radius**: `radiusFetch()` sends a request with the stored cookies. If
Radius answers with a 401 or a redirect to its login page, it asks `radiusSignIn()` for new cookies
and retries once. It doesn't follow redirects, and the request body must be replayable
(not a stream), because it may be sent twice. All Radius access goes through it.

**Sign-in lock** (`server/accountLock.ts`): a caller passes the time it sent the request that was
turned down. If a sign-in finished after that, the caller gets that result instead of starting
another. For Radius, the account item records when the server last signed in. A caller that needs
a sign-in takes the account's `LOCK#radius` lease (a conditional write that succeeds only if the
lease is free or past its 60-second expiry), decrypts the password, signs in and saves the cookies.
Callers that don't get the lease check every half second for a newer sign-in, for up to 90
seconds. For Sling, see below.

## Sling link

`server/sling.ts`:

1. The director enters their Sling email and password (`POST /api/sling`). The server encrypts the
   password and starts a sign-in with it (`slingSignIn()` in `server/accountLock.ts`): it writes a
   pending sign-in record, `sling-<account ID>-<time>`, and points the account's `SLING_SIGN_IN`
   item at it, marking any older pending one cancelled. Then it invokes the Sling sign-in Lambda
   asynchronously with the account ID, the sign-in ID and the encrypted credentials. It answers 202
   with the sign-in ID, and the page checks `GET /api/sling/sign-in/:id` every 3 seconds.
2. The Lambda (`server/slingSignIn.ts`) decrypts the password and asks CapMonster to solve Sling's
   reCAPTCHA v2 (task type `RecaptchaV2Task`, with the site key from Sling's login page). It checks
   every 5 seconds, for up to 2 minutes. A solve usually takes 10–60 seconds.
3. It posts the email, password and captcha answer to `api.getsling.com/v1/account/login`. Sling
   returns its token in the `Authorization` response header, along with the organization ID. A 401 or
   409 means wrong credentials, unless the message mentions the captcha. Wrong credentials fail the
   sign-in at once (`SlingLoginError`). Anything else is retried once, after 10 seconds, since each
   attempt pays for a captcha. Lambda's own retries are off.
4. In one transaction, it saves the token, organization ID and encrypted password as the account's
   Sling link and marks the sign-in done, on condition that `SLING_SIGN_IN` still points at it. That
   condition is how a newer sign-in, or unlinking Sling, stops an older one: it finishes but can't
   save. A sign-in still pending after 10 minutes counts as failed (its Lambda timed out or
   crashed).

**Using the token**: requests to `/sling/__api/*` get the stored token added. If Sling answers 401,
the server signs in again with the stored login. It reuses a running sign-in, or one that finished
after the turned-down request, and otherwise starts one. Starting one replaces `SLING_SIGN_IN` with
a compare-and-swap, so of two requests that start at once, one starts it and the other joins it.
The request waits for it (up to 3 minutes) and retries once. If Sling sends back a refreshed token,
it is saved.

Sling sits behind Cloudflare's bot protection, which rejects requests without a browser-like
`User-Agent`, so the server sends one.

## Reading Radius and Sling

The scheduler's data comes from two modules, and nothing else calls Radius or Sling for data:

- **`server/radiusData.ts`**: Radius' levels and ratios (parsed from the Center Settings page,
  where they're embedded as `radius.utilities.levels.push({...})` calls) and appointments (the
  Appointment Management grid's data request). Radius' POSTs need an anti-forgery token from any
  page, so the levels page load also provides the token. If a POST comes back as an error page (the
  session was renewed and the token went stale), it loads the page again and retries once. Dates
  and times are read from Radius' ready-made local strings, so no time zone conversion is needed.
- **Visit history and sessions left** (also `server/radiusData.ts`): the Student Attendance Report's
  rows (`fetchVisits`) and the attendance list's sessions left per active student
  (`fetchStudentSessions`). Their field names weren't all captured, so rows are read by trying the
  likely names, and a row missing what's needed throws with the field names it had. Dates may come
  as `/Date(ms)/` (converted with the center's time zone), US or ISO strings.
- **`server/slingData.ts`**: people and groups (`/v1/users/concise`), and the calendar of shifts and
  time off (`/v1/calendar/{org}/users/{user}`, which returns everyone's for an admin). It also
  writes shifts, for publishing: `POST /v1/shifts`, `PUT /v1/shifts/{id}` and `POST /v1/shifts/delete`
  (a list of `{ id }`), from the Swagger description embedded in Sling's web app, all with
  `ignoreConflicts=true` (the director decides conflicts on the Schedule tab). Calls go through
  `slingRequest()` (`slingGet()` for reads) in `server/sling.ts`, which uses the stored token and
  signs in again when it expires, like the proxy.

Both check the shapes they get back and throw on anything unexpected, rather than guessing.

**The assessment calendar** (`server/assessmentCalendar.ts`, built 2026-12-09): the Google Calendar
where assessments and parent-teacher conferences are booked, read as an `.ics` file through its
secret iCal address. Only `https://calendar.google.com/calendar/ical/…/private-…/basic.ics` is
accepted, so the server can't be pointed anywhere else. It's fetched with a 15-second timeout and a
10 MB limit, cached in memory for 5 minutes, and parsed with ical.js, which expands repeating events
with their exceptions and deleted dates and converts time zones to the center's. All-day and
cancelled (`STATUS:CANCELLED`) events are left out, and so are bookings with `[NOT COMING]` in the
title (how the booking form marks a cancellation). Each event is an **assessment**, a
**conference** or **other** (`eventKind()`, pure), in this order:

1. The title says so: "Conference" (as in "Parent Conference - Name") or "Assessment" (as in
   "Mathnasium Assessment - Name").
2. A booking-form event ("[CONFIRMED] Appointment Booked:", with `key: value` lines in its
   description): its `child_name` is looked up among Radius' active students (the attendance list).
   A match is a conference; no match (a lead, a former student, a misspelling) is an assessment.
   Names are compared without case, accents or punctuation, first and last name in either order,
   middle names ignored. Since only "active or not" matters, the guardian's name can't change the
   outcome and isn't read, and Radius' leads list isn't needed. A booking with no child, or with a
   `radid` other than `aptos`, adds a warning.
3. Anything else is **other** (decided 2026-12-09: the calendar holds events that are neither). It's
   listed on the Draft tab but not staffed.

The director can correct an event's kind on the Draft tab; that's stored by the event's UID and date
(`EVENT_KIND#<uid>#<date>`) and wins over the match. Only the kind and a label ("Assessment: Name")
are kept: the booking's phone, email and other fields are never stored. Events outside opening
hours, or on a closed day, are staffed too: their blocks widen the day's window for center shifts,
as early privates do, and the presence rules still apply only during opening hours. If the calendar is linked
but can't be read, generating a draft fails with a message pointing to the Center tab, since a draft
that silently left out every assessment would look fine and be wrong.

**Demand** (`server/demand.ts`) is pure: it turns appointments and levels into students and
instructors needed per block. An appointment counts if it's scheduled, attended or a drop-in, and
not of an inactive student the director ignored (below), in
every 15-minute block it overlaps, at its level's in-center or online ratio. A private session
(Radius session type containing "Private") takes a whole instructor instead, and is also listed on
its own (`privateSessions`) for the scheduler. It counts weighted items
(`demandFrom`), so expected demand reuses it with each student weighted by their chance of coming. Grades map to levels
through Radius' grade ranges (Pre K = -1, K = 0, College counts as 12). The Schedule tab reads
Radius and Sling fresh on each load, two requests each, with nothing cached. That stays well within
Radius' rate limit for one director.

**Left over from ended enrollments** (built 2026-12-03, changed 2026-12-08): Radius doesn't remove a student's future
recurring appointments when their enrollment ends. `flagLeftovers()` (`server/predictionApi.ts`)
marks a scheduled appointment from today on as `leftover` when the student isn't on Radius' active
student list (the attendance list, cached 15 minutes like the prediction's reads). It runs before
demand is counted on the Schedule tab, in its prediction panel and when generating a draft. A
leftover is only a warning: it still counts as demand and in the prediction until the director
ignores the student (`PUT /api/prediction/ignored/:studentId`, stored as `CENTER`/`IGNORED#id`).
Then their leftovers are `ignored` and count in neither. The mark applies only while the student is
inactive, so a student who re-enrolls counts again without anyone undoing it. Past weeks aren't
checked (the list describes today). If the list can't be read, or comes back empty, nothing is
flagged and a note says so. The Schedule tab lists the week's appointments with a red "!" on
leftovers, an Ignore / Count again button on each, and ignored ones faded; the director removes
true leftovers in Radius.

## Center setup and roster

Everything Radius and Sling don't hold is in DynamoDB:

- **Center setup**: one settings item with the opening hours, and one item per school program with
  its weekly sessions and closed days (date ranges, such as a school's winter break). Times blocked
  off in Radius close the center on top of the opening hours (see Decisions). Settings not saved yet take their defaults from `DEFAULT_SETTINGS` in
  `server/setup.ts`. Settings cover the presence rules, shift and break rules, travel, cadence, hour balancing, consistency with last week and which
  Sling locations are the center and remote work.
- **Roster**: one item per Sling user, holding their details, program priority tiers, availability
  and preferences. `POST /api/roster/sync` adds active Sling users who aren't on
  the roster, guessing their role from their Sling positions, and refreshes everyone's name, email,
  positions and active flag. The director's details are never overwritten.
- **Availability**: weekly patterns, each a list of windows with a starting date (`effectiveFrom`); the pattern in force on a date is the latest one starting on or before it. The
  suggestions merge the shifts each person worked on each weekday over the last 8 weeks, at any
  location, read four weeks per Sling request.
- **Recurring shifts**: shifts a person works every week (weekday, times, and center, remote or a
  school program), entered on the Roster tab. Shifts on the same day can't overlap. See "Draft
  schedules" for how they're placed.
- Supervisors are the owner and assistant center directors (`SUPERVISOR_ROLES`).
- "Runs assessments" and "Runs conferences" say who can take each kind of event from the
  assessment calendar. Both start off for people imported from Sling.

## Draft schedules

`POST /api/drafts/:weekStart/generate` (`server/draftApi.ts`) reads the week from Radius (levels and
appointments) and Sling (existing shifts and time off), one request after another, then solves it
with `server/scheduler.ts` and stores the result as one item (`DRAFT#<weekStart>`: the draft, and the
inputs it was made from, both as JSON).
It runs in the background (built 2026-12-10), as reading and then solving for up to 240 seconds can
take longer than CloudFront's 60-second wait for a request: the request writes the week's job
(`DRAFT_JOB#<weekStart>`: an ID, running, when it started) and invokes the draft generation Lambda
asynchronously (`runDraftGeneration()`; in dev, the dev server runs it after the response). That
Lambda generates, saves the draft only if its job is still the week's latest, and marks the job done
or failed with the error's message. Only one runs per week: starting while one runs returns that one.
A job still running after 11 minutes (the Lambda's timeout is 10) counts as failed. The Schedule tab
checks `GET /api/drafts/:weekStart` every 3 seconds while it runs, and shows a failure newer than
the draft. Generating carries on if the page is closed. Edits made to the old draft while it runs are
replaced by the new draft, so that week's draft can't be edited or sent meanwhile; everything else
stays usable (decided 2026-12-15): other weeks, other tabs, and generating other weeks at the same
time. The tab follows every week generating (those running when it opens, from `GET
/api/drafts/generating`, and those it starts), announces one that finishes while another week is
shown, and marks the Schedule tab while one runs or has finished unseen. A save or send that
finishes after the director moved weeks isn't applied to the shown week; that week is read again on
coming back. The Lambda has 1769 MB (decided 2026-12-10), where Lambda gives a whole
vCPU: the solver runs on one thread, and at 1024 MB (about 0.58 vCPU) the week of 2026-12-21 hit the
45-second limit, when it solves to optimal in 24 seconds on a desktop. Profiling that week, its
write-ups made solving about 5 times slower (4 seconds without them), then days off together and
work per travel time. The solver gets 240 seconds (raised from 45 on 2026-12-10, once breaks took a
second solve, to 120, then to 240 on 2026-12-13 so busy weeks have time for both the shift search
and the polish, see "Breaks are in the model"): it fits the 10-minute timeout (raised from
6) after up to 3 minutes reading Sling, with room to spare, and is still well within Lambda's free
400,000 GB-seconds a month (about 530 per draft at 1769 MB). It was briefly put back to 120, then
kept at 240 after a benchmark of the week of 2026-12-14 (ignoring Sling, three runs each on a
desktop, every run of a limit alike): 240 seconds cost 6.6% less (3,712 against 3,976) and was the
only one to start two instructors together at Monday's 1:00 rush. Checking a
draft after an edit gets 20 seconds, as it runs during a request.

**The model** (`solveWeek()`) is an integer program in CPLEX LP format, solved by HiGHS (npm
`highs`, WebAssembly, loaded once per Lambda instance; `infra/stack.ts` copies `highs.wasm` next to
the bundle). When generating, the shifts don't come from one solve of the week but from a search
over it (`server/shiftSearch.ts`, decided 2026-12-13): a first draft a day at a time, then, again and
again, one day or three people's week solved with the rest fixed at the best draft so far, then two
or three days next to each other, and the whole week from the best draft for whatever time is left.
In busy weeks one solve took minutes to find a good draft; on a desktop the search got within 1% of
the best known in 16 to 66 seconds, and at about Lambda's time limit it was within a few points of
the best known in every week measured, where one solve was up to 330 points off (docs/PLAN.md).
It works on one persistent HiGHS model, changing only bounds between parts, and works out each
draft's cost itself, as HiGHS sometimes reports one that isn't the solution's. Checking an edited
draft is one solve, as it decides little. Some constraints are written tighter than the obvious way,
with the same schedules allowed, so the solver's bounds are closer to the truth: the minimum shift
length as the starts within it before each block, the long-shift indicator (for breaks) from the
starts, coming in for work per travel time from the starts, the work-per-travel-time shortfall per
shift start, and days off together as a choice of the week's pattern (below). The long-shift,
coming-in and shortfall ones rely on one shift a day (the default), so they're only there with it. It plans in 15-minute blocks, per employee and day: working at the center or not, where
each center shift starts, remote blocks only where there are online students, and one yes/no per
school program session. A program shift is just the session's time (decided 2026-12-03): the
drive each way isn't part of the shift or its hours, but keeps the person busy, so it can't overlap
time off or another shift, and it counts as program time next to a center shift (below). Availability
only has to cover the session itself, not the drive (decided 2026-12-03: people enter the session's
time as their availability, which left assigned people out of their own program).
Teaching is continuous, in
instructors per level, so a mixed group uses each student's own ratio share.

**Daily staffing** (`buildWeekModel` and `searchShifts`). The first search charges one point
per distinct employee working each day plus the configured costs for uncovered instruction
(including online and private sessions), events, school programs, on-site staffing, supervision
and missed required breaks. Someone with a fixed shift already counts for the day. A split shift
counts once. Availability, qualifications, weekly maximums and the other hard constraints still
apply. The search is time-limited, so its counts are the best found, with no proof of minimality.

The next search caps each day's people and center/remote shift starts at those counts, even
with the arrival margin and load costs off. It can swap employees, change times and move breaks.
Only here do preferred and minimum hours, labor, commuting, teaching limits, write-ups, load
balancing and break placement preferences influence the shifts. Program assignments are also
limited to the seats left after fixed shifts. Checking a manual edit keeps the supplied shifts.

**Two tiers of shortfall** (built 2026-12-10): the Center tab's most students per instructor
(`maxStudentsPerInstructor`, default 4) is a hard line for in-center students other than privates.
Per level and block, being short of the level's Radius ratio but no worse than the hard line (3:1 for
high school short by up to `students/3 − students/4` instructors) is the lesser shortfall: a slack
`sm_` capped at that gap, costing `shortMild` (300). Anything past it is the usual `sc_` at
`shortInstructor` (1000), so the solver leaves the lesser kind first. A level whose ratio is already
the hard line or looser has no lesser tier. Online students, privates and events keep one tier
(decided 2026-12-10: the hard line is for the center only). Coverage reports the lesser part as
`mildInCenter`, gaps name it ("short of Radius' 3:1, within 4:1"), and the Schedule tab shades a draft's
block amber instead of red when that's all it's short of. 0 turns it off. Drafts saved before have no
setting and count every shortfall as the worse kind.

**A person's own ratio** (built 2026-12-14): the roster's own ratio (`studentsPerInstructor`, empty
by default) replaces each level's Radius ratio for that person's in-center teaching. Their time
on a level counts as `own ÷ level ratio` of the level's instructors in coverage (so at 4:1 they
cover four high schoolers, a whole high school instructor and a third), and their write-ups, loads
and stay-group shares scale with it. Their students are fully covered, not in the lesser tier.
Online teaching keeps the levels' ratios, like the hard line.

**Private sessions** (built 2026-12-08): each private is a binary per person who can teach its level
and could be there for the whole session (at the center; an online private also on a remote shift).
Exactly one person takes it, and it fills their teaching capacity for those blocks, so they teach
nobody else meanwhile and get no break during it. An unstaffed private is short a whole instructor
for every block it spans, weighted by its chance under expected demand (booked privates only: an
unbooked predicted visit is never a private). Ratio coverage counts only the other students. The
draft lists each private and who teaches it. Drafts saved before this have no private list and
count their privates at the ratios when checked.

**Assessments and conferences** (built 2026-12-09) are staffed like privates: a binary per person
with the roster's checkbox for the kind, at the center (never remote, never on a work-from-home day)
for every block of the event plus **15 minutes before and after**, rounded out to whole blocks
(`StaffedEvent` in `server/demand.ts`). It fills their capacity for those blocks (it isn't teaching:
no teaching limit, no write-up), so with the buffers inside its blocks, a person's events and
privates never overlap: back-to-back events need two people or a 30-minute gap. An unstaffed event
is short a whole person for every block it spans. The person counts toward people on site and, if a
supervisor, toward the supervisor rule, and gets no break during it. Events add no students. The
draft lists each event with who runs it, and the day view shows them with their buffers shaded.
Drafts saved before this have none. Hard rules are
constraints (availability, approved time off, existing shifts, qualifications by grade, max hours,
shift length, shifts per day, one place at a time, travel between home and the center). Coverage,
presence, program staffing, minimum and preferred hours and teaching limits have slack variables
with weights (the costs in `server/costs.ts`, see "Costs and profiles" below), so a draft always comes back and the slack is the
coverage report. The values given below are the defaults. Existing Sling shifts are fixed: they count toward presence, teaching and program
staffing. The presence rules apply over opening hours plus the setup and cleanup minutes around them.

**Minimum shift length and programs** (built 2026-12-03): a school program session, with its drive
each way, counts toward the minimum length of a center shift that starts right as it ends or ends
right as it starts (an existing or kept program shift too). In the model, each block of a center
shift's minimum can be left unworked when such a session is drafted and makes up the rest; checking
an edited draft adds the program time next to a shift before calling it too short. Program shifts
themselves have no minimum. However much program time is next to it, a center shift is still at
least `minCenterMinutes` (default 60, or the person's shortest shift if that's less): those first
blocks are never excused (added 2026-12-04).

**Costs and profiles** (built 2026-12-09): the objective's weights are `COST_DEFINITIONS` in
`server/costs.ts`, each with a name, group, unit, description, default and allowed range; `solveWeek()`
reads them as `W` from `SchedulerInput.weights` over the defaults. The Center tab's Costs panel shows
them all and edits them in named profiles: the built-in "Default" profile is the defaults and can't be
changed, so the director saves changes as a new profile, and chooses which profile drafts use.
Profiles store only the costs that differ from the defaults, so a later change to a default reaches
every profile that didn't set it. All profiles and the active one's ID are one item
(`COST_PROFILES`); deleting the active profile goes back to the defaults. Generating stores the
active profile's full weights with the draft's inputs (and notes a profile other than the default),
so checking an edited draft weighs it as it was made, even after the profile changes; drafts saved
before have none and use the defaults. Every cost but prefer times is at least 0 (a negative cost
on a slack variable would make the model unbounded); prefer times are a reward, from −100 to 0.

**Cost by kind** (built 2026-12-15): each draft carries `cost`, the final solve's objective in total
and split by `CostKind` (labor, shift starts, preferences, consistency, programs, coverage, breaks,
write-ups, idle, switches, load, waves, hours, teaching limit, days, commute, balance). Each term is
tagged where it's added (`tag`, or `mixed` for a block's labor, preference and consistency costs on
one variable, whose parts add up to the same coefficient in the same order, so the LP is unchanged).
Constants aren't in the objective, so totals compare only for the same week under the same weights;
`bun run bench --rescore` prices any draft under one set of weights by checking it with every shift
fixed.

**No idle time** (decided 2026-12-08): a block needs as many people as the instructors for all its
students (in center, online and privates, rounded up), or the people-on-site rule during presence if
that's more. Center people can teach online students, so people at the center and remote count
together. Each person-block beyond that costs `W.idle` (20), more than minimum hours (15 per block),
work per travel time (2.25), prefer windows, hour balancing and priority can win back together. So
those rules lengthen a shift only into time that's needed, and otherwise the hours table notes the
shortfall (before, a person on a locked short program shift got a two-hour center shift nobody
needed, to meet the travel ratio). Coverage, presence, programs and the supervisor rule still add
people when they must: a block short of an instructor costs 1000. The cost of the rounding is that a
standalone shift for a small predicted need (under about 0.15 instructors) is no longer drafted;
extending a neighboring shift still is.

**Session write-ups** (built 2026-12-09): after each visit its tutor writes a summary,
`writeUpMinutes` on the Center tab (3.5 by default, 0 for none). Visits don't record the instructor,
so the model uses a stand-in: each person's backlog of write-ups grows with what they teach and has
to be cleared before their shift ends. Per person and block, `wu` is the share of the block spent
writing and shares the person's capacity with teaching (`teaching + wu ≤ on + rm`); `bl` is the
backlog in minutes. Teaching a level adds `rate × 15` minutes per instructor-block, where the rate
for each day, level and place is `writeUpMinutes × expected visits ÷ (instructors needed over the
day × 15)`: expected visits come from `demandFrom()` (`DemandDay.visits`, by weight, privates left
out), and the instructors needed include the arrival margin, so the day's total is right when
teaching just meets the need. A private adds `writeUpMinutes × its chance` to its tutor's backlog in
its last block. `bl − wl ≤ M × (working the next block)`, with `M` the most built up so far, so the
backlog is cleared when a shift ends, including before leaving for a school program; `wl` (write-ups
left) costs `W.writeUpLeft`, 10 per minute, which is more than lengthening a shift a block and far
less than a block short of an instructor. Writing counts toward the teaching limit. With write-ups
on, the idle row doesn't round the need up and counts writing as work, so someone staying to write
pays idle cost only for the part of the block they don't use; without writing that's a constant
change. School programs' write-ups are already in their shift times, so programs add nothing. Breaks
take the person's time, so covering one can cost write-ups (see "Breaks are in the model" below). Each shift reports `writeUpMinutes` and
`writeUpLeftMinutes` (an issue when any is left), and each coverage block the minutes written and the
backlog. Drafts saved before have no setting or visits, and get no write-ups.

The model skips writing variables before the first possible teaching block. The maximum
backlog uses the largest possible contribution in each block, since a private occupies
the whole block. The bound resets at gaps in availability. On days with a single allowed
shift and no fixed center or remote time, carrying backlog into another block also requires
that block to fit within the maximum shift length.

**No wait between a program and a center shift** (decided 2026-12-08): a hard rule. A drafted
center shift after a person's program session that day starts when they're back (the session's end
plus the drive, rounded up to a block), and one before it ends when they leave, even if that block is
idle (the idle cost alone had moved a shift after Rio Del Mar from 4:00 to 4:15). It applies to
drafted and fixed program shifts, but not to a drafted shift that continues a fixed center shift,
whose gap is already fixed. It covers the whole day, so a person with a program shift can't also get
a separate center shift hours away from it.

**Preferred most days a week** (added 2026-12-04): each person can have `maxDays`, the most days a
week they'd like to work. It's a preference, not a hard rule: a binary per person and day without a
fixed shift says whether they work it (any shift start or program session), days with a fixed shift
already count, and each day over costs `W.overMaxDays` (20, about five hours of labor), so a draft
goes over only to cover students, presence or programs. The hours table notes it when it does.

**Most days a week** (added 2026-12-16): each person also has `dayLimit`, the most days a week they
should work, 5 unless set on the Roster tab (`DEFAULT_DAY_LIMIT`; inputs stored before it take 5).
It's counted like preferred days, but each day over costs `W.overDayLimit` (500) on top: more than a
lower program tier, someone not ranked or a program they'd avoid, so those are used first, but less
than a session short (3000) or a block short an instructor (1000). Preferred days can't be more
than it. Asked for after a draft gave someone a sixth day to keep a first choice at a program (week
of 2026-12-14).

**Days off together** (added 2026-12-11): each person's days off should be next to each other. A
day off is any day they don't work, including days the center is closed and days they can't be
drafted, and Sunday is next to Monday (as if the week repeated). Each pair of neighboring days off is
worth something, the first pair the most: `W.daysOffApart` (75; 20 until 2026-12-16), then half
that for the second, a quarter for the third. It was raised so that a draft would send a program's
second choice (50, plus their drive) rather than leave someone's two days off apart (week of
2026-12-14: Keiko off Wednesday and Saturday to keep her a first choice at Valencia on Friday). So two days off are strongly kept together, and with
three, the third next to them is preferred less strongly. It's charged against the pairs the same
number of days off could have (k days off can have k − 1), so it only weighs how days off are
arranged, never rewards taking more of them: otherwise it would push everyone toward fewer, longer
days. In the model, the per-day `wd_i_d` binary (shared with preferred most days, now made for
everyone with a day to decide) is held to exactly whether they work, and the person's week is a
choice of pattern (changed 2026-12-13): a weight `dp_i_mask` per pattern of the days they might
work, summing to 1 and to each `wd`, costing what that pattern's possible pairs without a real one
come to. It replaced binaries counting the possible pairs in order, whose relaxation could split a
day off into fractions that each looked paired; the patterns are its convex hull. The hours table notes the runs when a person's days off are apart ("Days off apart:
Tue, Fri–Sun"), including when their availability alone splits them.

**Program priority tiers** (built 2026-12-14): on the Roster tab each person can be a program's 1st,
2nd or 3rd choice (`programTiers`, one tier per program), replacing the single "assigned" list.
Each session they're drafted for costs `W.programTier` (50) per tier below first, so 0, 50 and 100;
someone not ranked costs `W.notAssigned` (150) when anyone is ranked for the program. So drafts send
first choices, then second, then third, then the unranked. Items and draft inputs saved before hold
`programIds`, read as 1st choice (`programTiersOf()` in `server/roster.ts`); the next save of a
person writes `programTiers`. The hours table notes a 2nd- or 3rd-choice program shift.

**Programs to avoid** (added 2026-12-04): each person can list school programs they'd rather not
work (`avoidProgramIds`, never one they're ranked for). It's a preference, not a hard rule: each of
those sessions they're drafted for costs `W.avoidProgram` (400, more than the 150 for working a
program you're not ranked for, far less than the 3000 for a session short a person), so a draft
sends them only when no one else can go. The hours table notes it when it does.

**Work time per travel time** (added 2026-12-04): each person can have `commuteMinutes`, their
one-way drive to the center in light traffic, and `commuteTraffic`, whether their drive in takes
Highway 1 southbound. `server/hwy1Traffic.ts` is a table of the extra minutes on Highway 1
southbound from Santa Cruz to Aptos for each weekday and half hour. Monday to Friday it holds the
director's figures (2026-12-04: 0 at noon, rising to 15 at 5 pm, 10 at 6 pm, 0 by 7 pm); weekends a
hand estimate. `bun run hwy1-traffic` (`scripts/hwy1-traffic.ts`) can regenerate it from Google's
Routes API (traffic-aware minus no-traffic duration, every half hour of a week at least 8 days
ahead; 224 requests with `GOOGLE_MAPS_API_KEY`), but Google refused it so far. `server/traffic.ts` reads it, interpolated, at the
time they'd set out. A day's drive is twice the light-traffic time, plus that
traffic on the drive in for those with it checked; the drive home is taken at the light-traffic
time. On each day someone comes in (a center shift or program session), drafts aim for in-person
work of at least `minWorkTravelRatio` (Center tab, default 3) times the drive. It's a preference:
each minute short costs `W.commuteShort` (0.15, 9 per hour, so a shift is lengthened or the day
dropped rather than kept short, but never at the cost of coverage). The arrival is the first center
shift or program session (with its drive from the center), and the traffic is linearized exactly
for the first arrival (see the comment in `solveWeek()`). The traffic on the drive in also costs `W.trafficIn` (0.1 a
minute) on its own, whether or not the day meets the ratio (added 2026-12-08: before, traffic
counted only on days short of the ratio, so a later shift in heavier traffic cost nothing extra and
could go to someone with traffic while someone without it got the earlier one). A fixed in-person shift (from Sling, or a
locked one) counts as work and as an arrival that's already decided, so on a day that's short of the
ratio, drafting more work for that person is worth it (fixed 2026-12-04: such days were left out, so
a locked program shift didn't make its person the better choice for the shift next to it). The hours table notes the days under the ratio,
for generated and edited drafts alike.

**Recurring shifts** (built 2026-12-03) are a hard rule: generating places each person's recurring
shifts for the week as fixed shifts (`recurringShifts()` in `server/draftApi.ts`), even outside their
availability (which isn't flagged for them), so the solver drafts around them. Four things override
one, and it's then left out with a note: approved time off overlapping it, a Sling shift or locked
draft shift of theirs overlapping it, the director changing or removing it in that week's draft, and
a closed day: the whole day blocked off in Radius for a center or remote shift, or one of the
program's closed days for a program shift (added 2026-12-10).
A draft shift keeps its `recurringId` only while it's unchanged; when an edit changes or removes it,
its occurrence (`<recurring ID>@<date>`) is added to the draft item's `overriddenRecurring`, which
generating again keeps and skips. Inactive or unscheduled people's recurring shifts aren't placed.

**Recurring shifts that give way to programs** (built 2026-12-15): a recurring center shift can be
marked on the Roster tab to be shortened for a program (`givesWay`), e.g. the owner's Tuesday and
Thursday center shifts, when she's Rio Del Mar's second choice. Such a shift isn't fixed but
drafted (`flexible` in `buildWeekModel`), with each of its blocks held to 1 unless a session of a
program the person is ranked for (any tier), whose trip (session plus the drive each way) overlaps
the shift, takes it: then the blocks in the trip and the shorter side left over are excused (one
shift a day, so a shift around the session is shortened, not split; a tie keeps the later side).
The rest of the day is drafted as usual, and the no-wait rule starts what's left when they're back.
Each such session costs `recurringGiveWay` (20) on top of their tier's cost, as a coverage cost so
the first solve weighs it too (that solve sees no tier costs): more than another person's day, so a
draft brings in someone else of the same tier when anyone can go. With the defaults the person comes
after everyone else of their tier and before any lower tier or anyone not ranked (20 + 50 for a
second choice is less than 100 for a third; decided 2026-12-16: the owner, Rio Del Mar's second
choice, should go before a third choice). It was 75 at first, which put the person after every
other ranked person, and 500 before that, which sent an unranked person instead. The
first solve has no tier costs, so it sends whoever is free to the program (an unranked person
already working costs it nothing); the next search's cap on the day's shift starts allows one more
per shift that gives way, for the center shift of the person the swap frees, or it could never
choose the swap (found on a synthetic week: the owner, an unranked supervisor and an instructor). The person's center
shift that day keeps the `recurringId` (so editing it overrides the occurrence as before) and a
note says when it was shortened. It's kept like a fixed shift against the maximum hours and counts
the day as worked. It stays fixed, as before, when it can't be drafted whole: shorter than the
person's shortest shift or longer than the longest, or with time off then or another fixed shift of
theirs that day. Its blocks are center blocks for that person even outside the day's
(`centerBlocksOf()`, fixed 2026-12-16): the owner's 12:00 shift on days the center opens at 2:00 was
outside them, so it stayed fixed and a third choice went to Rio Del Mar on 12/15 and 12/17. Only generating uses it; checking an edit
keeps every shift as it is. The session itself must be within their availability or the shift.

**Hour balancing** (built 2026-12-01; even split and time off 2026-12-10): each person's target is
their preferred hours (maximum hours without one), capped at what they could work that week ignoring
time off: per day, the blocks with work they're available for, up to the longest shifts allowed, or
their fixed shifts if longer. For each pair, a slack variable takes the difference between their
totals' distance from target, each scaled to the team's average target (so 10 of 20 hours and 5 of 10
are level), weighted by the Center tab's setting (`hourBalance`: off, light or strong, the costs
`hourBalanceLight` and `hourBalanceStrong`) and divided by people − 1. People with neither preferred
nor maximum hours (minimum hours don't count) are a second group, balanced the same way on their
plain hours: an even split, with no allowance for someone who can't reach it. The owner (Roster role)
is left out, as is anyone who could work under an hour that week (counting time off) or whose target
is under an hour. Existing and kept shifts count toward the totals, and so do hours given up to time
off: what the person usually works in the time off's blocks, from their recurring shifts on that
weekday if they have any, otherwise the average of their shifts on that weekday over the four weeks
before (`history` in the stored inputs, read in the same Sling request as last week), over the weeks
they worked at all. Time off on a day they don't usually work gives up nothing, so the rest of the
week still aims at their usual total; time off on a usual day isn't made up on the others. Hours given
up count toward preferred and minimum hours too, not the maximum. Light outweighs priority but not
prefer times; strong outweighs prefer times too, but never coverage, presence or avoid times. The
hours table shows each total (with hours given up) as a share of the target, or "Even split"; a note
gives the hours given up. Checking an edited draft doesn't add the balancing terms (nothing new is
drafted) but reports the same targets.

**Consistency with last week** (built 2026-12-01): generating reads the week before too: its Sling
shifts (the same calendar request, starting a week earlier) and its stored draft, since drafts aren't
published to Sling yet. A draft shift overlapping a Sling shift of the same person that day counts as
the same shift. These are stored with the inputs as `lastWeek`. For each person, the blocks they
worked on each weekday make their pattern, and every block drafted outside it (center, remote, or a
program session) costs the Center tab's weight (`weekConsistency`: off, light or
strong, the costs `weekConsistencyLight` and `weekConsistencyStrong`, 1 or 4 per hour). It's only a penalty, never a reward, so it can't
add time nobody needs. Someone with no shifts last week (new, or away) has no pattern and isn't
penalized, so with it on they're slightly favoured for new times. Only the one week before counts:
a holiday week makes a thin pattern for the week after. The hours table notes each person's hours at
times they didn't work last week.

**Editing** (feature 7): the Schedule tab sends the whole edited list of shifts to
`PUT /api/drafts/:weekStart/shifts`. The server checks it with the same model, using the stored
inputs (so an edit doesn't read Radius or Sling) and with `draftNew` off: every shift is fixed, and
the solver only works out teaching, breaks and the coverage report. Each shift gets `issues` for the
rules it breaks (outside availability, during time off, overlapping another shift, too short or
long, at the center on a work-from-home day), and the hours table flags going over maximum hours.
Shifts edited or added by hand are locked. Generating again reads Radius and Sling fresh and keeps
the locked shifts as fixed.

**Shifts already in Sling** (built 2026-12-03): the draft lists the week's Sling shifts that the app
didn't make (`existing`, from `existingShifts()` in `server/scheduler.ts`, read from the stored
inputs, so drafts stored before this get them too). The Schedule tab shows them in the shifts grid and day view,
dashed and tagged "Sling", with their place and whether they're published, and in the coverage
grid's hover text. They can't be edited there: they're changed in Sling, and generating again reads
them fresh.

Two settings, made at different times. Before generating, the director chooses what the draft does
with them (`slingMode`, stored with the inputs and on the draft; drafts from before it count as
"around"):

- **around** (the default): they're fixed shifts, as described above.
- **ignore**: the solver plans as if they weren't there (`fixedShifts` is empty; the stored
  `slingShifts` keeps them for the list), and recurring shifts aren't left out for overlapping them.
  They're crossed out in the grid and left out of coverage.

Before sending a draft that ignored them, the director chooses to leave them in Sling (the default)
or delete them (`deleteSling`; refused for a draft built around them, which relies on them). Deleting
goes through `replaceSling` in `publishWeek()`: only ones still there, never the app's own, and the
confirmation lists them. Their IDs are kept on the `PUBLISHED#` record (`removedSlingIds`) so the
Schedule tab marks them deleted. "Take out of Sling" doesn't bring them back.

**Breaks are in the model** (built 2026-12-10). The owner takes none (decided 2026-12-10). Anyone
else's center or remote shift of `breakAfterMinutes` or
more gets one break of `breakMinutes`: a yes/no per block it could start in (`bkc_`/`bkr_`), at least
an hour from each end of the shift, and a yes/no per person, day and place for whether the day's
blocks there come to `breakAfterMinutes` (`lgc_`/`lgr_`, set exactly by two rows), which allows one
break and requires it or `W.breakMissed` (200). The break takes its share of the person's block in
their capacity row (10 minutes is 2/3), along with teaching and writing, so the others have to cover
their students, and someone covering can't write meanwhile: a private or an event leaves no room for
one. The idle-time row counts break time as work, so time added to cover a break isn't idle. This
replaces counting a break as fine when the others cover the whole instructors' worth of students
(decided 2026-11-24): a block short during a break now costs its shortfall like any other. Counted
over the person's day at each place, so with two shifts a day, both together.

Where in the shift is decided in a **second solve** (`placementObj`, `placementRows`): HiGHS solves
the week with the costs above, then again with every other yes/no (shifts, programs, privates,
events) fixed as found and two more costs added. With them in one solve, the week of 2026-12-21
didn't finish in 120 seconds; in two it takes 26.5 + 0.4 seconds, against 24 without breaks (about 3
seconds more). The first solve gets the time limit less `PLACEMENT_SECONDS` (10, raised from 5 when
the second solve took on who has each visit's students, which takes up to 6 seconds on a desktop in
busy weeks: see docs/PLAN.md). The rows only these costs need are left out of the first solve. The
costs that only the second weighs:
- **fewer than two others at the center** (`W.breakFewAtCenter`, 40 per missing person): someone on a
  break still counts toward the people-on-site rule, but to leave the center, two others should be
  there. It moves a break, and in the shift search's polish can move, lengthen or swap shifts, but
  never puts more shifts on a day than the search gave it (no short shift just to cover breaks);
- **near an end of the shift** (`W.breakOffMiddle`, 0.5): never in the first or last hour; in the
  second, each block nearer the end costs more (0.5, 1.5, 3, 5 in all). Rising costs settle breaks
  where both sides are even; a flat cost per block wouldn't.
- **heavy loads** (added 2026-12-13, reshaped 2026-12-14): per person and block, each expected
  student they teach past 3 (`W.loadOver3`, 5) and, if set, past 2 (`W.loadOver2`, 0 by default), at
  each level's ratio, privates left out. Teaching was fungible, so one person with a full group and a
  second arriving a block later cost the same as both starting with the students and sharing them,
  and the draft staggered them (one at 1:00 with four booked students, the next at 1:15). It's only
  in the second solve and the polish (which also runs with switches off when these are on), so it
  moves and lengthens shifts but, under the polish's cap, never adds one; in the shift search it
  would buy lighter loads with more shifts all week.
- **settling in and waves** (decided 2026-12-14): what makes 1:00 heavy isn't 3.4 students, a 3:1
  group, but that they arrive together. In the block a student arrives (the first block of their stay
  group), they weigh 1 + `W.arrivalWeight` (1) in the load costs, so the 3.4 arriving at 1:00 weigh
  6.8 and one person alone costs about 19. And a second person there would be idle (20 a block: the
  block needs 0.85 instructors at 4:1, and the owner and Grace already make the people-on-site rule's
  two), so in a block where at least `W.waveStudents` (2) are expected to arrive, one person beyond
  the need is refunded the idle cost (`wv_`, at most one person-block of the idle slack). Then the
  second person starting with the wave costs only labor. Both only in these solves.

  Before, `loadOver2` 15 and `loadOver3` 30 beat the 21 of a second person by making 3:1 expensive
  everywhere, which added 5.25 hours to the week of 2026-12-14 (82.25 against 77 without load costs;
  Deven +3). Benchmarked on that week (Sling ignored, 240 seconds, one run each): as built, both
  instructors start at 1:00 and the week takes 78.75 hours in 30 shifts; a prototype with the
  allowance also in the shift search did the same in 79.75 hours but added a 31st shift. The cost
  past 3 alone (78 hours), or arrivals at 1.5, kept the stagger. On the week of 2026-12-07, where 5
  arrive at 1:00 Monday and two start then anyway, it took 89.5 hours, against 89.75 with the old
  costs and 88 without load costs. Measuring idle time at 3:1 and not
  counting the owner toward it did the same as the allowance for 80 hours but changed the rule
  everywhere, so it wasn't kept.

  **Sharing large waves during refinement** (2026-12-14). When at least 3.25 students
  are expected to arrive together (or the configured wave threshold if higher), the polish
  prefers to spread in-center teaching across at least two people. For each eligible
  teacher it asks for at least 0.2 instructor equivalents from everyone else combined. One
  slack per block covers the largest deficit. People with a 0% teaching limit don't count.
  Skip blocks with fewer than two potential teachers. A wholly unshared wave costs up to 30
  points, enough to outweigh a default idle block of 20. The penalty scales down with
  lower load costs or arrival weight and turns off with waves. The polish gets 25% of the
  search budget and uses this penalty alongside the detailed load costs. The measurements
  below predate moving the penalty out of the initial search.

  On the saved 2026-12-14 draft (six locks plus recurring shifts, Sling ignored), 120 seconds
  locally reproduced production's 1:15 start for Abbie. This is a proxy for Lambda, not a
  Lambda measurement. All alternatives below shared 1:00 between Grace and Abbie in 31 weekly
  shifts with the same total ratio shortfall. Hours include locked and recurring shifts.

  | Local run (120 seconds unless noted) | Full cost (lower is better) | Hours |
  | --- | ---: | ---: |
  | Original, 120 seconds | 2224 | 84.25 |
  | Full-day retries with a temporary sharing constraint | 2193 | 85.75 |
  | Penalize unshared waves in the initial search | 2179 | 84.75 |
  | Require sharing throughout | 2180 | 84.75 |
  | Adaptive polish | 2163 | 85 |
  | Original, 180 seconds | 2165 | 85.25 |

  The three constraint experiments required at least 0.2 instructor equivalents outside
  any one teacher at waves of 3.25 or more (150 per missing equivalent for the soft version).
  Adaptive polish raised the reserved time to 40% if the initial draft left a rush unshared.
  It had the lowest cost in this first comparison, but a subsequent 120-second run scored
  2184 and still staggered the starts. Trying a whole day with the next instructor on
  duty one block earlier and keeping improvements also kept the stagger in three short
  runs. Time-limited results can vary.

  Three further 120-second runs with the initial search penalty gave the same 2179
  and 84.75 hours. Abbie worked 1:00–4:45 and Grace 1:00–6:00. A 240-second run
  also shared 1:00, with Abbie until 5:15, 31 shifts, 85.25 hours and cost 2157.
  On the saved week of
  2026-12-07 with current default weights, the penalty moved full cost from 8917 to
  8869 and time from 88.25 to 89 hours, with 34 shifts and unchanged total ratio
  shortfall. These are local replays with the saved locks and recurring shifts.

  An owner with a teaching limit pays, in these solves only, the most a student moved
  off someone can save (`loadOver2 + loadOver3` per student per block, arriving students weighted), so they never take students
  just to lighten a load (decided 2026-12-13: with the limit's 30 per block alone, the owner at 0%
  took half of a 1:00 group rather than the next person starting a block early). The first search
  can use the owner to cover a gap. The capped search weighs the owner's teaching limit.

The capped search and final placement weigh write-ups, idle time and coverage, so a break goes
where covering costs the least, often a quiet block. In an earlier replay of 2026-12-21, breaks added 0.75 hours of shifts
and left no write-ups; on days with two people at the center, the breaks fell before students arrive,
as later both teach at full load.

Simplifications for now: the longest shift is enforced
per day (with one shift a day, the default, that's the same thing). Spreading unpopular shifts and
test prep qualifications aren't modelled yet. Demand is expected
demand when the prediction setting says so (see "Predicted attendance").

## Publishing to Sling

`POST /api/drafts/:weekStart/publish` (`server/publish.ts`, built 2026-12-03) sends the stored draft
to Sling as the linked account. The app's shifts go in with Sling's `planning` status (unpublished),
and the director publishes them in Sling, which notifies the employees.

- **Where**: center shifts go to the Center tab's center location, remote shifts to the remote
  location, and program shifts (the session's time) to the program's location.
  If one isn't chosen, nothing is sent. The position is the one the person worked most in Sling over
  the four weeks before, else their first Sling position. A shift with a break gets
  `breakDuration` (the Center tab's break length).
- **The record** (`PUBLISHED#<weekStart>`): every shift the app has in Sling for the week, with its
  Sling ID, the draft shift it was sent for and what was sent, plus when the draft was sent and the
  draft's `updatedAt` then (the Schedule tab says when the draft has changed since).
- **Sending again**: reads the week from Sling, then matches each draft shift to a recorded one: the
  same draft shift, else the same person on the same day. A match that differs is updated (keeping
  its Sling status: a shift the director already published stays published, and the result says so);
  draft shifts with no match are created; recorded shifts left unmatched are deleted. A recorded
  shift missing from Sling (deleted there by hand) is forgotten, and created again if the draft
  still has it. Requests go one at a time. If one fails, the record still saves what went through.
- **One at a time**: a publish takes a 5-minute lease on the record with a conditional write, so two
  can't both create the same shifts.
- **Generating again** leaves the app's own Sling shifts out of the week's fixed shifts (they're the
  last draft's; the new draft replaces them when sent). Shifts made by hand in Sling are never changed.
- **Taken over in Sling** (decided 2026-12-10): a shift the app sent that the director then published
  in Sling, or changed there (person, times, location, position or break), is theirs. Drafts list it
  as already in Sling, like a shift made there, so the "around" and "ignore" choices apply to it
  (`takenOver()` in `server/publish.ts`). Sending takes the ones the draft lists off the record
  instead of matching them, so it does what the draft showed; "Take out of Sling" (no draft) leaves
  the ones taken over as Sling stands. Before, generating again left them out, so a published shift
  could vanish from the draft and be deleted on sending.
- `DELETE` deletes the app's shifts for the week from Sling ("Take out of Sling").

## Predicted attendance

`server/prediction.ts` is pure; `server/predictionApi.ts` reads its inputs and serves the routes.

**History**: appointments and Attendance Report visits, read from Radius for a range ending yesterday
that covers `historyWeeks` (16 by default) plus 9 weeks, so the current week, recent past weeks and
the accuracy check share one read. An older week reads its own range. Reads (history, the attendance
list, appointments to the end of the month) are kept in memory for 15 minutes per Lambda instance.
The report's date field may come as `/Date(ms)/` at midnight UTC: that's read as the calendar day
itself, not converted to the center's time zone (which would put every visit on the day before).

**Learning** (`learn()`, from the history before a cutoff: today for the Schedule tab and drafts,
or the week's first day for a past week; the Wednesday before in the accuracy check). Each date is
weighted `0.5^(weeks old / halfLifeWeeks)`.

**As of the lead** (decided 2026-12-10): each weekday has a lead, how many days after the cutoff
its date in the predicted week is (Wednesday's draft: 5 for Monday, 10 for Saturday). A past
appointment counts as *known* if it was booked before the day that many days before its own date
(`BookedOnDateString`, center-local), and wasn't already cancelled then (a `Cancelled` one whose
`LastModifiedString` is before that day; its last change is taken as the cancellation). Drop-Ins
are never known bookings. An appointment without a booked date counts as known. "Before the day"
leans toward expecting too many rather than too few: a booking made on the morning of the draft
counts as one the draft didn't know. Unbooked visits, opportunities and misses below are all
judged with known bookings, so the model learns what the schedule could see when it was made.

For each student and weekday:

- chance of an unbooked visit = weighted unbooked visits (visits on days without a known booking)
  / (weighted open days without a known booking since the student first appeared + 1). The imagined days without a visit were 0.5 until
  2026-12-05, when unbooked visits predicted at 10–30% came true about 5% of the time, then 2 until
  2026-12-11, when, with bookings known only as of the lead, about 4 in 10 visits were unbooked and
  2 expected a fifth too few of them (see "Measured"). An open day is any day someone visited. Days in a
  calendar effect are left out, and so are quiet days (`quietDays()`, decided 2026-12-04): days
  with fewer than half the students usual for their weekday (its median over the history, with at
  least 4 such days), so an unmarked holiday doesn't count as a day every regular skipped. The
  Schedule tab's prediction panel lists them so the director can mark the dates that come back. It also suggests
  coming dates (8 weeks) whose weekday 364 days earlier had under half the usual students
  (`lastYearQuietDays()`, from a separate read of last year's visits), as suggestions only:
  holidays tied to a week of the month move (Labor Day 2025 was Sept 1, 364 days later is Aug 31,
  Labor Day 2026 was Sept 7).
- arrival: weighted median of those visits' arrivals, to 15 minutes; length: the student's weighted
  median visit length, or 60 minutes (90 for high school) without one; online if most were.
- for booked appointments: the miss rate over known bookings (no-shows and late cancellations,
  decided 2026-12-04: a late cancellation is still scheduled when a week is predicted, so it's a
  miss like a no-show; since 2026-12-10 also cancellations made after the lead's day, as the
  schedule counted on them),
  pulled toward the center's rate as 3 appointments' worth; a student with no booked history gets
  the center's (decided 2026-12-05: they were counted as sure to come, and 85% did). With 3 or
  more attended or missed: the median arrival offset (−30 to +60 minutes) and length ratio
  (0.5–2×) from the visits on the same days.
- days a week with a visit of any kind, weighted like the rest.

**Predicting a week** (`predictWeek()`): booked appointments (not ignored leftovers) count with the chance the student
comes (1 for attended and drop-in; 1 − miss rate for scheduled, shifted and stretched to their
usual arrival and length, when `adjustBooked` is on). Each regular student adds their weekday's
chance on open weekdays where they have no appointment (of any status), times the calendar
effects, if at least `minChance`. Until 2026-12-21 (now the weekly quota, below, does this), a student's unbooked visits in a week were scaled down to fit
1.5 times their usual days a week less the week's bookings (by their chances), since only a booking on the
same day stopped one before (decided 2026-12-05; 1.5 times since 2026-12-11, when the cap at 1
was cutting visits that came). Not predicted: students not seen for `inactiveWeeks`, students
missing from Radius' active list, and students the director marked as stopped. A director's
weekdays replace the learned ones. For this month's days, sessions left cap the expected visits at
what's left after booked appointments, and for monthly memberships raise them by up to 1.5× when
more are left than expected. Predicted time stays within opening hours (decided 2026-12-03, so
drafts don't staff before opening or after closing): an unbooked visit is cut to them (the open
window it overlaps most, when a time blocked off in Radius splits the day), or isn't predicted if
wholly outside, so none are predicted on a day blocked off in Radius; a moved or stretched booking is cut to them, or to the booking itself
where that's outside them.

**Pickup** (decided 2026-12-21, `ModelOptions` in `server/prediction.ts`): about 4 in 10 visits
aren't booked by the Wednesday before, and a week with few bookings known then gets more of them
late. No student's own chance sees that. For each weekday, `learn()` fits a line, weighted like
the rest, over the past days of that weekday: unbooked visits against students with a booking
known as of the lead (slope between −1 and 0; needs 4 days). For each coming day (from the cutoff
on, open, with learned unbooked visits), `predictWeek()` puts the day's known bookings into the
line (times the calendar effects), takes off the director's visits, and scales the learned
unbooked visits by the result over their sum, **only up and by at most 1.3**. The prediction
records each day's factor (`pickup`), and a scaled visit's explanation says so ("×1.20 for the
day's bookings still to come"). The extra visits go to the students already predicted, at their
usual times, so each one's chance runs higher than how often they come (of visits predicted at
30–50%, 134 expected and 104 came over the 14 weeks), while the day's total is closer. Most of the
visits nobody predicts are from students with no unbooked visits on that weekday, new students
and chances under `minChance` (over the 14 weeks, 157 of 575 unbooked visits; three in four of
them booked late rather than walked in).

**Weekly quota** (decided 2026-12-21, `ModelOptions.weekly`): `learn()` also keeps, for each
student and weekday, how often they come on it at all, booked or not (`allDays`, with the same
imagined day, and their usual arrival over all those visits). For a week, a student's quota is
their usual days a week, times the share of those weekday rates on days open that week (times the
calendar effects, so a closed Thanksgiving takes its share away instead of moving it to the other
days), less the week's bookings by their chances. On each weekday still free (open, no
appointment), the chance is that weekday's rate, scaled down so they sum to no more than the
quota. It replaces the unbooked weekday chances for every student seen in the last `inactiveWeeks`,
so a student who books every visit, but late, is expected on their days before they book (with
"came 5 of the last 8 Tuesdays (booked or not), about 2.0 days a week"); a student with no visits
on a weekday still isn't expected on it. Pickup then scales the day. The Correct dialog starts
from these weekdays for a student with no unbooked ones.

**School calendars** (decided 2026-12-22, `server/schoolCalendars.ts`, `ModelOptions.school`):
each student's school comes from Radius' School Report (one grid read, cached like the others; a
failed read only adds a note), and the 2026-27 calendars of Pajaro Valley Unified and Soquel Union
(read by hand from the districts' published calendars, elementary and secondary apart) give the
school's days off and minimum days. About half the students seen since September go to those
schools (Rio Del Mar, Mar Vista, Valencia, Aptos High and Aptos Jr. High; Main Street, Soquel
Elementary and New Brighton); most of the rest go to Ocean Grove (independent study) or private
schools. A student's own school days off are left out of their usual weeks in `learn()` (like the
director's calendar dates, but for them alone), and their unbooked chance on one is scaled by a
factor learned from how often students came on their school's days off against their chances on
those weekdays, pulled toward 0.5 as 10 expected visits' worth (`schoolOffPrior`): about 0.7 by
November (25 came of 33 expected). The explanation says so ("×0.67 for their school's Winter
break"), and pickup's target for the day loses the same share, so it doesn't add them back. The
calendars need the next school year added each summer; other districts (Live Oak, Santa Cruz City
Schools) have only a few of the center's students. Moving arrivals earlier on minimum days and
days off (`schoolArrivals`, learned from the same days) is built but off: the learned shift was 0
until December and then 15 minutes earlier, and changed nothing measured. Measure it again after
the spring's conference weeks.

**New students** (decided 2026-12-22, `ModelOptions.newStudents`): a student with a booking this
week and no visits in the history is expected on the week's other open days at the rate new
students come in their first four weeks (visit days over open days after the first visit, from
students whose first visit is at least four weeks into the history: about 26–31%), less their
bookings' chances, at the weekday's usual arrival ("new: students come on about 27% of open days
in their first four weeks"). Students on Radius' list of active students with no visits and no
booking aren't expected: even counting every student whose first visit was in the week as known
(more than the list could know), error per block was 1.377 against 1.365, as a chance spread over
every open day misses more blocks than it fills.

**Where it's used**: the Schedule tab shows expected or booked demand (`expected` on each block),
and the predicted students in its day view; its prediction panel lists the week's students, corrections, calendar dates, settings and the accuracy
check; drafts are generated for expected demand when `useInDrafts` is on (the default, per open
question 11: the expected number, no margin for whether students come), plus the arrival margin
(below), falling back to booked demand with a warning if prediction fails.

**Arrival margin** (`server/arrivals.ts`, built 2026-12-08). `learn()` keeps each student's
timings: for booked visits, how many minutes after the booked start they signed in (−60 to +60)
and their length against the booking (0.5–2×); for unbooked ones, the same against their usual
arrival and length on that weekday. Each is rounded (5 minutes, a quarter) and blended with the
center's timings, which count as 3 visits (`TIMING_PULL`): a few visits can't show a 1-in-10 habit.
A student without history, and a day the director set, get the center's. `predictWeek()` gives
each scheduled booking (not privates: their instructor is there for the whole session) and each
unbooked visit a spread: its timings, placed from the booking or usual time and cut to opening
hours (shifts start no earlier than opening and end no later than closing, decided 2026-12-08). In
`expectedDemand()`, for each day, delivery and block, each student counts by the chance they come
times their instructor share, present in a block when a timing places them in any of it. Siblings
(students of one Radius account, from the Student Report, cached like the other reads) share one
timing, a mix of theirs; other students are independent, so the block's load distribution is
worked out exactly on a grid of 1/100 instructor. The margin is the load reached with
`arrivalConfidence` (default 90%) less the load at usual times, split between levels by their
variance and stored on the block as students at each level's ratio (`margin`).
The first search omits the margin from teaching, idle time and write-up rates. The polish
includes it and caps both daily center/remote shift starts and distinct people working
at the first search's counts. Fixed shifts stay in place. Final placement and draft checks
use the full target, so an uncovered margin can still show as a gap. The Schedule tab
includes the margin in instructors needed. Draft notes give its size in instructor-hours.
A failed sibling read only adds a note.

The accuracy check measures it on arrival times alone: the predicted students who came, as if
sure to, at their usual times and with the margin, against when they were there (blocks short
should stay near 10% or under). Whether students come isn't part of that check. The drafts table
also shows the share of open blocks with more students signed in than planned, margin included.

**Accuracy** (`checkWeek()`): predicts a past Sunday–Saturday week as of the Wednesday before
(`CHECK_LEAD_DAYS`, when drafts are made: docs/PLAN.md feature 9), from the history before that
Wednesday and the bookings known then (since 2026-12-10; before, it used final statuses, which
counted every late booking as known and made the model look better than a draft could be). Known
appointments count as scheduled whatever happened to them, drop-ins and later bookings as not
booked, and nothing uses corrections or sessions left (they describe today). "Booked appointments
alone" is the known bookings too. It compares expected visits and unbooked visits
per day, and per open block the average difference and the average signed difference (expected −
there: + is too many) between students expected and students signed in, next to the same for
booked appointments alone, and both by hour of day. A student counts in a block by the share of
it they're there (decided 2026-12-04: counted whole, an arrival at 3:05 instead of 3:00 adds a
whole student to the visit's last block, which made the model look like it expected too few when
it expects too many). It also groups every prediction by its chance and counts how many came
(calibration).

The honest measure is `checkPlan()`: each draft saves the demand per block it was planned for
(`server/draftApi.ts`), and once the week has passed it's compared with who signed in, counting
students whole in a block as drafts do. Nothing about students is stored for it.

**The benchmark** (`bun run predict-bench`, `scripts/predict-bench.ts`): `--fetch` saves the
visits and appointments from May 2026 to yesterday once (as the local dev account, a few Radius
requests), and the students' schools, to `bench/prediction/`, which is gitignored; then each run checks past weeks with
`checkWeek()` under the variants given (`ModelOptions` over the defaults) in under a second, and
prints the error per block, the leaning, visits and unbooked visits expected and come, and Brier
scores (per booking, and per week over unbooked student-days, each unbooked visit nobody predicted
scoring 1). The opening hours come from the newest `bench/weeks/` file and the calendar dates from
`bench/prediction/effects.json` (Thanksgiving 2026 closed if missing), since Radius lists only
blocked dates still to come. Weeks of the 2026 winter break (from 2026-12-13, maybe) are unusual:
leave them out with `--skip` or read them apart.

**Measured** (2026-12-21, with the benchmark: the 14 weeks from 2026-09-13 to 2026-12-19, as of
the Wednesday before, default settings, Thanksgiving closed; booked appointments alone 1.927):

| | Error per block | Leaning | Unbooked visits expected (575 came) |
|---|---|---|---|
| No pickup | 1.389 | −0.41 | 417 |
| Pickup, 0.5–2 | 1.399 | −0.05 | 525 |
| Pickup, only up, at most 1.3 | 1.362 | −0.12 | 504 |
| Pickup and weekly quota (now) | 1.362 | −0.01 | 533 |

Better in both halves (2026-09-13 to 10-31: 1.327 to 1.298; 2026-11-01 to 12-19: 1.451 to 1.425)
and without the week from 2026-12-13 (1.402 to 1.370); most in the weeks with few bookings known
(Sept 13 1.53 to 1.31, Nov 1 1.71 to 1.59, Nov 29 1.63 to 1.52), a little worse in some ordinary
ones (Oct 25 1.07 to 1.17).

The weekly quota ties pickup alone on error but takes away most of its leaning toward too few,
the costly side, and scores better per student-day (Brier 27.2 against 27.9 a week): better in
2026-09-13 to 10-31 (1.298 to 1.281), a little worse in 2026-11-01 to 12-19 (1.425 to 1.444), and
1.354 to 1.347 without Thanksgiving week. Tried and left out:

- the quota only for students who have come unbooked: 1.367;
- the quota spread over the free weekdays in proportion to their rates, instead of each rate
  scaled down: 1.377–1.400, and too many (leaning +0.13 to +0.27);
- the quota without taking closed weekdays off it: Thanksgiving week 1.46 to 1.59, as the closed
  Thursday's visits moved to the other days;
- pickup at most 1.15 or 1.2 with the quota: 1.361–1.362, leaning −0.06 to −0.10;
- pickup anchored to the weekday's usual visits less the bookings' chances: 1.441, as it expected
  fewer unbooked visits (391);
- limits from 0.7–1.2 to 1–1.4: 1.362–1.369, so pickup only raises;
- a booking's miss rate by how far ahead it was booked: the center's misses are about 14% for
  bookings made under 4 weeks ahead, 21% at 4–8 weeks and 38% at 8 weeks or more, but scaling
  each student's rate by that scored 1.400 (1.368 with pickup), and pulling it toward the age's
  rate instead of the center's 1.389 (1.362 with pickup): a student's own rate already says how
  they book. Booked chances still run about 6% high (827 expected, 779 came);
- with pickup (before the quota), the constants tuned before it measured again: imagined days 0.5–2
  (1.368–1.381), the weekly cap at 1–3 times (1.362–1.374), the pull toward the center's miss rate
  at 1–10 appointments (1.363–1.365), `minChance` 0.05–0.2 (1.362–1.377), and pairs of them with
  pickup's limit (1.358–1.364): none better than noise, so they stay.

**Measured** (2026-12-22, the 13 weeks from 2026-09-13 to 2026-12-12, leaving out the winter
break week; as of the Wednesday before, default settings, Thanksgiving closed; booked appointments
alone 1.954):

| | Error per block | Leaning | Unbooked visits expected (544 came) |
|---|---|---|---|
| Pickup and weekly quota | 1.365 | −0.06 | 493 |
| With school calendars | 1.343 | −0.09 | 485 |
| With new students | 1.361 | −0.04 | 498 |
| With both (now) | 1.339 | −0.08 | 489 |

Better in both halves (2026-09-13 to 10-31: 1.281 to 1.269; 2026-11-01 to 12-12: 1.463 to
1.421), without Thanksgiving week (1.349 to 1.331), and with the winter break week (14 weeks:
1.362 to 1.336). School calendars help most in the weeks with days off (Oct 11 1.32 to 1.22,
Thanksgiving week 1.56 to 1.44) and in the weeks after, whose history no longer counts the days
off as usual (Nov 29 1.37 to 1.32, Dec 6 1.67 to 1.62). The school prior at 0.3 scored 1.335 and
at 0.7 1.345; 0.5 stays, as the learned factor takes over. Tried and left out:

- calibration from past weeks: booked and unbooked chances through a curve (logistic on the
  chance's logit, pulled toward none) fitted to the 6 weeks before, each predicted the same way
  without pickup, which then scaled the day: 1.359 and leaning −0.21; 12 weeks, 1.355 and −0.28;
  booked chances alone, 1.336 but leaning −0.22 (booked chances run about 6% high, 752 expected
  and 710 came, but taking that off leaves too few students expected, the costly side, while the
  unbooked visits nobody predicts are still missing).

**Measured before pickup** (2026-12-11, as of the Wednesday before; the 12 weeks from 2026-09-13, the center's
hours, default settings, and Thanksgiving, 2026-11-26, marked closed, as the check doesn't read
Radius' blocked dates):

| | Error per block | Leaning | Unbooked visits expected (342 came) |
|---|---|---|---|
| Booked appointments alone | 1.935 | | |
| 2 imagined days, cap at 1× | 1.478 | −0.77 | 271 |
| 1 imagined day, cap at 1.5× (now) | 1.379 | −0.40 | 365 |

Better in 10 of the 12 weeks; over the last 8 alone 1.451 to 1.387. Tried and left out, each measured against "now":

- no weekly cap: 1.373, too close to drop the cap's guard;
- `minChance` 0.05: about 0.005 better, with more walk-ins expected than came;
- 0.5 or 0.75 imagined days: no better, and over-predicts walk-ins (272 expected, 225 came over 8 weeks);
- giving a student's weekdays without walk-ins their walk-in rate over all weekdays: no better;
- pulling a weekday's chance toward how often the student comes that weekday at all, instead of
  toward 0: over-predicts (444 expected, 367 came) and no better;
- raising booked miss rates (booked chances run about 7% high: 686 expected, 641 came): worse, as
  the model still expects too few in all;
- other settings (12–20 weeks of history, half-life 2–6 weeks, 3–6 weeks unseen): 1.36–1.44, so
  the defaults stay.

What's left is mostly weeks when few bookings were known by the Wednesday before (Sept 13, Oct 4,
Nov 1, Nov 29: 51–62 unbooked visits against about 32 expected).

**Measured earlier** (2026-12-05, before the check was made as of the Wednesday before, so not comparable
with checks since 2026-12-10; 13 weeks from 2026-09-06, opening hours guessed from the visits, the
default settings):

| | Error per block | Visits expected (1,185 came) |
|---|---|---|
| Booked appointments alone | 0.598 | |
| Before 2026-12-04 | 0.593 | 1,297 |
| Now | 0.563 | 1,180 |
| Now, with last year's suggested dates added | 0.557 | 1,175 |

Over the last 6 weeks alone: 0.650, 0.624, 0.586, 0.573. If every chance were right, chance alone
would still leave about 0.24. Unbooked visits are about 1 in 10 now: predicting none scored 0.575,
better than the model before 2026-12-04. Tried and left out, each measured against the rest:

- a center-wide background of visits no pattern explains (new students, makeups): worse (+0.01 to
  +0.015), as those visits are scattered;
- spreading an unbooked visit over the student's past arrival times: under 0.003 better;
- lowering walk-in chances for students who now book: no better on top of the 2 imagined days;
- other settings: 8–24 weeks of history with a 2–8 week half-life all scored 0.555–0.574, so a
  built-in tuner isn't worth having;
- keeping visits under `minChance` in demand (2026-12-04): worse, as the model expected too many.

Average error favors predicting nothing for unlikely visits, which leans toward too few students,
the costly side; changes were chosen on the error together with the leaning and the calibration.

Bookings began in Radius in July 2026 (from Appointy); before that every Radius appointment is a
Drop-In, so history reaching back before July learns booked students as walk-ins.

## Deck updates

The Deck Updates tab (`src/DeckUpdates.tsx`, `server/deckUpdates.ts`) lists students whose deck needs
updating, grouped by the center and each school program, with a count of open ones on the tab. It
mounts when the app opens so the count shows.

- Each location and the Done list show the next scheduled Radius appointment in center time,
  soonest first. One shared read covers the next 365 days and includes school appointments.
  Students without an upcoming booking in that range appear last.
- **Requests**: Digital Workout Plan entries for the last 60 days with "Needs Primary Deck update" or
  "Needs Secondary Deck update" ticked (`fetchDeckUpdateRequests()`). A request is timed at the end of
  its session (when the student signed out), else when the entry was finalized. Only each student's
  latest request matters: whatever answers it answers the earlier ones too.
- **Done** when, after the latest request: a deck is made for the student (from the minute the session
  ended: one made during the session doesn't count); an assessment is added for the student that day or
  later, taken or not (its pages stand in for a deck; Radius gives the date added only, so the same day
  counts); or the director marks it done, which is stored with the
  request's time, so a later request opens it again. Undo deletes the mark.
- **Decks** are listed only per student (one request each), and Radius blocks clients after about 30
  requests in a few minutes. So the Student Report's `LastLPUpdate` decides who needs reading: making
  a deck changes it (on 2026-12-17 three students' latest decks matched it to the second), but so do
  other plan changes. A student whose plan hasn't changed since the request has no deck since. Others
  are read; the latest deck's time is stored (`DECK_SEEN#`) with the `LastLPUpdate` it was read at, and
  read again only when that changes.
- **Assessments added** are also listed only per student (the Assessments list on the Student page).
  The Assessment Report and the Student Report's `LastAssessment` give only assessments taken, by the
  date taken. Nothing shows which students have a new one, so each open student's list is read, and
  the latest date added is stored (`DECK_SEEN#`) and read again after 3 hours, or on Refresh (after
  5 minutes). One added after an alert's last check closes it at the next read.
- A load reads at most 12 decks and assessment lists. Students never read yet show as open, and the
  tab loads again a minute later until none are left. The other reads (DWP report, Student Report, the
  school partnership attendance report and the School Report, about 5 requests) are cached in memory
  for 5 minutes.
- **Location**: a student in the attendance report with `schoolPartnership=1` is a program student,
  placed under the program whose name matches their school in the School Report, ignoring words like
  "Elementary" ("Rio Del Mar Elementary" matches a program named "Rio del Mar"). A program student
  whose school matches no program is grouped by school, with a note. Everyone else is under the center.
- **Not needed later**: for an open request, later sessions whose finalized DWP entry didn't ask for a
  deck update are noted under it ("Not needed in later sessions on …, but no new deck or assessment
  was added"): maybe the deck was updated some way the app can't see, maybe the box was missed. That
  needs every DWP entry, not just flagged ones (about 17 a day, 6 KB each), so it's read only from the
  earliest open request on, and only when one is open; cached for 5 minutes. Entries not finalized yet
  don't count, since their boxes may not be filled in.
- The "Asked in sessions on" column lists the sessions that asked since the last deck, assessment or mark
  known; without a deck read, the plan's last change stands in for the last deck.

## Paper check

Two tabs, made for a phone: **Mastery Checks** (`src/PaperCheck.tsx`), where a mastery check is photographed or
typed, and **Attendance** (`src/Attendance.tsx`), which lists a student's attendance and checks a photographed
workout plan. Both use `server/paperCheck.ts`. They were one Paper Check tab until 2026-12-29.

- **Attendance list**: a student picked by name, from Radius' Student page list, newest first, 30 lines at a time
  and more as the page is scrolled. It includes no-shows and cancellations, greyed out with the date and time struck through. Each page is one request to Radius.

- **Photos** are made smaller in the browser (2,400 pixels, about 1 MB: a Lambda request can be 6 MB)
  and read by Claude with a fixed output schema. One photo can hold several papers. Neither the photos
  nor what was read is stored. The request gives up after 50 seconds, before CloudFront does.
- **Model**: Claude Haiku 5.5 (decided 2026-12-29). In OpenRouter's test of 15 vision models on 8 scanned
  pages it read 253 of 264 key values, against 262 for Claude Opus 5.5 at about 35 times the cost. Not yet
  measured on the center's papers. Free models were turned down: NVIDIA's forbid personal data, and
  nothing was found on how well Gemma reads handwriting.
- **Student**: the name on the paper is matched with Radius' students, a single letter standing for a name it
  begins ("Cruz K."). One match is chosen; otherwise the person picks. Active students come first; those
  without an active enrollment (from the Student Report) are matched only when no active one fits, since papers
  turn up after an enrollment ends. The list is kept in memory for 5 minutes.
- **Dates and times**: the paper has no year or AM/PM. A date is its latest occurrence up to today, and
  hours before 8 are PM. Readings can be corrected in the app and checked again.
- **Workout plans**: each session is paired with a visit the same day in the Student Attendance Report
  (`schoolPartnership=2`, everyone). Three alerts: sessions not in Radius; in-center visits between the paper's
  first and last session that aren't on it; and, when the paper has empty blocks, visits after its last
  session (which may be on a newer sheet). Both sides of a sheet join into one plan. The report is read for the last 120
  days at once and kept in memory for 5 minutes, so a pile of papers costs Radius two requests.
- **Mastery checks**: the PK number is looked up in all the student's learning plans, active or not, leaving out
  deleted and "unmastered" items. Completed but not mastered is an alert with a button to mark it as mastered.
  A misread PK number can be corrected. A mastery check can also be typed in, by student name (with
  suggestions) and PK number ("3126" is enough), which doesn't use Claude.
- **Writes to Radius** (marking mastery, adding a session): only after the person confirms, one at a time, and
  the server checks Radius again first (the PK is still completed and not mastered; no visit that day). They
  are never retried, and the tab reads Radius again afterwards. A session needs both times and goes on the
  enrollment the person sees; hybrid enrollments get it as in-center. When Radius says the month has no
  sessions left, nothing is added and the person is sent to Radius, since an extra session changes the
  enrollment. The requests come from the scripts of Radius' own pages (`docs/PLAN.md`, "Radius endpoints").

## Stored credentials

- Radius and Sling passwords are encrypted with AES-GCM using a 256-bit key, `RADIUS_CREDENTIAL_KEY`
  (base64). Despite the name, the same key covers Sling. `server/crypto.ts` uses only WebCrypto.
- Each password gets a random 12-byte IV. The ciphertext is tied to its account (the lowercased
  Radius username, or `sling:<email>`), so it can't be copied onto another item and still decrypt.
- The assessment calendar's secret iCal address is encrypted the same way, tied to the label
  `assessment-calendar`.
- If the key is lost or changed, stored passwords can't be decrypted, and the director has to log in,
  link Sling and paste the calendar address again.
- Anyone with both the key and the database can read the passwords.
- Credentials never reach the browser. The Radius proxy strips Radius' cookies from responses. The
  Sling page only gets a placeholder token, and the API proxy swaps in the real one.

## Embedded views

Radius and Sling both send `X-Frame-Options: SAMEORIGIN`, so the app shows them through proxies on
its own origin.

**Radius** (`server/radiusProxy.ts`, shown by `src/RadiusSchedule.tsx`):

- The server fetches each page with `radiusFetch()` and serves it under `/radius/`.
- HTML responses have `href`, `src` and form `action` attributes rewritten to stay under `/radius/`,
  by a small rewriter (`server/html.ts`) that changes only those attributes and leaves the rest of
  the page as it was.
  They also get a small script that patches `XMLHttpRequest.open`, because synchronous requests skip
  service workers.
- A service worker scoped to `/radius/` catches every other same-origin request a page makes (fetch,
  images, CSS) and prefixes it with `/radius`.
- If a Radius page navigates to a root-relative URL from a script, the frame lands on the app
  itself. `src/main.tsx` notices that it's inside its own frame and sends it on to `/radius/`.
- Responses lose `Set-Cookie`, `X-Frame-Options`, content security policy and HSTS headers.
  Redirects are rewritten to stay under `/radius/`. Requests get Radius' own `Origin` and `Referer`,
  because some Radius endpoints check them.
- Radius' live updates (SignalR websockets) can't be proxied this way, and Lambda can't take
  websockets anyway. They arrive at `/signalr/*`, where the server answers 404, so SignalR falls back
  to long polling through the proxy.

**Sling** (`server/sling.ts`, shown by `src/SlingPanel.tsx`):

- `/sling/*` serves Sling's web app from `app.getsling.com`. Its JavaScript is rewritten to call
  `/sling/__api/` instead of `api.getsling.com`.
- Its HTML gets `<base href="/sling/">`, a placeholder `authorization-token` cookie, the
  organization ID cookie, and the same `XMLHttpRequest` patch. A service worker scoped to `/sling/`
  does the same job as the Radius one.
- Sling's realtime socket isn't proxied, so changes made elsewhere only show after a reload.

**Frontend**: `src/App.tsx` renders `src/RadiusLogin.tsx`, which shows the login form, then tabs:
Schedule (`src/ScheduleView.tsx`), Center (`src/CenterSetup.tsx`), Roster (`src/Roster.tsx`), the Radius
schedule and the Sling panel. A tab mounts the first time it's opened and then stays mounted. The
Sling panel links Sling, then shows Sling's app. Opening hours, program sessions, availability and
preferences are drawn on a Google Calendar-style week view, Sunday first (`src/WeekCalendar.tsx`): drag to add a block, drag it to move or
resize it, click it to delete it or switch prefer/avoid. Times snap to 15 minutes; overlapping
blocks of one kind merge, and drawing over another kind replaces it. Kinds can sit in layers:
a person's availability and preferences share one week, with preferences drawn narrower on top
of availability, and only the layer being drawn can be edited. One button saves both. `src/api.ts` has the API client and the response
shapes, which have to be kept in step with the server's.

**Schedule tab** (decided 2026-12-07, replacing the Demand, Prediction and Draft tabs): one week,
Monday to Sunday like Sling and drafts, read from `GET /api/demand?start=<Monday>&days=7` and
`GET /api/drafts/<Monday>`. `src/scheduleModel.ts` works out what both views show:

- **Week view** (`src/ScheduleWeek.tsx`): each 15-minute block's students (expected or booked),
  instructors needed and people at the center, then the shifts by person and day, then the draft's
  school programs and hours. A day's header opens its day view.
- **Day view** (`src/ScheduleDay.tsx`): one time axis with the day's blocks, each person's shifts and
  numbered seats. Each visit takes the first free row, including one just vacated. Today's line
  follows the center's local time within the displayed hours. Past days switch between Scheduled
  (appointments including no-shows, excluding cancellations and walk-ins) and Actual (Radius
  Attendance Report arrivals and durations, including walk-ins). Both the bars and block counts
  switch. A missing departure shows a dot and counts only in the arrival block. The demand API
  reads attendance for past dates in the requested range without storing it.
  Today's Actual view refreshes `GET /api/demand?live=1` every minute while visible. It combines
  a snapshot of students still checked in and their instructor needs for the current column
  with ordinary 15-minute overlap counts for other columns. The timeline combines
  recorded visits with upcoming bookings. An open visit lasts the scheduled duration from actual
  arrival, extending through now if still checked in past that. Walk-ins use the student's
  usual visit length from cached prediction history, weighted toward recent visits and rounded
  to 15 minutes. Without history, high school students get 90 minutes and others get 60.
  A lighter fill marks upcoming bookings and estimated time remaining after the line.
  Today's Scheduled view and future days show booked appointments (online hatched; not counted ones faded and struck
  through) and predicted unbooked visits (dashed). Predicted students shown are by default the most
  likely ones, as many as the day's expected number of unbooked visits (the sum of their chances,
  rounded), so the day looks like it's expected to; all or none can be chosen. Clicking one opens its
  correction in the prediction panel. Clicking an empty spot in a person's row adds a shift there.
- **Shifts**: the draft (its shifts and the ones made in Sling it knows of), or **Sling schedule**:
  every shift in Sling for the week (from `/api/demand`), read-only, unpublished ones faded. In the
  draft view, a draft shift is marked ✓ when Sling has a published shift for the same person, day,
  start, end and location, and a shift made in Sling when it's published. The people at the center
  come from the draft's coverage, or from Sling's shifts in the Sling view.
- **Prediction panel** (`src/PredictionPanel.tsx`, collapsed and read only when opened): the week's
  predicted students, corrections, calendar dates, settings and the accuracy check. Saving one reads
  the demand again.

## Database

One DynamoDB table per stage, keyed by `pk` (partition) and `sk` (sort), on-demand billing, with
point-in-time recovery. `server/db.ts` has the helpers and the keys:

| pk | sk | Holds |
| --- | --- | --- |
| `ACCOUNT#<id>` | `ACCOUNT` | An app account: Radius username, encrypted password and IV, current Radius cookies, when the server last signed in. |
| `ACCOUNT#<id>` | `SLING` | Its Sling link: email, encrypted password and IV, current token, organization ID. |
| `ACCOUNT#<id>` | `LOCK#radius` | The Radius sign-in lease. |
| `ACCOUNT#<id>` | `SLING_SIGN_IN` | The ID of its latest Sling sign-in. |
| `ACCOUNT#<id>` | `SLING_SIGN_IN#<id>` | One Sling sign-in: pending, done, failed or cancelled. Kept 7 days. |
| `USERNAME#<lowercase>` | `USERNAME` | Username → account ID. |
| `SESSION#<sha256>` | `SESSION` | An app session: account, expiry. |
| `CENTER` | `SETTINGS` | Center settings and opening hours. |
| `CENTER` | `PROGRAM#<id>` | A school program, its weekly sessions and its closed days. |
| `CENTER` | `EMPLOYEE#<Sling user ID>` | A person on the roster: details, program priority tiers, programs to avoid, availability patterns, preferences, recurring shifts. |
| `CENTER` | `DRAFT#<YYYY-MM-DD>` | The latest draft for the week starting that Monday, its inputs, and the recurring shifts edits overrode. |
| `CENTER` | `DRAFT_JOB#<YYYY-MM-DD>` | The week's latest draft generation: its ID, state (running, done or failed), times and failure message. Expires after 7 days (`ttl`). |
| `CENTER` | `PUBLISHED#<YYYY-MM-DD>` | The shifts the app has in Sling for that week (Sling ID, draft shift, what was sent), when it was sent, the Sling shifts made by hand that sending deleted, and the publishing lease. |
| `CENTER` | `PREDICTION` | Prediction settings. |
| `CENTER` | `COST_PROFILES` | Saved cost profiles (name and the costs that differ from the defaults) and the active one's ID. |
| `CENTER` | `CALENDAR#<id>` | A date range that changes attendance: label and factor. |
| `CENTER` | `STUDENT#<Radius student ID>` | The director's correction for a student: stopped, or their weekdays; a note. No other student data. |
| `CENTER` | `ASSESSMENT_CALENDAR` | The assessment calendar's secret iCal address, encrypted (label `assessment-calendar` as the additional data), when it was linked and last read. |
| `CENTER` | `DECK_DONE#<Radius student ID>` | The director's "done" for a student's deck update requests: the time of the last request it covers. |
| `CENTER` | `DECK_SEEN#<Radius student ID>` | When the student's latest deck in Radius was made, and the plan change (`LastLPUpdate`) it was read as of; the date their latest assessment was added, and when that was read. No other student data. |
| `CENTER` | `EVENT_KIND#<iCal UID>#<date>` | The director's kind (assessment or conference) for one occurrence of a calendar event. |
| `COUNTER` | `account`, `program`, `calendar`, `costProfile` | The last ID handed out. |

Items with a `ttl` attribute (sessions, leases, sign-in records) are deleted by DynamoDB after it
passes. Unlinking Radius deletes everything under the account's partition and its `USERNAME#` item.
Its sessions stop working at once, since reading a session also reads the account, and expire later.
Deleting a program leaves it in people's priority tiers until their next save; `loadRoster`
leaves out programs that no longer exist.

There are no migrations: items are read with defaults for missing attributes. A change that needs
existing items rewritten gets a one-off script in `scripts/`. `scripts/import-d1.ts` copied the
Cloudflare D1 database in.

## Secrets and configuration

| Secret | Used for |
| --- | --- |
| `RADIUS_CREDENTIAL_KEY` | Encrypting the stored Radius and Sling passwords. Generate with `openssl rand -base64 32`. |
| `CAPMONSTER_API_KEY` | Solving Sling's login captcha. |
| `ANTHROPIC_API_KEY` | Reading photographed papers with the Claude API. Optional: without it only photographed papers fail. |

In AWS they're SSM Parameter Store SecureStrings, `/mathnasium-scheduling/<stage>/<name>`, created by
hand (CloudFormation can't create SecureStrings). The Lambdas read them once per instance
(`server/lambda.ts`); a missing one, except `ANTHROPIC_API_KEY`, fails every request with a 500. In dev they come from
`.env.local`. `server/env.ts` is what the server code sees: the secrets and a function that
starts a Sling sign-in in the background.

The Lambdas also get `TABLE_NAME`, `SSM_PREFIX`, and (the API and draft generation Lambdas)
`SLING_SIGN_IN_FUNCTION`; the API Lambda also gets `DRAFT_GENERATION_FUNCTION`.

**Stages**: `infra/app.ts` makes one stack per stage, `MathnasiumScheduling-<stage>`, from CDK
context (`-c stage=staging`; `prod` by default), each with its own table, Lambdas, bucket and
CloudFront distribution. Production's table has deletion protection, and every stage's table is
kept if its stack is deleted.

**Type checking**: TypeScript project references: `tsconfig.app.json` (the React app in `src/`, DOM
types), `tsconfig.server.json` (`server/` and `scripts/`, Node types), `tsconfig.infra.json`
(`infra/`) and `tsconfig.node.json` (`vite.config.ts`), so browser and Node globals never mix.

## Build and development

- **Build** (`bun run build`): `tsc -b` type checks, then `vite build` writes the React app to
  `dist/client/`.
- **Deploy** (`bun run deploy`, `bun run deploy:staging`): builds, then `cdk deploy`. The CDK app
  (`cdk.json`, run with Bun) bundles `server/lambda.ts` with esbuild into all three Lambdas (four on staging) (ES module,
  Node.js 24 on ARM, the AWS SDK left to the runtime), uploads `dist/client/` to S3 and clears
  CloudFront's cache. Synthesizing fails if `dist/client/` hasn't been built.
- **Dev server** (`bun run dev`, `vite`): a plugin in `vite.config.ts` runs `server/app.ts` inside
  the Vite dev server for `SERVER_PATHS`, loaded through Vite so server edits apply on the next
  request. Sling sign-ins run in the dev server instead of a Lambda. Settings and secrets come from
  `.env.local` (see `.env.example`): the table is either DynamoDB Local (`bun run db:local` creates
  it) or a real one.
- **Scheduler benchmark** (built 2026-12-15, `docs/EFFICIENCY.md`): `bun run fetch-week` saves a
  week's stored draft and inputs from DynamoDB (read-only) to `bench/weeks/`; `bun run bench`
  bundles `scripts/bench/worker.ts` with esbuild (packages left in `node_modules`) and solves each
  week in its own Node process with `server/bench.ts`, which is `solveWeek` with a week's inputs
  and kept shifts, as generating does. It defaults to 120 seconds, which on a desktop reaches about
  what Lambda reaches in 240. Results, with expectations' PASS/FAIL, go to `bench/results/`. All of
  `bench/` but the example expectations is gitignored: the weeks hold student counts. Staging has
  one more Lambda, `Bench` (`mathnasium-scheduling-staging-bench`, handler `bench`), the same size as
  DraftGeneration, which solves a week sent with the call and returns the draft:
  `bun run bench --lambda staging` times a change on Lambda's own CPU without touching any table.
  Usage is in `AGENTS.md`.
- **Pinned versions**: see `package.json`.

## Known limitations

- **CloudFront waits 60 seconds for the API.** A Sling request that has to wait for a sign-in can
  take longer than that and get a 504; the sign-in carries on, and a reload works once it's done.
  AWS can raise the limit to 180 seconds on request.
- **The API's function URL is public.** CloudFront's origin access control for function URLs would
  need the browser to sign every POST body, so it isn't used. Every route checks the app session, so
  calling the URL directly gets no further than going through CloudFront.

- **A refreshed Sling token still makes one request wait.** The sign-in runs in the background, but
  the proxy request that found the token expired waits for it.
- **Leaving the page while linking Sling** doesn't stop the sign-in, but the page won't show the
  result until it's reloaded.
- **Unofficial endpoints.** Neither Radius nor Sling has a public API for this. The app uses the
  endpoints their own sites use, which can change without notice.
- **No live updates** in the embedded views (see above).
- **Prediction's Radius fields are partly guessed.** The Attendance Report's and attendance list's
  field names weren't all captured; a mismatch fails prediction with the fields Radius sent, and
  the Schedule tab and drafts fall back to booked demand.
- **Prediction reads are cached for 15 minutes**, so a booking made in that time shows on the
  Schedule tab's predicted visits and prediction panel only after that (its booked appointments are
  read fresh).
