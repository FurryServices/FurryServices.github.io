# Firebase Authentication Setup

1. In Firebase Console, enable Google, GitHub, and Email/Password under Authentication > Sign-in method.
2. Add `localhost` and the published site hostname under Authentication > Settings > Authorized domains.
3. For GitHub, configure the OAuth app client ID and client secret in Firebase Console. Do not put the client secret in this repository.
4. Discord is optional. It requires Firebase Identity Platform with an OIDC provider configured for Discord. Set `discordProviderId` in `firebase-config.js` to that provider ID after setup.
5. Keep Firestore security rules restrictive. Firebase client configuration is public and does not secure Firestore by itself.

The site currently uses Firebase Authentication for identity. It does not create Firestore profile documents yet.
