import { describe, expect, test } from "bun:test";
import { bus, channel } from "../worker-events";
import { sseResponse } from "../util/sse";
import type { ApiStep } from "./repo";
import { startRunEventStream, type RunEventReplay } from "./run-events-stream";

const DEADLINE_MS = 1_000;
const encoder = new TextDecoder();

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function beforeDeadline<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("test deadline exceeded")), DEADLINE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readToEnd(reader: {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
}): Promise<string> {
  let body = "";
  while (true) {
    const result = await beforeDeadline(reader.read());
    if (result.done) return body;
    if (result.value) body += encoder.decode(result.value, { stream: true });
  }
}

function responseFor(replay: RunEventReplay): {
  controller: AbortController;
  response: Response;
} {
  const controller = new AbortController();
  const response = sseResponse(
    { signal: controller.signal, heartbeatMs: 60_000 },
    (stream) => startRunEventStream(stream, "run-1", -1, replay),
  );
  return { controller, response };
}

function step(id: string, idx: number): ApiStep {
  return {
    id,
    run_id: "run-1",
    idx,
    kind: "task",
    label: id,
    chip: null,
    code_json: null,
    created_at: "2026-12-01T00:00:00.000Z",
  };
}

function replayWith(overrides: Partial<RunEventReplay> = {}): RunEventReplay {
  return {
    steps: async () => [],
    nativeFrames: async () => [],
    run: async () => ({ status: "running" }),
    ...overrides,
  };
}

async function expectReplayFailure(
  replay: RunEventReplay,
): Promise<void> {
  const errors: unknown[][] = [];
  const unhandled: unknown[] = [];
  const originalError = console.error;
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  process.on("unhandledRejection", onUnhandled);

  try {
    const { response } = responseFor(replay);
    const reader = response.body!.getReader();
    await readToEnd(reader);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(errors).toHaveLength(1);
    expect(String(errors[0]![0])).toContain("[run-events] stream run-1 failed:");
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    console.error = originalError;
  }
}

describe("run event stream", () => {
  test("closes and handles the rejection when step replay fails", async () => {
    await expectReplayFailure(replayWith({
      steps: async () => {
        throw new Error("step replay failed");
      },
    }));
  });

  test("closes and handles the rejection when native replay fails", async () => {
    await expectReplayFailure(replayWith({
      nativeFrames: async () => {
        throw new Error("native replay failed");
      },
    }));
  });

  test("closes without logging when the live queue exceeds 20,000 events", async () => {
    const pendingSteps = deferred<ApiStep[]>();
    const errors: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };

    try {
      const { response } = responseFor(replayWith({ steps: () => pendingSteps.promise }));
      const reader = response.body!.getReader();
      const liveStep = step("live", 0);
      for (let i = 0; i < 20_001; i++) {
        bus.emit(channel("run-1"), { type: "step", step: liveStep });
      }
      pendingSteps.resolve([]);

      await readToEnd(reader);
      expect(errors).toEqual([]);
    } finally {
      console.error = originalError;
    }
  });

  test("keeps the stream open when the live queue holds exactly 20,000 events", async () => {
    const pendingSteps = deferred<ApiStep[]>();
    const { controller, response } = responseFor(replayWith({ steps: () => pendingSteps.promise }));
    const reader = response.body!.getReader();
    const liveStep = step("live", 0);
    for (let i = 0; i < 20_000; i++) {
      bus.emit(channel("run-1"), { type: "step", step: liveStep });
    }
    pendingSteps.resolve([]);

    const opening = await beforeDeadline(reader.read());
    expect(opening.done).toBe(false);
    const event = await beforeDeadline(reader.read());
    expect(event.done).toBe(false);

    const pendingRead = reader.read();
    let readSettled = false;
    void pendingRead.then(() => {
      readSettled = true;
    });
    await beforeDeadline(new Promise<void>((resolve) => setTimeout(resolve, 20)));
    expect(readSettled).toBe(false);

    controller.abort();
    expect((await beforeDeadline(pendingRead)).done).toBe(true);
  });

  test("replays steps in order, sends done, and closes for a completed run", async () => {
    const first = step("step-1", 0);
    const second = step("step-2", 1);
    const { response } = responseFor(replayWith({
      steps: async () => [first, second],
      run: async () => ({ status: "completed" }),
    }));

    const body = await readToEnd(response.body!.getReader());
    const firstFrame = `event: step\ndata: ${JSON.stringify(first)}\n\n`;
    const secondFrame = `event: step\ndata: ${JSON.stringify(second)}\n\n`;
    const doneFrame = "event: done\ndata: {\"id\":\"run-1\",\"status\":\"completed\"}\n\n";
    expect(body.indexOf(firstFrame)).toBeGreaterThanOrEqual(0);
    expect(body.indexOf(secondFrame)).toBeGreaterThan(body.indexOf(firstFrame));
    expect(body.indexOf(doneFrame)).toBeGreaterThan(body.indexOf(secondFrame));
  });
});
