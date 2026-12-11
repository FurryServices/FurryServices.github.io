/*
 * Build the current and veteran staff directories from one local JSON manifest.
 * This module owns role normalization, tab construction, roster grouping, and
 * all DOM rendering; the HTML pages only provide a mount point and view marker.
 */
(() => {
const scriptUrl = new URL(document.currentScript.src);
const siteRoot = new URL("../", scriptUrl);
const staffDataUrl = new URL("data/staff.json", scriptUrl);
const SHOW_EMPTY_ROLE_SLOTS = false;

// Create staff-page nodes with safe text content and a consistent class setup.
function createElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

const TEAM_DEFINITIONS = [
  { id: "discord-mod", label: "Discord Mod", aliases: ["discord mod"] },
  { id: "event-team", label: "Event Team", aliases: ["event team"] },
  { id: "drive-mod", label: "Drive Mod", aliases: ["drive mod"] },
  { id: "tracker-manager", label: "Tracker Manager", aliases: ["tracker manager", "trackers manager"] },
  { id: "recruiter", label: "Recruiter", aliases: ["recruiter"] },
  { id: "website-team", label: "Website Team", aliases: ["website team"] },
  { id: "media-team", label: "Media Team", aliases: ["media team"] },
];

const LEADER_DEFINITIONS = [
  { id: "ceo", label: "CEO" },
  { id: "coo", label: "COO" },
  { id: "manager", label: "Manager" },
  { id: "jrManager", label: "Jr. Manager" },
  { id: "heads", label: "Heads" },
];

// Standardize punctuation and whitespace before matching role names against the configured aliases.
function normalizeRoleText(role) {
  return role.toLowerCase().replaceAll(".", "").replace(/\s+/g, " ").trim();
}

// Normalize names for stable filtering when imported staff data contains visually equivalent Unicode spellings.
function normalizeDisplayName(name) {
  return String(name).normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Convert the JSON staff map into member, leader, team, and veteran groups used by both staff pages.
function normalizeStaffData(rawData) {
  // Normalize raw role strings once so leader, head, junior, and normal team classifications share the same rules.
  const members = Object.entries(rawData)
    .filter(([, record]) => record
      && typeof record === "object"
      && record.name
      && normalizeDisplayName(record.name) !== "furry service media")
    .map(([id, record]) => ({
      id,
      name: record.name,
      image: record.picture,
      roles: typeof record.role === "string"
        ? record.role.split(",").map((role) => role.trim()).filter(Boolean)
        : [],
      veteran: String(record.veteran).toLowerCase() === "true",
    }));

  const currentMembers = members.filter((member) => !member.veteran);
  const veterans = members.filter((member) => member.veteran).map((member) => ({
    ...member,
    formerRoles: member.roles,
  }));
  const leaders = Object.fromEntries(LEADER_DEFINITIONS.map((leader) => [leader.id, []]));
  const teams = TEAM_DEFINITIONS.map((team) => ({
    ...team,
    roles: { head: [], normal: [], jr: [] },
  }));

  for (const member of currentMembers) {
    for (const roleText of member.roles) {
      const role = normalizeRoleText(roleText);
      const leaderId = LEADER_DEFINITIONS.find((leader) => {
        if (leader.id === "heads") return role === "heads" || role.startsWith("head ");
        return role === normalizeRoleText(leader.label);
      })?.id;

      if (leaderId && !leaders[leaderId].includes(member.id)) {
        leaders[leaderId].push(member.id);
      }

      let level = "normal";
      let teamName = role;
      if (role.startsWith("head ")) {
        level = "head";
        teamName = role.slice(5);
      } else if (role.startsWith("jr ")) {
        level = "jr";
        teamName = role.slice(3);
      }

      const team = teams.find((candidate) => candidate.aliases.includes(teamName));
      if (team && !team.roles[level].includes(member.id)) {
        team.roles[level].push(member.id);
      }
    }
  }

  return { currentMembers, leaders, teams, veterans };
}

// Connect each tab to its panel with ARIA relationships and the correct roving-tabindex state.
function createTabButton(id, label, panelId, selected) {
  const button = createElement("button", "", label);
  button.id = id;
  button.type = "button";
  button.setAttribute("role", "tab");
  button.setAttribute("aria-selected", String(selected));
  button.setAttribute("aria-controls", panelId);
  button.tabIndex = selected ? 0 : -1;
  return button;
}

// Create a panel whose initial visibility matches its associated tab's selected state.
function createTabPanel(id, tabId, className, selected) {
  const panel = createElement("section", className);
  panel.id = id;
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", tabId);
  panel.hidden = !selected;
  return panel;
}

// Provide click and arrow-key navigation while keeping only the selected tab in the normal tab sequence.
function initializeTabList(tablist) {
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];

  // Update each linked panel and roving tab stop together so keyboard and pointer selection stay consistent.
  function activate(tab, moveFocus = false) {
    for (const candidate of tabs) {
      const selected = candidate === tab;
      candidate.setAttribute("aria-selected", String(selected));
      candidate.tabIndex = selected ? 0 : -1;
      document.getElementById(candidate.getAttribute("aria-controls")).hidden = !selected;
    }

    if (moveFocus) tab.focus();
  }

  for (const tab of tabs) {
    // Pointer activation changes the selected panel without forcing keyboard focus to move.
    tab.addEventListener("click", () => activate(tab));
    // Implement the tab-list arrow/Home/End pattern and move focus only for keyboard navigation.
    tab.addEventListener("keydown", (event) => {
      const currentIndex = tabs.indexOf(tab);
      let nextIndex;

      if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
      if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = tabs.length - 1;
      if (nextIndex === undefined) return;

      event.preventDefault();
      activate(tabs[nextIndex], true);
    });
  }
}

// Render member cards from normalized records, optionally including historical roles for veterans.
function createRoster(members, showFormerRoles = false) {
  const roster = createElement("div", "team-grid staff-roster");

  for (const member of members) {
    const card = createElement("figure", "team-card");
    const image = createElement("img");
    const caption = createElement("figcaption");
    const name = createElement("span", "", member.name);

    image.src = new URL(member.image, siteRoot).href;
    image.alt = member.name;
    image.loading = "lazy";
    card.append(image);
    caption.append(name);

    if (showFormerRoles) {
      const formerRoles = member.formerRoles?.length
        ? member.formerRoles.join(", ")
        : "Not assigned yet";
      caption.append(createElement("small", "", `Former role: ${formerRoles}`));
    }

    card.append(caption);
    roster.append(card);
  }

  return roster;
}

/*
 * Render current staff as Leaders and Teams tabbed views.
 * Members with no recognized role are placed in an explicit unassigned section,
 * while a single person can appear under multiple roles when role strings say so.
 */
function renderCurrentStaff(container, data) {
  const membersById = new Map(data.currentMembers.map((member) => [member.id, member]));
  const leaderRoles = LEADER_DEFINITIONS;
  const leaders = data.leaders;
  const assignedIds = new Set(leaderRoles.flatMap((role) => leaders[role.id] || []));

  for (const team of data.teams) {
    for (const memberIds of Object.values(team.roles)) {
      for (const memberId of memberIds) assignedIds.add(memberId);
    }
  }

  const viewTablist = createElement("div", "staff-tabs");
  viewTablist.setAttribute("role", "tablist");
  viewTablist.setAttribute("aria-label", "Staff sections");

  const leadersTab = createTabButton("leaders-tab", "Leaders", "leaders-panel", true);
  const teamsTab = createTabButton("teams-tab", "Teams", "teams-panel", false);
  const leadersPanel = createTabPanel("leaders-panel", leadersTab.id, "staff-panel", true);
  const teamsPanel = createTabPanel("teams-panel", teamsTab.id, "staff-panel", false);

  viewTablist.append(leadersTab, teamsTab);

  leadersPanel.classList.add("leader-role-list");
  leaderRoles.forEach((role) => {
    const rolePanel = createElement("section", "team-role leader-role-section");
    const heading = createElement("h3", "team-role-heading", role.label);
    heading.id = `leader-${role.id}-heading`;
    rolePanel.setAttribute("aria-labelledby", heading.id);
    rolePanel.append(heading);

    const memberIds = role.id === "heads"
      ? [...new Set([
        ...(leaders.heads || []),
        ...data.teams.flatMap((team) => team.roles.head || []),
      ])]
      : leaders[role.id] || [];
    const members = memberIds.map((memberId) => membersById.get(memberId)).filter(Boolean);

    if (members.length) {
      rolePanel.append(createRoster(members));
    } else if (SHOW_EMPTY_ROLE_SLOTS) {
      rolePanel.append(createElement("p", "staff-empty", `No member assigned to ${role.label} yet.`));
    }

    if (members.length || SHOW_EMPTY_ROLE_SLOTS) leadersPanel.append(rolePanel);
  });

  const unassignedMembers = data.currentMembers.filter((member) => !assignedIds.has(member.id));
  if (unassignedMembers.length) {
    leadersPanel.append(createElement("h2", "staff-subheading", "Unassigned current members"));
    leadersPanel.append(createRoster(unassignedMembers));
  }

  const teamTablist = createElement("div", "team-tabs");
  teamTablist.setAttribute("role", "tablist");
  teamTablist.setAttribute("aria-label", "Staff teams");

  data.teams.forEach((team, index) => {
    const tabId = `team-${team.id}-tab`;
    const panelId = `team-${team.id}-panel`;
    const tab = createTabButton(tabId, team.label, panelId, index === 0);
    const panel = createTabPanel(panelId, tabId, "team-panel", index === 0);

    for (const role of [
      { id: "head", label: `Head ${team.label}` },
      { id: "normal", label: team.label },
      { id: "jr", label: `Jr.${team.label}` },
    ]) {
      const rolePanel = createElement("section", "team-role");
      const heading = createElement("h3", "team-role-heading", role.label);
      heading.id = `${team.id}-${role.id}-heading`;
      rolePanel.setAttribute("aria-labelledby", heading.id);
      rolePanel.append(heading);

      const roleMembers = (team.roles[role.id] || []).map((memberId) => membersById.get(memberId)).filter(Boolean);
      if (roleMembers.length === 0 && !SHOW_EMPTY_ROLE_SLOTS) continue;
      if (roleMembers.length) {
        rolePanel.append(createRoster(roleMembers));
      } else if (SHOW_EMPTY_ROLE_SLOTS) {
        rolePanel.append(createElement("p", "staff-empty", `No member assigned to ${role.label} yet.`));
      }

      panel.append(rolePanel);
    }

    teamTablist.append(tab);
    teamsPanel.append(panel);
  });

  const unassignedTeamMembers = data.currentMembers.filter((member) => !assignedIds.has(member.id));
  if (unassignedTeamMembers.length) {
    teamsPanel.append(createElement("h2", "staff-subheading", "Unassigned current members"));
    teamsPanel.append(createRoster(unassignedTeamMembers));
  }

  teamsPanel.prepend(teamTablist);
  container.replaceChildren(viewTablist, leadersPanel, teamsPanel);
  initializeTabList(viewTablist);
  initializeTabList(teamTablist);
}

/*
 * Render the veterans view with the same card layout as current staff.
 * The historical role list is added to each card instead of assigning veterans
 * back into current leader or team sections.
 */
function renderVeterans(container, data) {
  container.replaceChildren(createRoster(data.veterans, true));
}

// Fetch and normalize the shared staff manifest once, then mount whichever current/veteran views exist on this page.
async function loadStaffData() {
  const response = await fetch(staffDataUrl, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Could not load staff data (${response.status}).`);
  return normalizeStaffData(await response.json());
}

loadStaffData()
  .then((data) => {
    for (const container of document.querySelectorAll("[data-staff-directory]")) {
      if (container.dataset.view === "veterans") {
        renderVeterans(container, data);
      } else {
        renderCurrentStaff(container, data);
      }
    }
  })
  .catch(() => {
    for (const container of document.querySelectorAll("[data-staff-directory]")) {
      container.replaceChildren(createElement("p", "staff-empty", "Staff data could not be loaded. Open this site through an HTTP server and make sure staff.json is deployed."));
    }
  });
})();
