# Social planner (Staff > Planner), added 2026-12-30

A planning notebook for S&C's own social accounts. **It never posts or schedules anything**, talks to no social network and uses no paid service. Scheduling
stays in Meta Business Suite, done by hand with the owner's approval.

## Who can use it
The platform operator only (`gyms.moderate`, the same access as Campaigns). It is not shown to other gyms and nothing in it is gym-scoped: it is S&C's own
calendar. Other gyms do not get a planner yet (decided later, S&C first).

## What it does
- **Month view** (Monday first), **Year view** (each month's theme, how many posts and key dates), and **Waiting for you** (upcoming posts that are not yet scheduled).
- **Posts** have a format (Reel, Carousel, Single picture, Story), a date, an optional time, a caption, notes, and a status: Idea, Drafted, Approved, Scheduled, Posted.
- **Key dates** are not posts: bank holidays, awareness days, offer start and end, business reminders.
- **Copy next 60 days** puts a plain-text summary on the clipboard to paste into a chat with Claude, so Claude knows what is planned and waiting.

## Where the code is
- `lib/planner-shared.ts`: the pure parts (types, month grid, labels, summary text), also used by the page.
- `lib/social-planner.ts`: the built-in starting list (January 2027 posts, key dates through 2027), validation, save and delete.
- `lib/db.ts`: an optional `socialPlanner` list on the datastore, with `findStoredPlanner` and `updatePlanner`.
- `app/(staff)/staff/planner/` (page and `PlannerView`), `app/api/staff/planner` and `.../delete` (both `gyms.moderate`).
- Registered in `lib/permissions.ts` (`NAV_CAPABILITY`), `lib/route-scope-manifest.ts` and `lib/resource-scope.ts` (platform scope).
- Tests: `__tests__/lib/social-planner.test.ts`, `__tests__/lib/planner-view.test.ts`.

## How the data behaves (important)
The saved list is optional. **Until someone first adds, edits or deletes an item, the page shows the built-in list in `lib/social-planner.ts`, and a code
change to that list shows up straight away.** The first save writes the whole list (built-in items included) into the datastore; from then on the stored
list is what shows, and later changes to the built-in list do not appear on their own. Built-in item ids start `seed-`. Adding to a stored list is done through
the page, or by Claude on request. Absent is safe: removing the feature leaves an unused `socialPlanner` entry in the datastore and nothing else.

## Deploy notes
Adding the list is additive (same pattern as `campaigns`). It was merged with the owner's backup MATCH on 2026-12-30 (PR #288). Anything that changes the
datastore shape still follows the usual rule: owner backup, then "merge it".

## Keeping it up to date
Claude updates it from a chat or from the scheduled social tasks, not through a live link (a live API link would need a paid key, which was not approved).
The Monday research task drafts the next batch; approved posts get the status Approved, then Scheduled once they are in Meta Business Suite.
