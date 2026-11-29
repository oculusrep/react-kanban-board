// Stateless MCP server over Streamable HTTP (JSON responses, no SSE), same shape as Wardrobe's.
// Spec: https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http
// Auth happens before this: OAuthProvider only lets requests with a valid access token through,
// and index.ts resolves the token to a household member (ctx.user).
import {
  CONTAINER_TYPES, Ctx, InputError, addItems, deleteItem, findItem, itemHistory, listContainerContents,
  listLocation, moveContainer, moveItem, photosFor, resolveSubject,
} from './db';
import { UPLOAD_LINK_MINUTES, makeUploadLink } from './upload';

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'household-inventory', title: 'Household Inventory', version: '0.1.0' };

const INSTRUCTIONS = `Where things are in one house, shared by the household. Locations are a room plus an optional spot ("Left bedroom › closet attic", "Basement utility room"). Containers (boxes, bins, shelves, drawers...) sit at a location; box names match their printed label ("Camping", "International Travel"). Items are in a container or loose at a location.
- Names are matched forgivingly: pass what the person said ("the camping box", "utility room", "rain jackets"); don't look up ids first.
- "I'm putting X in the Y box in the Z": call add_items once with items, container and location. Missing containers/locations are created. If the item already exists somewhere else and they're moving it, use move_item instead.
- "Where is X?" / "Where are the passports?": find_item. Answer with the container and the location.
- Voice: act right away without asking to confirm adds or moves, then reply in one short sentence using the summary field (e.g. "Done, rain jackets are in the Camping box in the basement utility room."). Ask a question only when a tool returns an error with candidates (ambiguous name) or asks where a new container lives.
- delete_item removes an item from the inventory: confirm first unless the person clearly said to delete or throw it out.
- Photos: you can't pass chat photos to this server. add_photo returns a one-tap upload link: show it as a clickable link (in voice, say it's in the chat). get_photos shows stored photos.
- Every add, move and delete is logged with who did it; item_history shows it.`;

type Json = Record<string, unknown>;
const RAW_CONTENT = Symbol('rawContent');

export interface McpCtx extends Ctx {
  photos: R2Bucket;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  annotations: Json;
  run: (ctx: McpCtx, args: Json) => Promise<unknown>;
}

