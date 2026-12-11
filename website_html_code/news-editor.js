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

/*
 * Implement the permission-gated News workspace: drafts, publication state,
 * ordering, templates, formula fields, editorial comments, and live listener
 * cleanup. Public published rendering is deliberately handled by news.js instead.
 */

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const container = document.querySelector("[data-news-editor]");
const newsCollection = collection(db, "news");
const templatesCollection = collection(db, "news_templates");

// Create editor DOM nodes with text content so template names and article fields are never parsed as HTML.
function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// Set button type explicitly because editor controls often sit inside the draft form.
function makeButton(label, className, type = "button") {
  const node = element("button", className, label);
  node.type = type;
  return node;
}

// Reuse the editor's live status region for save progress and actionable Firestore errors.
function showStatus(message, isError = false) {
  const status = container.querySelector(".news-editor-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

// Map common Firestore failures to a useful message while preserving unexpected backend details.
function explainError(error) {
  if (error?.code?.includes("permission-denied")) return "Your News permission does not allow that action, or Firestore rules need updating.";
  if (error?.code?.includes("not-found")) return "The news post no longer exists.";
  return error?.message || "The news action could not be completed.";
}

// Build formatting controls that insert supported Markdown at the textarea's current selection.
function createMarkdownToolbar(textarea) {
  const toolbar = element("div", "news-format-toolbar");

  // Insert formatting around the selection, or around a useful example when no text has been selected.
  function insert(before, after = "", placeholder = "text") {
    // Replace the selected range or a useful placeholder, then emit input so autosave and preview stay in sync.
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
  // Convert the selected paragraph role to Markdown heading syntax understood by the shared renderer.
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
  // Wrap the selected text in the editor's custom size tags so preview and public rendering stay consistent.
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
  // Store font choice as a constrained Markdown tag instead of arbitrary inline CSS.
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
  // Keep the compact toolbar labels mapped to the same insertion helper and formatting syntax.
  controls.forEach(([label, action]) => {
    const button = makeButton(label, `news-format-button${label.length === 1 ? ` news-format-${label.toLowerCase()}` : ""}`);
    button.title = label;
    // Apply the control's formatting callback to the current text selection.
    button.addEventListener("click", action);
    toolbar.append(button);
  });
  return toolbar;
}

// Restore the saved field selection and highlight the matching rendered Article text when a comment is hovered.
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

// Remove transient selection styling and redraw Article preview after the pointer leaves a comment bubble.
function clearCommentHighlight(preview, previewBody, comment, titleInput, summaryInput, bodyInput) {
  titleInput.classList.remove("news-comment-active-field");
  summaryInput.classList.remove("news-comment-active-field");
  bodyInput.classList.remove("news-comment-active-field");
  if ((comment.field || "body") === "title") titleInput.setSelectionRange(0, 0);
  if ((comment.field || "body") === "summary") summaryInput.setSelectionRange(0, 0);
  if ((comment.field || "body") === "body") renderMarkdown(bodyInput.value, previewBody);
}

// Keep a bounded per-field undo stack while allowing normal input events to continue driving autosave.
function attachInputHistory(input) {
  const undoStack = [input.value];
  const redoStack = [];
  let applyingHistory = false;

  // Record only distinct text states and clear redo history after a new edit branches from the current value.
  input.addEventListener("input", () => {
    if (applyingHistory) return;
    const value = input.value;
    if (undoStack[undoStack.length - 1] === value) return;
    undoStack.push(value);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  });

  // Intercept only undo/redo shortcuts; all other editing keys remain native textarea behavior.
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

// Copy with a clipboard fallback for local previews and briefly confirm success on the triggering control.
async function copyTemplatePlaceholder(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const input = document.createElement("textarea");
    input.value = text;
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.append(input);
    input.select();
    document.execCommand("copy");
    input.remove();
  }
  if (button) {
    const original = button.textContent;
    button.textContent = "Copied";
    window.setTimeout(() => { button.textContent = original; }, 1200);
  }
}

// Discover legacy fill syntax and $$variable$$ references, skipping IDs already owned by code output blocks.
function parseTemplateFillBlocks(content, excludedIds = new Set()) {
  const blocks = [];
  const seen = new Set();
  String(content || "").replace(/"""([\s\S]*?)"""/g, (match, spec) => {
    const parts = spec.split("|").map(part => part.trim());
    const id = parts[0] || `field${blocks.length + 1}`;
    const label = parts[1] || id;
    const defaultValue = parts[2] || "";
    const type = ["string", "int", "float", "boolean"].includes(parts[3]) ? parts[3] : "string";
    if (!seen.has(id)) {
      seen.add(id);
      blocks.push({ id, label, defaultValue, type, required: true });
    }
    return match;
  });
  String(content || "").replace(/\$\$\s*([A-Za-z_]\w*)\s*\$\$/g, (match, id) => {
    if (!seen.has(id) && !excludedIds.has(id)) {
      seen.add(id);
      blocks.push({ id, label: id, defaultValue: "", type: "string", required: true });
    }
    return match;
  });
  return blocks;
}

// Read both fenced multiline blocks and legacy compact blocks into an ordered output-ID-to-formula map.
function parseTemplateCodeBlocks(logic) {
  const blocks = new Map();
  String(logic || "").replace(/```([^\n]*)\n([\s\S]*?)```/g, (match, header, code) => {
    const id = header.trim() || `code${blocks.size + 1}`;
    blocks.set(id, code.trim());
    return match;
  });
  String(logic || "").replace(/```([^`\n]+)```/g, (match, spec) => {
    const parts = spec.split("|").map(part => part.trim());
    const id = parts[0] || `code${blocks.size + 1}`;
    const code = parts.slice(1).join("|").trim();
    if (code) blocks.set(id, code);
    return match;
  });
  return blocks;
}

// Convert a literal token when possible, otherwise resolve it from the current template variable environment.
function templateFormulaValue(token, env) {
  const name = String(token || "").trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(name)) {
    try { return JSON.parse(name); } catch { return name.slice(1, -1); }
  }
  if (/^'(?:[^'\\]|\\.)*'$/.test(name)) return name.slice(1, -1);
  if (/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(name)) return Number(name);
  if (/^(true|false)$/i.test(name)) return /^true$/i.test(name);
  const normalized = name.replace(/[^a-zA-Z0-9_]/g, "_");
  return env[name] ?? env[normalized] ?? "";
}

// Join physical lines while parentheses remain open so multiline function calls are evaluated as one formula statement.
function splitTemplateFormulaStatements(code) {
  const statements = [];
  const source = String(code || "").replace(/\r\n/g, "\n");
  let statement = "";
  let depth = 0;
  let quote = "";
  let escaped = false;

  for (const character of source) {
    if (quote) {
      statement += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }

    if (character === "\"" || character === "'") {
      quote = character;
      statement += character;
    } else if (character === "(") {
      depth += 1;
      statement += character;
    } else if (character === ")") {
      depth = Math.max(0, depth - 1);
      statement += character;
    } else if (character === "\n") {
      if (depth === 0) {
        if (statement.trim()) statements.push(statement.trim());
        statement = "";
      } else {
        // Flatten newlines inside calls so the single-line assignment parser receives the complete expression.
        statement += " ";
      }
    } else {
      statement += character;
    }
  }

  if (statement.trim()) statements.push(statement.trim());
  return statements;
}

// Evaluate a template's ordered formula statements while preserving typed intermediate values until final text output.
function executeTemplateFormula(code, fills) {
  // Normalize $$variable$$ references so formulas can use the same short names shown in the fill fields.
  code = String(code || "").replace(/\$\$\s*([A-Za-z_]\w*)\s*\$\$/g, "$1");
  const env = {};
  if (typeof window !== "undefined") window.__executeTemplateFormula = executeTemplateFormula;
  for (const [id, value] of Object.entries(fills)) {
    env[id] = value;
    env[id.replace(/[^a-zA-Z0-9_]/g, "_")] = value;
  }

  // Convert numeric form values while treating blank or invalid optional inputs consistently as zero.
  function toNumber(value) {
    // Treat blank or malformed numeric inputs as zero so arithmetic helpers remain predictable for optional values.
    const number = Number(String(value ?? "").replace(/,/g, ""));
    return Number.isFinite(number) ? number : 0;
  }

  // Expose only the deliberately supported helpers so template formulas cannot execute arbitrary JavaScript.
  function getFunctions() {
    // Expose only this deliberate helper set; template formulas cannot call arbitrary JavaScript functions.
    return {
      number: toNumber,
      round: (value, digits = 0) => {
        const factor = 10 ** toNumber(digits);
        return Math.round((toNumber(value) + Number.EPSILON) * factor) / factor;
      },
      concat: (...values) => values.join(""),
      upper: value => String(value ?? "").toUpperCase(),
      lower: value => String(value ?? "").toLowerCase(),
      title: value => String(value ?? "").toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase()),
      length: value => String(value ?? "").length,
      if: (condition, yes, no) => condition ? yes : no,
      abs: value => Math.abs(toNumber(value)),
      min: (...values) => Math.min(...values.map(toNumber)),
      max: (...values) => Math.max(...values.map(toNumber)),
      sum: (...values) => values.map(toNumber).reduce((total, value) => total + value, 0),
    };
  }

  // Return numeric and boolean values as their native types so later assignments can perform arithmetic and conditions.
  function evaluateExpression(expression) {
    // Tokenize and evaluate the supported expression grammar while retaining numeric/boolean types between assignments.
    const source = String(expression || "").trim();
    if (!source) return "";

    const functions = getFunctions();
    const tokens = [];
    let index = 0;
    while (index < source.length) {
      if (/\s/.test(source[index])) { index += 1; continue; }
      const operator = source.slice(index).match(/^>=|^<=|^==|^!=|^[+*/%(),<>=&|!-]/);
      if (operator) {
        tokens.push({ type: "operator", value: operator[0] });
        index += operator[0].length;
        continue;
      }
      if (source[index] === '"' || source[index] === "'") {
        const quote = source[index];
        index += 1;
        let value = "";
        while (index < source.length && source[index] !== quote) {
          if (source[index] === "\\" && index + 1 < source.length) index += 1;
          value += source[index];
          index += 1;
        }
        if (index < source.length) index += 1;
        tokens.push({ type: "value", value });
        continue;
      }
      const number = source.slice(index).match(/^\d+(?:\.\d*)?(?:[eE][+-]?\d)?|^\.\d+/);
      if (number) {
        tokens.push({ type: "value", value: Number(number[0]) });
        index += number[0].length;
        continue;
      }
      const identifier = source.slice(index).match(/^[A-Za-z_]\w*/);
      if (identifier) {
        tokens.push({ type: "identifier", value: identifier[0] });
        index += identifier[0].length;
        continue;
      }
      index += 1;
    }

    let cursor = 0;
    const peek = () => tokens[cursor];
    const take = () => tokens[cursor++];

    // Resolve literal values, grouped expressions, whitelisted calls, and variables from the current template.
    function parsePrimary() {
      // Resolve literals, grouped expressions, function calls, and named fill variables from left to right.
      const token = take();
      if (!token) return "";
      if (token.type === "value") return token.value;
      if (token.type === "operator" && token.value === "(") {
        const value = parseComparison();
        if (peek()?.value === ")") take();
        return value;
      }
      if (token.type === "identifier") {
        const name = token.value;
        if (/^(true|false)$/i.test(name)) return /^true$/i.test(name);
        if (peek()?.value === "(") {
          take();
          const args = [];
          if (peek()?.value !== ")") {
            while (cursor < tokens.length) {
              args.push(parseComparison());
              if (peek()?.value === ",") {
                take();
                continue;
              }
              break;
            }
          }
          if (peek()?.value === ")") take();
          const fn = functions[name.toLowerCase()];
          return fn ? fn(...args) : "";
        }
        const normalized = name.replace(/[^a-zA-Z0-9_]/g, "_");
        return Object.prototype.hasOwnProperty.call(env, name)
          ? env[name]
          : (Object.prototype.hasOwnProperty.call(env, normalized) ? env[normalized] : "#UNKNOWN_VARIABLE:" + name);
      }
      return "";
    }

    // Apply unary operators before multiplication so negative numbers and boolean negation bind predictably.
    function parseUnary() {
      // Apply unary operators before multiplication so negative numbers and boolean negation bind as expected.
      if (peek()?.value === "-") {
        take();
        const value = parseUnary();
        return -toNumber(value);
      }
      if (peek()?.value === "!") {
        take();
        return !parseUnary();
      }
      return parsePrimary();
    }

    // Evaluate multiplicative operators before addition to preserve normal arithmetic precedence.
    function parseMultiplication() {
      // Evaluate multiplication, division, and remainder before addition to preserve standard arithmetic precedence.
      let value = parseUnary();
      while (peek()?.value === "*" || peek()?.value === "/" || peek()?.value === "%") {
        const operator = take().value;
        const right = parseUnary();
        if (operator === "*") value = toNumber(value) * toNumber(right);
        if (operator === "/") value = toNumber(right) === 0 ? 0 : toNumber(value) / toNumber(right);
        if (operator === "%") value = toNumber(right) === 0 ? 0 : toNumber(value) % toNumber(right);
      }
      return value;
    }

    // Add numeric operands but concatenate only when both sides are strings.
    function parseAddition() {
      // Treat plus as numeric addition whenever either side is numeric, and as text concatenation only for two strings.
      let value = parseMultiplication();
      while (peek()?.value === "+" || peek()?.value === "-") {
        const operator = take().value;
        const right = parseMultiplication();
        if (operator === "+") {
          value = typeof value === "number" || typeof right === "number"
            ? toNumber(value) + toNumber(right)
            : String(value ?? "") + String(right ?? "");
        } else value = toNumber(value) - toNumber(right);
      }
      return value;
    }

    // Apply comparisons and boolean operators after arithmetic so conditions see complete values.
    function parseComparison() {
      // Apply comparisons and boolean operators after arithmetic so formula conditions see completed values.
      let value = parseAddition();
      while (peek() && ["=", "==", "!=", "<", ">", "<=", ">=", "&", "|"].includes(peek().value)) {
        const operator = take().value;
        const right = parseAddition();
        if (operator === "=" || operator === "==") value = String(value) === String(right);
        else if (operator === "!=") value = String(value) !== String(right);
        else if (operator === "<") value = toNumber(value) < toNumber(right);
        else if (operator === ">") value = toNumber(value) > toNumber(right);
        else if (operator === "<=") value = toNumber(value) <= toNumber(right);
        else if (operator === ">=") value = toNumber(value) >= toNumber(right);
        else if (operator === "&") value = Boolean(value) && Boolean(right);
        else if (operator === "|") value = Boolean(value) || Boolean(right);
      }
      return value;
    }

    return parseComparison();
  }

  const sumAssignmentPattern = /([A-Za-z_]\w*)\s*=\s*sum\s*\(([\s\S]*?)\)/gi;
  // Sum assignments are handled before the general expression parser because multiline argument lists are a template-specific syntax.
  let sumMatch;
  while ((sumMatch = sumAssignmentPattern.exec(code))) {
    const target = sumMatch[1];
    const names = sumMatch[2].replace(/\r\n/g, "\n").replace(/\n/g, ",").split(",").map(name => name.trim()).filter(Boolean);
    let total = 0;
    let unknownName = "";

    for (const name of names) {
      let value = env[name];
      if (value === undefined) {
        const normalized = name.replace(/[^A-Za-z0-9_]/g, "_");
        value = env[normalized];
      }
      if (value === undefined) {
        const aliasCandidates = [];
        aliasCandidates.push(name.replace(/Truckhub/gi, "Truckershub"));
        aliasCandidates.push(name.replace(/Truckershub/gi, "Truckhub"));
        aliasCandidates.push(name.replace(/TruckersHub/gi, "TruckHub"));
        aliasCandidates.push(name.replace(/TruckHub/gi, "TruckersHub"));
        for (const candidate of aliasCandidates) {
          if (Object.prototype.hasOwnProperty.call(env, candidate)) {
            value = env[candidate];
            break;
          }
          const candidateKey = Object.keys(env).find(key => key.toLowerCase() === candidate.toLowerCase());
          if (candidateKey) {
            value = env[candidateKey];
            break;
          }
        }
      }
      if (value === undefined) {
        unknownName = name;
        break;
      }
      total += toNumber(value);
    }

    if (unknownName) {
      return `#UNKNOWN_VARIABLE:${unknownName}`;
    }
    env[target] = total;
  }

  // Replace each precomputed multiline sum with its scalar assignment so the line parser cannot evaluate its partial header as sum().
  code = code.replace(/([A-Za-z_]\w*)\s*=\s*sum\s*\(([\s\S]*?)\)/gi, (match, target) => `${target} = ${env[target]}`);

  const directReturn = code.match(/(?:return|result|output)\s*=\s*([A-Za-z_]\w*)/i);
  if (directReturn && Object.prototype.hasOwnProperty.call(env, directReturn[1])) {
    const value = env[directReturn[1]];
    return typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value ?? "");
  }

  let result = "";
  // Evaluate complete logical statements after multiline calls have been reassembled.
  for (const rawLine of splitTemplateFormulaStatements(code)) {
    const line = rawLine.replace(/^#.*$/, "");
    if (!line) continue;
    const assignment = line.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
    if (assignment) {
      const key = assignment[1];
      const value = evaluateExpression(assignment[2]);
      env[key] = value;
      result = value;
      continue;
    }
    const returned = line.match(/^\s*(?:return|result|output)\s*(?:=|:)?\s*(.+)$/i);
    if (returned) {
      result = evaluateExpression(returned[1]);
      continue;
    }
    result = evaluateExpression(line);
  }
  const output = typeof result === "boolean" ? (result ? "TRUE" : "FALSE") : String(result ?? "");
  if (typeof window !== "undefined") window.__executeTemplateFormula = executeTemplateFormula;
  return output;
}

