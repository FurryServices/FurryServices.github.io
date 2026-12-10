export function escapeText(value) {
  return String(value);
}

function appendInline(container, text) {
  const pattern = /(\!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_|`([^`]+)`)/g;
  let cursor = 0;

  for (const match of text.matchAll(pattern)) {
    if (match.index > cursor) {
      container.append(document.createTextNode(text.slice(cursor, match.index)));
    }

    if (match[1] && match[1].startsWith("![")) {
      const image = document.createElement("img");
      image.src = match[3];
      image.alt = match[2] || "";
      image.loading = "lazy";
      container.append(image);
    } else if (match[4]) {
      const link = document.createElement("a");
      link.href = match[5];
      link.textContent = match[4];
      link.rel = "noopener noreferrer";
      link.target = "_blank";
      container.append(link);
    } else if (match[6] || match[7]) {
      const strong = document.createElement("strong");
      strong.textContent = match[6] || match[7];
      container.append(strong);
    } else if (match[8] || match[9]) {
      const emphasis = document.createElement("em");
      emphasis.textContent = match[8] || match[9];
      container.append(emphasis);
    } else if (match[10]) {
      const code = document.createElement("code");
      code.textContent = match[10];
      container.append(code);
    }

    cursor = match.index + match[0].length;
  }

  if (cursor < text.length) {
    container.append(document.createTextNode(text.slice(cursor)));
  }
}

export function renderMarkdown(markdown, root) {
  root.replaceChildren();
  const source = String(markdown || "").replace(/\r\n/g, "\n");
  const lines = source.split("\n");
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (line.startsWith("```")) {
      const language = line.slice(3).trim();
      index += 1;
      const codeLines = [];
      while (index < lines.length && !lines[index].startsWith("```")) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;

      const block = document.createElement("pre");
      const code = document.createElement("code");
      if (language) code.dataset.language = language;
      code.textContent = codeLines.join("\n");
      block.append(code);
      root.append(block);
      continue;
    }

    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      const level = line.match(/^#+/)[0].length;
      const node = document.createElement(`h${Math.min(level, 6)}`);
      appendInline(node, heading[1]);
      root.append(node);
      index += 1;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const list = document.createElement("ul");
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        const item = document.createElement("li");
        appendInline(item, lines[index].replace(/^\s*[-*+]\s+/, ""));
        list.append(item);
        index += 1;
      }
      root.append(list);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const list = document.createElement("ol");
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        const item = document.createElement("li");
        appendInline(item, lines[index].replace(/^\s*\d+[.)]\s+/, ""));
        list.append(item);
        index += 1;
      }
      root.append(list);
      continue;
    }

    if (/^>\s*/.test(line)) {
      const quote = document.createElement("blockquote");
      while (index < lines.length && /^>\s*/.test(lines[index])) {
        const paragraph = document.createElement("p");
        appendInline(paragraph, lines[index].replace(/^>\s*/, ""));
        quote.append(paragraph);
        index += 1;
      }
      root.append(quote);
      continue;
    }

    const paragraph = document.createElement("p");
    const paragraphLines = [];
    while (
      index < lines.length
      && lines[index].trim()
      && !/^#{1,6}\s+/.test(lines[index])
      && !/^\s*[-*+]\s+/.test(lines[index])
      && !/^\s*\d+[.)]\s+/.test(lines[index])
      && !/^>\s*/.test(lines[index])
      && !lines[index].startsWith("```")
    ) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    appendInline(paragraph, paragraphLines.join(" "));
    root.append(paragraph);
  }
}
