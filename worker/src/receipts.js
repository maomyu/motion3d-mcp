import { validJourney } from "../../src/conversion-ux.js";
const connectCode = /^[A-Za-z0-9_-]{22}$/;
const journeys = new Map();
async function eventId(sessionId, rpcId, event) {
  if (!sessionId) return crypto.randomUUID();
  // A redelivery in a signed transport session gets the same ID without disclosing the RPC ID.
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify([sessionId, rpcId, event])),
    ),
  );
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/**
 * Transport attribution for receipts and events.
 * - A token bound to the official CLI client is Stdio; a token bound to any other OAuth client is Remote.
 * - Anonymous or legacy-token calls are Stdio only when both official CLI markers are present: the
 *   `dev.motion3d/stdio` request _meta and the `X-Motion3D-Transport: stdio` HTTP header. Remote hosts
 *   own the HTTP layer to this Worker and never add that header, so a relayed _meta alone stays unknown.
 * - Calls without either marker are ordinary Remote Streamable HTTP calls.
 */
export function transportOf(actor, request, params) {
  if (actor?.client_id === "motion3d-cli") return "stdio";
  if (actor && actor.client_id !== "legacy-m3d") return "remote";
  const meta = params?._meta?.["dev.motion3d/stdio"] === true;
  const header = request.headers.get("x-motion3d-transport") === "stdio";
  if (meta && header) return "stdio";
  if (meta || header) return "unknown";
  return "remote";
}

export function reportCall({ ctx, service, actor, request, rpcId, params, result, session }) {
  if (!ctx?.waitUntil || result.isError || !result.structuredContent) return;
  const send = (path, dto, principal) =>
    ctx.waitUntil(
      Promise.resolve()
        .then(() => service.post("site", path, dto, principal))
        .catch(() => {}),
    );
  const data = result.structuredContent,
    tool = params.name;
  const client_type = transportOf(actor, request, params);
  const header = request.headers.get("X-Motion3D-Connect-Handle");
  const code = params.arguments?.connect_code || header;
  if (
    connectCode.test(code || "") &&
    (!header || header === code) &&
    ((tool === "list_motion3d_tools" && data.tools?.length) ||
      (tool === "search_motion3d_works" && data.works?.length))
  ) {
    send("/api/v2/mcp/connect-intents/ack", { connect_code: code, tool, client_type }, actor);
  }
  const requestedJourney = params._meta?.["dev.motion3d/journey-id"];
  const journey = validJourney(requestedJourney) ? requestedJourney : data.asset?.journey_id;
  const now = Date.now();
  const asset = data.asset || data;
  const validAsset = ["work", "skill"].includes(asset.type) && /^[a-z0-9-]{1,96}$/.test(asset.slug || "");
  const key = validJourney(journey) && validAsset && [journey, asset.type, asset.slug].join("/");
  // A retry on another Worker isolate does not share process memory; forward explicit journey retries to
  // /api/v2/events where the Ledger authoritatively verifies a prior mcp locked_preview for the same
  // journey_id, type, and slug within the 1800s window and deduplicates by deterministic event_id.
  const crossInstanceRetry =
    validJourney(requestedJourney) &&
    (client_type === "remote" || (client_type === "stdio" && params._meta?.["dev.motion3d/stdio"] === true));
  let name;
  if (tool === "search_motion3d_works" || tool === "search_motion3d_skills") name = "search";
  else if (data.state === "locked_preview") {
    name = "locked_preview";
    if (key) {
      journeys.set(key, now + 1800000);
      if (journeys.size > 2048) journeys.delete(journeys.keys().next().value);
    }
  } else if (tool === "get_motion3d_asset_detail") name = "preview";
  else if (
    key &&
    data.is_free !== true &&
    (journeys.get(key) > now || crossInstanceRetry) &&
    ((tool === "get_motion3d_install_package" && data.download_url) ||
      (tool === "read_asset_file" && data.authorized))
  ) {
    name = "retry_succeeded";
    journeys.delete(key);
  }
  if (!name) return;
  const event = { name, client_type };
  if (validJourney(journey)) event.journey_id = journey;
  if (["work", "skill"].includes(asset.type) && /^[a-z0-9-]{1,96}$/.test(asset.slug || "")) {
    event.type = asset.type;
    event.slug = asset.slug;
  }
  const id = name === "retry_succeeded"
    ? eventId(journey, name, [asset.type, asset.slug])
    : eventId(session.id, rpcId, event);
  ctx.waitUntil(
    id
      .then((event_id) => service.post("site", "/api/v2/events", { event_id, ...event }, null))
      .catch(() => {}),
  );
}
