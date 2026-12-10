import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js";
import { firebaseConfig } from "./firebase-config.js";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const functions = getFunctions(app, "us-central1");
const container = document.querySelector("[data-manage-app]");
// Keep this list aligned with the backend allowlist so the permission editor cannot write unsupported keys.
const permissionGroups = [
  {
    key: "News",
    label: "News",
    fields: [
      ["canCreate", "Create unpublished news drafts"],
      ["canEdit", "Edit draft content and post order"],
      ["canDelete", "Delete news posts"],
      ["canPublis", "Publish or unpublish news posts"],
      // Template lifecycle access is separate from changing or publishing News posts.
      ["AddTemplate", "Create News templates"],
      ["EditTemplate", "Edit saved News templates"],
      ["RemoveTemplate", "Delete News templates"],
    ],
  },
  {
    key: "Team",
    label: "Team",
    fields: [
      ["canCreatMembers", "Create staff member profiles"],
      ["canCreatMembersWithoutEmail", "Create staff profiles without an email"],
      ["canDeletMembers", "Delete staff member profiles"],
      ["canEditMembers", "Edit staff member profiles"],
      ["canEditMemberPermissions", "Change staff member permissions"],
      ["StaffChat", "Access Staff Chat"],
    ],
  },
];

// Build interface nodes with textContent so account data is displayed as text, never interpreted as markup.
function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// Set button type explicitly because these controls are nested in forms with different submit behavior.
function makeButton(label, type = "button", className = "account-action") {
  const node = element("button", className, label);
  node.type = type;
  return node;
}

// Reuse the status region for progress, success, and failure feedback across account-management actions.
function showMessage(message, isError = false) {
  const status = container.querySelector(".manage-status");
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

// Translate callable error codes into deployment and permission guidance admins can act on.
function describeError(error) {
  const code = error?.code || "";
  if (code.includes("permission-denied")) return "Admin permission is required for account management.";
  if (code.includes("unauthenticated")) return "Sign in with an Admin account to manage users.";
  if (code.includes("already-exists")) return "That email or username is already in use.";
  if (code.includes("functions/not-found") || code.includes("functions/unavailable")) {
    return "The Manage backend is not deployed or reachable. Deploy Firebase Functions with the furry-services project and try again.";
  }
  if (code.includes("functions/internal") || error?.message === "internal") {
    return "The Manage backend returned an internal error. Confirm Firebase Functions are deployed for furry-services; if they are, check the listManagedUsers function logs.";
  }
  return error?.message || "The request could not be completed.";
}

// Render only the permission fields supported by this application and return a reader for their current checkbox state.
function createPermissionEditor(initial = {}) {
  const wrapper = element("div", "manage-permissions");
  const adminLabel = element("label", "manage-permission-option");
  const adminInput = element("input");
  adminInput.type = "checkbox";
  adminInput.checked = initial["is admin"] === true;
  adminLabel.append(adminInput, element("span", "", "Admin (all access)"));
  wrapper.append(adminLabel);

  const controls = { "is admin": adminInput, groups: {} };
  // Build checkboxes from the allowlisted groups so the editor never exposes permission keys the backend does not accept.
  for (const group of permissionGroups) {
    const fieldset = element("fieldset", "manage-permission-group");
    fieldset.append(element("legend", "", group.label));
    controls.groups[group.key] = {};

    for (const [key, labelText] of group.fields) {
      const label = element("label", "manage-permission-option");
      const input = element("input");
      input.type = "checkbox";
      input.checked = initial[group.key]?.[key] === true;
      controls.groups[group.key][key] = input;
      label.append(input, element("span", "", labelText));
      fieldset.append(label);
    }

    wrapper.append(fieldset);
  }

  return {
    element: wrapper,
    read() {
      const permissions = { "is admin": controls["is admin"].checked };
      for (const group of permissionGroups) {
        permissions[group.key] = Object.fromEntries(
          group.fields.map(([key]) => [key, controls.groups[group.key][key].checked]),
        );
      }
      return permissions;
    },
  };
}

// Return a labeled, named input so forms can submit accessible controls and read them directly.
function createField(labelText, type, name, autocomplete = "") {
  const label = element("label", "account-field", labelText);
  const input = element("input", "account-input");
  input.type = type;
  input.name = name;
  input.required = true;
  if (autocomplete) input.autocomplete = autocomplete;
  label.append(input);
  return { label, input };
}

// Build the managed-account form and pass a validated payload to the server-authorized callable.
function createAccountForm(createManagedAccount) {
  const section = element("section", "manage-panel");
  section.append(element("h2", "", "Create account"));
  const form = element("form", "manage-form");
  const accountType = element("select", "account-input");
  accountType.name = "accountType";
  accountType.append(new Option("Email account", "email"), new Option("Username account (no email)", "username"));
  const typeLabel = element("label", "account-field", "Account type");
  typeLabel.append(accountType);

  const displayName = createField("Display name", "text", "displayName", "name");
  const identifier = createField("Email", "email", "identifier", "email");
  identifier.input.placeholder = "name@example.com";
  const password = createField("Password", "password", "password", "new-password");
  password.input.minLength = 6;
  password.input.maxLength = 128;
  const editor = createPermissionEditor();
  const submit = makeButton("Create account", "submit");
  form.append(typeLabel, displayName.label, identifier.label, password.label, editor.element, submit);

  // Keep the identifier's input type, autocomplete, and pattern aligned with the selected account type.
  accountType.addEventListener("change", () => {
    const isEmail = accountType.value === "email";
    identifier.label.firstChild.textContent = isEmail ? "Email" : "Username";
    identifier.input.type = isEmail ? "email" : "text";
    identifier.input.autocomplete = isEmail ? "email" : "username";
    identifier.input.pattern = isEmail ? "" : "[A-Za-z0-9][A-Za-z0-9._-]{2,31}";
    identifier.input.placeholder = isEmail ? "name@example.com" : "3–32 letters, numbers, . _ -";
  });

  // Prevent navigation and serialize the chosen email-or-username field under the callable's expected key.
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    showMessage("Creating account...");
    const payload = {
      accountType: accountType.value,
      displayName: displayName.input.value.trim(),
      password: password.input.value,
      permissions: editor.read(),
    };
    payload[accountType.value === "email" ? "email" : "username"] = identifier.input.value.trim();

    try {
      const result = await createManagedAccount(payload);
      form.reset();
      accountType.dispatchEvent(new Event("change"));
      showMessage(`Created ${result.name}.`);
      await loadUsers();
    } catch (error) {
      showMessage(describeError(error), true);
    } finally {
      submit.disabled = false;
    }
  });

  section.append(form);
  return section;
}

