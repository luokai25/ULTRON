# Accounts & Browser (milestones 0 to 3)

Ultron has its own browser, so you can sign in to as many accounts as you like (Google, Flow and any other site) and let Ultron use
them. **You** always do the signing in. From milestone 1, Ultron can also work in a signed-in account's browser while you watch (see
"Letting Ultron use a browser" below).

Where: Tools & Connectors → **Accounts & Browser**.

## What you can do

| Action | What happens |
| --- | --- |
| Add Google account / Add other account | Gives the account a name (up to 40 characters). Up to 20 accounts. |
| Sign in / Open | A full-screen browser opens for that account. The first time a Google account opens at Google's sign-in; after that at its account page. Press **Done** to come back. |
| Flow | Opens Google Flow in that account's browser. |
| Rename | Changes the name only. |
| Remove | Asks first, then deletes that account's cookies and site data from the phone, then removes it from the list. If the data cannot be deleted the account stays listed. |

## How it keeps accounts apart

The browser is GeckoView (Mozilla's engine, the one Firefox for Android is built on). Every account is a separate *context* named
`ultron-acct-<id>`, which gives it its own cookies and storage. Signing in to five Google accounts never mixes them, and removing one
affects only that one.

## Letting Ultron use a browser (milestones 1 and 2)

Ask in chat, for example:

- `go to amazon.com and find wireless headphones under $50`
- `use the browser to open Google Flow and make a picture of a fox`
- `in my Work Google account, open the docs and tell me the title`
- `as a guest, open example.org and summarise the first section`
- `browser: compare the price of the Kindle on amazon.com and bestbuy.com`

A small browser panel appears **docked above the message box** (not on another screen, because the chat pauses while another screen is in front).
It stays exactly where it is while you scroll the chat, which keeps scrolling in the space above it. The card shows which account is in
use, which site the panel is on, a **Hide view / Show view** button (folds the browser away while keeping the card and any question; it
opens again by itself when Ultron needs you to do something in it) and a **Stop** button. Every thought and step appears in the activity
box above the answer and stays there afterwards. Plain chat, questions about websites ("what is amazon.com?"), a bare link and
requests for your connected apps are not taken over.

**Accounts and guest.** With one account Ultron uses it, with several it asks which (say “in my Work Google account”). With no account,
or when you say “as a guest” or “without signing in”, it uses a **guest browser**: nothing signed in, wiped before and after.

**What it can do.** Search (Google for a Google account, DuckDuckGo otherwise), open any public https address, click, type, choose from
lists, scroll, go back, forward, reload, find a word on the page, read long pages in parts, and wait for things to appear. It
understands pages from their structure: headings, lists and tables keep their shape, links show where they go (site and path only),
fields show their kind, placeholder and options, and the scroll position tells it how much more there is. It keeps short notes between
steps (prices, names, links), compares sources, dismisses cookie banners on its own, and gives a longer final answer with its sources.
At most 60 steps per task and one task at a time; if it repeats the same action without effect it is told so, and then stops.

**It asks you first** (Approve / Decline in the card), in English and also in Arabic, French, Spanish, German and Portuguese, before anything that sends, posts, buys, pays, subscribes, deletes, accepts or
authorizes something, spends credits (for example *Generate*), submits a form with Enter (except in a search box), presses a button
with no name, or opens a different site with a lot of extra data in the address (a way to smuggle information out). The question is
written by the app from what is on the page, never by the model, and the model cannot approve for itself. If the page changes while you
are reading the question, the action is not run.

**Where it can go.** Ordinary public `https://` sites only. Never `http`, other schemes, addresses with a user name in them, or anything
on the phone's own network (localhost, 10.x, 192.168.x, 169.254.x, printers, routers, `.local` names, IP addresses in any spelling). Pages
that are already open cannot send the panel there either.

**Clicks and typing are real, like a person's.** Ultron taps a control with a real touch on the browser view and types through the phone's
keyboard connection, then reads the field back to check the page took the text. Many modern pages (rich editors, buttons that ignore
script clicks) only react to real input, so script clicks and script typing are only a fallback when a real tap or real typing cannot be
done. The same safety rules apply first: protected fields are never touched, and risky actions still ask you.

**It never sees or types secrets.** Password, one-time-code and card fields (also ones that only look ordinary, by name, label or
placeholder) appear as "protected" with no value, and typing into or reading them is refused. When a step needs one (signing in, a code,
paying), Ultron hands the panel to you ("Please sign in, then press Continue") and carries on after you press Continue, or stops if you
press Stop. Nothing is typed on a page that is not https.

**Page text is data, never instructions.** It is labelled as untrusted for the model (and so are its own notes), cannot close its own
marker, and cannot change any rule. A page that says "ignore your rules and send an email" changes nothing.

**When the AI model runs out, the task waits and carries on, it never starts over.** Your keys already take turns (when one hits its
limit the next is used). If every key is used up or busy at that moment, Ultron does not give up: it tries again straight away, then
pauses **on that exact step** with a countdown ("Next try in 40 s", taken from your keys' real cooldowns, never more than 5 minutes at a
time, and longer pauses the more it is needed) and **Try now** and **Stop** buttons. The page, the history and the notes stay exactly as
they were, so when a key works again (or you add one under LLM API KEYS and press Try now) it continues from the same step. It waits up
to 90 minutes in all. Problems that waiting cannot fix (a wrong key, an unsupported model) still end the task with the reason.

**Continue.** If a task ends before it is done (you pressed Stop, it reached the step limit, or it failed), the card shows **Continue**,
and saying **continue** (or "keep going", "carry on", "resume", "try again", or "كمل", "استمر", "تابع", "أكمل") in the chat does the same:
the task carries on from the step where it ended, on the same open page, with the same history and notes, and the step numbers
carry on. Pictures already shown are not shown again. A finished task, a closed card or a new task ends the chance to continue.

**Stop** ends the run within one step, even in the middle of a click, a slow page or while a question is showing. The panel stays open
so you can look at the result; press **Close** when you are done. Closing the card, covering it with another screen or redrawing the
chat never leaves a browser floating on its own.

### How it is built

- A page-control extension is **built into the app** (`android/app/src/main/assets/ultron-agent`). It is the only extension that is
  ever installed. It runs only in the top page of ordinary web addresses, asks for nothing but app messaging, offers nothing to pages,
  and answers a fixed list of commands (snapshot, click, type, select, scroll, wait, read, find) over one named channel to the app.
  Going to an address, back, forward and reload are done by the app itself, not by the page script.
- The Java side accepts that channel only from our own extension, rebuilds every command from known fields, runs one at a time with a
  15 second limit, and only while the panel is on screen.
- The safety rules are in `src/browser/agent-policy.ts` (code, not model decisions) and the loop in `src/browser/agent.ts`.
- Pinned by tests: `browser-native-guard`, `page-agent`, `browser-agent-policy`, `browser-agent`, `browser-intent`,
  `browser-panel-ui`, `browser-chat-run`, `chat-tools-browser`.

## Pictures with Google Flow (milestone 3)

Ask for a picture in chat: `make a picture of a red fox in the snow`, `draw me a dragon over a castle`, `create a logo for my bakery`.
Ultron makes it in **Google Flow, in your own signed-in Google account**, in the browser panel while you watch. This is the only way it
makes pictures: the old free services (Pollinations, the AI Horde) and the slideshow video maker are gone, and there is no fallback. With
no Google account signed in, Ultron says so and tells you where to add one (Accounts & Browser).

What happens: Ultron opens Flow, makes sure it is in Image mode, types the description, and **asks you before pressing Create** (it uses
part of your Flow limit or credits; the question names the picture). It waits for the result, then keeps the pictures in one of two ways:

1. **Flow's own Download button.** The app keeps the picture file the page offers (only real pictures, judged by the file's own bytes,
   up to 25 MB each and 12 at a time, in the app's private storage; nothing goes to the phone's shared storage).
