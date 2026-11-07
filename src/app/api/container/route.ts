import { parseCommand } from "@/server/command";
import { ActionRefused } from "@/server/controller";
import { guardMutation, json, readJsonBody } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const denied = await guardMutation(req);
  if (denied) return denied;

  const rt = getRuntime();
  if ("configError" in rt) return json(503, { error: { kind: "config", message: rt.configError, hint: "Fix the environment variables and redeploy." } });

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;
  const command = parseCommand(body.value);
  if (!command) {
    return json(400, { error: { kind: "invalid_request", message: "Unknown or malformed action.", hint: "" } });
  }

  try {
    const state =
      command.action === "start"
        ? await rt.controller.start()
        : command.action === "stop"
          ? await rt.controller.stop(command.deploymentId)
          : await rt.controller.acknowledge(command.operationId);
    return json(200, state);
  } catch (err) {
    if (err instanceof ActionRefused) {
      return json(err.status, { error: err.view, state: await rt.controller.getState() });
    }
    throw err;
  }
}
