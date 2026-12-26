// One worker behind a promise. Aborting a call ends the worker; the next call
// starts a fresh one.

import { Say } from "@/lib/say";

type JobMap<J> = { [K in keyof J]: { in: unknown; out: unknown } };

export function workerClient<J extends JobMap<J>>(make: () => Worker) {
  let worker: Worker | null = null;
  let busy = false;
  let nextId = 1;

  const warm = () => {
    if (worker) return worker;
    const w = make();
    worker = w;
    // one that failed to load would swallow the next call: drop it, so that call tries again
    w.addEventListener("error", () => {
      if (worker === w) worker = null;
    });
    return w;
  };

  function call<K extends keyof J>(job: K, args: J[K]["in"], signal?: AbortSignal, onStep?: (done: number, total: number) => void): Promise<J[K]["out"]> {
    const { promise, resolve, reject } = Promise.withResolvers<J[K]["out"]>();
    if (signal?.aborted) {
      reject(new DOMException("Stopped", "AbortError"));
      return promise;
    }
    // Cancelling a job terminates its worker. Overlapping jobs need separate workers.
    const shared = !busy;
    const w = shared ? warm() : make();
    if (shared) busy = true;
    const id = nextId++;
    const finish = () => {
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      if (shared) busy = false;
      else w.terminate();
    };
    const kill = (why: Error) => {
      finish();
      if (shared) w.terminate();
      if (worker === w) worker = null;
      reject(why);
    };
    const onAbort = () => kill(new DOMException("Stopped", "AbortError"));
    const onError = (e: ErrorEvent) => kill(new Error(e.message || "failed to load the worker"));
    const onMessage = ({ data }: MessageEvent) => {
      if (data.id !== id) return;
      if (data.total) return onStep?.(data.done, data.total);
      finish();
      if (data.error) reject(new (data.say ? Say : Error)(data.error));
      else resolve(data.result);
    };
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    signal?.addEventListener("abort", onAbort);
    w.postMessage({ id, job, args });
    return promise;
  }

  return { call, warm };
}
