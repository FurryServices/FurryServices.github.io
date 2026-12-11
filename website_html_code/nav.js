/*
 * Resolve relative site and asset URLs from this script's own location.
 * This allows the shared navigation to work on nested routes without
 * hardcoding the repository host or duplicating path logic in each page.
 */
const scriptUrl = new URL(document.currentScript.src);
const siteRoot = new URL("../", scriptUrl);
const navigationItems = [
  { type: "link", label: "Home", path: "sites/index.html" },
  { label: "Discord", url: "https://discord.gg/xphgamHTUc" },
  { type: "link", label: "About", path: "sites/about.html" },
  {
    type: "group",
    id: "Links",
    label: "Links",
    items: [
      { type: "link", label: "Discord", url: "https://discord.gg/xphgamHTUc" },
      { type: "link", label: "YouTube", url: "https://youtube.com/@furryservices" },
      { type: "link", label: "TikTok", url: "https://www.tiktok.com/@furry_services_" },
      { type: "link", label: "Instagram", url: "https://www.instagram.com/furry_services" },
      {
        type: "group",
        id: "mps",
        label: "mps",
        items: [
          { type: "link", label: "TruckersMP", url: "https://truckersmp.com/vtc/71605" },
          { type: "link", label: "HaulMP", url: "https://vtc.haulmp.com/Furryservices" },
        ],
      },
    ],
  },
  {
    type: "group",
    id: "Staff",
    label: "Staff",
    items: [
      { type: "link", label: "Current Staff", path: "sites/Staff/staff.html" },
      { type: "link", label: "Veteran Staff", path: "sites/Staff/veteran.html" },
    ],
  },
  {
    type: "group",
    id: "Team Section",
    label: "Team Section",
    permissions: [
      "Team.StaffChat",
      "News.canCreate",
      "News.canEdit",
      "News.canDelete",
      "News.canPublis",
      "News.AddTemplate",
      "News.EditTemplate",
      "News.RemoveTemplate",
    ],
    items: [
      { type: "link", label: "Staff Chat", path: "sites/staff_chat.html", permission: "Team.StaffChat" },
      {
        type: "link",
        label: "News Editor",
        path: "sites/manage-news.html",
        permissions: ["News.canCreate", "News.canEdit", "News.canDelete", "News.canPublis", "News.AddTemplate", "News.EditTemplate", "News.RemoveTemplate"],
      },
    ],
  },
  {
    type: "group",
    id: "Events",
    label: "Events",
    items: [
      {
        type: "group",
        id: "Upcoming",
        label: "Upcoming Events",
        items: [
          { type: "link", label: "Our Events", url: "https://truckersmp.com/vtc/71605/events" },
          { type: "link", label: "Attending Events", url: "https://truckersmp.com/vtc/71605/events/attending" },
        ],
      },
    ],
  },
  { type: "link", label: "News", path: "sites/news.html" },
  { type: "link", label: "Picture Corner", path: "sites/picture_corner.html" },
  { type: "link", label: "Terms of Service", path: "sites/terms.html" },
  { type: "link", label: "Privacy Policy", path: "sites/privacy.html" },
];
const logoUrl = new URL("pics/logos/Default no text.png", scriptUrl);
const homeItem = navigationItems.find((item) => item.type === "link" && item.label === "Home");
const navigationHost = document.createElement("div");
const header = document.createElement("header");
const brandGroup = document.createElement("div");
const accountButton = document.createElement("button");
const accountSilhouette = document.createElement("span");
const accountDialog = document.createElement("dialog");
const accountForm = document.createElement("form");
const accountTitle = document.createElement("h2");
const accountMessage = document.createElement("p");
const accountClose = document.createElement("button");
const brand = document.createElement("a");
const brandImage = document.createElement("img");
const brandName = document.createElement("span");
const nav = document.createElement("nav");
const navStage = document.createElement("div");
const rootPanel = document.createElement("div");
const rootEntries = [];
const panelEntries = new WeakMap();
const navigationStack = [];
const permissionControlledGroups = [];

header.className = "site-header";
brandGroup.className = "header-brand-group";
accountButton.className = "account-button";
accountButton.id = "account-button";
accountButton.type = "button";
accountButton.setAttribute("aria-label", "Account information");
accountButton.setAttribute("aria-haspopup", "dialog");
accountButton.title = "Account";
accountSilhouette.className = "account-silhouette";
accountSilhouette.setAttribute("aria-hidden", "true");
accountButton.append(accountSilhouette);
accountDialog.className = "account-dialog";
accountDialog.id = "account-dialog";
accountDialog.setAttribute("aria-labelledby", "account-dialog-title");
accountForm.method = "dialog";
accountTitle.id = "account-dialog-title";
accountTitle.textContent = "Account";
accountMessage.textContent = "Connecting to Firebase Authentication...";
accountClose.className = "account-close";
accountClose.type = "submit";
accountClose.textContent = "Close";
accountForm.append(accountTitle, accountMessage, accountClose);
accountDialog.append(accountForm);
// Open the shared account dialog from the header control without navigating away from the current page.
accountButton.addEventListener("click", () => accountDialog.showModal());
brand.className = "brand";
brand.href = new URL(homeItem.path, siteRoot).href;
brand.setAttribute("aria-label", "Furry Services home");
brandImage.src = logoUrl.href;
brandImage.alt = "";
brandImage.setAttribute("aria-hidden", "true");
brandName.textContent = "/:\\ Furry Services";
brand.append(brandImage, brandName);
brandGroup.append(accountButton, brand);

