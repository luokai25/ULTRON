# The activity box

While Ultron works with tools, the reply shows a box of one-line rows, like the thought and tool rows in Claude: an icon, a short
title, its state, and a chevron. Tap a row to open its details; tap again to close. Rows update live while the work happens, and the
box stays with the message afterwards, so you can open any step later.

| Part | Where |
| --- | --- |
| Record of steps (thought, tool, note; running, needs your OK, done, failed) | `apps/phone/src/activity/timeline.ts` |
| The rows on screen | `apps/phone/src/activity/activity-ui.ts` |
| Turns the tool code's existing status messages into steps | `apps/phone/src/activity/status-feed.ts` |

## Behaviour worth knowing

- Titles and details are shown as plain text, never HTML, because later they can hold page text.
- A step that needs your approval shows "Needs your OK". Pressing Stop ends every open step as "Failed: Stopped by you."
- A run keeps at most 80 steps (oldest finished ones drop first); a title is one line of up to 140 characters; a detail is capped at
  8,000 characters.
- Saved with the message. If the app was closed mid-run, that step shows as stopped, never as still working.
- A row you opened stays open while its text is still streaming in and after it finishes.

## Next

The browser agent writes its steps (open page, read, click, type) into this same box, with the account each step acts as.
