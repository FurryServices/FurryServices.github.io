# Firebase Authentication Setup

1. In Firebase Console, enable Google, GitHub, and Email/Password under Authentication > Sign-in method.
2. Add `localhost` and the published site hostname under Authentication > Settings > Authorized domains.
3. For GitHub, configure the OAuth app client ID and client secret in Firebase Console. Do not put the client secret in this repository.
4. Discord is optional. It requires Firebase Identity Platform with an OIDC provider configured for Discord. Set `discordProviderId` in `firebase-config.js` to that provider ID after setup.
5. Keep Firestore security rules restrictive. Firebase client configuration is public and does not secure Firestore by itself.
6. Enable Firebase Storage for profile photo uploads and deploy restrictive Storage rules. For the current upload path (`avatars/{uid}/profile`), a suitable starting rule is:

```text
rules_version = '2';
service firebase.storage {
	match /b/{bucket}/o {
		match /avatars/{userId}/profile {
			allow read: if true;
			allow write: if request.auth != null
				&& request.auth.uid == userId
				&& request.resource.size <= 5 * 1024 * 1024
				&& request.resource.contentType.matches('image/(png|jpeg|gif|webp)');
		}
	}
}
```

The site uses Firebase Authentication for identity and Firebase Storage for uploaded profile photos. On sign-in, `account.js` creates a basic `users/{uid}` profile only if one is missing; existing managed profiles and their permissions are left untouched. New self-created profiles receive the default `user` role and no News or Admin permissions.

## Admin Navigation

The Manage navbar group is shown when the Firebase ID token contains `admin: true`, `role: "admin"`, or `permissions: ["admin"]`. Grant claims only from a trusted server environment using the Firebase Admin SDK, for example:

```js
await getAuth().setCustomUserClaims(uid, { admin: true });
```

The user must sign in again or refresh their ID token before the menu updates. Hiding a menu item is only a UI convenience; protect every management page and Firestore operation with Firebase Security Rules or trusted server checks as well.

## Staff Chat

The Manage navbar opens Staff Chat at `sites/manage.html`. It uses Firestore directly; Cloud Functions and the Blaze plan are not required for chat.

1. Publish the Firestore rules from `temprules.txt` in Firebase Console > Firestore Database > Rules.
2. Grant chat-only access by enabling **Access Staff Chat** in the account's Team permissions. The stored permission is `users/{uid}.permissions.Team.StaffChat`. For full Admin access, set `users/{uid}.permissions.is admin` to `true` or grant the Admin Auth claim using a trusted Firebase Admin SDK environment.
3. Keep the `admin_chat` rules in place: only users with Admin or `Team.StaffChat` permission can read and post; message size is limited, and posted sender IDs must match the signed-in user. Existing `Team.AdminChat` grants remain accepted during the rename.

The client also hides Manage for users without Staff Chat or Admin access, but the Firestore rules are what protect chat data. Do not rely on menu visibility as the security check.

## News

The public News page reads only posts whose `published` field is `true`. The News Editor is available to users with at least one News permission in `users/{uid}.permissions.News`:

- `canCreate`: create unpublished drafts.
- `canEdit`: change post content and order, including drag-and-drop ordering.
- `canDelete`: delete posts.
- `canPublis`: publish and unpublish posts. This spelling matches the existing permission data.
- `AddTemplate`: create reusable News templates.
- `EditTemplate`: update saved News templates.
- `RemoveTemplate`: delete saved News templates.

Publish the rules in `temprules.txt` in Firebase Console > Firestore Database > Rules. Firestore rules enforce each action independently; hiding the editor link is not a security boundary. New posts start as drafts and must be published by a user with `canPublis` before appearing on the public News page.
