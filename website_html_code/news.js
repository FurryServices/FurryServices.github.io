import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { collection, getFirestore, onSnapshot, query, where } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { renderMarkdown } from "./markdown.js?v=2";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const db = getFirestore(app);
const feed = document.querySelector("[data-news-feed]");

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function openArticle(post, trigger) {
  const dialog = document.querySelector("#news-article-dialog") || element("dialog", "news-article-dialog");
  dialog.id = "news-article-dialog";
  dialog.replaceChildren();

  const article = element("article", "news-article");
  const title = element("h2", "", post.title);
  const close = element("button", "news-article-close", "Close");
  close.type = "button";

  close.addEventListener("click", () => {
    dialog.close();
    trigger?.focus();
  });

  article.append(title);
  if (post.createdAt?.toDate) {
    const date = element("time", "news-post-date");
    date.dateTime = post.createdAt.toDate().toISOString();
    date.textContent = post.createdAt.toDate().toLocaleDateString();
    article.append(date);
  }

  if (post.imageUrl) {
    const hero = element("img", "news-article-image");
    hero.src = post.imageUrl;
    hero.alt = post.title || "News image";
    article.append(hero);
  }

  const body = element("div", "news-article-body");
  renderMarkdown(post.body, body);
  article.append(body, close);

  dialog.append(article);
  if (!dialog.isConnected) document.body.append(dialog);
  dialog.showModal();
}

function renderPost(post) {
  const card = element("article", "news-post");
  const openButton = element("button", "news-post-open");
  openButton.type = "button";
  openButton.setAttribute("aria-label", `Read ${post.title}`);

  if (post.imageUrl) {
    const image = element("img", "news-post-image");
    image.src = post.imageUrl;
    image.alt = post.title || "News image";
    image.loading = "lazy";
    openButton.append(image);
  }

  const content = element("div", "news-post-content");
  content.append(element("h2", "", post.title));
  if (post.summary) content.append(element("p", "news-post-summary", post.summary));

  if (post.createdAt?.toDate) {
    const date = element("time", "news-post-date");
    date.dateTime = post.createdAt.toDate().toISOString();
    date.textContent = post.createdAt.toDate().toLocaleDateString();
    content.append(date);
  }

  openButton.append(content);
  openButton.addEventListener("click", () => openArticle(post, openButton));
  card.append(openButton);
  return card;
}

const publishedNews = query(collection(db, "news"), where("published", "==", true));
// Sort locally so display order can be client-controlled while Firestore remains the live source of published posts.
onSnapshot(publishedNews, (snapshot) => {
  const posts = snapshot.docs
    .map((document) => ({ id: document.id, ...document.data() }))
    .sort((first, second) => (first.order ?? 0) - (second.order ?? 0));

  if (posts.length === 0) {
    feed.replaceChildren(element("p", "staff-empty", "No news has been published yet."));
    return;
  }

  feed.replaceChildren(...posts.map(renderPost));
}, () => {
  feed.replaceChildren(element("p", "staff-empty", "News could not be loaded. Check Firestore rules."));
});