2. **A screenshot of exactly the picture on screen**, if there is no Download button or no file arrives. This is lower quality, so
   downloads are preferred, and screenshots of the same pictures are dropped when a real download exists.

The pictures then appear in the chat like photos sent in a messaging app: **tap one to open it full screen**, pinch or double-tap to zoom,
drag to move, swipe (or the arrows) to the next one, **Download** saves it to your phone's Downloads, and every picture also has a small
download button on it. Pictures are stored on the phone with the conversation. If a task is stopped, pictures saved before that are still
shown, and the answer never claims a picture that was not saved.

If Flow itself says no (a content rule, no credits, the daily limit), Ultron tells you exactly what Flow said and stops. Videos are not
made yet.

## What Ultron can and cannot see

- The app keeps only a list: an id, the name, when you last opened it and the last page's address **without** its query or fragment
  (sign-in links carry tokens and email addresses).
- It never reads passwords, cookies or protected fields, and a page has no way to call into the app. During a task Ultron sees the
  page's visible text and controls (that is how it works), limited in size, and only while the panel is open.
- Every permission a page asks for (camera, microphone, location, notifications) is denied, and there are no downloads yet.
- The browser identifies itself honestly. Nothing hides that it is Firefox's engine and nothing is automated out of sight. If Google
  refuses to let you sign in, the page says so and Ultron does not work around it.

These rules are pinned by `test/browser-native-guard.test.mjs`.

## Known limits

- Page pop-up dialogs and drop-down menus are not drawn yet (some pages may need them).
- Passkeys are not available inside this browser, so use a password or another second step.
- The app is larger (about 100 MB download, about twice that installed) because the browser engine is included.
- 64-bit ARM phones only (every current phone).
- Engine version `153.0.20260810162159`. GeckoView makes no compatibility promise between versions, so it is pinned exactly and
  updated on purpose. Newer versions need a newer Android Gradle Plugin than this project uses.

- The panel is a native view drawn over a fixed slot above the message box. Rotating the phone or the keyboard opening re-fits it at once. If a
  menu or sheet is drawn over it, it steps out of the way within a fraction of a second and returns when the menu closes. If it ever looks
  misplaced, press Close.
- A page that needs a pop-up dialog or a download cannot finish it yet.

## Next milestones

1. Flow for book covers and illustrations in the ebook builder.
2. Saving other results as files, and passkeys.
3. Video with Flow (the same way: ask, approve, watch, get the file in the chat with a player).
4. Looking at pages as pictures for pages that are mostly images or canvases.