// Resolve typed fill variables first, then replace code output markers using the final template environment.
function resolveTemplateText(content, fills, codeBlocks) {
  let resolved = String(content || "");
  resolved = resolved.replace(/\$\$\s*([A-Za-z_]\w*)\s*\$\$/g, (match, id) => {
    if (Object.prototype.hasOwnProperty.call(fills, id)) return String(fills[id] ?? "");
    return match;
  });
  resolved = resolved.replace(/"""([\s\S]*?)"""/g, (match, spec) => {
    const parts = spec.split("|").map(part => part.trim());
    const id = parts[0] || "";
    const fallback = parts[2] || "";
    if (Object.prototype.hasOwnProperty.call(fills, id)) return fills[id] ?? "";
    return fallback;
  });
  for (const [id, code] of codeBlocks) {
    const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    resolved = resolved.replace(new RegExp(`\\$\\$\\s*${escapedId}\\s*\\$\\$`, "gi"), executeTemplateFormula(code, fills));
  }
  return resolved;
}

// Mount template CRUD controls and serialize fields/logic in the same order used by the application form.
// Let permitted editors maintain reusable templates whose fields and logic are applied only to drafts.
function createTemplateManager(user, permissions, status) {
  const details = element("details", "news-template-manager");
  const summary = element("summary", "account-action");
  summary.textContent = "Templates";
  details.append(summary);

  const panel = element("div", "news-template-panel");
  const nameInput = element("input", "account-input");
  nameInput.placeholder = "Template name";
  const titleInput = element("textarea", "account-input news-edit-textarea");
  titleInput.rows = 2;
  titleInput.placeholder = 'Title template, for example: $$title$$';
  const summaryInput = element("textarea", "account-input news-edit-textarea");
  summaryInput.rows = 3;
  summaryInput.placeholder = 'Summary template with fill blocks';
  const bodyInput = element("textarea", "account-input news-edit-textarea");
  bodyInput.rows = 8;
  bodyInput.placeholder = 'Article template with $$fieldId$$ fill placeholders and $$code1$$ handlers';
  const logicBlocksEditor = element("div", "news-template-code-block-editor");
  const logicBlocksList = element("div", "news-template-code-block-list");

  // Keep suggestions aligned with the functions implemented by the formula evaluator.
  const formulaFunctionSuggestions = [
    { name: "sum", insert: "sum()", detail: "Add numeric values" },
    { name: "number", insert: "number()", detail: "Convert a value to a number" },
    { name: "round", insert: "round()", detail: "Round a number" },
    { name: "concat", insert: "concat()", detail: "Join text or values" },
    { name: "if", insert: "if()", detail: "Choose a value based on a condition" },
    { name: "upper", insert: "upper()", detail: "Convert text to uppercase" },
    { name: "lower", insert: "lower()", detail: "Convert text to lowercase" },
    { name: "title", insert: "title()", detail: "Capitalize words" },
    { name: "length", insert: "length()", detail: "Count characters" },
    { name: "abs", insert: "abs()", detail: "Absolute value" },
    { name: "min", insert: "min()", detail: "Smallest numeric value" },
    { name: "max", insert: "max()", detail: "Largest numeric value" },
  ];

  // Present matching helpers, then replace the current identifier without disturbing nearby formula text.
  // Build one editable logic block with formula completion and copy controls for its code and output marker.
  function addLogicBlockRow(block = {}) {
    const row = element("div", "news-template-code-block-row");
    const idInput = element("input", "account-input");
    idInput.placeholder = "Output ID, for example code1";
    idInput.value = block.id || "";
    const formulaEditor = element("div", "news-formula-editor");
    const logicInput = element("textarea", "account-input news-edit-textarea");
    logicInput.rows = 5;
    logicInput.placeholder = "Type a function or placeholder name, then choose a suggestion.\nExample: total = sum(distance, bonus)\nreturn = round(total, 1)";
    logicInput.value = block.code || "";
    logicInput.setAttribute("aria-autocomplete", "list");
    const suggestionList = element("div", "news-formula-suggestions");
    suggestionList.setAttribute("role", "listbox");
    suggestionList.hidden = true;
    formulaEditor.append(logicInput, suggestionList);
    let activeSuggestions = [];
    let activeSuggestionIndex = 0;
    let activeTokenRange = null;

    // Collect declared placeholder IDs and supported functions so completions always produce valid formula names.
    function findFormulaSuggestions() {
      const cursor = logicInput.selectionStart;
      if (cursor !== logicInput.selectionEnd) return [];
      const beforeCursor = logicInput.value.slice(0, cursor);
      const tokenMatch = beforeCursor.match(/[A-Za-z_]\w*$/);
      const variables = [...panel.querySelectorAll(".news-template-fill-editor-row")]
        .map(fieldRow => fieldRow.querySelector('input[placeholder="Variable name (short)"]')?.value.trim())
        .filter(Boolean)
        .map(name => ({ name, insert: name, detail: "Template placeholder variable" }));

      // With no prefix, show the full toolbox at blank/value positions; typed prefixes narrow it to matching names.
      const expectsValue = /(?:^|[=(,+*/%&|!-])\s*$/.test(beforeCursor);
      if (!tokenMatch && !expectsValue) return [];
      const prefix = tokenMatch ? tokenMatch[0].toLowerCase() : "";
      const start = tokenMatch ? cursor - tokenMatch[0].length : cursor;
      const candidates = [...formulaFunctionSuggestions, ...variables];
      const suggestions = candidates.filter(item => item.name.toLowerCase().startsWith(prefix));
      activeTokenRange = { start, end: cursor };
      return suggestions;
    }

    // Insert the selected completion and leave the caret inside a function's parentheses for its arguments.
    function acceptFormulaSuggestion(item) {
      if (!item || !activeTokenRange) return;
      logicInput.setRangeText(item.insert, activeTokenRange.start, activeTokenRange.end, "end");
      const cursorOffset = item.insert.endsWith("()") ? item.insert.length - 1 : item.insert.length;
      const cursor = activeTokenRange.start + cursorOffset;
      logicInput.setSelectionRange(cursor, cursor);
      logicInput.focus();
      logicInput.dispatchEvent(new Event("input", { bubbles: true }));
      suggestionList.hidden = true;
    }

    // Rebuild completion options as the user types so placeholder edits are reflected immediately.
    function updateFormulaSuggestions() {
      activeSuggestions = findFormulaSuggestions();
      activeSuggestionIndex = 0;
      suggestionList.replaceChildren();
      activeSuggestions.forEach((item, index) => {
        const option = makeButton("", "news-formula-suggestion");
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(index === activeSuggestionIndex));
        option.append(element("strong", "", item.name), element("span", "", item.detail));
        // Keep the textarea focused while clicking so the stored selection range remains valid for insertion.
        option.addEventListener("mousedown", event => event.preventDefault());
        // Insert the clicked completion through the same range-aware path used by keyboard acceptance.
        option.addEventListener("click", () => acceptFormulaSuggestion(item));
        suggestionList.append(option);
      });
      suggestionList.hidden = activeSuggestions.length === 0;
      logicInput.setAttribute("aria-expanded", String(!suggestionList.hidden));
    }

    // Keyboard controls support browsing, acceptance, and dismissal without leaving the formula textarea.
    logicInput.addEventListener("keydown", event => {
      if (suggestionList.hidden) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        activeSuggestionIndex = (activeSuggestionIndex + direction + activeSuggestions.length) % activeSuggestions.length;
        suggestionList.querySelectorAll(".news-formula-suggestion").forEach((option, index) => {
          option.setAttribute("aria-selected", String(index === activeSuggestionIndex));
        });
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        acceptFormulaSuggestion(activeSuggestions[activeSuggestionIndex]);
      } else if (event.key === "Escape") {
        suggestionList.hidden = true;
        logicInput.setAttribute("aria-expanded", "false");
      }
    });
    // Refresh suggestions after edits, caret placement, and first focus so an empty editor can show the full toolbox.
    logicInput.addEventListener("input", updateFormulaSuggestions);
    // Recompute matches after a caret click because suggestions depend on the identifier before the cursor.
    logicInput.addEventListener("click", updateFormulaSuggestions);
    // Show the available toolbox when an empty formula row receives focus.
    logicInput.addEventListener("focus", updateFormulaSuggestions);
    // Delay dismissal briefly so pointer selection can reach a suggestion before the menu disappears.
    logicInput.addEventListener("blur", () => {
      window.setTimeout(() => { suggestionList.hidden = true; }, 120);
    });

    const copyCode = makeButton("Copy code", "news-template-action news-template-copy");
    // Copy the fenced source form so it can be pasted directly into another template's logic collection.
    copyCode.addEventListener("click", () => {
      const id = idInput.value.trim();
      if (!id) { idInput.focus(); return; }
      copyTemplatePlaceholder(`\`\`\`${id}\n${logicInput.value}\n\`\`\``, copyCode);
    });
    const copyPlaceholder = makeButton("Copy placeholder", "news-template-action news-template-copy");
    // Copy the handler's output marker separately so it can be inserted into article text.
    copyPlaceholder.addEventListener("click", () => {
      const id = idInput.value.trim();
      if (!id) { idInput.focus(); return; }
      copyTemplatePlaceholder(`$$${id}$$`, copyPlaceholder);
    });
    const remove = makeButton("Remove", "news-template-action news-template-delete");
    // Remove only this logic row; serialization omits it on the next template save.
    remove.addEventListener("click", () => row.remove());

    row.append(idInput, formulaEditor, copyCode, copyPlaceholder, remove);
    logicBlocksList.append(row);
  }

  // Serialize non-empty, uniquely named blocks into the fenced format consumed by the formula parser.
  // Serialize non-empty, uniquely named logic rows in their displayed order for storage and later evaluation.
  function collectLogic() {
    const blocks = [];
    const seen = new Set();
    logicBlocksList.querySelectorAll(".news-template-code-block-row").forEach(row => {
      const idInput = row.querySelector("input");
      const codeInput = row.querySelector("textarea");
      const id = idInput.value.trim();
      const code = codeInput.value.trim();
      if (!id || !code || seen.has(id)) return;
      seen.add(id);
      blocks.push(`\`\`\`${id}\n${code}\n\`\`\``);
    });
    return blocks.join("\n\n");
  }

  // Rebuild editable logic rows from stored blocks, keeping a blank row available for a new template.
  // Rebuild editable logic rows from stored fenced blocks, leaving one blank row when a template has no formulas.
  function loadLogic(logic) {
    logicBlocksList.replaceChildren();
    const parsed = parseTemplateCodeBlocks(logic);
    if (parsed.size) {
      parsed.forEach((code, id) => addLogicBlockRow({ id, code }));
    } else {
      addLogicBlockRow();
    }
  }

  const addLogicBlock = makeButton("+ Add logic block", "account-action");
  // Append a fresh named output block without disturbing the current formula rows.
  addLogicBlock.addEventListener("click", () => addLogicBlockRow());
  logicBlocksEditor.append(logicBlocksList, addLogicBlock);

  const fillFieldsEditor = element("div", "news-template-fill-editor");
  const fillFieldsList = element("div", "news-template-fill-editor-list");
  const addFillField = makeButton("+ Add placeholder", "account-action");

  // Render one typed user input row; its DOM position is also its order when the template is saved.
  function addFillFieldRow(field = {}) {
    const row = element("div", "news-template-fill-editor-row");
    row.draggable = true;
    row.dataset.fillRow = "true";
    const handle = makeButton("⋮⋮", "news-template-drag-handle");
    handle.title = "Drag to reorder";
    handle.setAttribute("aria-label", "Drag placeholder to reorder");
    // Mark the row for a grab cursor only while the user is interacting with its dedicated drag handle.
    handle.addEventListener("pointerdown", () => row.classList.add("is-reordering"));
    const idInput = element("input", "account-input");
    idInput.placeholder = "Variable name (short)";
    idInput.value = field.id || "";
    idInput.maxLength = 40;
    idInput.pattern = "[A-Za-z_][A-Za-z0-9_]*";
    const labelInput = element("input", "account-input");
    labelInput.placeholder = "Label";
    labelInput.value = field.label || "";
    const typeSelect = element("select", "news-format-select news-template-type-select");
    typeSelect.setAttribute("aria-label", "Placeholder value type");
    typeSelect.append(
      new Option("String", "string"),
      new Option("Integer", "int"),
      new Option("Float", "float"),
      new Option("Boolean", "boolean"),
    );
    typeSelect.value = ["string", "int", "float", "boolean"].includes(field.type) ? field.type : "string";

    const defaultInput = element("input", "account-input");
    defaultInput.placeholder = "Default value";
    defaultInput.value = field.defaultValue || "";
    // Match the default-value control to the selected field type and restore boolean state from saved text.
    function updateDefaultInputType() {
      // Match the default-value control to the selected type and restore boolean state from the saved representation.
      if (typeSelect.value === "int") {
        defaultInput.type = "number";
        defaultInput.step = "1";
      } else if (typeSelect.value === "float") {
        defaultInput.type = "number";
        defaultInput.step = "any";
      } else if (typeSelect.value === "boolean") {
        defaultInput.type = "checkbox";
        defaultInput.checked = /^(true|1|yes)$/i.test(field.defaultValue || "false");
      } else {
        defaultInput.type = "text";
      }
    }
    // Keep the default control's input type and step aligned with the selected variable type.
    typeSelect.addEventListener("change", updateDefaultInputType);
    updateDefaultInputType();
    const requiredLabel = element("label", "news-template-required");
    const requiredInput = element("input", "");
    requiredInput.type = "checkbox";
    requiredInput.checked = field.required !== false;
    requiredLabel.append(requiredInput, document.createTextNode("Required"));
    const copy = makeButton("Copy", "news-template-action news-template-copy");
    // Copy the variable reference used in template text; the visible label and default remain editor metadata.
    copy.addEventListener("click", () => {
      const id = idInput.value.trim().replace(/[^A-Za-z0-9_]/g, "_").replace(/^([0-9])/, "_$1");
      if (!id) {
        idInput.focus();
        return;
      }
      const label = labelInput.value.trim() || id;
      const defaultValue = typeSelect.value === "boolean"
        ? String(defaultInput.checked)
        : defaultInput.value;
      copyTemplatePlaceholder(`$$${id}$$`, copy);
    });
    // Buttons provide a touch-friendly and keyboard-accessible reorder alternative to dragging.
    const moveUp = makeButton("↑", "news-template-action news-template-reorder");
    moveUp.title = "Move placeholder up";
    moveUp.setAttribute("aria-label", "Move placeholder up");
    // Move one DOM row so keyboard users update the same order that collectFillFields saves.
    moveUp.addEventListener("click", () => {
      const previous = row.previousElementSibling;
      if (previous) fillFieldsList.insertBefore(row, previous);
    });

    const moveDown = makeButton("↓", "news-template-action news-template-reorder");
    moveDown.title = "Move placeholder down";
    moveDown.setAttribute("aria-label", "Move placeholder down");
    // Insert the following sibling before this row to move the selected field down exactly one position.
    moveDown.addEventListener("click", () => {
      const next = row.nextElementSibling;
      if (next) fillFieldsList.insertBefore(next, row);
    });

    const remove = makeButton("Remove", "news-template-action news-template-delete");
    // Drop this row from the DOM so collectFillFields excludes it from the next template save.
    remove.addEventListener("click", () => row.remove());
    row.append(handle, idInput, labelInput, typeSelect, defaultInput, requiredLabel, moveUp, moveDown, copy, remove);
    fillFieldsList.append(row);
  }

  // Track one dragged row so drop position is calculated against the target, not the document.
  let draggedFillRow = null;

  // Capture the source row once at the container boundary so nested controls remain part of the same drag item.
  fillFieldsList.addEventListener("dragstart", event => {
    const row = event.target.closest(".news-template-fill-editor-row");
    if (!row) return;
    draggedFillRow = row;
    row.classList.add("is-dragging");
    event.dataTransfer.effectAllowed = "move";
  });

  // Allow drops only within this field list; the drop handler determines the final insertion point.
  fillFieldsList.addEventListener("dragover", event => {
    event.preventDefault();
  });

  // Insert before or after the target based on whether the pointer is in its lower half.
  fillFieldsList.addEventListener("drop", event => {
    event.preventDefault();
    const target = event.target.closest(".news-template-fill-editor-row");
    if (!draggedFillRow || !target || draggedFillRow === target) return;
    const targetRect = target.getBoundingClientRect();
    const insertAfter = event.clientY > targetRect.top + targetRect.height / 2;
    fillFieldsList.insertBefore(draggedFillRow, insertAfter ? target.nextElementSibling : target);
  });

  // Clear transient drag styling and source state even when the user cancels or drops outside the target list.
  fillFieldsList.addEventListener("dragend", () => {
    draggedFillRow?.classList.remove("is-dragging");
    fillFieldsList.querySelectorAll(".is-reordering").forEach(row => row.classList.remove("is-reordering"));
    draggedFillRow = null;
  });

  // Append a new placeholder row at the end so its position is immediately reflected in the saved order.
  addFillField.addEventListener("click", () => addFillFieldRow());

  // DOM order is the saved template order; the array must reflect that order for application forms.
  // Read field rows in displayed order, normalize variable IDs, and omit blank or duplicate identifiers.
  function collectFillFields() {
    const seen = new Set();
    return [...fillFieldsList.querySelectorAll(".news-template-fill-editor-row")].map(row => {
      const inputs = row.querySelectorAll("input");
      const id = inputs[0].value.trim().replace(/[^A-Za-z0-9_]/g, "_").replace(/^([0-9])/, "_$1");
      const label = inputs[1].value.trim();
      const type = row.querySelector(".news-template-type-select").value;
      const defaultInput = row.querySelectorAll("input")[2];
      const defaultValue = type === "boolean" ? String(defaultInput.checked) : defaultInput.value;
      const required = row.querySelector(".news-template-required input").checked;
      if (!id || seen.has(id)) return null;
      seen.add(id);
      return { id, label: label || id, type, defaultValue, required };
    }).filter(Boolean);
  }

  // Discover newly typed $$variables while retaining labels, types, defaults, and order already set by the editor.
  function syncFillFieldsFromPlaceholders() {
    const content = `${titleInput.value}\n${summaryInput.value}\n${bodyInput.value}`;
    const codeIds = new Set(parseTemplateCodeBlocks(collectLogic()).keys());
    const parsed = parseTemplateFillBlocks(content, codeIds);
    const existing = new Map(collectFillFields().map(field => [field.id, field]));
    parsed.forEach(block => {
      if (!existing.has(block.id)) existing.set(block.id, { ...block, required: true });
    });
    fillFieldsList.replaceChildren();
    existing.forEach(field => addFillFieldRow(field));
  }

  // Discover references in all text fields while preserving IDs and settings already entered by the editor.
  titleInput.addEventListener("input", syncFillFieldsFromPlaceholders);
  // Keep summary references in the same variable list as title and article references.
  summaryInput.addEventListener("input", syncFillFieldsFromPlaceholders);
  // Keep article references synchronized because formulas commonly consume values inserted into the body.
  bodyInput.addEventListener("input", syncFillFieldsFromPlaceholders);

  loadLogic("");

  fillFieldsEditor.append(
    element("p", "account-help", "Use $$variableName$$ in the template text. Variable name is a short formula identifier such as driver, distance, or featured. Label is the text users see."),
    fillFieldsList,
    addFillField,
  );

  // Hide the form unless the user can add templates; editors can reveal it when they open an existing template.
  const fields = element("div", "news-template-fields");
  fields.hidden = !permissions.canAddTemplate;
  fields.append(
    element("label", "account-field", "Name"), nameInput,
    element("label", "account-field", "Placeholder fields"), fillFieldsEditor,
    element("label", "account-field", "Title template"), titleInput,
    element("label", "account-field", "Summary template"), summaryInput,
    element("label", "account-field", "Article template"), bodyInput,
    element("label", "account-field", "Logic/code handlers (safe formulas)"), logicBlocksEditor,
  );

  let editingId = null;
  const save = makeButton("Create template", "account-action");
  save.hidden = !permissions.canAddTemplate;
  const cancel = makeButton("Cancel edit", "account-action");
  cancel.hidden = true;

  // Validate name and capability before writing, using AddTemplate for new records and EditTemplate for existing ones.
  save.addEventListener("click", async () => {
    const canSaveTemplate = editingId ? permissions.canEditTemplate : permissions.canAddTemplate;
    if (!canSaveTemplate) {
      status.textContent = "You do not have permission to save this template.";
      status.classList.add("is-error");
      return;
    }
    if (!nameInput.value.trim()) {
      status.textContent = "Template name is required.";
      status.classList.add("is-error");
      return;
    }
    save.disabled = true;
    try {
      const template = {
        name: nameInput.value.trim(),
        titleTemplate: titleInput.value,
        summaryTemplate: summaryInput.value,
        bodyTemplate: bodyInput.value,
        logic: collectLogic(),
        fillFields: collectFillFields(),
        updatedAt: serverTimestamp(),
      };
      if (editingId) {
        await updateDoc(doc(db, "news_templates", editingId), template);
        status.textContent = "Template updated.";
      } else {
        await addDoc(templatesCollection, {
          ...template,
          createdAt: serverTimestamp(),
          authorId: user.uid,
          authorName: user.displayName || user.email || "Editor",
        });
        status.textContent = "Template created.";
      }
      nameInput.value = "";
      titleInput.value = "";
      summaryInput.value = "";
      bodyInput.value = "";
      loadLogic("");
      fillFieldsList.replaceChildren();
      editingId = null;
      save.textContent = "Create template";
      cancel.hidden = true;
      fields.hidden = !permissions.canAddTemplate;
      save.hidden = !permissions.canAddTemplate;
    } catch (error) {
      status.textContent = explainError(error);
      status.classList.add("is-error");
    } finally {
      save.disabled = false;
    }
  });

  // Discard the current template edits by resetting every editor control to its create-new state.
  cancel.addEventListener("click", () => {
    editingId = null;
    nameInput.value = "";
    titleInput.value = "";
    summaryInput.value = "";
    bodyInput.value = "";
    loadLogic("");
    fillFieldsList.replaceChildren();
    save.textContent = "Create template";
    cancel.hidden = true;
    fields.hidden = !permissions.canAddTemplate;
    save.hidden = !permissions.canAddTemplate;
  });

  const list = element("div", "news-template-list");
  const unsubscribe = onSnapshot(templatesCollection, snapshot => {
    // Rebuild the template list on every document change so edit/delete controls reflect live Firestore state.
    list.replaceChildren();
    snapshot.docs
      .map(document => ({ id: document.id, ...document.data() }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .forEach(template => {
        const row = element("div", "news-template-row");
        row.append(element("strong", "", template.name));
        if (permissions.canEditTemplate) {
          const edit = makeButton("Edit", "news-template-action");
          // Load the selected template and preserve saved placeholder ordering while rebuilding its editable rows.
          edit.addEventListener("click", () => {
            editingId = template.id;
            fields.hidden = false;
            save.hidden = false;
            nameInput.value = template.name || "";
            titleInput.value = template.titleTemplate || "";
            summaryInput.value = template.summaryTemplate || "";
            bodyInput.value = template.bodyTemplate || "";
            loadLogic(template.logic || "");
            fillFieldsList.replaceChildren();
            const fillFields = Array.isArray(template.fillFields) ? template.fillFields : [];
            fillFields.forEach(field => addFillFieldRow(field));
            if (!fillFields.length) syncFillFieldsFromPlaceholders();
            save.textContent = "Save template";
            cancel.hidden = false;
          });
          row.append(edit);
        }
        if (permissions.canRemoveTemplate) {
          const remove = makeButton("Delete", "news-template-action news-template-delete");
          // Confirm destructive template removal because existing drafts may still rely on its IDs and output markers.
          remove.addEventListener("click", async () => {
            if (!window.confirm(`Delete template “${template.name}”?`)) return;
            await deleteDoc(doc(db, "news_templates", template.id));
            status.textContent = "Template deleted.";
          });
          row.append(remove);
        }
        list.append(row);
      });
  });

  panel.append(fields, save, cancel, element("h3", "", "Saved templates"), list);
  details.append(panel);
  details.unsubscribe = unsubscribe;
  return details;
}

// Mount the template picker and keep only the currently selected template subscribed while the editor is open.
function createTemplateApplicator(post, titleInput, summaryInput, bodyInput) {
  const details = element("details", "news-template-applicator");
  const summary = element("summary", "account-action");
  summary.textContent = "Use template";
  details.append(summary);

  const panel = element("div", "news-template-apply-panel");
  const select = element("select", "news-format-select");
  select.append(new Option("Choose a template", ""));
  const fillContainer = element("div", "news-template-fill-list");
  let selectedTemplate = null;
  let unsubscribeSelectedTemplate = null;

  const unsubscribe = onSnapshot(templatesCollection, snapshot => {
    const templates = snapshot.docs.map(document => ({ id: document.id, ...document.data() }));
    select.replaceChildren(new Option("Choose a template", ""));
    templates.sort((a, b) => String(a.name).localeCompare(String(b.name))).forEach(template => {
      select.append(new Option(template.name, template.id));
    });
  });

  // Replace the previous template's inputs and listener before loading the newly selected template document.
  select.addEventListener("change", () => {
    // Stop listening to the previously selected document before switching, preventing stale callbacks and leaked listeners.
    unsubscribeSelectedTemplate?.();
    unsubscribeSelectedTemplate = null;
    fillContainer.replaceChildren();
    selectedTemplate = null;
    const option = [...select.options].find(item => item.value === select.value);
    if (!option) return;
    unsubscribeSelectedTemplate = onSnapshot(doc(db, "news_templates", select.value), snap => {
      if (!snap.exists()) return;
      selectedTemplate = { id: snap.id, ...snap.data() };
      fillContainer.replaceChildren();
      const allContent = `${selectedTemplate.titleTemplate || ""}\n${selectedTemplate.summaryTemplate || ""}\n${selectedTemplate.bodyTemplate || ""}`;
      // Merge template text discovery, logic-derived variables, and saved field definitions with saved values taking precedence.
      const codeBlocksForFillFields = parseTemplateCodeBlocks(selectedTemplate.logic);
      const codeContent = [...codeBlocksForFillFields.values()].join("\n");
      const logicFillBlocks = parseTemplateFillBlocks(codeContent, new Set(codeBlocksForFillFields.keys()));
      const parsedBlocks = parseTemplateFillBlocks(allContent, new Set(codeBlocksForFillFields.keys()));
      logicFillBlocks.forEach(block => {
        if (!parsedBlocks.some(item => item.id === block.id)) {
          parsedBlocks.push({ ...block, type: "int", defaultValue: "0", required: true });
        }
      });
      const savedFillFields = Array.isArray(selectedTemplate.fillFields) ? selectedTemplate.fillFields : [];
      const fillFieldsById = new Map(parsedBlocks.map(block => [block.id, block]));
      savedFillFields.forEach(block => fillFieldsById.set(block.id, { ...fillFieldsById.get(block.id), ...block }));
      const fillFields = [...fillFieldsById.values()];
      fillFields.forEach(block => {
        const label = element("label", "account-field", block.label || block.id);
        const input = element(block.type === "string" && (block.defaultValue || "").length > 120 ? "textarea" : "input", "account-input");
        if (input.tagName === "TEXTAREA") input.rows = 3;
        input.dataset.fillId = block.id;
        input.dataset.fillType = block.type || "string";
        input.dataset.requiredField = block.required === false ? "false" : "true";
        if (block.type === "int") { input.type = "number"; input.step = "1"; input.value = block.defaultValue || "0"; }
        else if (block.type === "float") { input.type = "number"; input.step = "any"; input.value = block.defaultValue || "0"; }
        else if (block.type === "boolean") { input.type = "checkbox"; input.checked = /^(true|1|yes)$/i.test(block.defaultValue || "false"); }
        else { input.value = block.defaultValue || ""; }
        if (block.required !== false) input.required = true;
        label.append(input);
        fillContainer.append(label);
      });
      const codeBlocks = parseTemplateCodeBlocks(selectedTemplate.logic);
      if (codeBlocks.size) {
        const codeHelp = element("div", "news-template-code-handlers");
        codeHelp.append(element("p", "account-help", "Code handlers"));
        codeBlocks.forEach((code, id) => {
          const row = element("div", "news-template-code-handler-row");
        row.append(element("code", "", `$$${id}$$`));
        const copyPlaceholder = makeButton("Copy placeholder", "news-template-action news-template-copy");
          // Copy the output marker so the author can place this formula result in title, summary, or article text.
        copyPlaceholder.addEventListener("click", () => copyTemplatePlaceholder(`$$${id}$$`, copyPlaceholder));
        const copyCode = makeButton("Copy code", "news-template-action news-template-copy");
          // Copy the complete fenced block so the handler can be reused in another template.
        copyCode.addEventListener("click", () => copyTemplatePlaceholder(`\`\`\`${id}\n${code}\n\`\`\``, copyCode));
        row.append(copyCode, copyPlaceholder);
        codeHelp.append(row);
        });
        fillContainer.append(codeHelp);
      }
    });
  });

  const apply = makeButton("Apply template", "account-action");
  // Validate required inputs, compute all output blocks, and insert the resolved content without publishing it.
  apply.addEventListener("click", () => {
    if (!selectedTemplate) return;
    const fills = {};
    fillContainer.querySelectorAll("[data-fill-id]").forEach(input => {
      const value = input.value.trim();
      if (input.dataset.requiredField === "true" && !value) {
        input.focus();
        input.reportValidity();
        return;
      }
      if (input.dataset.fillType === "boolean") fills[input.dataset.fillId] = input.checked;
      else if (input.dataset.fillType === "int") fills[input.dataset.fillId] = Number.parseInt(input.value, 10);
      else if (input.dataset.fillType === "float") fills[input.dataset.fillId] = Number.parseFloat(input.value);
      else fills[input.dataset.fillId] = input.value;
    });
    const missingRequired = [...fillContainer.querySelectorAll('[data-required-field="true"]')]
      .some(input => {
        if (input.dataset.fillType === "boolean") return false;
        if (input.dataset.fillType === "int" || input.dataset.fillType === "float") {
          return input.value.trim() === "" || !Number.isFinite(Number(input.value));
        }
        return !input.value.trim();
      });
    if (missingRequired) return;
    const codeBlocks = parseTemplateCodeBlocks(selectedTemplate.logic);
    const title = resolveTemplateText(selectedTemplate.titleTemplate, fills, codeBlocks);
    const summary = resolveTemplateText(selectedTemplate.summaryTemplate, fills, codeBlocks);
    const body = resolveTemplateText(selectedTemplate.bodyTemplate, fills, codeBlocks);
    if (title && fills.title == null) titleInput.value = title;
    else if (fills.title != null) titleInput.value = fills.title;
    if (summary && fills.summary == null) summaryInput.value = summary;
    else if (fills.summary != null) summaryInput.value = fills.summary;
    bodyInput.setRangeText(body, bodyInput.selectionStart, bodyInput.selectionEnd, "end");
    titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    summaryInput.dispatchEvent(new Event("input", { bubbles: true }));
    bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
    details.open = false;
  });

  panel.append(select, fillContainer, apply);
  details.append(panel);
  details.unsubscribe = () => {
    unsubscribe();
    unsubscribeSelectedTemplate?.();
    unsubscribeSelectedTemplate = null;
  };
  return details;
}

// Build one create/edit form while keeping draft saving separate from publishing and review comments.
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
  // Render only when the preview opens so large articles do not perform unnecessary DOM work while editing.
  preview.addEventListener("toggle", () => {
    if (preview.open) renderMarkdown(bodyInput.value, previewBody);
  });
  // Keep an already-open preview current while the author edits the Markdown source.
  bodyInput.addEventListener("input", () => {
    if (preview.open) renderMarkdown(bodyInput.value, previewBody);
  });
  const templateApplicator = createTemplateApplicator(post, titleInput, summaryInput, bodyInput);
  bodyLabel.append(templateApplicator, toolbar, bodyInput, preview);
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
    // Publishing copies the current draft fields into public fields only after the explicit update action.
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

    // Track which textarea owns the selection because saved offsets are meaningful only within that field.
    function refreshSelection(fieldName, input) {
      // Comments store field identity and offsets so hover handling can restore the exact text in the matching editor field.
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const text = input.value.slice(start, end).trim();
      activeCommentField = fieldName;
      selectedText.textContent = text ? `${fieldName === "body" ? "Article" : fieldName === "title" ? "Title" : "Summary"}: “${text.slice(0, 120)}${text.length > 120 ? "..." : ""}”` : "No text selected.";
    }
    // Track selections separately so a note remembers which document field its character offsets refer to.
    titleInput.addEventListener("select", () => refreshSelection("title", titleInput));
    // Summary selections use their own offsets because its text is independent from the Article body.
    summaryInput.addEventListener("select", () => refreshSelection("summary", summaryInput));
    // Article selections are preserved for both textarea selection and rendered-preview highlighting.
    bodyInput.addEventListener("select", () => refreshSelection("body", bodyInput));

    const commentSubmit = makeButton("Add comment", "account-action", "submit");
    commentForm.append(selectedText, commentInput, commentSubmit);
    // Store both selection metadata and note text so reviewers can anchor feedback to a specific field range.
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
    // Rebuild visible unresolved notes from Firestore; resolved notes are intentionally omitted from the active rail.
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
          // Keep this note's reply thread live independently so collaborators see responses without refreshing the page.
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
          // Enter submits a reply while preserving the explicit button for mouse and assistive-technology users.
          replyInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
              event.preventDefault();
              replySubmit.click();
            }
          });
          const replySubmit = makeButton("Reply", "news-comment-reply-submit", "button");
          // Write replies as immutable subdocuments so concurrent collaborators cannot overwrite one another's messages.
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
            // Render replaces preview nodes, so request a second frame before applying the selection highlight.
            bubble.addEventListener("mouseenter", () => {
              highlightCommentedText(preview, previewBody, comment, titleInput, summaryInput, bodyInput);
              window.requestAnimationFrame(() => highlightCommentedText(preview, previewBody, comment, titleInput, summaryInput, bodyInput));
            });
            // Restore the unhighlighted preview when the pointer leaves the note rail.
            bubble.addEventListener("mouseleave", () => clearCommentHighlight(preview, previewBody, comment, titleInput, summaryInput, bodyInput));
          }

          const resolve = makeButton("Resolve", "news-comment-resolve");
          // Mark the thread resolved in Firestore so it disappears from every collaborator's active comments view.
          resolve.addEventListener("click", () => updateDoc(doc(db, "news", post.id, "comments", comment.id), { resolved: true, resolvedAt: serverTimestamp() }));
          bubble.append(resolve);
          commentList.append(bubble);
        });
    });
    form.replySubscriptions = form.replySubscriptions || [];
    form.cleanup = () => {
      unsubscribeComments();
      form.replySubscriptions.forEach(unsubscribe => unsubscribe());
      templateApplicator.unsubscribe?.();
    };
    commentSection.append(commentList, commentForm);
  }

  if (!form.cleanup) form.cleanup = () => templateApplicator.unsubscribe?.();
  form.append(titleLabel, summaryLabel, bodyLabel, editorNoteLabel, imageLabel, orderLabel, actionRow);
  form.commentSection = commentSection;

  // Keep draft serialization shared across manual save, debounced autosave, and the explicit publish action.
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

  // Autosave existing drafts only; create and publish actions remain explicit to avoid treating editing as publishing.
  let saveTimer;
  [titleInput, summaryInput, bodyInput, editorNoteInput, imageInput, orderInput].forEach(input => {
    // Debounce existing-post writes so rapid typing produces one Firestore update instead of one per keystroke.
    input.addEventListener("input", () => {
      if (!post) return;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => onSave(getDraftFields(), true).catch(error => showStatus(explainError(error), true)), 700);
    });
  });

  // Manual Save writes draft fields only; public content changes only through the separate publish control.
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

