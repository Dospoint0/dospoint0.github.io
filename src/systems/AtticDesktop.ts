import '../styles/desktop.css';
import { GithubFeed } from './GithubFeed';

const destinations = {
  GitHub: 'https://github.com/Dospoint0',
  LinkedIn: 'https://www.linkedin.com/in/naif-lohani-201076259',
  Scheduler: 'https://dospoint0.github.io/scheduler/',
} as const;
type Page = 'Desktop' | 'Contact me' | keyof typeof destinations;

function button(text: string, action: () => void, label = text): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = text;
  control.setAttribute('aria-label', label);
  control.addEventListener('click', action);
  return control;
}

function external(url: string, title: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = title;
  link.setAttribute('aria-label', title + ' (opens in a new tab)');
  return link;
}

function mailEndpoint(): string | null {
  const configured = (
    import.meta.env.VITE_MAIL_ENDPOINT ?? 'https://forms.formward.eu/f/a23fb20e-d08f-429d-836c-08fe61929003'
  ).trim();
  if (!configured) return null;
  try {
    const url = new URL(configured, location.href);
    if (url.username || url.password) return null;
    if (url.protocol === 'https:' || (url.origin === location.origin && location.hostname === 'localhost'))
      return url.href;
  } catch {
    /* Invalid configuration leaves delivery offline. */
  }
  return null;
}

// Bitmaps keep the four launchers legible at the native terminal resolution.
const icons = {
  GitHub: ['00111100', '01111110', '11000011', '10100101', '10111101', '10011001', '01100110', '00100100'],
  LinkedIn: ['11111111', '10000001', '10100001', '10000001', '10101101', '10101011', '10101011', '11111111'],
  'Contact me': [
    '00000000',
    '11111111',
    '11000011',
    '10100101',
    '10011001',
    '10000001',
    '11111111',
    '00000000',
  ],
  Scheduler: ['00100100', '11111111', '10000001', '11111111', '10101001', '10010101', '10101001', '11111111'],
} as const;

function icon(page: keyof typeof icons): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#b3bd99';
  icons[page].forEach((row, y) =>
    [...row].forEach((pixel, x) => {
      if (pixel === '1') ctx.fillRect(x, y, 1, 1);
    }),
  );
  return canvas;
}

export class AtticDesktop {
  private readonly display = document.createElement('section');
  private readonly body = document.createElement('div');
  private readonly toolbar = document.createElement('nav');
  private readonly title = document.createElement('strong');
  private readonly form = document.createElement('form');
  private readonly endpoint = mailEndpoint();
  private readonly github = new GithubFeed();
  private readonly email = import.meta.env.VITE_BUSINESS_EMAIL?.trim() || '';
  private page: Page = 'Desktop';
  private sending = false;
  private request?: AbortController;

  constructor(private readonly host: HTMLElement) {
    this.display.className = 'crt-terminal';
    this.display.setAttribute('aria-label', 'Attic computer');
    this.display.tabIndex = -1;
    const bar = document.createElement('header');
    bar.className = 'crt-menubar';
    const device = document.createElement('span');
    device.textContent = 'ATTIC OS';
    bar.append(device, this.title);
    this.toolbar.className = 'crt-toolbar';
    this.toolbar.setAttribute('aria-label', 'Desktop navigation');
    this.body.className = 'crt-content';
    this.display.append(bar, this.toolbar, this.body);
    this.host.append(this.display);
    this.prepareMail();
    this.close();
  }

  open(): void {
    this.page = 'Desktop';
    this.host.hidden = false;
    this.display.classList.remove('crt-powered');
    void this.display.offsetWidth;
    this.display.classList.add('crt-powered');
    this.render();
  }

  close(): void {
    this.host.hidden = true;
    this.body.replaceChildren();
  }

  closeWindow(): boolean {
    if (this.host.hidden || this.page === 'Desktop') return false;
    this.navigate('Desktop');
    return true;
  }

  dispose(): void {
    this.close();
    this.github.dispose();
    this.request?.abort();
    this.display.remove();
  }

  private navigate(page: Page): void {
    this.page = page;
    this.render();
  }

  private render(): void {
    const page = this.page;
    this.title.textContent = page === 'Desktop' ? 'Desktop' : page;
    this.toolbar.replaceChildren();
    this.body.replaceChildren();
    this.toolbar.hidden = page === 'Desktop';
    if (!this.toolbar.hidden) {
      this.toolbar.append(button('Desktop', () => this.closeWindow(), 'Close window to desktop'));
    }
    if (page === 'Desktop') {
      const desk = document.createElement('div');
      desk.className = 'crt-launchers';
      for (const name of ['GitHub', 'LinkedIn', 'Contact me', 'Scheduler'] as const) {
        const launcher = button(name, () => this.navigate(name));
        launcher.prepend(icon(name));
        desk.append(launcher);
      }
      this.body.append(desk);
    } else if (page === 'Contact me') {
      this.body.append(this.form);
    } else {
      const card = document.createElement('article');
      card.className = 'crt-profile';
      const title = document.createElement('h2');
      title.textContent = { GitHub: 'Dospoint0', LinkedIn: 'Naif Lohani', Scheduler: 'Scheduler' }[page];
      const info = document.createElement('p');
      info.textContent = page === 'Scheduler' ? 'Scheduling website' : page + ' profile shortcut';
      card.append(icon(page), info, title, external(destinations[page], 'Visit ' + page));
      if (page === 'GitHub') this.addActivity(card);
      this.body.append(card);
    }
    this.body.scrollTop = 0;
    this.display.focus({ preventScroll: true });
  }

