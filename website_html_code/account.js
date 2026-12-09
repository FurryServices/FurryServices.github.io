import { firebaseConfig, discordProviderId } from "./firebase-config.js";

const dialog = document.querySelector("#account-dialog");
const accountButton = document.querySelector("#account-button");
const firebaseVersion = "11.10.0";

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, className = "account-action") {
  const node = element("button", className, label);
  node.type = "button";
  return node;
}

function explainAuthError(error) {
  const messages = {
    "auth/unauthorized-domain": "This site is not authorized in Firebase. Add its hostname under Authentication > Settings > Authorized domains.",
    "auth/operation-not-allowed": "Enable this sign-in provider in Firebase Authentication.",
    "auth/popup-blocked": "The sign-in popup was blocked. Allow popups and try again.",
    "auth/popup-closed-by-user": "The sign-in window was closed before finishing.",
    "auth/email-already-in-use": "An account already uses this email. Try signing in instead.",
    "auth/invalid-credential": "That email or password was not accepted.",
    "auth/weak-password": "Choose a password with at least 6 characters.",
    "auth/invalid-email": "Enter a valid email address.",
  };
  return messages[error.code] || `Sign-in failed (${error.code || "unknown error"}).`;
}

function makeInitialsAvatar(name, className = "account-avatar account-avatar-fallback") {
  const initials = String(name || "account")
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const fallback = element("span", className, initials || "?");
  fallback.setAttribute("aria-hidden", "true");
  return fallback;
}

function updateAccountButton(user) {
  accountButton.replaceChildren();
  const displayName = user?.displayName || user?.email || "";
  accountButton.setAttribute("aria-label", displayName ? `Account: ${displayName}` : "Account information");
  accountButton.title = displayName ? `Account: ${displayName}` : "Account";

  if (!user) {
    const silhouette = element("span", "account-silhouette");
    silhouette.setAttribute("aria-hidden", "true");
    accountButton.append(silhouette);
    return;
  }

  const fallback = makeInitialsAvatar(displayName, "account-button-fallback");
  if (user.photoURL) {
    const avatar = element("img", "account-button-avatar");
    avatar.src = user.photoURL;
    avatar.alt = "";
    avatar.addEventListener("error", () => avatar.replaceWith(fallback), { once: true });
    accountButton.append(avatar);
  } else {
    accountButton.append(fallback);
  }
}

async function initializeAccount() {
  const [appSdk, authSdk] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-auth.js`),
  ]);
  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);

  function render(user, message = "") {
    const content = element("div", "account-dialog-content");
    const title = element("h2", "", "Account");
    content.append(title);

    const feedback = element("p", "account-feedback", message);
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");

    if (user) {
      const displayName = user.displayName || user.email || "account";
      const identity = element("div", "account-identity");
      const identityLabel = element("p", "account-identity-label", `Signed in as ${displayName}`);
      const fallbackAvatar = makeInitialsAvatar(displayName);

      if (user.photoURL) {
        const avatar = element("img", "account-avatar");
        avatar.src = user.photoURL;
        avatar.alt = "";
        avatar.addEventListener("error", () => avatar.replaceWith(fallbackAvatar), { once: true });
        identity.append(avatar);
      } else {
        identity.append(fallbackAvatar);
      }
      identity.append(identityLabel);
      content.append(identity);
      if (message) content.append(feedback);
      const signOutButton = button("Sign out");
      signOutButton.addEventListener("click", async () => {
        try {
          await authSdk.signOut(auth);
        } catch (error) {
          render(user, explainAuthError(error));
        }
      });
      content.append(signOutButton);
    } else {
      const providerList = element("div", "account-provider-list");
      const providerActions = [
        ["Continue with Google", () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider())],
        ["Continue with GitHub", () => authSdk.signInWithPopup(auth, new authSdk.GithubAuthProvider())],
      ];

      if (discordProviderId) {
        providerActions.push([
          "Continue with Discord",
          () => authSdk.signInWithPopup(auth, new authSdk.OAuthProvider(discordProviderId)),
        ]);
      }

      for (const [label, action] of providerActions) {
        const providerButton = button(label);
        providerButton.addEventListener("click", async () => {
          try {
            await action();
          } catch (error) {
            render(null, explainAuthError(error));
          }
        });
        providerList.append(providerButton);
      }

      content.append(providerList);
      const divider = element("p", "account-divider", "or use email");
      content.append(divider);

      const emailForm = element("form", "account-email-form");
      const emailLabel = element("label", "account-field", "Email");
      const emailInput = element("input", "account-input");
      emailInput.type = "email";
      emailInput.name = "email";
      emailInput.autocomplete = "email";
      emailInput.required = true;
      emailInput.setAttribute("aria-label", "Email");
      emailLabel.append(emailInput);

      const passwordLabel = element("label", "account-field", "Password");
      const passwordInput = element("input", "account-input");
      passwordInput.type = "password";
      passwordInput.name = "password";
      passwordInput.autocomplete = "current-password";
      passwordInput.minLength = 6;
      passwordInput.required = true;
      passwordInput.setAttribute("aria-label", "Password");
      passwordLabel.append(passwordInput);

      const submit = button("Sign in");
      submit.type = "submit";
      emailForm.append(emailLabel, passwordLabel, submit);
      emailForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
          await authSdk.signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
        } catch (error) {
          render(null, explainAuthError(error));
        }
      });
      content.append(emailForm);

      const createButton = button("Create account", "account-action account-create");
      createButton.addEventListener("click", async () => {
        if (!emailInput.reportValidity() || !passwordInput.reportValidity()) return;
        try {
          await authSdk.createUserWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
        } catch (error) {
          render(null, explainAuthError(error));
        }
      });
      content.append(createButton);
      if (message) content.append(feedback);
    }

    const closeButton = button("Close", "account-action account-close");
    closeButton.addEventListener("click", () => dialog.close());
    content.append(closeButton);
    dialog.replaceChildren(content);
  }

  authSdk.onAuthStateChanged(auth, (user) => {
    updateAccountButton(user);
    render(user);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

initializeAccount().catch(() => {
  const message = dialog.querySelector("p");
  if (message) message.textContent = "Firebase Authentication could not start. Check the Firebase web config and network connection.";
});
