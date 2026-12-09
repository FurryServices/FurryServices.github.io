(() => {
const scriptUrl = new URL(document.currentScript.src);
const siteRoot = new URL("../", scriptUrl);
const staffDataUrl = new URL("data/staff.json", scriptUrl);

function createElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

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

function createTabPanel(id, tabId, className, selected) {
  const panel = createElement("section", className);
  panel.id = id;
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", tabId);
  panel.hidden = !selected;
  return panel;
}

function initializeTabList(tablist) {
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];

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
    tab.addEventListener("click", () => activate(tab));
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

function renderCurrentStaff(container, data) {
  const membersById = new Map(data.currentMembers.map((member) => [member.id, member]));
  const assignedIds = new Set(data.currentHeads);

  for (const team of data.teams) {
    for (const memberIds of Object.values(team.roles)) {
      for (const memberId of memberIds) assignedIds.add(memberId);
    }
  }

  const viewTablist = createElement("div", "staff-tabs");
  viewTablist.setAttribute("role", "tablist");
  viewTablist.setAttribute("aria-label", "Staff sections");

  const headsTab = createTabButton("current-heads-tab", "Current Heads", "current-heads-panel", true);
  const teamsTab = createTabButton("teams-tab", "Teams", "teams-panel", false);
  const headsPanel = createTabPanel("current-heads-panel", headsTab.id, "staff-panel", true);
  const teamsPanel = createTabPanel("teams-panel", teamsTab.id, "staff-panel", false);

  viewTablist.append(headsTab, teamsTab);
  headsPanel.append(createElement("h2", "staff-subheading", "Current Heads"));
  const heads = data.currentHeads.map((memberId) => membersById.get(memberId)).filter(Boolean);
  if (heads.length) {
    headsPanel.append(createRoster(heads));
  } else {
    headsPanel.append(createElement("p", "staff-empty", "No member assigned to Current Heads yet."));
  }

  const unassignedMembers = data.currentMembers.filter((member) => !assignedIds.has(member.id));
  if (unassignedMembers.length) {
    headsPanel.append(createElement("h2", "staff-subheading", "Unassigned current members"));
    headsPanel.append(createRoster(unassignedMembers));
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
      if (roleMembers.length) {
        rolePanel.append(createRoster(roleMembers));
      } else {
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
  container.replaceChildren(viewTablist, headsPanel, teamsPanel);
  initializeTabList(viewTablist);
  initializeTabList(teamTablist);
}

function renderVeterans(container, data) {
  container.replaceChildren(createRoster(data.veterans, true));
}

async function loadStaffData() {
  const response = await fetch(staffDataUrl, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Could not load staff data (${response.status}).`);
  return response.json();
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
