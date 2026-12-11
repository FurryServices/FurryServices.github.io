import { firebaseConfig, discordProviderId } from "./firebase-config.js";

const dialog = document.querySelector("#account-dialog");
const accountButton = document.querySelector("#account-button");
const firebaseVersion = "11.10.0";

/*
 * Build ordinary DOM elements with text content instead of innerHTML.
 * Account names and provider-supplied values pass through this helper, so this is
 * the main defense against treating user-controlled text as markup.
 */
function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/*
 * Create a button that does not submit its surrounding form unless an explicit
 * caller changes the type. This keeps settings, sign-in, and account actions
 * isolated and makes accidental form submission less likely.
 */
function button(label, className = "account-action") {
  const node = element("button", className, label);
  node.type = "button";
  return node;
}

// Translate Firebase and local validation codes into messages the account dialog can show directly.
function explainAuthError(error) {
  const messages = {
    "auth/unauthorized-domain": "This site is not authorized in Firebase. Add its hostname under Authentication > Settings > Authorized domains.",
    "auth/operation-not-allowed": "Enable this sign-in provider in Firebase Authentication.",
    "auth/popup-blocked": "The sign-in popup was blocked. Allow popups and try again.",
    "auth/popup-closed-by-user": "The sign-in window was closed before finishing.",
    "auth/email-already-in-use": "An account already uses this email. Try signing in instead.",
    "auth/current-password-required": "Enter your current password to confirm this change.",
    "auth/requires-recent-login": "Please sign in again before changing your email or password.",
    "auth/wrong-password": "The current password was not accepted.",
    "auth/invalid-credential": "That email or password was not accepted.",
    "auth/weak-password": "Choose a password with at least 6 characters.",
    "auth/invalid-email": "Enter a valid email address.",
    "account/invalid-avatar-type": "Choose a PNG, JPEG, GIF, or WebP image.",
    "account/avatar-too-large": "Choose an image smaller than 5 MB.",
    "account/invalid-username": "Username must be 3–32 letters, numbers, dots, underscores, or hyphens.",
    "account/delete-confirmation-required": "Type DELETE exactly to confirm account deletion.",
  };
  return messages[error.code] || `Sign-in failed (${error.code || "unknown error"}).`;
}

/*
 * Build a deterministic initials avatar for accounts without a photo URL.
 * It splits names at common separators and keeps only the first two initials,
 * giving the header and dialog a readable fallback instead of a broken image.
 */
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

/*
 * Firebase Email/Password authentication requires an email-shaped identifier.
 * Username-only accounts are mapped to this reserved synthetic domain, while
 * Firebase profile and display-name fields remain responsible for the public identity.
 */
function usernameAuthEmail(value) {
  const username = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw Object.assign(new Error(), { code: "account/invalid-username" });
  }
  return `${username}@username.furryservices.invalid`;
}

/*
 * Synchronize the header account control with the current Firebase Auth identity.
 * It replaces the silhouette with a photo or initials fallback and keeps the
 * button label and tooltip aligned with the most recent display name.
 */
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
    // Replace a broken remote avatar once so the account control always retains a useful identity marker.
    avatar.addEventListener("error", () => avatar.replaceWith(fallback), { once: true });
    accountButton.append(avatar);
  } else {
    accountButton.append(fallback);
  }
}

/*
 * Load Firebase App, Auth, and Firestore SDK modules as one initialization unit.
 * Account setup waits for all three services because the dialog combines provider
 * sign-in, profile bootstrap, sensitive credential updates, and profile deletion.
 * The shared account state is then attached once, instead of being recreated on every render.
 */
