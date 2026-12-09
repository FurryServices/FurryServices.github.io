const scriptUrl = new URL(document.currentScript.src);
const siteRoot = new URL("../", scriptUrl);
const navigationItems = [
  { type: "link", label: "Home", path: "sites/index.html" },
  { type: "link", label: "About", path: "sites/about.html" },
  {
    type: "group",
    id: "Links",
    label: "Links",
    items: [
            {
              type: "group",
              id: "mps",
              label: "mps",
              items: [
                { label: "TruckersMP", url: "https://www.youtube.com/" },
                { label: "HaulMP", url: "https://discord.com/" },
              ],
            },
          ],
  },
  { type: "link", label: "Staff", path: "sites/staff.html" },
  { type: "link", label: "News", path: "sites/news.html" },
];
const logoUrl = new URL("pics/logos/Default no text.png", scriptUrl);
const homeItem = navigationItems.find((item) => item.type === "link" && item.label === "Home");
const navigationHost = document.createElement("div");
const header = document.createElement("header");
const brand = document.createElement("a");
const brandImage = document.createElement("img");
const brandName = document.createElement("span");
const nav = document.createElement("nav");
const navStage = document.createElement("div");
const rootPanel = document.createElement("div");
const rootEntries = [];

header.className = "site-header";
brand.className = "brand";
brand.href = new URL(homeItem.path, siteRoot).href;
brand.setAttribute("aria-label", "Furry Services home");
brandImage.src = logoUrl.href;
brandImage.alt = "";
brandImage.setAttribute("aria-hidden", "true");
brandName.textContent = "/:\\ Furry Services";
brand.append(brandImage, brandName);

nav.setAttribute("aria-label", "Main navigation");
navStage.className = "nav-stage";
rootPanel.className = "nav-panel nav-root";

function createLink(label, url, current = false) {
  const link = document.createElement("a");
  link.className = "nav-link";
  link.href = url;
  link.textContent = label;
  if (current) link.setAttribute("aria-current", "page");
  return link;
}

function setGroupOpen(isOpen, groupButton, submenu, selectedIndex) {
  navStage.classList.toggle("is-open", isOpen);
  groupButton.setAttribute("aria-expanded", String(isOpen));
  rootPanel.setAttribute("aria-hidden", String(isOpen));
  rootPanel.inert = isOpen;
  submenu.setAttribute("aria-hidden", String(!isOpen));
  submenu.inert = !isOpen;

  rootEntries.forEach((entry, index) => {
    entry.classList.toggle("nav-item-left", isOpen && index < selectedIndex);
    entry.classList.toggle("nav-item-right", isOpen && index > selectedIndex);
    entry.classList.toggle("nav-item-selected", isOpen && index === selectedIndex);
  });

  if (isOpen) {
    submenu.querySelector(".nav-back").focus();
  } else {
    groupButton.focus();
  }
}

for (const item of navigationItems) {
  if (item.type === "link") {
    const url = new URL(item.path, siteRoot);
    const entry = document.createElement("div");
    entry.className = "nav-item";
    entry.append(createLink(item.label, url.href, window.location.pathname === url.pathname));
    rootEntries.push(entry);
    rootPanel.append(entry);
    continue;
  }

  const entry = document.createElement("div");
  const groupButton = document.createElement("button");
  const arrow = document.createElement("span");
  const submenu = document.createElement("div");
  const backButton = document.createElement("button");
  const groupTitle = document.createElement("span");

  entry.className = "nav-item nav-group-entry";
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

  backButton.className = "nav-link nav-back";
  backButton.type = "button";
  backButton.textContent = "Back";
  backButton.addEventListener("click", () => setGroupOpen(false, groupButton, submenu));

  groupTitle.className = "nav-group-title";
  groupTitle.textContent = item.label;
  submenu.append(backButton, groupTitle);

  for (const child of item.items) {
    const link = createLink(child.label, child.url);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    submenu.append(link);
  }

  const groupIndex = rootEntries.length;
  groupButton.addEventListener("click", () => setGroupOpen(true, groupButton, submenu, groupIndex));
  entry.append(groupButton);
  rootEntries.push(entry);
  rootPanel.append(entry);
  navStage.append(submenu);
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && navStage.classList.contains("is-open")) {
    const groupButton = rootPanel.querySelector(".nav-group-button");
    const submenu = navStage.querySelector(".nav-submenu");
    const groupIndex = rootEntries.findIndex((entry) => entry.contains(groupButton));
    setGroupOpen(false, groupButton, submenu, groupIndex);
  }
});

navStage.append(rootPanel);
nav.append(navStage);
header.append(brand, nav);
navigationHost.append(header);

document.body.prepend(navigationHost);
