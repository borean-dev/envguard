import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { validateEnvContract, scanEnvExampleSecrets } from './engine/rules.ts';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
const protocols = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export const TOOLS = [
  {
    name: 'validate_env_contract',
    description:
      'Validate a .env document against a typed .env.schema, .env.example or JSON contract. Never echoes secret values.',
    inputSchema: {
      type: 'object',
      required: ['env'],
      properties: {
        env: { type: 'string', description: 'Target .env contents' },
        schema: {
          description: '.env.example, .env.schema or JSON contract contents',
          oneOf: [{ type: 'string' }, { type: 'object' }],
        },
        filename: { type: 'string', default: '.env' },
        production: { type: 'boolean', default: false },
        compose: { type: 'string', description: 'Optional docker-compose.yml contents' },
        kubernetes: { type: 'string', description: 'Optional Kubernetes manifest contents' },
      },
    },
  },
  {
    name: 'scan_env_example_secrets',
    description:
      'Scan a .env.example or template for live credential patterns and weak placeholder secrets. Reports only key names, line numbers and rule IDs.',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        content: { type: 'string', description: '.env.example or template contents' },
        filename: { type: 'string', default: '.env.example' },
      },
    },
  },
];
const tools = TOOLS;

export function rpc(line: string): Record<string, unknown> | undefined {
  let request: unknown;
  try {
    request = JSON.parse(line);
  } catch {
    return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
  }
  if (
    !object(request) ||
    request.jsonrpc !== '2.0' ||
    typeof request.method !== 'string' ||
    ('id' in request && request.id !== null && !['number', 'string'].includes(typeof request.id))
  ) {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  }
  if (!('id' in request)) return undefined;
  const id = request.id as string | number | null;
  const base = { jsonrpc: '2.0', id };
  const error = (code: number, message: string) => ({ ...base, error: { code, message } });
  const params = object(request.params) ? request.params : {};
  if (request.method === 'initialize') {
    const requested = params.protocolVersion;
    return {
      ...base,
      result: {
        protocolVersion:
          typeof requested === 'string' && protocols.includes(requested)
            ? requested
            : MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'envguard', version: '1.0.0' },
      },
    };
  }
  if (request.method === 'ping') return { ...base, result: {} };
  if (request.method === 'tools/list') return { ...base, result: { tools } };
  if (request.method !== 'tools/call') return error(-32601, 'Method not found');
  const args = object(params.arguments) ? params.arguments : {};
  const name = params.name;
  if (name !== 'validate_env_contract' && name !== 'scan_env_example_secrets')
    return error(-32602, 'Unknown tool');
  try {
    if (name === 'validate_env_contract') {
      const envRaw = args.env ?? args.content ?? args.dotenv ?? args.source ?? args.envText;
      if (typeof envRaw !== 'string' || envRaw.length > 2_000_000)
        return error(-32602, 'Invalid tool or arguments');
      let schema: string | undefined;
      const rawSchema = args.schema ?? args.contract ?? args.schemaText ?? args.example;
      if (typeof rawSchema === 'string') schema = rawSchema;
      else if (object(rawSchema)) schema = JSON.stringify(rawSchema);
      const filename =
        typeof args.filename === 'string' && args.filename.trim() ? args.filename : '.env';
      const output = validateEnvContract(envRaw, schema, {
        filename,
        production: args.production === true,
        ...(typeof args.compose === 'string' && args.compose
          ? { compose: args.compose, composeName: 'docker-compose.yml' }
          : {}),
        ...(typeof args.kubernetes === 'string' && args.kubernetes
          ? { kubernetes: args.kubernetes, kubernetesName: 'kubernetes.yaml' }
          : {}),
      });
      return { ...base, result: { content: [{ type: 'text', text: JSON.stringify(output) }] } };
    }
    const contentRaw = args.content ?? args.env ?? args.text ?? args.example ?? args.source;
    if (typeof contentRaw !== 'string' || contentRaw.length > 2_000_000)
      return error(-32602, 'Invalid tool or arguments');
    const filename =
      typeof args.filename === 'string' && args.filename.trim()
        ? args.filename
        : '.env.example';
    const output = scanEnvExampleSecrets(contentRaw, filename);
    return { ...base, result: { content: [{ type: 'text', text: JSON.stringify(output) }] } };
  } catch (err) {
    return {
      ...base,
      result: {
        isError: true,
        content: [
          { type: 'text', text: err instanceof Error ? err.message : 'Invalid arguments' },
        ],
      },
    };
  }
}

export function handleRpc(request: unknown): Record<string, unknown> | null {
  if (typeof request === 'string') return rpc(request) ?? null;
  if (request === null || typeof request !== 'object' || Array.isArray(request))
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  return rpc(JSON.stringify(request)) ?? null;
}

export interface McpInput {
  setEncoding?(encoding: BufferEncoding): unknown;
  on(event: 'data', listener: (chunk: string | Uint8Array) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
}
export interface McpOutput {
  write(chunk: string): unknown;
}

/**
 * Start newline-delimited JSON-RPC over arbitrary streams (used by stdio and
 * embedders). Kept platform-neutral: only standard stream callbacks are used.
 */
export function startMcpServer(input: McpInput, output: McpOutput): void {
  let buffer = '';
  const emit = (line: string) => {
    if (!line.trim()) return;
    const reply = rpc(line);
    if (reply) output.write(JSON.stringify(reply) + '\n');
  };
  const onData = (chunk: string | Uint8Array) => {
    buffer += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      emit(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
    }
  };
  input.setEncoding?.('utf8');
  input.on('data', onData);
  input.on('end', () => {
    if (buffer.trim()) emit(buffer);
    buffer = '';
  });
}

export async function serveMcp(): Promise<void> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const reply = rpc(line);
    if (reply && !process.stdout.write(JSON.stringify(reply) + '\n'))
      await once(process.stdout, 'drain');
  }
}
export const mcp = serveMcp;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await serveMcp();
