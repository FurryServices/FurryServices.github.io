const { getApps, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldPath, FieldValue, getFirestore } = require("firebase-admin/firestore");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { HttpsError, onCall } = require("firebase-functions/v2/https");

if (getApps().length === 0) initializeApp();

const auth = getAuth();
const db = getFirestore();
const callableOptions = {
  region: "us-central1",
  cors: ["https://furryservices.github.io", "http://localhost:8765"],
};

const permissionFields = {
  // Keep template lifecycle capabilities independent from post creation, editing, deletion, and publishing.
  News: ["canCreate", "canEdit", "canDelete", "canPublis", "AddTemplate", "EditTemplate", "RemoveTemplate"],
  Team: [
    "canCreatMembers",
    "canCreatMembersWithoutEmail",
    "canDeletMembers",
    "canEditMembers",
    "canEditMemberPermissions",
    "StaffChat",
  ],
};

// Convert client-supplied permissions into the exact allowlisted shape used by claims and Firestore profiles.
function normalizePermissions(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpsError("invalid-argument", "Permissions must be an object.");
  }

  const normalized = { "is admin": value["is admin"] === true };
  for (const [group, fields] of Object.entries(permissionFields)) {
    const source = value[group] && typeof value[group] === "object" ? value[group] : {};
    normalized[group] = Object.fromEntries(fields.map((field) => [
      field,
      field === "StaffChat"
        ? source.StaffChat === true || source.AdminChat === true
        : source[field] === true,
    ]));
  }
  return normalized;
}

// Identify profiles missing any supported boolean so schema defaults can be safely backfilled.
function hasCompletePermissions(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value["is admin"] !== "boolean") {
    return false;
  }

  return Object.entries(permissionFields).every(([group, fields]) => {
    const groupPermissions = value[group];
    return groupPermissions
      && typeof groupPermissions === "object"
      && !Array.isArray(groupPermissions)
      && fields.every((field) => typeof groupPermissions[field] === "boolean");
  });
}

// Fill absent keys in a transaction so concurrent permission grants are preserved instead of overwritten by defaults.
async function ensureUserPermissions(userReference) {
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(userReference);
    if (!snapshot.exists) return { permissions: null, updated: false };

    const storedPermissions = snapshot.data().permissions;
    const currentPermissions = storedPermissions
      && typeof storedPermissions === "object"
      && !Array.isArray(storedPermissions)
      ? storedPermissions
      : {};
    if (hasCompletePermissions(currentPermissions)) {
      return { permissions: currentPermissions, updated: false };
    }

    const permissions = normalizePermissions(currentPermissions);
    transaction.update(userReference, { permissions });
    return { permissions, updated: true };
  });
}

// Recognize the admin claim formats already issued by older deployments during migration.
function claimsGrantAdmin(claims = {}) {
  return claims.admin === true
    || claims.role === "admin"
    || (Array.isArray(claims.permissions) && claims.permissions.includes("admin"));
}

// Reject unauthenticated callers and return the verified UID only after a server-side admin check succeeds.
async function requireAdmin(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to manage accounts.");

  // Accept both legacy/custom claim shapes and the Firestore profile so authorization remains consistent during claim migration.
  const claims = request.auth.token || {};
  if (claimsGrantAdmin(claims)) return request.auth.uid;

  const profile = await db.collection("users").doc(request.auth.uid).get();
  if (profile.data()?.permissions?.["is admin"] === true) return request.auth.uid;

  throw new HttpsError("permission-denied", "Admin permission is required.");
}

// Normalize usernames before deriving their internal Auth email so casing cannot create duplicate identities.
function normalizeUsername(value) {
  const username = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw new HttpsError("invalid-argument", "Username must be 3–32 letters, numbers, dots, underscores, or hyphens.");
  }
  return username;
}

// Map username-only accounts to a reserved synthetic email because Firebase Auth requires an email identifier.
function internalUsernameEmail(username) {
  return `${username}@username.furryservices.invalid`;
}

// Keep the Auth admin claim synchronized with the profile while preserving every unrelated custom claim.
async function syncAdminClaim(uid, userPermissions) {
  const user = await auth.getUser(uid);
  const claims = { ...(user.customClaims || {}) };

  // Preserve unrelated custom claims while removing only legacy admin indicators when the profile is demoted.
  if (userPermissions["is admin"]) {
    claims.admin = true;
  } else {
    delete claims.admin;
    if (claims.role === "admin") delete claims.role;
    if (Array.isArray(claims.permissions)) {
      claims.permissions = claims.permissions.filter((permission) => permission !== "admin");
      if (claims.permissions.length === 0) delete claims.permissions;
    }
  }

  await auth.setCustomUserClaims(uid, claims);
}

