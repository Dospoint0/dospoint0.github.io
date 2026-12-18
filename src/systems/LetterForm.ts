import site from '../config/site.json';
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

export class LetterForm {
  private readonly endpoint = mailEndpoint();
  private readonly email = import.meta.env.VITE_BUSINESS_EMAIL?.trim() || '';
  private request?: AbortController;
  private readonly listeners = new AbortController();
  private sending = false;

  dispose() {
    this.listeners.abort();
    this.request?.abort();
  }

  constructor(form: HTMLFormElement) {
    const opts = { signal: this.listeners.signal };
    form.className = 'letter-form';
    form.innerHTML = `
      <label><span data-field="name"></span><input name="name" autocomplete="name" maxlength="80" required></label>
      <label><span data-field="email"></span><input name="email" type="email" autocomplete="email" maxlength="140" required></label>
      <label><span data-field="message"></span><textarea name="message" minlength="10" maxlength="2000" rows="3" required></textarea></label>
      <label class="letter-trap" aria-hidden="true"><span data-field="trap"></span><input name="_gotcha" tabindex="-1" autocomplete="off"></label>
      <p class="letter-status" role="status" aria-live="polite"></p>
      <div class="letter-actions"><button type="submit"></button></div>`;
    const send = form.querySelector<HTMLButtonElement>('button')!;
    for (const field of ['name', 'email', 'message', 'trap'] as const) {
      form.querySelector(`[data-field="${field}"]`)!.textContent = site.mail[field];
    }
    send.textContent = site.mail.send;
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
              ? site.mail.messageRequired
              : site.mail.nameRequired
            : '',
        );
      }, opts);
    }
    if (!this.endpoint) {
      form.prepend(status);
      send.disabled = true;
      status.textContent = site.mail.offline;
    }
    if (/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(this.email)) {
      const draft = document.createElement('a');
      draft.textContent = site.mail.draft;
      draft.href = 'mailto:' + this.email;
      draft.addEventListener('click', (event) => {
        if (!form.reportValidity()) {
          event.preventDefault();
          return;
        }
        const values = payload();
        const query = new URLSearchParams({
          subject: site.mail.subject + values.name,
          body: values.message + '\n\n' + site.mail.reply + ' ' + values.email,
        });
        draft.href = 'mailto:' + this.email + '?' + query.toString().replaceAll('+', '%20');
        status.textContent = site.mail.sendDraft;
      }, opts);
      form.querySelector('.letter-actions')!.append(draft);
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (this.sending || !this.endpoint || !form.reportValidity()) return;
      const values = payload();
      if (values._gotcha || !values.name || values.message.length < 10) {
        status.textContent = site.mail.invalid;
        return;
      }
      this.sending = send.disabled = true;
      const request = new AbortController();
      this.request = request;
      const timeout = window.setTimeout(() => request.abort(), 15000);
      status.textContent = site.mail.sending;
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
          status.textContent = site.mail.limit;
          return;
        }
        if (!response.ok || (await response.json()).ok !== true) throw new Error('Unconfirmed');
        if (this.listeners.signal.aborted) return;
        status.textContent = site.mail.success;
        // Retain any edits made while the request was in flight.
        if (JSON.stringify(values) === JSON.stringify(payload())) form.reset();
      } catch {
        status.textContent = site.mail.failed;
      } finally {
        clearTimeout(timeout);
        this.sending = send.disabled = false;
        this.request = undefined;
      }
    }, opts);
  }
}
