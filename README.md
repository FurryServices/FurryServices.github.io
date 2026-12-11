# FurryServices.github.io

## Overview

A static GitHub Pages website for Furry Services. The site uses plain HTML, shared CSS, browser JavaScript modules, Firebase Authentication, and Firestore for accounts and community features. Firebase Hosting and Cloud Functions are not required by the current static implementation.

## Project map

- `index.html` redirects the repository root to the real home page under `sites/index.html`.
- `sites/` contains the public and staff pages. Page-level HTML owns titles, hero content, and static footers.
- `website_html_code/` contains shared CSS, navigation, account handling, News, Staff, chat, gallery, and Markdown modules.
- `website_html_code/data/` contains local JSON manifests for staff and Picture Corner images.
- `temprules.txt` contains the Firestore rules text that is published in Firebase Console. It is the authorization boundary for profiles, Staff Chat, News, templates, and comments; the browser modules are presentation only.
- `sites/` pages share `nav.js`, `styles.css`, legal-footers, account services, and route-specific modules without server rendering.
- `.firebaserc` identifies the Firebase project for optional Firebase CLI commands.

## Shared JavaScript

- `nav.js` builds the shared header, nested menu, account dialog shell, and permission-gated navigation.
- `account.js` initializes profiles, handles sign-in providers, updates profile fields, and performs reauthenticated account deletion.
- `admin-chat.js` verifies Staff Chat access and listens to the bounded live Staff Chat collection.
- `staff-tabs.js` normalizes local staff roles and renders current, team, and veteran staff views.
- `news.js` renders only published public News posts.
- `news-editor.js` owns draft editing, templates, formula fields, comments, publishing, and News ordering.
- `markdown.js` safely renders the supported article Markdown subset as DOM nodes instead of arbitrary HTML.
- `account.js` separates account presentation from authorization. It creates missing profiles, reads claims/profile permissions, and requires reauthentication for sensitive account changes.
- `admin-chat.js` accepts profile or legacy chat permissions and relies on Firestore Rules for the live message collection.
- `picture-corner.js` loads the local picture manifest and manages manual/automatic gallery playback.

## Firebase and security

Account identity, permissions, published News, News drafts, templates, comments, and Staff Chat are data-driven through Firebase. The browser configuration is public; Firestore Security Rules and Auth claims enforce protected actions. Publish [temprules.txt](temprules.txt) in Firebase Console as the Firestore rules source.

## Local preview

From the repository root:

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Open `http://localhost:8765/sites/index.html`.

## Asset cache refresh

Shared pages reference `styles.css` and `nav.js` with a release query, such as `?v=20261211a`. Increase that release token after shared CSS or navigation changes so existing browser tabs fetch the new files.