  private addActivity(card: HTMLElement): void {
    const output = document.createElement('div');
    output.className = 'crt-activity';
    output.setAttribute('aria-live', 'polite');
    const load = button('Load public activity', async () => {
      load.disabled = true;
      output.textContent = 'Contacting GitHub…';
      try {
        const data = await this.github.load();
        if (data.source === 'error') {
          output.textContent = data.error || 'Public activity is unavailable.';
          return;
        }
        output.replaceChildren();
        const heading = document.createElement('strong');
        heading.textContent = data.source === 'stale' ? 'Public activity (cached)' : 'Public activity';
        const items = document.createElement('ul');
        for (const activity of data.activity.slice(0, 3)) {
          const item = document.createElement('li');
          item.textContent = activity.summary;
          items.append(item);
        }
        output.append(heading, items);
        if (data.repos.length) {
          const repos = document.createElement('p');
          repos.textContent =
            'Recent repositories · ' +
            data.repos
              .slice(0, 2)
              .map((repo) => repo.name)
              .join(', ');
          output.append(repos);
        }
        if (!items.childElementCount) items.textContent = 'No recent activity available.';
        load.hidden = true;
      } catch {
        output.textContent = 'Public activity is unavailable.';
      } finally {
        load.disabled = false;
      }
    });
    card.append(load, output);
  }

  private prepareMail(): void {
    const form = this.form;
    form.className = 'crt-mail';
    form.innerHTML = `
      <label>Name<input name="name" autocomplete="name" maxlength="80" required></label>
      <label>Reply email<input name="email" type="email" autocomplete="email" maxlength="140" required></label>
      <label>Message<textarea name="message" minlength="10" maxlength="2000" rows="3" required></textarea></label>
      <label class="crt-trap" aria-hidden="true">Leave empty<input name="_gotcha" tabindex="-1" autocomplete="off"></label>
      <p class="crt-mail-status" role="status" aria-live="polite"></p>
      <div class="crt-mail-actions"><button type="submit">Send inquiry</button></div>`;
    const send = form.querySelector<HTMLButtonElement>('button')!;
    const status = form.querySelector<HTMLElement>('[role="status"]')!;
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement;
    const payload = () => ({
      name: field('name').value.trim(),
      email: field('email').value.trim(),
      message: field('message').value.trim(),
      _gotcha: field('_gotcha').value,
    });
    for (const key of ['name', 'message']) {
      const input = field(key);
      input.addEventListener('input', () => {
        input.setCustomValidity(
          input.value.trim().length < (key === 'message' ? 10 : 1)
            ? key === 'message'
              ? 'Write at least 10 characters.'
              : 'Enter your name.'
            : '',
        );
      });
    }
    if (!this.endpoint) {
      form.prepend(status);
      send.disabled = true;
      status.textContent = 'Direct delivery is currently offline.';
    }
    if (/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(this.email)) {
      const draft = document.createElement('a');
      draft.textContent = 'Open email draft';
      draft.href = 'mailto:' + this.email;
      draft.addEventListener('click', (event) => {
        if (!form.reportValidity()) {
          event.preventDefault();
          return;
        }
        const values = payload();
        const query = new URLSearchParams({
          subject: 'Portfolio inquiry from ' + values.name,
          body: values.message + '\n\nReply to ' + values.email,
        });
        draft.href = 'mailto:' + this.email + '?' + query.toString().replaceAll('+', '%20');
        status.textContent = 'Send the draft from your email app.';
      });
      form.querySelector('.crt-mail-actions')!.append(draft);
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (this.sending || !this.endpoint || !form.reportValidity()) return;
      const values = payload();
      if (values._gotcha || !values.name || values.message.length < 10) {
        status.textContent = 'Check the name and message fields.';
        return;
      }
      this.sending = send.disabled = true;
      const request = new AbortController();
      this.request = request;
      const timeout = window.setTimeout(() => request.abort(), 15000);
      status.textContent = 'Sending inquiry…';
      try {
        const response = await fetch(this.endpoint, {
          method: 'POST',
          credentials: 'omit',
          redirect: 'error',
          signal: request.signal,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(values),
        });
        if (response.status === 429) {
          status.textContent = 'Too many requests. Please try again later.';
          return;
        }
        if (!response.ok || (await response.json()).ok !== true) throw new Error('Unconfirmed');
        status.textContent = 'The mail service accepted your inquiry.';
        // Retain any edits made while the request was in flight.
        if (JSON.stringify(values) === JSON.stringify(payload())) form.reset();
      } catch {
        status.textContent = 'Delivery could not be confirmed. Your draft is here.';
      } finally {
        clearTimeout(timeout);
        this.sending = send.disabled = false;
        this.request = undefined;
      }
    });
  }
}