// Mount create, templates, list, and editor views for this user and dispose their listeners together on auth changes.
function mountEditor(user, permissions, posts) {
  const status = element("p", "news-editor-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.textContent = "News posts are saved as drafts until published.";
  const subscriptions = [];

  const toolbar = element("div", "news-editor-toolbar");
  if (permissions.canCreate) {
    const createDetails = element("details", "news-create-details");
    const createSummary = element("summary", "account-action");
    createSummary.textContent = "Create news post";
    // Start new documents unpublished and seed draft/public fields from the same initial input values.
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

  // Mount template management independently from post permissions so template-only staff can use assigned tools.
  if (permissions.canAddTemplate || permissions.canEditTemplate || permissions.canRemoveTemplate) {
    const templateManager = createTemplateManager(user, permissions, status);
    if (templateManager.unsubscribe) subscriptions.push(templateManager.unsubscribe);
    toolbar.append(templateManager);
  }

  const list = element("div", "news-manage-list");
  let dragSourceId = null;

  let activePostId = null;

  // Leave the document workspace and rebuild cards so its transient editor controls are discarded.
  function closeEditorView() {
    // Leave the active document and rebuild the list so temporary editor listeners can be cleaned up.
    activePostId = null;
    renderPosts();
  }

  // Open a post only when this account has edit permission; read-only publication controls remain in the list view.
  function openEditorView(post) {
    // Enforce edit permission before replacing the list with a full document workspace.
    if (!permissions.canEdit) return;
    activePostId = post.id;
    renderPosts();
  }

  // Rebuild the ordered post list and attach only the controls granted by the current permission set.
  function renderPosts() {
    // Sort from stored order before rebuilding cards so drag operations always start from a stable sequence.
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
        // Open the document workspace only through this explicit permission-gated control.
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
        // Leave the active document view and let renderPosts rebuild the list in its latest Firestore order.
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

      // Toggle publication state without copying drafts; only Update published pushes edited content to readers.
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
        // Rebuild contiguous order values before a batch commit so every card stays deterministically sorted after the move.
        card.draggable = true;
        card.classList.add("is-draggable");
        // Store the post ID at drag start because the card list may rerender before a drop completes.
        card.addEventListener("dragstart", (event) => {
          dragSourceId = post.id;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", post.id);
          card.classList.add("is-dragging");
        });
        // Always remove the dragging style when the pointer operation ends, including canceled drops.
        card.addEventListener("dragend", () => card.classList.remove("is-dragging"));
        // Allow this card to receive a drop; the following handler performs the Firestore order transaction.
        card.addEventListener("dragover", (event) => event.preventDefault());
        // Reorder the local sequence, then batch contiguous order values so every reader sees a deterministic list.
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
        // Confirm deletion and prevent duplicate requests while Firestore removes the selected post.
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
  // Keep cards synchronized with Firestore while retaining one unsubscribe handle for account changes.
  const unsubscribe = onSnapshot(newsCollection, (snapshot) => {
    posts = snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
    renderPosts();
  }, () => showStatus("Could not load news. Check Firestore rules.", true));
  subscriptions.push(unsubscribe);

  return { status, toolbar, list, dispose: () => subscriptions.forEach(unsubscribe => unsubscribe()) };
}

// Rebuild permission-gated editor state on Auth changes and dispose old listeners before mounting the next session.
async function initializeNewsEditor() {
  const container = document.querySelector("[data-news-editor]");
  let activeEditor;

  // Dispose auth-specific template/post/comment listeners before switching accounts to prevent stale subscriptions.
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
        canAddTemplate: isAdmin || newsPermissions.AddTemplate === true,
        canEditTemplate: isAdmin || newsPermissions.EditTemplate === true,
        canRemoveTemplate: isAdmin || newsPermissions.RemoveTemplate === true,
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