// Return normalized profiles only after authorization so the client never becomes the source of admin access control.
exports.listManagedUsers = onCall(callableOptions, async (request) => {
  await requireAdmin(request);
  const snapshot = await db.collection("users").get();
  const users = await Promise.all(snapshot.docs.map(async (document) => {
    const data = document.data();
    const permissionResult = hasCompletePermissions(data.permissions)
      ? { permissions: normalizePermissions(data.permissions), updated: false }
      : await ensureUserPermissions(document.ref);

    return {
      uid: document.id,
      name: data.name || data.displayName || data.username || data.email || "Unnamed account",
      displayName: data.displayName || data.name || "",
      username: data.username || null,
      email: data.email || null,
      authType: data.authType || (data.email ? "email" : "username"),
      permissions: permissionResult.permissions || normalizePermissions({}),
    };
  }));

  return {
    users,
  };
});

// Initialize newly created self-service profiles with the same all-false defaults used by managed accounts.
exports.initializeUserPermissions = onDocumentCreated({
  document: "users/{userId}",
  region: "us-central1",
}, async (event) => {
  if (event.data) await ensureUserPermissions(event.data.ref);
});

// Backfill every existing profile in bounded pages without replacing permissions that are already set.
exports.migrateExistingUserPermissions = onCall({
  ...callableOptions,
  timeoutSeconds: 540,
}, async (request) => {
  await requireAdmin(request);

  const usersReference = db.collection("users");
  let cursor = null;
  let scanned = 0;
  let updated = 0;

  while (true) {
    let query = usersReference.orderBy(FieldPath.documentId()).limit(400);
    if (cursor) query = query.startAfter(cursor);

    const snapshot = await query.get();
    if (snapshot.empty) break;

    const results = await Promise.all(snapshot.docs.map((document) => ensureUserPermissions(document.ref)));
    scanned += snapshot.size;
    updated += results.filter((result) => result?.updated).length;
    cursor = snapshot.docs[snapshot.docs.length - 1];
  }

  return { scanned, updated };
});

// Create Auth identity, admin claims, and the matching profile as one guarded workflow with rollback on partial failure.
exports.createManagedAccount = onCall(callableOptions, async (request) => {
  await requireAdmin(request);

  const data = request.data || {};
  const accountType = data.accountType;
  const displayName = String(data.displayName || "").trim();
  const password = String(data.password || "");
  const permissions = normalizePermissions(data.permissions);

  if (!displayName || displayName.length > 80) {
    throw new HttpsError("invalid-argument", "Provide a display name up to 80 characters.");
  }
  if (password.length < 6 || password.length > 128) {
    throw new HttpsError("invalid-argument", "Password must be between 6 and 128 characters.");
  }

  let email;
  let username = null;
  if (accountType === "email") {
    email = String(data.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpsError("invalid-argument", "Provide a valid email address.");
    }
  } else if (accountType === "username") {
    username = normalizeUsername(data.username);
    email = internalUsernameEmail(username);
  } else {
    throw new HttpsError("invalid-argument", "Account type must be email or username.");
  }

  let user;
  try {
    // Create Auth first, then claims and the profile; a partial failure removes the Auth account rather than leaving an orphan.
    user = await auth.createUser({ email, password, displayName, emailVerified: false });
    await syncAdminClaim(user.uid, permissions);
    await db.collection("users").doc(user.uid).set({
      name: displayName,
      displayName,
      email: accountType === "email" ? email : null,
      username,
      authType: accountType,
      permissions,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    if (user) await auth.deleteUser(user.uid).catch(() => {});
    if (error instanceof HttpsError) throw error;
    if (error.code === "auth/email-already-exists") {
      throw new HttpsError("already-exists", "That email or username already has an account.");
    }
    throw new HttpsError("internal", "Could not create the account.");
  }

  return { uid: user.uid, name: displayName, username, email: accountType === "email" ? email : null };
});

// Update profile permissions and Auth claims together, while preventing the caller from removing their own admin access.
exports.updateManagedUserPermissions = onCall(callableOptions, async (request) => {
  const adminUid = await requireAdmin(request);
  const uid = String(request.data?.uid || "");
  if (!uid) throw new HttpsError("invalid-argument", "A user ID is required.");

  const permissions = normalizePermissions(request.data?.permissions);
  // This server-side check prevents an admin from accidentally locking themselves out of account management.
  if (uid === adminUid && !permissions["is admin"]) {
    throw new HttpsError("failed-precondition", "You cannot remove your own Admin permission.");
  }

  const userDocument = db.collection("users").doc(uid);
  if (!(await userDocument.get()).exists) {
    throw new HttpsError("not-found", "That user's profile was not found.");
  }

  await syncAdminClaim(uid, permissions);
  await userDocument.update({ permissions, updatedAt: FieldValue.serverTimestamp() });
  return { uid, permissions };
});

// Remove the Auth identity before its Firestore profile so a deleted profile cannot appear to represent a live account.
exports.deleteManagedAccount = onCall(callableOptions, async (request) => {
  const adminUid = await requireAdmin(request);
  const uid = String(request.data?.uid || "");
  if (!uid) throw new HttpsError("invalid-argument", "A user ID is required.");
  if (uid === adminUid) throw new HttpsError("failed-precondition", "You cannot delete your own account.");

  await auth.deleteUser(uid);
  await db.collection("users").doc(uid).delete();
  return { uid, deleted: true };
});
