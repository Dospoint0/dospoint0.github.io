// The supplied Markdown uses paragraphs, headings, bullets, emphasis and links.
// Build text nodes so future edits to the public résumé cannot inject HTML.
export function inline(text: string): DocumentFragment {
  const content = document.createDocumentFragment();
  for (const match of text.matchAll(
    /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)|\*\*(.+?)\*\*|\*([^*]+)\*|[^*\[]+|./g,
  )) {
    if (match[1]) {
      const link = document.createElement('a');
      link.href = match[2];
      link.textContent = match[1];
      content.append(link);
    } else if (match[3] || match[4]) {
      const emphasis = document.createElement(match[3] ? 'strong' : 'em');
      emphasis.textContent = match[3] || match[4];
      content.append(emphasis);
    } else content.append(match[0]);
  }
  return content;
}

