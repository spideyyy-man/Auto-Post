// Workspace-partitioned real-time event bus powering Server-Sent Events (SSE).
// Subscribers strictly receive events belonging to their verified active workspaceId.
export function createWorkspaceEventBus() {
  const channels = new Map();

  function subscribe(workspaceId, listener) {
    if (!channels.has(workspaceId)) channels.set(workspaceId, new Set());
    const set = channels.get(workspaceId);
    set.add(listener);
    return () => {
      set.delete(listener);
      if (!set.size) channels.delete(workspaceId);
    };
  }

  function publish(workspaceId, eventType, payload = {}) {
    const set = channels.get(workspaceId);
    if (!set || !set.size) return 0;
    const message = { type: eventType, at: Date.now(), workspaceId, ...payload };
    let count = 0;
    for (const listener of set) {
      try {
        listener(message);
        count++;
      } catch {}
    }
    return count;
  }

  function createSseResponse(workspaceId, signal) {
    const encoder = new TextEncoder();
    let unsubscribe = () => {};
    let keepalive = null;
    const stream = new ReadableStream({
      start(controller) {
        const send = evt => {
          try {
            controller.enqueue(encoder.encode(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`));
          } catch {}
        };
        send({ type: 'connected', workspaceId, at: Date.now() });
        unsubscribe = subscribe(workspaceId, send);
        keepalive = setInterval(() => {
          try { controller.enqueue(encoder.encode(': ping\n\n')); } catch {}
        }, 25_000);
        if (signal) {
          signal.addEventListener('abort', () => {
            clearInterval(keepalive);
            unsubscribe();
            try { controller.close(); } catch {}
          }, { once: true });
        }
      },
      cancel() {
        clearInterval(keepalive);
        unsubscribe();
      }
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      }
    });
  }

  return { subscribe, publish, createSseResponse };
}