const str = (description: string) => ({ type: 'string', description });
const locationProps = {
  location: str('Where, as said: "Basement utility room", "left bedroom closet attic", "garage shelves". Matched to an existing location or created.'),
  room: str('Optional, instead of location when creating a new place: the room, e.g. "Left bedroom"'),
  spot: str('Optional, with room: the spot in it, e.g. "closet attic", "under the bed"'),
};
const itemRef = {
  item: str('Item name as said, e.g. "rain jackets"'),
  item_id: str('Exact item id, when known (e.g. after an ambiguous match)'),
};
const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const TOOLS: Tool[] = [
  {
    name: 'add_items',
    title: 'Add items',
    description:
      'Record items being put somewhere: in a container (box/bin/shelf/drawer...) and/or loose at a location. ' +
      'Creates the container or location if it does not exist yet (a new container needs a location). ' +
      'Example: "I\'m putting the rain jackets in the Camping box in the basement utility room" -> items=["rain jackets"], container="Camping", location="Basement utility room". ' +
      'Items already recorded in the same place are not duplicated. Returns a one-sentence summary to read back.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          description: 'Item names (strings), or objects with name, optional notes and quantity',
          anyOf: [
            { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { name: { type: 'string' }, notes: { type: 'string' }, quantity: { type: 'integer', minimum: 0 } }, required: ['name'] }] } },
            { type: 'string' },
          ],
        },
        container: str('Container name/label, e.g. "Camping" or "the camping box". Omit for items loose at a location.'),
        container_id: str('Exact container id, instead of container'),
        container_type: { type: 'string', description: `Type for a NEW container (default box). Common: ${CONTAINER_TYPES.join(', ')}` },
        ...locationProps,
        allow_duplicates: { type: 'boolean', description: 'true = add even if an item with the same name is already in that place', default: false },
      },
      required: ['items'],
    },
    annotations: write,
    run: (ctx, a) => addItems(ctx, a),
  },
  {
    name: 'move_item',
    title: 'Move item',
    description:
      'Move one existing item to another container or location (creates the destination if new). ' +
      'Example: "I moved the neck pillows to the Camping box" -> item="neck pillows", to_container="Camping". ' +
      'If several items match, the error lists them with where each is: ask which, then pass item_id.',
    inputSchema: {
      type: 'object',
      properties: {
        ...itemRef,
        from: str('Optional: where it is now, to tell same-named items apart ("the batteries in the garage")'),
        to_container: str('Destination container name/label'),
        to_container_id: str('Destination container id'),
        container_type: str('Type for a NEW destination container (default box)'),
        to_location: str('Destination location; or where a NEW destination container is kept. Omit to_container to leave the item loose there.'),
        room: locationProps.room,
        spot: locationProps.spot,
      },
    },
    annotations: write,
    run: (ctx, a) => moveItem(ctx, a),
  },
  {
    name: 'move_container',
    title: 'Move container',
    description: 'Move a whole container (and everything in it) to another location, e.g. "I took the Camping box up to the garage". Creates the location if new.',
    inputSchema: {
      type: 'object',
      properties: {
        container: str('Container name/label as said, e.g. "Camping box"'),
        container_id: str('Exact container id'),
        to_location: str('Where it is now kept'),
        room: locationProps.room,
        spot: locationProps.spot,
      },
    },
    annotations: write,
    run: (ctx, a) => moveContainer(ctx, a),
  },
  {
    name: 'find_item',
    title: 'Find item',
    description:
      'Fuzzy search for where something is: "passports", "rain jacket", "xmas lights". Tolerates plurals, typos and partial words. ' +
      'Returns matching items with their container and location, plus containers/locations whose names match. Try other words (synonyms) if nothing matches.',
    inputSchema: { type: 'object', properties: { query: str('What to look for'), limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } }, required: ['query'] },
    annotations: ro,
    run: (ctx, a) => findItem(ctx, a),
  },
  {
    name: 'list_container_contents',
    title: 'List container contents',
    description: 'What is in one container, e.g. "what\'s in the International Travel box?"',
    inputSchema: { type: 'object', properties: { container: str('Container name/label'), container_id: str('Exact container id') } },
    annotations: ro,
    run: (ctx, a) => listContainerContents(ctx, a),
  },
  {
    name: 'list_location',
    title: 'List location',
    description: 'Containers (with their contents) and loose items at a location. A bare room name lists every spot in that room. With no location, lists the whole house: use that to see what locations and containers exist.',
    inputSchema: { type: 'object', properties: locationProps },
    annotations: ro,
    run: (ctx, a) => listLocation(ctx, a),
  },
  {
    name: 'item_history',
    title: 'Item history',
    description: 'Who added, moved or deleted an item, and when (Eastern time). Includes moves of the box it is in. Works for deleted items too. With no item, returns the latest changes across the house.',
    inputSchema: { type: 'object', properties: { ...itemRef, limit: { type: 'integer', minimum: 1, maximum: 200, default: 25 } } },
    annotations: ro,
    run: (ctx, a) => itemHistory(ctx, a),
  },
  {
    name: 'delete_item',
    title: 'Delete item',
    description: 'Remove an item from the inventory (it was thrown out, given away, used up). The deletion is logged and history is kept. Confirm with the person first unless they clearly asked to delete it.',
    inputSchema: { type: 'object', properties: { ...itemRef, from: str('Optional: where it is, to tell same-named items apart') } },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (ctx, a) => deleteItem(ctx, a),
  },
  {
    name: 'add_photo',
    title: 'Photo upload link',
    description:
      `Get a one-tap link to take or pick photos for an item, a container (e.g. the box and where it sits) or a location. Opens the phone camera/photo picker in any browser, no sign-in, expires after ${UPLOAD_LINK_MINUTES} minutes, can only add photos to that one thing. ` +
      "Use it whenever someone shares a photo in chat (you can see it but can't pass it here). Show the link as a clickable link.",
    inputSchema: {
      type: 'object',
      properties: {
        target_type: { type: 'string', enum: ['item', 'container', 'location'], default: 'item' },
        name: str('Name as said, e.g. "rain jackets", "Camping box", "basement utility room"'),
        id: str('Exact id instead of name'),
      },
    },
    annotations: write,
    run: async (ctx, a) => {
      const s = await resolveSubject(ctx, a);
      const link = await makeUploadLink(ctx.db, ctx.origin, s, ctx.user.id);
      return { summary: `Here's the link to add photos of ${s.name}.`, target_type: s.type, id: s.id, name: s.name, upload_link: link.url, expires_at: link.expires_at };
    },
  },
  {
    name: 'get_photos',
    title: 'View photos',
    description: 'Show the stored photos of an item, container or location as images.',
    inputSchema: {
      type: 'object',
      properties: { target_type: { type: 'string', enum: ['item', 'container', 'location'], default: 'item' }, name: str('Name as said'), id: str('Exact id') },
    },
    annotations: ro,
    run: async (ctx, a) => {
      const s = await resolveSubject(ctx, a);
      const rows = await photosFor(ctx.db, s.type, s.id);
      if (!rows.length) throw new InputError(`No photos of ${s.name} yet. Use add_photo to get an upload link.`);
      const content: unknown[] = [{ type: 'text', text: `${rows.length} photo${rows.length === 1 ? '' : 's'} of ${s.name}:` }];
      let total = 0;
      for (const r of rows.slice(-6)) {
        const obj = await ctx.photos.get(r.r2_key);
        if (!obj) continue;
        const buf = await obj.arrayBuffer();
        if (total + buf.byteLength > 10 * 1024 * 1024) break;
        total += buf.byteLength;
        content.push({ type: 'image', data: toBase64(buf), mimeType: r.content_type });
      }
      return { [RAW_CONTENT]: content };
    },
  },
];