// Render one managed profile with separate save and destructive actions so each server call stays explicit.
function createUserCard(user, updatePermissions, deleteAccount) {
  const details = element("details", "managed-user-card");
  const summary = element("summary", "managed-user-summary");
  const name = element("strong", "", user.name || user.displayName || "Unnamed account");
  const identifier = user.username ? `Username: ${user.username}` : `Email: ${user.email || "not set"}`;
  summary.append(name, element("small", "", identifier));
  details.append(summary);

  const form = element("form", "manage-form manage-user-form");
  const editor = createPermissionEditor(user.permissions || {});
  const save = makeButton("Save permissions", "submit");
  const remove = makeButton("Delete account", "button", "account-action manage-delete");
  form.append(editor.element, save, remove);
  // Save only permission changes, then reload the list so the UI reflects the server's normalized result.
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await updatePermissions({ uid: user.uid, permissions: editor.read() });
      showMessage(`Permissions updated for ${user.name || user.displayName}.`);
      await loadUsers();
    } catch (error) {
      showMessage(describeError(error), true);
    } finally {
      save.disabled = false;
    }
  });
  // Require confirmation before the irreversible Auth/profile deletion and keep failures visible on the page.
  remove.addEventListener("click", async () => {
    if (!window.confirm(`Delete ${user.name || user.displayName || "this account"}? This cannot be undone.`)) return;
    remove.disabled = true;
    try {
      await deleteAccount({ uid: user.uid });
      showMessage(`Deleted ${user.name || user.displayName}.`);
      await loadUsers();
    } catch (error) {
      showMessage(describeError(error), true);
      remove.disabled = false;
    }
  });
  details.append(form);
  return details;
}

let userList;
let listManagedUsers;
let updatePermissions;
let deleteAccount;
let loadUsers;

// Load Firebase callable services, mount the account UI, and fetch accounts only for authenticated sessions.
async function initializeManage() {
  const [appSdk, authSdk, functionsSdk] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js"),
  ]);
  const app = appSdk.getApps().length ? appSdk.getApp() : appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  const functions = functionsSdk.getFunctions(app, "us-central1");
  listManagedUsers = functionsSdk.httpsCallable(functions, "listManagedUsers");
  const createManagedAccount = functionsSdk.httpsCallable(functions, "createManagedAccount");
  updatePermissions = functionsSdk.httpsCallable(functions, "updateManagedUserPermissions");
  deleteAccount = functionsSdk.httpsCallable(functions, "deleteManagedAccount");

  container.replaceChildren();
  const status = element("p", "manage-status", "Checking Admin permission...");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const layout = element("div", "manage-layout");
  const createSection = createAccountForm(createManagedAccount);
  const usersSection = element("section", "manage-panel");
  usersSection.append(element("h2", "", "Accounts"));
  userList = element("div", "manage-user-list");
  usersSection.append(userList);
  layout.append(createSection, usersSection);
  container.append(status, layout);

  // Keep the user list loading state and server response in one reusable refresh function for all mutations.
  loadUsers = async () => {
      // Replace stale rows before fetching so admins do not mistake previous data for the current server response.
    userList.replaceChildren(element("p", "", "Loading accounts..."));
    const response = await listManagedUsers();
    const users = response.data.users || [];
    userList.replaceChildren(...users.map((user) => createUserCard(user, updatePermissions, deleteAccount)));
    if (users.length === 0) userList.append(element("p", "staff-empty", "No accounts found."));
  };

  // Authentication decides when to request data; the callable still enforces the real admin permission on the server.
  authSdk.onAuthStateChanged(auth, async (user) => {
    // Authentication decides UI readiness, but the callable and Firebase rules perform the real admin authorization.
    if (!user) {
      container.replaceChildren(element("p", "staff-empty", "Sign in with an Admin account to manage users."));
      return;
    }

    try {
      await loadUsers();
      showMessage("Manage accounts and permissions.");
    } catch (error) {
      container.replaceChildren(element("p", "staff-empty", describeError(error)));
    }
  });
}

initializeManage().catch((error) => {
  // Surface bootstrap failures in the page instead of leaving the initial permission check spinning forever.
  container.replaceChildren(element("p", "staff-empty", describeError(error)));
});