nav.setAttribute("aria-label", "Main navigation");
navStage.className = "nav-stage";
rootPanel.className = "nav-panel nav-root";

/*
 * Build a navigation link and mark only same-origin routes that match the
 * current pathname. External links continue to use the existing separate
 * target and rel handling in the recursive menu renderer.
 */
function createLink(label, url, current = false) {
  const link = document.createElement("a");
  link.className = "nav-link";
  link.href = url;
  link.textContent = label;
  if (current) link.setAttribute("aria-current", "page");
  return link;
}

// Treat a trailing slash as equivalent so routes compare consistently across hosting defaults.
function normalizedPath(pathname) {
  return pathname.replace(/\/+$/, "") || "/";
}

// Only mark same-origin links as current; external destinations must not match the local route.
function isCurrentPage(url) {
  const target = new URL(url, siteRoot);
  return target.origin === window.location.origin
    && normalizedPath(target.pathname) === normalizedPath(window.location.pathname);
}

// Search nested groups recursively so the correct parent menu opens on a deep-linked page.
function containsCurrentPage(items) {
  return items.some((item) => {
    if (item.type === "group") return containsCurrentPage(item.items);
    return Boolean(item.path) && isCurrentPage(new URL(item.path, siteRoot));
  });
}

/*
 * Transition from a parent navigation panel to a nested submenu.
 * The stack entry stores every node needed for Back and Escape navigation,
 * including the sibling positions that restore the previous animation state.
 */
function setGroupOpen(groupButton, submenu, parentPanel, siblingEntries, selectedIndex, moveFocus = true) {
  groupButton.setAttribute("aria-expanded", "true");
  parentPanel.setAttribute("aria-hidden", "true");
  parentPanel.inert = true;
  submenu.setAttribute("aria-hidden", "false");
  submenu.inert = false;

  siblingEntries.forEach((entry, index) => {
    entry.classList.toggle("nav-item-left", index < selectedIndex);
    entry.classList.toggle("nav-item-right", index > selectedIndex);
    entry.classList.toggle("nav-item-selected", index === selectedIndex);
  });

  navigationStack.push({ groupButton, submenu, parentPanel, siblingEntries });
  submenu.classList.add("is-active");
  if (moveFocus) submenu.querySelector(".nav-back").focus();
}

// Restore the previous navigation panel and return keyboard focus to the group that opened it.
function goBack() {
  const current = navigationStack.pop();
  if (!current) return;

  current.groupButton.setAttribute("aria-expanded", "false");
  current.submenu.classList.remove("is-active");
  current.submenu.setAttribute("aria-hidden", "true");
  current.submenu.inert = true;
  current.parentPanel.setAttribute("aria-hidden", "false");
  current.parentPanel.inert = false;
  current.siblingEntries.forEach((entry) => {
    entry.classList.remove("nav-item-left", "nav-item-right", "nav-item-selected");
  });
  current.groupButton.focus();
}

