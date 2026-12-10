import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { collection, getFirestore, onSnapshot, query, where } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const db = getFirestore(app);
const feed = document.querySelector("[data-news-feed]");

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderPost(post) {
  const article = element("article", "news-post");
  if (post.imageUrl) {
    const image = element("img", "news-post-image");
    image.src = post.imageUrl;
    image.alt = post.title || "News image";
    image.loading = "lazy";
    article.append(image);
  }

  const content = element("div", "news-post-content");
  const heading = element("h2", "", post.title);
  content.append(heading);
  if (post.summary) content.append(element("p", "news-post-summary", post.summary));
  content.append(element("p", "news-post-body", post.body));

  if (post.createdAt?.toDate) {
    const date = element("time", "news-post-date");
    date.dateTime = post.createdAt.toDate().toISOString();
    date.textContent = post.createdAt.toDate().toLocaleDateString();
    content.append(date);
  }

  article.append(content);
  return article;
}

const publishedNews = query(collection(db, "news"), where("published", "==", true));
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
