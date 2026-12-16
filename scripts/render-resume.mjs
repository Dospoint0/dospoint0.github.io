// Render the one-page résumé PDF into the dossier's exact-page assets:
//   public/resume/Naif-Lohani-Resume.svg   vector copy of page 1 (fonts as outlines, identical layout)
//   public/resume/Naif-Lohani-Resume.json  page size and the PDF's link annotations, as page fractions
// Requires poppler's `pdftocairo` and `qpdf` on PATH. Re-run after replacing the PDF:
//   node scripts/render-resume.mjs [path/to/resume.pdf]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('../public/resume/', import.meta.url);
const pdf = process.argv[2] ?? new URL('Naif-Lohani-Resume.pdf', root).pathname;
const out = (name) => new URL(name, root).pathname;

const work = mkdtempSync(join(tmpdir(), 'resume-'));
try {
  const svgPath = join(work, 'page.svg');
  execFileSync('pdftocairo', ['-svg', '-f', '1', '-l', '1', pdf, svgPath]);
  const svg = readFileSync(svgPath, 'utf8');
  const viewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!viewBox) throw new Error('pdftocairo output has no viewBox');
  const [width, height] = [Number(viewBox[1]), Number(viewBox[2])];

  const { qpdf } = JSON.parse(execFileSync('qpdf', ['--json', pdf], { maxBuffer: 64 << 20 }).toString());
  const objects = qpdf[1];
  const deref = (value) => typeof value === 'string' && value.endsWith(' R') ? objects[`obj:${value}`]?.value : value;
  const page = Object.values(objects).map((o) => o.value).find((v) => v?.['/Type'] === '/Page');
  const links = (deref(page?.['/Annots']) ?? []).map(deref)
    .filter((a) => a?.['/Subtype'] === '/Link' && deref(a['/A'])?.['/S'] === '/URI')
    .map((a) => {
      const href = String(deref(a['/A'])['/URI']).replace(/^u:/, '');
      const [x1, y1, x2, y2] = a['/Rect'].map(Number);
      const round = (n) => Math.round(n * 1e5) / 1e5;
      return {
        href,
        // Fractions of the page from the top-left corner (PDF user space starts bottom-left).
        left: round(Math.min(x1, x2) / width),
        top: round((height - Math.max(y1, y2)) / height),
        width: round(Math.abs(x2 - x1) / width),
        height: round(Math.abs(y2 - y1) / height),
      };
    })
    .filter((link) => /^(https:|mailto:)/.test(link.href));

  writeFileSync(out('Naif-Lohani-Resume.svg'), svg);
  writeFileSync(out('Naif-Lohani-Resume.json'), JSON.stringify({ width, height, links }, null, 2) + '\n');
  console.log(`Rendered ${width}×${height} pt page with ${links.length} links.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
