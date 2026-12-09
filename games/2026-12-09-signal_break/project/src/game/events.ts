// Typed pub/sub bus (pattern: Kinema core/EventBus). Systems talk through it instead of
// holding references to each other. A game adds its own events by extending EventMap:
//   declare module "../game/events" { interface EventMap { "enemy:died": { id: number } } }

export interface EventMap {
  "level:loading": { name: string; progress: number };
  "level:loaded": { name: string };
  "level:unloaded": { name: string };
  "game:paused": { paused: boolean };
  "debug:freecam": { on: boolean };
  "net:status": { state: string; detail?: string };
  /** A link to another peer is open (host: a joiner; client: the host). */
  "net:peer_joined": { peer: number };
  "net:peer_left": { peer: number };
  /** The session ended (left, host gone, server lost). */
  "net:ended": { reason: string };
}

type Listener<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof EventMap, Set<Listener<never>>>();
  /** Every event name emitted, for event recording. */
  onAny: ((name: string, payload: unknown) => void) | null = null;

  /** Returns the unsubscribe function. */
  on<K extends keyof EventMap>(event: K, fn: Listener<EventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as Listener<never>);
    return () => set.delete(fn as Listener<never>);
  }

  emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
    this.onAny?.(event, payload);
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        (fn as Listener<EventMap[K]>)(payload);
      } catch (err) {
        console.error(`[events] listener of "${String(event)}" threw:`, err);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
