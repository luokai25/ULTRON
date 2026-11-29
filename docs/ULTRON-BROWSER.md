# Accounts & Browser (milestone 0)

Ultron has its own browser, so you can sign in to as many accounts as you like (Google, Flow and any other site) and later let Ultron
use them. This milestone is only the first, safe step: **you** sign in and browse; Ultron does not control the pages yet.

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

## What Ultron can and cannot see

- The app keeps only a list: an id, the name, when you last opened it and the last page's address **without** its query or fragment
  (sign-in links carry tokens and email addresses).
- It never reads passwords, cookies, forms or page text, and a page has no way to call into the app.
- Every permission a page asks for (camera, microphone, location, notifications) is denied, and there are no downloads yet.
- The browser identifies itself honestly. Nothing hides that it is Firefox's engine. If Google refuses to let you sign in, the page says
  so and Ultron does not work around it.

These rules are pinned by `test/browser-native-guard.test.mjs`.

## Known limits

- Page pop-up dialogs and drop-down menus are not drawn yet (some pages may need them).
- Passkeys are not available inside this browser, so use a password or another second step.
- The app is larger (about 100 MB download, about twice that installed) because the browser engine is included.
- 64-bit ARM phones only (every current phone).
- Engine version `153.0.20260810162159`. GeckoView makes no compatibility promise between versions, so it is pinned exactly and
  updated on purpose. Newer versions need a newer Android Gradle Plugin than this project uses.

## Next milestones

1. Ultron reads and operates the page for you (always showing which account it is using, with a Stop button, and asking before it
   sends, buys, spends credits or deletes).
2. A Google Flow skill: pictures and video in chat, the products tab and book covers.
