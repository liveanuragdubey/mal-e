// Test helpers for this slice: a recording analytics sink.
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed } from '../../analytics/core/gate';

export type Sent = { name: string; params: Record<string, unknown> };

/** Turns analytics on with a recording sink; await it before firing events. */
export async function recordEvents(): Promise<Sent[]> {
  __resetForTest();
  const sent: Sent[] = [];
  __setSinkForTest({ start: async () => true, send: (name, params) => void sent.push({ name, params }), stop: () => {} });
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
  return sent;
}

export function resetEvents(): void {
  __resetForTest();
}