// Render the declarative menu recursively, recording entries for both nested navigation and permission updates.
function renderItems(items, panel, isRoot = false) {
  const entries = panelEntries.get(panel) || [];
  panelEntries.set(panel, entries);

  for (const item of items) {
    const entry = document.createElement("div");
    entry.className = "nav-item";

    if (item.type === "notice") {
      const notice = document.createElement("span");
      notice.className = "nav-notice";
      notice.textContent = item.label;
      entry.append(notice);
      panel.append(entry);
      entries.push(entry);
      continue;
    }

    if (item.type !== "group") {
      const url = item.url || new URL(item.path, siteRoot).href;
      const link = createLink(item.label, url, isCurrentPage(url));
      if (item.permission || item.permissions) entry.hidden = true;
      if (item.url) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
      entry.append(link);
      panel.append(entry);
      entries.push(entry);
      if (item.permission || item.permissions) permissionControlledGroups.push({ item, entry, groupButton: link });
      continue;
    }

    const groupButton = document.createElement("button");
    const arrow = document.createElement("span");
    const submenu = document.createElement("div");
    const backEntry = document.createElement("div");
    const backButton = document.createElement("button");

    entry.classList.add("nav-group-entry");
    entry.dataset.groupId = item.id;
    if (item.permission || item.permissions) entry.hidden = true;
    groupButton.className = "nav-link nav-group-button";
    groupButton.type = "button";
    groupButton.setAttribute("aria-expanded", "false");
    groupButton.setAttribute("aria-controls", `nav-group-${item.id}`);
    groupButton.append(document.createTextNode(item.label));
    arrow.className = "nav-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = ">";
    groupButton.append(arrow);

    submenu.id = `nav-group-${item.id}`;
    submenu.className = "nav-panel nav-submenu";
    submenu.setAttribute("aria-label", `${item.label} links`);
    submenu.setAttribute("aria-hidden", "true");
    submenu.inert = true;

    backEntry.className = "nav-item nav-back-entry";
    backButton.className = "nav-link nav-back";
    backButton.type = "button";
    backButton.textContent = "Back";
    // Use one stack-aware handler for every nested Back entry, including deeply nested groups.
    backButton.addEventListener("click", goBack);
    backEntry.append(backButton);
    submenu.append(backEntry);
    panelEntries.set(submenu, [backEntry]);

    const selectedIndex = entries.length;
    // Capture this group's rendered sibling list and position so its animation and back navigation restore correctly.
    groupButton.addEventListener("click", () => setGroupOpen(groupButton, submenu, panel, entries, selectedIndex));
    entry.append(groupButton);
    panel.append(entry);
    entries.push(entry);
    if (item.permission || item.permissions) permissionControlledGroups.push({ item, entry, groupButton, submenu });

    navStage.append(submenu);
    renderItems(item.items, submenu);
  }
}

/*
 * Hide unavailable routes using Firebase claims and the user's profile fallback.
 * This is presentation gating only: Firestore Rules and server-side checks remain
 * the authoritative security boundary for protected pages and actions.
 */
function applyNavigationPermissions(claims = {}, firestorePermissions = {}) {
  // Hidden navigation entries are presentation gating only; every protected page also relies on Firebase Auth/rules.
  const permissions = Array.isArray(claims.permissions) ? claims.permissions : [];
  const isAdmin = claims.admin === true
    || claims.role === "admin"
    || permissions.includes("admin")
    || firestorePermissions["is admin"] === true;
  const hasPermission = (source, permissionPath) => permissionPath
    .split(".")
    .reduce((value, key) => value && typeof value === "object" ? value[key] : undefined, source) === true;

  for (const { item, entry, groupButton } of permissionControlledGroups) {
    const requiredPermissions = [
      ...(item.permission ? [item.permission] : []),
      ...(item.permissions || []),
    ];
    const allowed = isAdmin || requiredPermissions.some((permission) =>
      permissions.includes(permission)
      || hasPermission(firestorePermissions, permission)
      || (permission === "Team.StaffChat" && (
        permissions.includes("Team.AdminChat") || hasPermission(firestorePermissions, "Team.AdminChat")
      )));
    entry.hidden = !allowed;
    groupButton.inert = !allowed;
    groupButton.setAttribute("aria-hidden", String(!allowed));
  }
}

// Open only the ancestor chain containing the current local page, without stealing focus during initial navigation.
function openCurrentGroup(items, panel) {
  const group = items.find((item) => item.type === "group" && containsCurrentPage(item.items));
  if (!group) return;

  const entries = panelEntries.get(panel) || [];
  const entry = entries.find((candidate) => candidate.dataset.groupId === group.id);
  const selectedIndex = entries.indexOf(entry);
  const groupButton = entry?.querySelector(".nav-group-button");
  const submenu = document.getElementById(`nav-group-${group.id}`);
  if (!entry || !groupButton || !submenu) return;
  if (entry.hidden) return;

  if (groupButton.getAttribute("aria-expanded") !== "true") {
    setGroupOpen(groupButton, submenu, panel, entries, selectedIndex, false);
  }
  openCurrentGroup(group.items, submenu);
}

panelEntries.set(rootPanel, rootEntries);
navStage.append(rootPanel);
renderItems(navigationItems, rootPanel, true);

// Escape backs out one level at a time, matching the same stack behavior as the visible Back control.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && navigationStack.length > 0) {
    goBack();
  }
});

nav.append(navStage);
header.append(brandGroup, nav);
navigationHost.append(header, accountDialog);

document.body.prepend(navigationHost);
openCurrentGroup(navigationItems, rootPanel);
applyNavigationPermissions();
// Re-evaluate only presentation visibility when account claims or profile permissions change.
document.addEventListener("furry-auth-state", (event) => {
  applyNavigationPermissions(event.detail?.claims || {}, event.detail?.firestorePermissions || {});
  openCurrentGroup(navigationItems, rootPanel);
});

const accountScript = document.createElement("script");
accountScript.type = "module";
// Cache-bust the account settings module so new account actions do not wait for a stale browser copy.
accountScript.src = new URL("account.js?v=7", scriptUrl).href;
document.body.append(accountScript);