export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

interface RpcMessage { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: Json }

const rpcResult = (id: RpcMessage['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: RpcMessage['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function callTool(ctx: McpCtx, params: Json) {
  const tool = TOOLS.find((t) => t.name === params.name);
  if (!tool) return null;
  try {
    const data = await tool.run(ctx, (params.arguments as Json) ?? {});
    if (data && typeof data === 'object' && RAW_CONTENT in data) return { content: (data as Record<symbol, unknown>)[RAW_CONTENT], isError: false };
    const structured = data && typeof data === 'object' && !Array.isArray(data) ? data : { result: data };
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: structured, isError: false };
  } catch (e) {
    if (e instanceof InputError) {
      const body = e.details ? { error: e.message, ...(e.details as Json) } : { error: e.message };
      return { content: [{ type: 'text', text: JSON.stringify(body, null, 2) }], structuredContent: body, isError: true };
    }
    console.error('tool error', tool.name, e);
    return { content: [{ type: 'text', text: `Internal error: ${(e as Error).message}` }], isError: true };
  }
}

async function handleMessage(ctx: McpCtx, msg: RpcMessage): Promise<unknown | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return msg && 'id' in msg && !('result' in msg || 'error' in msg) ? rpcError(msg.id, -32600, 'Invalid Request') : null;
  }
  if (msg.id === undefined) return null; // notifications
  switch (msg.method) {
    case 'initialize': {
      const requested = String(msg.params?.protocolVersion ?? '');
      return rpcResult(msg.id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: `${INSTRUCTIONS}\n- You are acting for ${ctx.user.name}.`,
      });
    }
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations: { title, ...annotations } })),
      });
    case 'tools/call': {
      const res = await callTool(ctx, msg.params ?? {});
      return res ? rpcResult(msg.id, res) : rpcError(msg.id, -32602, `Unknown tool: ${msg.params?.name}`);
    }
    case 'resources/list':
      return rpcResult(msg.id, { resources: [] });
    case 'resources/templates/list':
      return rpcResult(msg.id, { resourceTemplates: [] });
    case 'prompts/list':
      return rpcResult(msg.id, { prompts: [] });
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcp(req: Request, ctx: McpCtx): Promise<Response> {
  if (req.method === 'GET') return new Response('SSE stream not supported; POST JSON-RPC to this URL.', { status: 405, headers: { Allow: 'POST' } });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400 });
  }
  const messages = Array.isArray(body) ? body : [body];
  const replies = (await Promise.all(messages.map((m) => handleMessage(ctx, m as RpcMessage)))).filter((r) => r !== null);
  if (replies.length === 0) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? replies : replies[0], { headers: { 'Cache-Control': 'no-store' } });
}

export const TOOL_NAMES = TOOLS.map((t) => t.name);
