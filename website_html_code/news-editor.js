import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { renderMarkdown } from "./markdown.js";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const container = document.querySelector("[data-news-editor]");
const newsCollection = collection(db, "news");

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function makeButton(label, className, type = "button") {
  const node = element("button", className, label);
  node.type = type;
  return node;
}

function showStatus(message, isError = false) {
  const status = container.querySelector(".news-editor-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

function explainError(error) {
  if (error?.code?.includes("permission-denied")) return "Your News permission does not allow that action, or Firestore rules need updating.";
  if (error?.code?.includes("not-found")) return "The news post no longer exists.";
  return error?.message || "The news action could not be completed.";
}

function createMarkdownToolbar(textarea) {
  const toolbar = element("div", "news-format-toolbar");

  function insert(before, after = "", placeholder = "text") {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = textarea.value.slice(start, end) || placeholder;
    textarea.setRangeText(`${before}${selected}${after}`, start, end, "select");
    textarea.focus();
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  const styleSelect = element("select", "news-format-select");
  styleSelect.setAttribute("aria-label", "Paragraph style");
  styleSelect.append(
    new Option("Normal text", "normal"),
    new Option("Title", "title"),
    new Option("Subtitle", "subtitle"),
    new Option("Heading 1", "h1"),
    new Option("Heading 2", "h2"),
    new Option("Heading 3", "h3"),
    new Option("Heading 4", "h4"),
    new Option("Heading 5", "h5"),
    new Option("Heading 6", "h6"),
  );
  styleSelect.value = "normal";
  styleSelect.addEventListener("change", () => {
    const hashes = { title: "#", subtitle: "##", h1: "#", h2: "##", h3: "###", h4: "####", h5: "#####", h6: "######" };
    if (styleSelect.value === "normal") insert("", "", "Text");
    else insert(`${hashes[styleSelect.value]} `, "", "Heading");
  });

  const sizeSelect = element("select", "news-format-select");
  sizeSelect.setAttribute("aria-label", "Custom text size");
  sizeSelect.append(
    new Option("Small", "small"),
    new Option("Normal", "normal"),
    new Option("Large", "large"),
    new Option("Extra large", "xl"),
  );
  sizeSelect.addEventListener("change", () => {
    insert(`[size=${sizeSelect.value}]`, "[/size]", "Sized text");
  });

  const fontSelect = element("select", "news-format-select");
  fontSelect.setAttribute("aria-label", "Font");
  fontSelect.append(
    new Option("Trebuchet", "Trebuchet MS"),
    new Option("Georgia", "Georgia"),
    new Option("Courier", "Courier New"),
  );
  fontSelect.addEventListener("change", () => {
    insert(`[font=${fontSelect.value}]`, "[/font]", "Text");
  });

  const controls = [
    ["B", () => insert("**", "**", "bold text")],
    ["I", () => insert("*", "*", "italic text")],
    ["U", () => insert("<u>", "</u>", "underlined text")],
    ["S", () => insert("~~", "~~", "crossed out text")],
    ["Link", () => insert("[", "](https://example.com)", "link text")],
    ["Image", () => insert("![", "](https://example.com/image.jpg)", "alt text")],
    ["List", () => insert("- ", "", "List item")],
    ["Quote", () => insert("> ", "", "Quote")],
  ];

  toolbar.append(styleSelect, sizeSelect, fontSelect);
  controls.forEach(([label, action]) => {
    const button = makeButton(label, `news-format-button${label.length === 1 ? ` news-format-${label.toLowerCase()}` : ""}`);
    button.title = label;
    button.addEventListener("click", action);
    toolbar.append(button);
  });
  return toolbar;
}

function highlightCommentedText(preview, previewBody, comment, titleInput, summaryInput, bodyInput) {
  const field = comment.field || "body";
  const input = field === "title" ? titleInput : field === "summary" ? summaryInput : bodyInput;

  if (field !== "body") {
    const text = input.value;
    const start = Number.isInteger(comment.start) ? comment.start : text.indexOf(comment.selectedText || "");
    const end = Number.isInteger(comment.end) ? comment.end : start + (comment.selectedText?.length || 0);
    if (start >= 0) {
      input.focus();
      input.setSelectionRange(start, Math.max(start, end));
      input.classList.add("news-comment-active-field");
    }
    return;
  }

  const start = Number.isInteger(comment.start) ? comment.start : bodyInput.value.indexOf(comment.selectedText || "");
  const end = Number.isInteger(comment.end) ? comment.end : start + (comment.selectedText?.length || 0);
  if (start >= 0) {
    bodyInput.focus();
    bodyInput.setSelectionRange(start, Math.max(start, end));
    bodyInput.classList.add("news-comment-active-field");
  }

  preview.open = true;
  renderMarkdown(bodyInput.value, previewBody);
  const needle = (comment.selectedText || "")
    .replace(/\*\*|__|~~|<u>|<\/u>|<s>|<\/s>|`/g, "")
    .trim();
  if (!needle) return;

  const walker = document.createTreeWalker(previewBody, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const index = node.nodeValue.indexOf(needle);
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + needle.length);
    const mark = document.createElement("mark");
    mark.className = "news-comment-highlight";
    range.surroundContents(mark);
    break;
  }
}

function clearCommentHighlight(preview, previewBody, comment, titleInput, summaryInput, bodyInput) {
  titleInput.classList.remove("news-comment-active-field");
  summaryInput.classList.remove("news-comment-active-field");
  bodyInput.classList.remove("news-comment-active-field");
  if ((comment.field || "body") === "title") titleInput.setSelectionRange(0, 0);
  if ((comment.field || "body") === "summary") summaryInput.setSelectionRange(0, 0);
  if ((comment.field || "body") === "body") renderMarkdown(bodyInput.value, previewBody);
}

function attachInputHistory(input) {
  const undoStack = [input.value];
  const redoStack = [];
  let applyingHistory = false;

  input.addEventListener("input", () => {
    if (applyingHistory) return;
    const value = input.value;
    if (undoStack[undoStack.length - 1] === value) return;
    undoStack.push(value);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  });

  input.addEventListener("keydown", event => {
    const modifier = event.ctrlKey || event.metaKey;
    if (!modifier) return;

    const redo = event.key.toLowerCase() === "y" || (event.shiftKey && event.key.toLowerCase() === "z");
    const undo = event.key.toLowerCase() === "z" && !event.shiftKey;
    if (!undo && !redo) return;

    event.preventDefault();
    const from = redo ? undoStack : redoStack;
    const to = redo ? redoStack : undoStack;
    if (!redo && undoStack.length <= 1) return;

    if (redo) {
      if (redoStack.length === 0) return;
      const value = redoStack.pop();
      undoStack.push(value);
      applyingHistory = true;
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      applyingHistory = false;
      return;
    }

    const value = undoStack.pop();
    redoStack.push(value);
    if (undoStack.length === 0) return;
    applyingHistory = true;
    input.value = undoStack[undoStack.length - 1];
    input.dispatchEvent(new Event("input", { bubbles: true }));
    applyingHistory = false;
  });
}

function createPostForm(post, permissions, onSave, onPublish, onComment, editorUser) {
  const form = element("form", "news-post-form");
  const titleLabel = element("label", "account-field", "Title");
  const titleInput = element("input", "account-input");
  titleInput.required = true;
  titleInput.maxLength = 140;
  titleInput.value = post?.draftTitle ?? post?.title ?? "";
  titleLabel.append(createMarkdownToolbar(titleInput), titleInput);
  attachInputHistory(titleInput);

  const summaryLabel = element("label", "account-field", "Summary (optional)");
  const summaryInput = element("textarea", "account-input news-edit-textarea");
  summaryInput.rows = 2;
  summaryInput.maxLength = 300;
  summaryInput.value = post?.draftSummary ?? post?.summary ?? "";
  summaryLabel.append(createMarkdownToolbar(summaryInput), summaryInput);
  attachInputHistory(summaryInput);

  const bodyLabel = element("label", "account-field", "Article");
  const bodyInput = element("textarea", "account-input news-edit-textarea news-body-input");
  bodyInput.rows = 10;
  bodyInput.required = true;
  bodyInput.maxLength = 20000;
  bodyInput.value = post?.draftBody ?? post?.body ?? "";
  const toolbar = createMarkdownToolbar(bodyInput);
  const preview = element("details", "news-markdown-preview");
  const previewSummary = element("summary", "account-action", "Preview article");
  previewSummary.type = "button";
  const previewBody = element("div", "news-article-body");
  preview.append(previewSummary, previewBody);
  preview.addEventListener("toggle", () => {
    if (preview.open) renderMarkdown(bodyInput.value, previewBody);
  });
  bodyInput.addEventListener("input", () => {
    if (preview.open) renderMarkdown(bodyInput.value, previewBody);
  });
  bodyLabel.append(toolbar, bodyInput, preview);
  attachInputHistory(bodyInput);

  const editorNoteLabel = element("label", "account-field", "Editor note (only visible to editors)");
  const editorNoteInput = element("textarea", "account-input news-edit-textarea");
  editorNoteInput.rows = 3;
  editorNoteInput.maxLength = 5000;
  editorNoteInput.value = post?.draftEditorNote ?? post?.editorNote ?? "";
  editorNoteLabel.append(editorNoteInput);

  const imageLabel = element("label", "account-field", "Image URL (optional)");
  const imageInput = element("input", "account-input");
  imageInput.type = "url";
  imageInput.value = post?.draftImageUrl ?? post?.imageUrl ?? "";
  imageLabel.append(imageInput);

  const orderLabel = element("label", "account-field", "Display order (lower appears first)");
  const orderInput = element("input", "account-input");
  orderInput.type = "number";
  orderInput.step = "1";
  orderInput.value = Number.isFinite(post?.draftOrder) ? String(post.draftOrder) : (Number.isFinite(post?.order) ? String(post.order) : "0");
  orderLabel.append(orderInput);

  const actionRow = element("div", "news-document-actions");
  const save = makeButton(post ? "Save draft" : "Create draft", "account-action", "submit");
  if (!post || permissions.canEdit) actionRow.append(save);
  if (post && permissions.canPublish) {
    const update = makeButton("Update published", "account-action news-update-published", "button");
    update.addEventListener("click", async () => {
      update.disabled = true;
      try {
        await onPublish(getDraftFields());
      } catch (error) {
        showStatus(explainError(error), true);
      } finally {
        update.disabled = false;
      }
    });
    actionRow.append(update);
  }

  let commentSection = null;
  if (post && onComment && permissions.canEdit) {
    commentSection = element("section", "news-comment-section");
    commentSection.append(element("h3", "", "Comments"));
    const commentList = element("div", "news-comment-list");
    const commentForm = element("form", "news-comment-form");
    const commentInput = element("textarea", "account-input news-edit-textarea");
    commentInput.rows = 2;
    commentInput.maxLength = 2000;
    commentInput.placeholder = "Comment on the selected text or leave a document note...";
    const selectedText = element("p", "news-selected-text", "No text selected.");
    let activeCommentField = "body";

    function refreshSelection(fieldName, input) {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const text = input.value.slice(start, end).trim();
      activeCommentField = fieldName;
      selectedText.textContent = text ? `${fieldName === "body" ? "Article" : fieldName === "title" ? "Title" : "Summary"}: “${text.slice(0, 120)}${text.length > 120 ? "..." : ""}”` : "No text selected.";
    }
    titleInput.addEventListener("select", () => refreshSelection("title", titleInput));
    summaryInput.addEventListener("select", () => refreshSelection("summary", summaryInput));
    bodyInput.addEventListener("select", () => refreshSelection("body", bodyInput));

    const commentSubmit = makeButton("Add comment", "account-action", "submit");
    commentForm.append(selectedText, commentInput, commentSubmit);
    commentForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!commentInput.value.trim()) return;
      const activeInput = activeCommentField === "title" ? titleInput : activeCommentField === "summary" ? summaryInput : bodyInput;
      const start = activeInput.selectionStart;
      const end = activeInput.selectionEnd;
      await onComment(commentInput.value.trim(), activeInput.value.slice(start, end).trim(), start, end, activeCommentField);
      commentInput.value = "";
    });

    const commentsRef = collection(db, "news", post.id, "comments");
    const unsubscribeComments = onSnapshot(commentsRef, (snapshot) => {
      commentList.replaceChildren();
      snapshot.docs
        .map(document => ({ id: document.id, ...document.data() }))
        .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0))
        .forEach(comment => {
          if (comment.resolved) return;
          const bubble = element("article", "news-comment-bubble");
          if (comment.selectedText) bubble.append(element("p", "news-comment-selection", `“${comment.selectedText}”`));
          bubble.append(element("strong", "news-comment-author", comment.authorName || "Editor"));
          bubble.append(element("p", "news-comment-text", comment.text));

          const replies = element("div", "news-comment-replies");
          const repliesRef = collection(db, "news", post.id, "comments", comment.id, "replies");
          const unsubscribeReplies = onSnapshot(repliesRef, replySnapshot => {
            replies.replaceChildren();
            replySnapshot.docs
              .map(document => ({ id: document.id, ...document.data() }))
              .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0))
              .forEach(reply => {
                const item = element("div", "news-comment-reply");
                item.append(element("strong", "news-comment-author", reply.authorName || "Editor"));
                item.append(element("p", "news-comment-text", reply.text));
                replies.append(item);
              });
          });
          form.replySubscriptions ||= [];
          form.replySubscriptions.push(unsubscribeReplies);
          bubble.append(replies);

          const replyForm = element("div", "news-comment-reply-form");
          const replyInput = element("input", "account-input news-comment-reply-input");
          replyInput.placeholder = "Reply...";
          replyInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
              event.preventDefault();
              replySubmit.click();
            }
          });
          const replySubmit = makeButton("Reply", "news-comment-reply-submit", "button");
          replySubmit.addEventListener("click", async () => {
            const text = replyInput.value.trim();
            if (!text) return;
            replySubmit.disabled = true;
            try {
              await addDoc(repliesRef, {
                text,
                authorId: editorUser.uid,
                authorName: editorUser.displayName || editorUser.email || "Editor",
                createdAt: serverTimestamp(),
              });
              replyInput.value = "";
            } catch (error) {
              showStatus(explainError(error), true);
            } finally {
              replySubmit.disabled = false;
            }
          });
          replyForm.append(replyInput, replySubmit);
          bubble.append(replyForm);

          if (comment.selectedText) {
            bubble.addEventListener("mouseenter", () => {
              highlightCommentedText(preview, previewBody, comment, titleInput, summaryInput, bodyInput);
              window.requestAnimationFrame(() => highlightCommentedText(preview, previewBody, comment, titleInput, summaryInput, bodyInput));
            });
            bubble.addEventListener("mouseleave", () => clearCommentHighlight(preview, previewBody, comment, titleInput, summaryInput, bodyInput));
          }

          const resolve = makeButton("Resolve", "news-comment-resolve");
          resolve.addEventListener("click", () => updateDoc(doc(db, "news", post.id, "comments", comment.id), { resolved: true, resolvedAt: serverTimestamp() }));
          bubble.append(resolve);
          commentList.append(bubble);
        });
    });
    form.replySubscriptions = form.replySubscriptions || [];
    form.cleanup = () => {
      unsubscribeComments();
      form.replySubscriptions.forEach(unsubscribe => unsubscribe());
    };
    commentSection.append(commentList, commentForm);
  }

  form.append(titleLabel, summaryLabel, bodyLabel, editorNoteLabel, imageLabel, orderLabel, actionRow);
  form.commentSection = commentSection;

  function getDraftFields() {
    return {
      draftTitle: titleInput.value.trim(),
      draftSummary: summaryInput.value.trim(),
      draftBody: bodyInput.value.trim(),
      draftEditorNote: editorNoteInput.value.trim(),
      draftImageUrl: imageInput.value.trim(),
      draftOrder: Number.parseInt(orderInput.value, 10) || 0,
    };
  }

  let saveTimer;
  [titleInput, summaryInput, bodyInput, editorNoteInput, imageInput, orderInput].forEach(input => {
    input.addEventListener("input", () => {
      if (!post) return;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => onSave(getDraftFields(), true).catch(error => showStatus(explainError(error), true)), 700);
    });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!post || permissions.canEdit) save.disabled = true;
    try {
      await onSave(getDraftFields());
    } catch (error) {
      showStatus(explainError(error), true);
    } finally {
      if (!post || permissions.canEdit) save.disabled = false;
    }
  });
  return form;
}

function mountEditor(user, permissions, posts) {
  const status = element("p", "news-editor-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.textContent = "News posts are saved as drafts until published.";

  const toolbar = element("div", "news-editor-toolbar");
  if (permissions.canCreate) {
    const createDetails = element("details", "news-create-details");
    const createSummary = element("summary", "account-action");
    createSummary.textContent = "Create news post";
    const createForm = createPostForm(null, permissions, async (fields) => {
      await addDoc(newsCollection, {
        title: fields.draftTitle,
        summary: fields.draftSummary,
        body: fields.draftBody,
        editorNote: fields.draftEditorNote,
        imageUrl: fields.draftImageUrl,
        order: fields.draftOrder,
        draftTitle: fields.draftTitle,
        draftSummary: fields.draftSummary,
        draftBody: fields.draftBody,
        draftEditorNote: fields.draftEditorNote,
        draftImageUrl: fields.draftImageUrl,
        draftOrder: fields.draftOrder,
        published: false,
        authorId: user.uid,
        authorName: user.displayName || user.email || "Staff",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createDetails.open = false;
      status.textContent = "Draft created.";
    });
    createDetails.append(createSummary, createForm);
    toolbar.append(createDetails);
  }

  const list = element("div", "news-manage-list");
  let dragSourceId = null;

  let activePostId = null;

  function closeEditorView() {
    activePostId = null;
    renderPosts();
  }

  function openEditorView(post) {
    if (!permissions.canEdit) return;
    activePostId = post.id;
    renderPosts();
  }

  function renderPosts() {
    const sortedPosts = [...posts].sort((first, second) => (first.order ?? 0) - (second.order ?? 0));
    list.replaceChildren();
    if (!sortedPosts.length) {
      list.append(element("p", "staff-empty", "No news posts yet."));
      return;
    }

    sortedPosts.forEach((post) => {
      const card = element("article", "news-manage-post");
      card.dataset.postId = post.id;
      const header = element("div", "news-manage-header");
      const title = element("h3", "news-manage-title", post.title || "Untitled");
      const headerActions = element("div", "news-manage-actions");
      let editButton = null;
      if (permissions.canEdit) {
        editButton = makeButton("Edit", "news-edit-button");
        editButton.setAttribute("aria-expanded", activePostId === post.id ? "true" : "false");
        editButton.addEventListener("click", () => openEditorView(post));
        headerActions.append(editButton);
      }
      const statusButton = makeButton(post.published ? "✓ Published" : "× Draft", `news-publish-toggle ${post.published ? "is-published" : "is-draft"}`);
      statusButton.setAttribute("aria-label", post.published ? "Published. Click to unpublish" : "Draft. Click to publish");
      statusButton.disabled = !permissions.canPublish;
      headerActions.append(statusButton);
      header.append(title, headerActions);
      card.append(header);

      const editor = createPostForm(post, permissions,
        async (draftFields, autosave = false) => {
          if (!permissions.canEdit) return;
          await updateDoc(doc(db, "news", post.id), { ...draftFields, updatedAt: serverTimestamp() });
          status.textContent = autosave ? "Draft autosaved." : "Draft saved.";
        },
        async (draftFields) => {
          if (!permissions.canPublish) return;
          await updateDoc(doc(db, "news", post.id), {
            title: draftFields.draftTitle,
            summary: draftFields.draftSummary,
            body: draftFields.draftBody,
            editorNote: draftFields.draftEditorNote,
            imageUrl: draftFields.draftImageUrl,
            order: draftFields.draftOrder,
            ...draftFields,
            published: true,
            updatedAt: serverTimestamp(),
          });
          status.textContent = "Published update pushed.";
        },
        async (text, selectedText, start, end, field) => {
          await addDoc(collection(db, "news", post.id, "comments"), {
            text,
            selectedText,
            start,
            end,
            field,
            replies: [],
            authorId: user.uid,
            authorName: user.displayName || user.email || "Editor",
            resolved: false,
            createdAt: serverTimestamp(),
          });
          status.textContent = "Comment added.";
        },
        user
      );
      editor.classList.add("news-post-editor");
      editor.hidden = true;
      if (activePostId === post.id) {
        editor.hidden = false;
        const workspace = element("div", "news-document-workspace");
        const back = makeButton("‹ Back to posts", "news-document-back");
        back.addEventListener("click", closeEditorView);
        const documentView = element("div", "news-document-view");
        const documentHeader = element("div", "news-document-header");
        const documentTitle = element("h2", "", post.title || "Untitled");
        documentHeader.append(back, documentTitle);
        documentView.append(documentHeader);
        const documentGrid = element("div", "news-document-grid");
        documentGrid.append(editor);
        if (editor.commentSection) documentGrid.append(editor.commentSection);
        documentView.append(documentGrid);
        workspace.append(documentView);
        card.append(workspace);
      }

      statusButton.addEventListener("click", async () => {
        if (!permissions.canPublish) return;
        statusButton.disabled = true;
        try {
          await updateDoc(doc(db, "news", post.id), {
            published: !post.published,
            updatedAt: serverTimestamp(),
          });
          status.textContent = post.published ? "Post unpublished." : "Post published.";
        } catch (error) {
          showStatus(explainError(error), true);
        } finally {
          statusButton.disabled = false;
        }
      });

      if (permissions.canEdit) {
        card.draggable = true;
        card.classList.add("is-draggable");
        card.addEventListener("dragstart", (event) => {
          dragSourceId = post.id;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", post.id);
          card.classList.add("is-dragging");
        });
        card.addEventListener("dragend", () => card.classList.remove("is-dragging"));
        card.addEventListener("dragover", (event) => event.preventDefault());
        card.addEventListener("drop", async (event) => {
          event.preventDefault();
          const sourceId = dragSourceId || event.dataTransfer.getData("text/plain");
          dragSourceId = null;
          if (!sourceId || sourceId === post.id) return;

          const reordered = [...sortedPosts];
          const sourceIndex = reordered.findIndex(item => item.id === sourceId);
          const targetIndex = reordered.findIndex(item => item.id === post.id);
          if (sourceIndex < 0 || targetIndex < 0) return;
          const [moved] = reordered.splice(sourceIndex, 1);
          reordered.splice(targetIndex, 0, moved);

          try {
            const batch = writeBatch(db);
            reordered.forEach((item, index) => {
              batch.update(doc(db, "news", item.id), { order: index, updatedAt: serverTimestamp() });
            });
            await batch.commit();
            status.textContent = "News order updated.";
          } catch (error) {
            showStatus(explainError(error), true);
          }
        });
      }

      if (permissions.canDelete) {
        const deleteButton = makeButton("Delete post", "news-delete-button");
        deleteButton.addEventListener("click", async () => {
          if (!window.confirm(`Delete “${post.title || "Untitled"}”? This cannot be undone.`)) return;
          deleteButton.disabled = true;
          try {
            await deleteDoc(doc(db, "news", post.id));
            status.textContent = "News post deleted.";
          } catch (error) {
            showStatus(explainError(error), true);
            deleteButton.disabled = false;
          }
        });
        card.append(deleteButton);
      }

      list.append(card);
    });
  }

  renderPosts();
  const subscriptions = [];
  const unsubscribe = onSnapshot(newsCollection, (snapshot) => {
    posts = snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
    renderPosts();
  }, () => showStatus("Could not load news. Check Firestore rules.", true));
  subscriptions.push(unsubscribe);

  return { status, toolbar, list, dispose: () => subscriptions.forEach(unsubscribe => unsubscribe()) };
}

async function initializeNewsEditor() {
  const container = document.querySelector("[data-news-editor]");
  let activeEditor;

  onAuthStateChanged(auth, async (user) => {
    activeEditor?.dispose();
    activeEditor = undefined;
    if (!user) {
      container.replaceChildren(element("p", "staff-empty", "Sign in with a News-enabled account to edit posts."));
      return;
    }

    try {
      const [token, profileSnapshot] = await Promise.all([
        user.getIdTokenResult(),
        getDoc(doc(db, "users", user.uid)),
      ]);
      const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};
      const firestorePermissions = profile.permissions || {};
      const isAdmin = token.claims.admin === true
        || token.claims.role === "admin"
        || (Array.isArray(token.claims.permissions) && token.claims.permissions.includes("admin"))
        || firestorePermissions["is admin"] === true;
      const newsPermissions = firestorePermissions.News || {};
      const permissions = {
        canCreate: isAdmin || newsPermissions.canCreate === true,
        canEdit: isAdmin || newsPermissions.canEdit === true,
        canDelete: isAdmin || newsPermissions.canDelete === true,
        canPublish: isAdmin || newsPermissions.canPublis === true,
      };

      if (!Object.values(permissions).some(Boolean)) {
        container.replaceChildren(element("p", "staff-empty", "You do not have News permissions."));
        return;
      }

      const view = mountEditor(user, permissions, []);
      container.replaceChildren(view.status, view.toolbar, view.list);
      activeEditor = { dispose: view.dispose };
    } catch (error) {
      container.replaceChildren(element("p", "staff-empty", explainError(error)));
    }
  });
}

initializeNewsEditor().catch((error) => {
  const container = document.querySelector("[data-news-editor]");
  if (container) container.replaceChildren(element("p", "staff-empty", explainError(error)));
});
