import markdown from '../../public/markdowns/Resume- Software Engineering.md?raw';

const serif = '"Times New Roman", "Liberation Serif", Times, serif';
const styles = {
  name: { size: 70, weight: 'bold' },
  heading: { size: 51, weight: 'bold' },
  body: { size: 38, weight: 'normal' },
};
type Style = keyof typeof styles;
type Line = { text: string; y: number; style: Style };
type Page = { section: string; lines: Line[] };

function font(style: Style) {
  const { size, weight } = styles[style];
  return `${weight} ${size}px ${serif}`;
}

// The supplied Markdown uses paragraphs, headings, bullets, emphasis and links.
// Build text nodes so future edits to the public résumé cannot inject HTML.
function inline(text: string): DocumentFragment {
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

function wrap(text: string, context: CanvasRenderingContext2D, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/)) {
    const next = current ? current + ' ' + word : word;
    if (current && context.measureText(next).width > width) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);
  return lines;
}

export class NotebookResume {
  private readonly pages: Page[] = [];
  private index = 0;

  constructor(
    private readonly context: CanvasRenderingContext2D,
    transcript: HTMLElement,
  ) {
    const { width, height } = context.canvas;
    let section = 'Résumé';
    let page: Page;
    let y = 0;
    const startPage = () => {
      page = { section, lines: [] };
      this.pages.push(page);
      y = 90;
    };
    startPage();
    transcript.replaceChildren();
    let list: HTMLUListElement | null = null;
    for (const raw of markdown.split(/\r?\n/)) {
      const text = raw.trim().replace(/\s{2,}/g, ' — ');
      if (!text) continue;
      const style: Style = text.startsWith('## ') ? 'heading' : text.startsWith('# ') ? 'name' : 'body';
      const bullet = text.startsWith('* ');
      const fragment = inline(text.replace(/^(?:#{1,2}|\*) /, ''));
      const plain = (bullet ? '• ' : '') + fragment.textContent;
      if (bullet && !list) {
        list = document.createElement('ul');
        transcript.append(list);
      }
      if (!bullet) list = null;
      const element = document.createElement(
        bullet ? 'li' : style === 'heading' ? 'h3' : style === 'name' ? 'h2' : 'p',
      );
      element.append(fragment);
      (list ?? transcript).append(element);

      if (style === 'heading') section = plain;
      context.font = font(style);
      const lines = wrap(plain, context, width - 72);
      const leading = Math.ceil(styles[style].size * 1.18);
      // Keep short entries together. Longer paragraphs can continue on the next leaf.
      const roomNeeded =
        leading * lines.length + (style === 'heading' ? 22 + 2 * styles.body.size * 1.18 : 0);
      const followsHeading = page!.lines[page!.lines.length - 1]?.style === 'heading';
      if (!followsHeading && lines.length <= 5 && y + roomNeeded > height - 92) startPage();
      for (const line of lines) {
        if (y + leading > height - 92) startPage();
        y += leading;
        page!.lines.push({ text: line, y, style });
      }
      y += style === 'body' ? 15 : 22;
    }
  }

  get number() {
    return this.index + 1;
  }
  get count() {
    return this.pages.length;
  }

  draw(number: number) {
    this.index = Math.max(0, Math.min(this.count - 1, number - 1));
    const page = this.pages[this.index];
    const ctx = this.context;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#17160e';
    ctx.font = `italic 27px ${serif}`;
    ctx.fillText(page.lines[0]?.style === 'body' ? page.section : 'Résumé', 36, 50);
    ctx.fillRect(36, 65, width - 72, 2);
    for (const line of page.lines) {
      ctx.font = font(line.style);
      ctx.fillText(line.text, 36, line.y);
    }
    ctx.font = `28px ${serif}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${this.number} / ${this.count}`, width - 36, height - 33);
    ctx.textAlign = 'left';
  }
}
