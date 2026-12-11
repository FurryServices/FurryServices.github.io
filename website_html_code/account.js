import { firebaseConfig, discordProviderId } from "./firebase-config.js";

const dialog = document.querySelector("#account-dialog");
const accountButton = document.querySelector("#account-button");
const firebaseVersion = "11.10.0";

// Build interface nodes with text content rather than HTML so user-provided account details stay inert.
function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// Create non-submit buttons by default so actions inside forms never trigger accidental submissions.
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
    "storage/unauthorized": "Firebase Storage rejected this upload. Check the avatar Storage rules.",
    "storage/quota-exceeded": "Firebase Storage is over quota.",
    "account/invalid-avatar-type": "Choose a PNG, JPEG, GIF, or WebP image.",
    "account/avatar-too-large": "Choose an image smaller than 5 MB.",
    "account/invalid-username": "Username must be 3–32 letters, numbers, dots, underscores, or hyphens.",
    "account/delete-confirmation-required": "Type DELETE exactly to confirm account deletion.",
  };
  return messages[error.code] || `Sign-in failed (${error.code || "unknown error"}).`;
}

// Derive a compact, stable avatar fallback from a display name or email when no photo is available.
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

// Convert the public username form into the reserved synthetic email used by Firebase email/password Auth.
function usernameAuthEmail(value) {
  const username = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw Object.assign(new Error(), { code: "account/invalid-username" });
  }
  return `${username}@username.furryservices.invalid`;
}

// Keep the shared header control synchronized with the current Auth identity and its best available avatar.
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

// Load Firebase modules together, initialize shared account services, and bind all dialog flows after the DOM exists.
async function initializeAccount() {
  const [appSdk, authSdk, storageSdk, firestoreSdk] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-storage.js`),
    import(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-firestore.js`),
  ]);
  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  const storage = storageSdk.getStorage(app);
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

  // Keep the current dialog view open and translate provider or Storage failures into a message beside the form.
  function renderAuthError(user, error) {
    render(user, explainAuthError(error), user ? accountView : "summary");
    if (!dialog.open) dialog.showModal();
  }
  // Choose the matching provider flow because Firebase requires recent authentication for sensitive account changes.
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

  // Rebuild the modal from Auth state so summary, sign-in, and settings views never retain stale controls.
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
        const uploadLabel = element("label", "account-field", "Upload profile photo");
        const uploadInput = element("input", "account-input account-file-input");
        uploadInput.type = "file";
        uploadInput.accept = "image/png,image/jpeg,image/gif,image/webp";
        uploadLabel.append(uploadInput);
        const saveProfile = button("Save profile");
        saveProfile.type = "submit";
        profileForm.append(displayName.label, photoUrl.label, uploadLabel);
        profileForm.append(element("p", "account-help", "Use a photo URL or upload a PNG, JPEG, GIF, or WebP under 5 MB."));
        profileForm.append(saveProfile);
        // Validate and upload the optional file first, then update the Auth profile with the resulting photo URL.
        profileForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          try {
            // Validate and upload the optional file first, then update the public Auth profile in the same save operation.
            let nextPhotoUrl = photoUrl.input.value.trim() || null;
            const file = uploadInput.files?.[0];

            if (file) {
              const acceptedTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];
              if (!acceptedTypes.includes(file.type)) {
                throw Object.assign(new Error(), { code: "account/invalid-avatar-type" });
              }
              if (file.size > 5 * 1024 * 1024) {
                throw Object.assign(new Error(), { code: "account/avatar-too-large" });
              }

              const avatarRef = storageSdk.ref(storage, `avatars/${auth.currentUser.uid}/profile`);
              const uploadedAvatar = await storageSdk.uploadBytes(avatarRef, file, { contentType: file.type });
              nextPhotoUrl = await storageSdk.getDownloadURL(uploadedAvatar.ref);
            }

            await authSdk.updateProfile(auth.currentUser, {
              displayName: displayName.input.value.trim(),
              photoURL: nextPhotoUrl,
            });
            updateAccountButton(auth.currentUser);
            render(auth.currentUser, "Profile updated.", "settings");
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
        deleteSection.append(element("p", "account-help", "This permanently removes your sign-in, profile, and uploaded avatar. It cannot be undone."));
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

            if (auth.currentUser.photoURL && auth.currentUser.photoURL.includes("firebasestorage.googleapis.com")) {
              try {
                await storageSdk.deleteObject(storageSdk.ref(storage, `avatars/${auth.currentUser.uid}/profile`));
              } catch (storageError) {
                if (storageError.code !== "storage/object-not-found") throw storageError;
              }
            }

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

  // Create a basic self-owned profile only when absent; the transaction prevents first-login setup from overwriting an admin-managed document.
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

  // Broadcast the latest user, token claims, and self-profile permissions for shared UI without making them authoritative.
  authSdk.onAuthStateChanged(auth, async (user) => {
    // Claims and the self-profile are loaded separately so UI permissions can fall back to Firestore if claim refresh fails.
    updateAccountButton(user);
    render(user);

    let claims = {};
    let firestorePermissions = {};
    if (user) {
      try {
        claims = (await user.getIdTokenResult()).claims;
      } catch {
        claims = {};
      }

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
  // Clicking the backdrop dismisses the modal, while clicks inside the dialog leave the current form untouched.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

initializeAccount().catch(() => {
  // Keep the rest of the site usable if Firebase Auth cannot initialize, while telling the user why account actions are unavailable.
  const message = dialog.querySelector("p");
  if (message) message.textContent = "Firebase Authentication could not start. Check the Firebase web config and network connection.";
});
