import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

/*
 * Initialize Firebase once for the chat page and keep its DOM subtree isolated.
 * Authorization is checked from both custom claims and the Firestore profile;
 * Firebase Rules remain the final boundary for every read and write.
 */
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const container = document.querySelector("[data-admin-chat]");
const maxMessageLength = 2000;

// Create safe text-based elements for chat messages and status content.
function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// Replace the chat surface with a single access or verification message when mounting is not allowed.
function showAccessMessage(message) {
  container.replaceChildren(element("p", "staff-empty", message));
}

// Combine Admin status and current or legacy chat permissions because deployed profiles may use either key.
function hasChatAccess(user, claims, permissions) {
  // Support both StaffChat and its former AdminChat key while reading profile fields and custom claims.
  const claimedAdmin = claims.admin === true
    || claims.role === "admin"
    || (Array.isArray(claims.permissions) && claims.permissions.includes("admin"));
  const chatPermission = claims.permissions?.Team?.StaffChat === true
    || (Array.isArray(claims.permissions) && claims.permissions.includes("Team.StaffChat"))
    || permissions?.Team?.StaffChat === true
    || claims.permissions?.Team?.AdminChat === true
    || (Array.isArray(claims.permissions) && claims.permissions.includes("Team.AdminChat"))
    || permissions?.Team?.AdminChat === true;
  return claimedAdmin || permissions?.["is admin"] === true || chatPermission;
}

// Render one message and show a pending timestamp until Firestore provides the committed server time.
function renderMessage(message) {
  const card = element("article", "admin-chat-message");
  const heading = element("div", "admin-chat-message-heading");
  const sender = element("strong", "", message.senderName || "Staff");
  const time = element("time", "");

  if (message.createdAt?.toDate) {
    const date = message.createdAt.toDate();
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString();
  } else {
    time.textContent = "Sending…";
  }

  heading.append(sender, time);
  card.append(heading, element("p", "admin-chat-message-text", message.text));
  return card;
}

// Mount the chat UI for an already-authorized user; Firestore rules remain the final read/write boundary.
function mountChat(user, profile) {
  const chat = element("section", "admin-chat");
  const status = element("p", "admin-chat-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.textContent = "Connected to Staff Chat.";

  const feed = element("div", "admin-chat-feed");
  feed.setAttribute("role", "log");
  feed.setAttribute("aria-label", "Staff Chat messages");
  feed.setAttribute("aria-live", "polite");
  feed.setAttribute("aria-relevant", "additions");

  const form = element("form", "admin-chat-form");
  const input = element("textarea", "admin-chat-input");
  input.name = "message";
  input.rows = 2;
  input.maxLength = maxMessageLength;
  input.placeholder = "Write a message to Staff Chat…";
  input.setAttribute("aria-label", "Chat message");
  input.required = true;

  const send = element("button", "admin-chat-send", "Send");
  send.type = "submit";
  form.append(input, send);
  // Disable duplicate sends during the write and restore the form even when Firestore rejects the message.
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;

    send.disabled = true;
    status.textContent = "Sending message…";
    try {
      await addDoc(collection(db, "admin_chat"), {
        text,
        senderId: user.uid,
        senderName: profile.name || profile.displayName || user.displayName || "Staff",
        createdAt: serverTimestamp(),
      });
      input.value = "";
      status.textContent = "Message sent.";
      input.focus();
    } catch {
      status.textContent = "Could not send. Check that the Staff Chat rules are published.";
    } finally {
      send.disabled = false;
    }
  });

  chat.append(status, feed, form);
  container.replaceChildren(chat);

  const messagesQuery = query(collection(db, "admin_chat"), orderBy("createdAt", "asc"), limit(100));
  // Keep the newest bounded message window live and scroll to the bottom after each snapshot refresh.
  onSnapshot(messagesQuery, (snapshot) => {
    feed.replaceChildren(...snapshot.docs.map((messageDoc) => renderMessage(messageDoc.data())));
    feed.scrollTop = feed.scrollHeight;
  }, () => {
    feed.replaceChildren();
    status.textContent = "Could not load messages. Check that the Staff Chat rules are published.";
  });
}

// Resolve Auth and profile permissions before opening the protected chat listener.
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    showAccessMessage("Sign in with an account that has Staff Chat access.");
    return;
  }

  try {
    const [token, profileSnapshot] = await Promise.all([
      user.getIdTokenResult(),
      getDoc(doc(db, "users", user.uid)),
    ]);
    const permissions = profileSnapshot.exists() ? profileSnapshot.data().permissions : {};

    if (!hasChatAccess(user, token.claims, permissions)) {
      showAccessMessage("Staff Chat permission is required to view Staff Chat.");
      return;
    }

    const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};
    mountChat(user, profile);
  } catch {
    showAccessMessage("Could not verify Admin access. Check your profile permissions and Firestore rules.");
  }
});
