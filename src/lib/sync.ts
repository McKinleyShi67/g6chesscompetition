import type { TournamentState } from '../types/tournament';

const STORAGE_KEY = 'g6-chess-tournament-state-v1';
const CHANNEL_NAME = 'g6-chess-sync';

export const CLIENT_ID = `client-${Math.random().toString(36).slice(2, 10)}`;

export interface AuthStatus {
  protected: boolean;
  authorized: boolean;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  try {
    const res = await fetch('/api/auth/status', { cache: 'no-store' });
    if (!res.ok) return { protected: false, authorized: true };
    return (await res.json()) as AuthStatus;
  } catch {
    return { protected: false, authorized: true };
  }
}

export async function loginArbiter(passcode: string): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function logoutArbiter(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore
  }
}

export function loadLocalState(): TournamentState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as TournamentState;
  } catch {
    return null;
  }
}

export function saveLocalState(state: TournamentState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export async function fetchServerState(): Promise<TournamentState | null> {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { state: TournamentState | null };
    return data.state ?? null;
  } catch {
    return null;
  }
}

export async function pushServerState(
  state: TournamentState,
  onUnauthorized?: () => void
): Promise<void> {
  try {
    const res = await fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
    if (res.status === 401 && onUnauthorized) {
      onUnauthorized();
    }
  } catch {
    // Offline fallback still works via BroadcastChannel + localStorage
  }
}

export function createSyncBridge(
  onIncomingState: (incoming: TournamentState) => void,
  onUnauthorized?: () => void
) {
  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev: MessageEvent<TournamentState>) => {
      if (ev.data && ev.data.lastClientId !== CLIENT_ID) {
        onIncomingState(ev.data);
      }
    };
  }

  const onStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY && ev.newValue) {
      try {
        const parsed = JSON.parse(ev.newValue) as TournamentState;
        if (parsed.lastClientId !== CLIENT_ID) {
          onIncomingState(parsed);
        }
      } catch {
        // Ignore malformed
      }
    }
  };
  window.addEventListener('storage', onStorage);

  let eventSource: EventSource | null = null;
  if (typeof EventSource !== 'undefined') {
    eventSource = new EventSource('/api/events');
    eventSource.addEventListener('state', (ev: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(ev.data) as TournamentState;
        if (parsed.lastClientId !== CLIENT_ID) {
          onIncomingState(parsed);
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });
  }

  const publish = (state: TournamentState) => {
    saveLocalState(state);
    if (channel) {
      try {
        channel.postMessage(state);
      } catch {
        // Ignore closed channel
      }
    }
    void pushServerState(state, onUnauthorized);
  };

  const cleanup = () => {
    window.removeEventListener('storage', onStorage);
    channel?.close();
    eventSource?.close();
  };

  return { publish, cleanup };
}
