interface HealthResponse {
  service: "MELKMAN";
  status: "ok";
  version: string;
}

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: jsonHeaders
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({
        service: "MELKMAN",
        description: "Telegram-first real estate operations platform",
        status: "initial"
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      const body: HealthResponse = {
        service: "MELKMAN",
        status: "ok",
        version: "0.1.0"
      };
      return json(body);
    }

    if (url.pathname === "/telegram/webhook") {
      return json({ error: "Telegram webhook is not configured yet" }, 501);
    }

    return json({ error: "Not found" }, 404);
  }
} satisfies ExportedHandler;
