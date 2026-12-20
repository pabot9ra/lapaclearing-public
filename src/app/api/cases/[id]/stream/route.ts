import { NextRequest } from "next/server";
import { getCaseById } from "@/lib/db";
import { jsonError } from "@/lib/schemas";
import { subscribeCase, type CaseSseEvent } from "@/lib/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const caseId = Number.parseInt(id, 10);
  if (!Number.isInteger(caseId) || caseId <= 0 || String(caseId) !== id) {
    return jsonError(400, "Некорректный идентификатор кейса");
  }

  const initialCase = getCaseById(caseId);
  if (!initialCase) {
    return jsonError(404, "Кейс не найден");
  }

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          doCleanup();
        }
      };

      const sendEvent = (event: CaseSseEvent) => {
        safeEnqueue(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      };

      const unsubscribe = subscribeCase(caseId, (event) => {
        sendEvent(event);
      });

      const heartbeat = setInterval(() => {
        safeEnqueue(": heartbeat\n\n");
      }, 15_000);

      const doCleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      cleanup = doCleanup;
      request.signal.addEventListener("abort", doCleanup, { once: true });

      // Immediately send full snapshot on connect
      sendEvent({
        type: "snapshot",
        case_id: caseId,
        version: initialCase.version,
        case_data: initialCase,
        timestamp: new Date().toISOString(),
      });
    },
    cancel() {
      if (cleanup) {
        cleanup();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