async function initializeAccount() {
  const [appSdk, authSdk, firestoreSdk] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-firestore.js`),
  ]);
  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  const database = firestoreSdk.getFirestore(app);
  let accountView = "summary";

  // Build a labeled required input and return both nodes so each settings form can validate and read it directly.
  function createField(labelText, type, value = "", autocomplete = "") {
    const label = element("label", "account-field", labelText);
    const input = element("input", "account-input");
    input.type = type;
    input.value = value || "";
    input.required = true;
    if (autocomplete) input.autocomplete = autocomplete;
    label.append(input);
    return { label, input };
  }

  // Keep the current dialog view open and translate provider failures into a message beside the form.
  function renderAuthError(user, error) {
    render(user, explainAuthError(error), user ? accountView : "summary");
    if (!dialog.open) dialog.showModal();
  }
  /*
   * Reauthenticate for sensitive operations such as email, password, and account deletion.
   * Firebase distinguishes provider sessions, so password accounts use credentials while
   * Google, GitHub, and Discord accounts require their matching popup flow.
   */
  async function reauthenticateUser(user, currentPassword) {
    const providerIds = user.providerData.map((provider) => provider.providerId);

    // Sensitive profile changes require provider-compatible reauthentication before Firebase accepts them.
    if (providerIds.includes("password")) {
      if (!currentPassword) throw Object.assign(new Error(), { code: "auth/current-password-required" });
      const credential = authSdk.EmailAuthProvider.credential(user.email, currentPassword);
      await authSdk.reauthenticateWithCredential(user, credential);
      return;
    }

    if (providerIds.includes("google.com")) {
      await authSdk.reauthenticateWithPopup(user, new authSdk.GoogleAuthProvider());
      return;
    }

    if (providerIds.includes("github.com")) {
      await authSdk.reauthenticateWithPopup(user, new authSdk.GithubAuthProvider());
      return;
    }

    if (discordProviderId && providerIds.includes(discordProviderId)) {
      await authSdk.reauthenticateWithPopup(user, new authSdk.OAuthProvider(discordProviderId));
      return;
    }

    throw Object.assign(new Error(), { code: "auth/requires-recent-login" });
  }

  /*
   * Rebuild the account dialog from current Firebase Auth state.
   * Every view is remounted rather than patched incrementally, preventing old
   * forms, credentials, and provider actions from surviving a sign-in change.
   */
  function render(user, message = "", view = "summary") {
    accountView = user ? view : "summary";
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
        // A missing remote profile image should fall back to initials instead of showing a broken image in the dialog.
        avatar.addEventListener("error", () => avatar.replaceWith(fallbackAvatar), { once: true });
        identity.append(avatar);
      } else {
        identity.append(fallbackAvatar);
      }
      identity.append(identityLabel);
      content.append(identity);

      if (view === "settings") {
        const backButton = button("Back to account", "account-action");
        // Return to the summary view without restarting Auth or discarding the active user identity.
        backButton.addEventListener("click", () => render(user, message));
        content.append(backButton);

        const profileSection = element("section", "account-settings-section");
        profileSection.append(element("h3", "", "Profile"));
        const profileForm = element("form", "account-email-form");
        const displayName = createField("Display name", "text", user.displayName, "name");
        const photoUrl = createField("Profile photo URL", "url", user.photoURL, "url");
        photoUrl.input.required = false;
        const saveProfile = button("Save profile");
        saveProfile.type = "submit";
        profileForm.append(displayName.label, photoUrl.label);
        profileForm.append(element("p", "account-help", "Enter a direct image URL, or leave it blank to use the default avatar."));
        profileForm.append(saveProfile);
        // Update both Auth and Firestore with the optional profile-photo URL.
        profileForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          try {
            const nextPhotoUrl = photoUrl.input.value.trim() || null;

            await authSdk.updateProfile(auth.currentUser, {
              displayName: displayName.input.value.trim(),
              photoURL: nextPhotoUrl,
            });

            // Keep the Firestore profile in sync because navigation and account features read both identity sources.
            await firestoreSdk.setDoc(
              firestoreSdk.doc(database, "users", auth.currentUser.uid),
              {
                displayName: displayName.input.value.trim(),
                photoURL: nextPhotoUrl,
                updatedAt: firestoreSdk.serverTimestamp(),
              },
              { merge: true },
            );

            updateAccountButton(auth.currentUser);
            render(auth.currentUser, "Profile updated.", "settings");
            document.dispatchEvent(new CustomEvent("furry-auth-state", {
              detail: { user: auth.currentUser, claims: {}, firestorePermissions: {} },
            }));
          } catch (error) {
            renderAuthError(auth.currentUser, error);
          }
        });
        profileSection.append(profileForm);
        content.append(profileSection);

        const emailSection = element("section", "account-settings-section");
        emailSection.append(element("h3", "", "Email address"));
        const emailForm = element("form", "account-email-form");
        const isUsernameAccount = user.email?.endsWith("@username.furryservices.invalid");
        const email = createField(isUsernameAccount ? "Add email" : "New email", "email", isUsernameAccount ? "" : user.email, "email");
        emailForm.append(email.label);
        const hasPasswordProvider = user.providerData.some((provider) => provider.providerId === "password");
        const emailCurrentPassword = hasPasswordProvider
          ? createField("Current password", "password", "", "current-password")
          : null;
        if (emailCurrentPassword) emailForm.append(emailCurrentPassword.label);
        const saveEmail = button("Update email");
        saveEmail.type = "submit";
        emailForm.append(saveEmail);
        // Verify the new address before changing Auth so ownership confirmation remains part of the same account flow.
        emailForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          const nextEmail = email.input.value.trim();
          if (nextEmail === user.email) return;
          try {
            await reauthenticateUser(auth.currentUser, emailCurrentPassword?.input.value);
            await authSdk.verifyBeforeUpdateEmail(auth.currentUser, nextEmail);
            render(auth.currentUser, `Check ${nextEmail} to verify the new email address.`, "settings");
          } catch (error) {
            renderAuthError(auth.currentUser, error);
          }
        });
        emailSection.append(emailForm);
        content.append(emailSection);

        const passwordSection = element("section", "account-settings-section");
        passwordSection.append(element("h3", "", "Password"));
        if (hasPasswordProvider) {
          const passwordForm = element("form", "account-email-form");
          const currentPassword = createField("Current password", "password", "", "current-password");
          const newPassword = createField("New password", "password", "", "new-password");
          newPassword.input.minLength = 6;
          const savePassword = button("Change password");
          savePassword.type = "submit";
          passwordForm.append(currentPassword.label, newPassword.label, savePassword);
          // Reauthenticate before changing credentials because Firebase rejects sensitive updates on stale sessions.
          passwordForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            try {
              await reauthenticateUser(auth.currentUser, currentPassword.input.value);
              await authSdk.updatePassword(auth.currentUser, newPassword.input.value);
              render(auth.currentUser, "Password updated.", "settings");
            } catch (error) {
              renderAuthError(auth.currentUser, error);
            }
          });
          passwordSection.append(passwordForm);
        } else {
          passwordSection.append(element("p", "account-feedback", "Your password is managed by your sign-in provider."));
        }
        content.append(passwordSection);

        // Require confirmation and recent authentication before permanently removing the signed-in account.
        const deleteSection = element("section", "account-settings-section account-danger-section");
        deleteSection.append(element("h3", "", "Delete account"));
        deleteSection.append(element("p", "account-help", "This permanently removes your sign-in and profile. It cannot be undone."));
        const deleteForm = element("form", "account-email-form");
        const hasPasswordProviderForDelete = user.providerData.some((provider) => provider.providerId === "password");
        const deletePassword = hasPasswordProviderForDelete
          ? createField("Current password", "password", "", "current-password")
          : null;
        if (deletePassword) deleteForm.append(deletePassword.label);
        const confirmDelete = createField("Type DELETE to confirm", "text", "", "off");
        confirmDelete.input.pattern = "DELETE";
        deleteForm.append(confirmDelete.label);
        const deleteButton = button("Delete my account", "account-action account-delete");
        deleteButton.type = "submit";
        deleteForm.append(deleteButton);

        deleteForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (confirmDelete.input.value !== "DELETE") {
            renderAuthError(auth.currentUser, Object.assign(new Error(), { code: "account/delete-confirmation-required" }));
            return;
          }

          deleteButton.disabled = true;
          try {
            await reauthenticateUser(auth.currentUser, deletePassword?.input.value);

            await firestoreSdk.deleteDoc(firestoreSdk.doc(database, "users", auth.currentUser.uid));
            await authSdk.deleteUser(auth.currentUser);
            await dialog.close();
          } catch (error) {
            renderAuthError(auth.currentUser, error);
          } finally {
            deleteButton.disabled = false;
          }
        });

        deleteSection.append(deleteForm);
        content.append(deleteSection);
      } else {
        if (message) content.append(feedback);
        const settingsButton = button("Account settings");
        // Keep account settings navigation inside the same modal and authenticated session.
        settingsButton.addEventListener("click", () => render(user, "", "settings"));
        content.append(settingsButton);
        const signOutButton = button("Sign out");
        // Report sign-out failures in the account dialog instead of silently leaving stale UI state.
        signOutButton.addEventListener("click", async () => {
          try {
            await authSdk.signOut(auth);
          } catch (error) {
            renderAuthError(user, error);
          }
        });
        content.append(signOutButton);
      }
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
        // Each provider action uses the same error path so blocked popups and provider configuration issues are visible.
        providerButton.addEventListener("click", async () => {
          try {
            await action();
          } catch (error) {
            renderAuthError(null, error);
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
      // Prevent the browser's form navigation and let Firebase own password validation and sign-in state changes.
      emailForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
          await authSdk.signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
        } catch (error) {
          renderAuthError(null, error);
        }
      });
      content.append(emailForm);

      const createButton = button("Create account", "account-action account-create");
      // Validate both controls before account creation so the Firebase request only runs for a complete form.
      createButton.addEventListener("click", async () => {
        if (!emailInput.reportValidity() || !passwordInput.reportValidity()) return;
        try {
          await authSdk.createUserWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
        } catch (error) {
          renderAuthError(null, error);
        }
      });
      content.append(createButton);
            const usernameDetails = element("details", "account-username-login");
            usernameDetails.append(element("summary", "", "Sign in with username"));
            const usernameForm = element("form", "account-email-form");
            const usernameLabel = element("label", "account-field", "Username");
            const usernameInput = element("input", "account-input");
            usernameInput.type = "text";
            usernameInput.autocomplete = "username";
            usernameInput.pattern = "[A-Za-z0-9][A-Za-z0-9._-]{2,31}";
            usernameInput.minLength = 3;
            usernameInput.maxLength = 32;
            usernameInput.required = true;
            usernameLabel.append(usernameInput);

            const usernamePasswordLabel = element("label", "account-field", "Password");
            const usernamePassword = element("input", "account-input");
            usernamePassword.type = "password";
            usernamePassword.autocomplete = "current-password";
            usernamePassword.minLength = 6;
            usernamePassword.required = true;
            usernamePasswordLabel.append(usernamePassword);

            const usernameSubmit = button("Sign in with username");
            usernameSubmit.type = "submit";
            usernameForm.append(usernameLabel, usernamePasswordLabel, usernameSubmit);
            // Reuse Firebase email/password Auth after mapping the entered username to its reserved internal email.
            usernameForm.addEventListener("submit", async (event) => {
              event.preventDefault();
              try {
                const loginEmail = usernameAuthEmail(usernameInput.value);
                await authSdk.signInWithEmailAndPassword(auth, loginEmail, usernamePassword.value);
              } catch (error) {
                renderAuthError(null, explainAuthError(error));
              }
            });
            usernameDetails.append(usernameForm);
            content.append(usernameDetails);
      if (message) content.append(feedback);
    }

    if (user && view === "settings" && message) content.append(feedback);
    const closeButton = button("Close", "account-action account-close");
    // Close only the modal; Firebase remains responsible for the current sign-in state.
    closeButton.addEventListener("click", () => dialog.close());
    content.append(closeButton);
    dialog.replaceChildren(content);
  }

  /*
   * Create a basic user-owned Firestore profile only when one does not exist.
   * The transaction makes first-login setup safe for concurrent sign-ins and
   * prevents this bootstrap path from replacing an admin-managed profile.
   */
  async function ensureUserProfile(user) {
    const profileReference = firestoreSdk.doc(database, "users", user.uid);
    return firestoreSdk.runTransaction(database, async (transaction) => {
      const profileSnapshot = await transaction.get(profileReference);
      if (profileSnapshot.exists()) return profileSnapshot.data();

      const profile = {
        role: "user",
        displayName: user.displayName || "",
        photoURL: user.photoURL || null,
        email: user.email || null,
        permissions: {
          "is admin": false,
          News: {
            canCreate: false,
            canEdit: false,
            canDelete: false,
            canPublis: false,
            AddTemplate: false,
            EditTemplate: false,
            RemoveTemplate: false,
          },
          Team: {
            canCreatMembers: false,
            canCreatMembersWithoutEmail: false,
            canDeletMembers: false,
            canEditMembers: false,
            canEditMemberPermissions: false,
            StaffChat: false,
          },
        },
        createdAt: firestoreSdk.serverTimestamp(),
        updatedAt: firestoreSdk.serverTimestamp(),
      };
      transaction.set(profileReference, profile);
      return profile;
    });
  }

  /*
   * React whenever Firebase Auth signs a user in, signs a user out, or reports a session change.
   * The handler first refreshes the account control, then reads token claims and the Firestore profile.
   * Its custom event gives the navigation presentation-layer permissions; neither this event nor the
   * browser UI is authoritative, because Firestore Rules and the server perform the real checks.
   */
  authSdk.onAuthStateChanged(auth, async (user) => {
    // Claims and the self-profile are loaded separately so UI permissions can fall back to Firestore if claim refresh fails.
    updateAccountButton(user);
    render(user);

    let claims = {};
    let firestorePermissions = {};
    if (user) {
      /*
       * Custom claims are read first because they may grant access after a trusted
       * server issued an admin or migrated permission claim. A claims read failure
       * is not fatal; the profile-backed fallback below is still checked.
       */
      try {
        claims = (await user.getIdTokenResult()).claims;
      } catch {
        claims = {};
      }

      /*
       * Bootstrap the profile only when needed, then extract its permission map for
       * presentation gating. Existing managed permissions are preserved by the
       * transaction in ensureUserProfile, so this listener does not demote users.
       */
      try {
        const profile = await ensureUserProfile(user);
        const profilePermissions = profile.permissions || null;
        if (profilePermissions && typeof profilePermissions === "object" && !Array.isArray(profilePermissions)) {
          firestorePermissions = profilePermissions;
        }
      } catch (error) {
        firestorePermissions = {};
        // The account can still sign in, but this warning identifies a rules or network failure that blocked profile creation.
        console.warn("Could not load or create the Firestore user profile.", error);
      }
    }

    document.dispatchEvent(new CustomEvent("furry-auth-state", {
      detail: { user, claims, firestorePermissions },
    }));
  });
  /*
   * Treat a click on the dialog backdrop as close-only behavior.
   * Clicks inside the dialog, including whitespace and form fields, must not
   * unexpectedly discard unsaved account information or close the active view.
   */
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

initializeAccount().catch(() => {
  // Keep the rest of the site usable if Firebase Auth cannot initialize, while telling the user why account actions are unavailable.
  const message = dialog.querySelector("p");
  if (message) message.textContent = "Firebase Authentication could not start. Check the Firebase web config and network connection.";
});
