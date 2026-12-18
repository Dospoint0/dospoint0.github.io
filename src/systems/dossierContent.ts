import { assetUrl } from '../core/urls';
import { inline } from './markdownInline';

export const portfolioWebsite = 'https://naiflohani.com/Portfolio/';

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
  document.getElementById('resume-actions')!.hidden = index !== 0;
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

interface ResumeLinks {
  links: { href: string; left: number; top: number; width: number; height: number }[];
}

function linkLabel(href: string) {
  if (href.startsWith('mailto:')) return `Email ${href.slice(7)}`;
  const url = new URL(href);
  return `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')} (opens in a new tab)`;
}

function showResumeText(show: boolean) {
  const toggle = document.getElementById('resume-text')!;
  toggle.setAttribute('aria-pressed', String(show));
  document.getElementById('resume-sheet')!.hidden = show;
  document.getElementById('resume-transcript')!.hidden = !show;
}

/**
 * Show the résumé page exactly as printed: a vector render of the PDF (scripts/render-resume.mjs)
 * at 8.5 × 11 CSS inches, with the PDF's own link rectangles laid over it. The Markdown
 * transcript stays available behind “Text version” and replaces the page if the render fails.
 */
function mountResumeSheet(signal: AbortSignal) {
  const sheet = document.getElementById('resume-sheet')!;
  const page = document.getElementById('resume-page') as HTMLImageElement;
  const toggle = document.getElementById('resume-text')!;
  const zoom = document.getElementById('resume-zoom')!;
  zoom.addEventListener('click', () => {
    const enlarged = sheet.classList.toggle('enlarged');
    zoom.setAttribute('aria-pressed', String(enlarged));
    zoom.textContent = enlarged ? 'Fit page' : 'Zoom in';
  }, { signal });
  toggle.addEventListener('click', () => showResumeText(toggle.getAttribute('aria-pressed') !== 'true'), { signal });
  page.addEventListener('error', () => showResumeText(true), { signal, once: true });
  page.src = assetUrl('resume/Naif-Lohani-Resume.svg');
  void fetch(assetUrl('resume/Naif-Lohani-Resume.json'), { signal })
    .then((response) => response.ok ? response.json() as Promise<ResumeLinks> : undefined)
    .then((data) => {
      if (signal.aborted || !data) return;
      sheet.querySelectorAll('.sheet-link').forEach((link) => link.remove());
      for (const { href, left, top, width, height } of data.links) {
        if (!/^(https:|mailto:)/.test(href)) continue;
        const link = document.createElement('a');
        link.className = 'sheet-link';
        link.href = href;
        if (!href.startsWith('mailto:')) {
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
        link.setAttribute('aria-label', linkLabel(href));
        Object.assign(link.style, {
          left: `${left * 100}%`, top: `${top * 100}%`, width: `${width * 100}%`, height: `${height * 100}%`,
        });
        sheet.append(link);
      }
    })
    .catch(() => { /* The page still renders; its links are also in the text version. */ });
}

export function loadDossierContent(signal: AbortSignal) {
  mountResumeSheet(signal);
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
