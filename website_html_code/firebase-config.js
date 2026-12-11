/*
 * This object identifies the public Firebase web app and hosting services.
 * It is not a secret and is not an authorization boundary: Firebase Auth,
 * Firestore Rules, and profile permissions enforce access to protected data.
 */
export const firebaseConfig = {
  apiKey: "AIzaSyCD-jEkkzsm6OpOcbQ-KUGKn4i2gXnxR84",
  authDomain: "furry-services.firebaseapp.com",
  projectId: "furry-services",
  storageBucket: "furry-services.firebasestorage.app",
  messagingSenderId: "1084114643150",
  appId: "1:1084114643150:web:eeb393ffc033900e07889f",
  measurementId: "G-6JFB6EN2C8",
};

// Leave empty until a Discord OIDC provider is configured in the Firebase project.
export const discordProviderId = "";
