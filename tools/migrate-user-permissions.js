const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { FieldPath, getFirestore } = require("firebase-admin/firestore");

const projectId = "furry-services";
const pageSize = 100;
const permissionFields = {
  News: ["canCreate", "canEdit", "canDelete", "canPublis", "AddTemplate", "EditTemplate", "RemoveTemplate"],
  Team: ["canCreatMembers", "canCreatMembersWithoutEmail", "canDeletMembers", "canEditMembers", "canEditMemberPermissions", "StaffChat"],
};

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

// Accept plain Firestore maps while rejecting arrays and null values as permission groups.
function isMap(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Check every supported permission before skipping a profile during the one-time migration.
function hasCompletePermissions(permissions) {
  if (!isMap(permissions) || typeof permissions["is admin"] !== "boolean") return false;

  return Object.entries(permissionFields).every(([group, fields]) => {
    const groupPermissions = permissions[group];
    return isMap(groupPermissions) && fields.every((field) => typeof groupPermissions[field] === "boolean");
  });
}

// Add only missing or malformed values, preserving existing grants and unrecognized fields.
function addMissingPermissionDefaults(existingPermissions) {
  const permissions = isMap(existingPermissions) ? { ...existingPermissions } : {};
  if (typeof permissions["is admin"] !== "boolean") permissions["is admin"] = false;

  for (const [group, fields] of Object.entries(permissionFields)) {
    const groupPermissions = isMap(permissions[group]) ? { ...permissions[group] } : {};
    for (const field of fields) {
      if (typeof groupPermissions[field] !== "boolean") {
        groupPermissions[field] = field === "StaffChat" && groupPermissions.AdminChat === true;
      }
    }
    permissions[group] = groupPermissions;
  }

  return permissions;
}

// Use a transaction so a concurrent permission edit cannot be overwritten by this migration.
async function migrateUser(userReference) {
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(userReference);
    if (!snapshot.exists) return false;

    const existingPermissions = snapshot.data().permissions;
    if (hasCompletePermissions(existingPermissions)) return false;

    transaction.update(userReference, {
      permissions: addMissingPermissionDefaults(existingPermissions),
    });
    return true;
  });
}

// Scan bounded pages and report progress without exceeding Firestore's batch-read limits.
async function main() {
  let cursor = null;
  let scanned = 0;
  let updated = 0;

  while (true) {
    let query = db.collection("users").orderBy(FieldPath.documentId()).limit(pageSize);
    if (cursor) query = query.startAfter(cursor);

    const page = await query.get();
    if (page.empty) break;

    const results = await Promise.all(page.docs.map((document) => migrateUser(document.ref)));
    scanned += page.size;
    updated += results.filter(Boolean).length;
    cursor = page.docs[page.docs.length - 1];
    console.log(`Scanned ${scanned} user profiles; updated ${updated}.`);
  }

  console.log(`Migration complete. Scanned ${scanned} profiles and updated ${updated}.`);
}

main().catch((error) => {
  console.error("Permission migration failed:", error);
  process.exitCode = 1;
});