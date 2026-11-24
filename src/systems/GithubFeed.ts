import { crtConfig } from '../config/crt.config';

export interface GithubProfile {
  login: string;
  name: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  public_repos: number;
  followers: number;
  following: number;
  created_at: string;
  html_url: string;
  avatar_url: string;
}

export interface GithubRepo {
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  pushed_at: string;
  updated_at: string;
  html_url: string;
  fork: boolean;
}

export interface GithubEvent {
  type: string;
  repo: string;
  created_at: string;
}

export interface GithubActivity {
  type: string;
  repo: string;
  at: string;
  summary: string;
}

export interface GithubData {
  profile: GithubProfile | null;
  repos: GithubRepo[];
  events: GithubEvent[];
  activity: GithubActivity[];
  fetchedAt: number;
  source: 'network' | 'cache' | 'stale' | 'error';
  error?: string;
  rateRemaining?: number | null;
}

interface CacheEnvelope {
  at: number;
  data: GithubData;
}

const ACTIONS: Record<string, string> = {
  PushEvent: 'pushed to',
  PullRequestEvent: 'opened a pull request in',
  IssuesEvent: 'worked on an issue in',
  CreateEvent: 'created',
  WatchEvent: 'starred',
  ForkEvent: 'forked',
  ReleaseEvent: 'released',
  PublicEvent: 'made public',
  DeleteEvent: 'deleted a branch in',
};

/**
 * Public, unauthenticated GitHub REST API with a sessionStorage TTL.
 * Requests are collapsed, cached, and degrade to stale/offline data.
 */
export class GithubFeed {
  private inflight: Promise<GithubData> | null = null;
  private current: GithubData | null = null;
  private controller: AbortController | null = null;
  private readonly listeners = new Set<(data: GithubData) => void>();

  constructor(
    private readonly config = crtConfig.github,
  ) {}

  get last(): GithubData | null {
    return this.current;
  }

  onUpdate(listener: (data: GithubData) => void): () => void {
    this.listeners.add(listener);
    if (this.current) listener(this.current);
    return () => this.listeners.delete(listener);
  }

  async load(force = false): Promise<GithubData> {
    if (this.inflight) return this.inflight;
    if (!force) {
      const cached = this.readCache();
      if (cached && Date.now() - cached.at < this.config.cacheTtlMs) {
        const data = { ...cached.data, source: 'cache' as const };
        this.emit(data);
        return data;
      }
    }
    this.inflight = this.fetchAll().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async fetchAll(): Promise<GithubData> {
    this.controller?.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal;
    const base = this.config.apiBase;
    const user = encodeURIComponent(this.config.username);
    const headers = { Accept: 'application/vnd.github+json' };
    const cache = this.readCache();

    const [profileResult, reposResult, eventsResult] = await Promise.allSettled([
      this.fetchJson<GithubProfile>(`${base}/users/${user}`, signal, headers),
      this.fetchJson<GithubRepo[]>(
        `${base}/users/${user}/repos?sort=pushed&per_page=${this.config.repos}`,
        signal,
        headers,
      ),
      this.fetchJson<Array<{ type: string; repo: { name: string }; created_at: string }>>(
        `${base}/users/${user}/events/public?per_page=${this.config.events}`,
        signal,
        headers,
      ),
    ]);

    if (profileResult.status === 'rejected') {
      const reason = this.describeError(profileResult.reason);
      if (cache) {
        const stale: GithubData = { ...cache.data, source: 'stale', error: reason };
        this.emit(stale);
        return stale;
      }
      const error: GithubData = {
        profile: null,
        repos: [],
        events: [],
        activity: [],
        fetchedAt: Date.now(),
        source: 'error',
        error: reason,
      };
      this.emit(error);
      return error;
    }

    const profile = profileResult.value.data;
    const repos = reposResult.status === 'fulfilled' ? reposResult.value.data : [];
    const events: GithubEvent[] = eventsResult.status === 'fulfilled'
      ? eventsResult.value.data.map(({ type, repo, created_at }) => ({ type, repo: repo.name, created_at }))
      : [];
    const rateRemaining =
      profileResult.value.rateRemaining ??
      (reposResult.status === 'fulfilled' ? reposResult.value.rateRemaining : null) ??
      null;

    const activity: GithubActivity[] = events.slice(0, this.config.events).map((event) => ({
      type: event.type,
      repo: event.repo,
      at: event.created_at,
      summary: `${ACTIONS[event.type] ?? 'updated'} ${event.repo}`,
    }));
    if (activity.length === 0) {
      for (const repo of repos) {
        activity.push({
          type: 'PushEvent',
          repo: repo.full_name,
          at: repo.pushed_at || repo.updated_at,
          summary: `last push to ${repo.full_name}`,
        });
        if (activity.length >= this.config.events) break;
      }
    }

    const data: GithubData = {
      profile,
      repos,
      events,
      activity,
      fetchedAt: Date.now(),
      source: 'network',
      rateRemaining,
    };
    this.writeCache(data);
    this.emit(data);
    return data;
  }

  private async fetchJson<T>(
    url: string,
    signal: AbortSignal,
    headers: Record<string, string>,
  ): Promise<{ data: T; rateRemaining: number | null }> {
    const timeout = new AbortController();
    const timer = window.setTimeout(() => timeout.abort(), this.config.requestTimeoutMs);
    const composite = this.anySignal([signal, timeout.signal]);
    try {
      const response = await fetch(url, { headers, signal: composite, credentials: 'omit', cache: 'no-store' });
      if (!response.ok) {
        if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
          throw new Error('GitHub rate limit reached (60 requests/hour). Try again later.');
        }
        if (response.status === 404) throw new Error(`GitHub user "${this.config.username}" was not found.`);
        throw new Error(`GitHub API responded with ${response.status}.`);
      }
      const remaining = response.headers.get('x-ratelimit-remaining');
      return {
        data: (await response.json()) as T,
        rateRemaining: remaining === null ? null : Number(remaining),
      };
    } finally {
      window.clearTimeout(timer);
    }
  }

  private anySignal(signals: AbortSignal[]): AbortSignal {
    if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
    const controller = new AbortController();
    for (const signal of signals) {
      if (signal.aborted) {
        controller.abort();
        break;
      }
      signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    return controller.signal;
  }

  private get cacheKey(): string {
    return `${this.config.cacheKeyPrefix}v2:${this.config.username}`;
  }

  private describeError(error: unknown): string {
    if (error instanceof DOMException && error.name === 'AbortError') return 'GitHub request timed out.';
    if (error instanceof Error) return error.message;
    return 'GitHub is unreachable.';
  }

  private readCache(): CacheEnvelope | null {
    try {
      const raw = window.sessionStorage.getItem(this.cacheKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CacheEnvelope;
      if (typeof parsed.at !== 'number' || !parsed.data) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private writeCache(data: GithubData): void {
    try {
      const envelope: CacheEnvelope = { at: Date.now(), data: { ...data, source: 'cache' } };
      window.sessionStorage.setItem(this.cacheKey, JSON.stringify(envelope));
    } catch {
      // Storage can be disabled in private modes; caching is optional.
    }
  }

  private emit(data: GithubData): void {
    this.current = data;
    for (const listener of this.listeners) listener(data);
  }

  dispose(): void {
    this.controller?.abort();
    this.listeners.clear();
    this.inflight = null;
  }
}
