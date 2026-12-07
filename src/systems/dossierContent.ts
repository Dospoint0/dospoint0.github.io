import { assetUrl } from '../core/urls';
import { inline } from './markdownInline';

export const portfolioWebsite = 'https://dospoint0.github.io/Portfolio/';

function showPortfolioFallback(article: HTMLElement, text: string) {
  const link = document.createElement('a');
  link.href = portfolioWebsite;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Open my portfolio';
  article.replaceChildren(`${text} `, link);
}

function renderMarkdown(article: HTMLElement, source: string): string[] {
  const lines: string[] = [];
  let list: HTMLUListElement | undefined;
  article.replaceChildren();
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('<!--')) {
      list = undefined;
      continue;
    }
    const heading = /^(#{1,6})\s+/.exec(line);
    const bullet = /^[-*+]\s+/.test(line);
    const node = document.createElement(bullet ? 'li' : heading ? heading[1].length === 1 ? 'h3' : 'h4' : 'p');
    node.append(inline(line.replace(/^(?:#{1,6}|[-*+])\s+/, '')));
    if (bullet && !list) {
      list = document.createElement('ul');
      article.append(list);
    }
    if (!bullet) list = undefined;
    (list ?? article).append(node);
    lines.push((bullet ? '- ' : '') + node.textContent);
  }
  return lines;
}

const tabIds = ['previous-page', 'next-page'] as const;

export function selectDossierTab(index: number) {
  tabIds.forEach((id, i) => {
    const tab = document.getElementById(id)!;
    const selected = i === index;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = !selected;
  });
  document.getElementById('note')!.scrollTop = 0;
}

export function bindDossierTabs(signal: AbortSignal, select: (index: number) => void) {
  tabIds.forEach((id, i) => {
    const tab = document.getElementById(id)!;
    tab.addEventListener('click', () => select(i), { signal });
    tab.addEventListener('keydown', (event) => {
      let next: number;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabIds.length - 1;
      else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) next = 1 - i;
      else return;
      event.preventDefault();
      select(next);
      document.getElementById(tabIds[next])!.focus();
    }, { signal });
  });
}

export function loadDossierContent(signal: AbortSignal) {
  const pages = [
    { file: 'Resume- Software Engineering.md', id: 'resume-transcript' },
    { file: 'Intelligence Report.md', id: 'report-transcript' },
  ];
  return Promise.all(pages.map(async ({ file, id }) => {
    const article = document.getElementById(id)!;
    try {
      const response = await fetch(assetUrl('markdowns/' + encodeURIComponent(file)), { signal });
      if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw new Error('Dossier page unavailable');
      const source = await response.text();
      if (signal.aborted) return [];
      const lines = renderMarkdown(article, source);
      if (!lines.length) showPortfolioFallback(article, 'This section has no document yet.');
      return lines;
    } catch {
      if (!signal.aborted) showPortfolioFallback(article, 'Document unavailable.');
      return [];
    }
  }));
}
