#!/usr/bin/env bun
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateEnvContract, diffContracts, scanEnvExampleSecrets, rules, RULE_IDS } from './engine/rules.ts';
import { formats, render, type Format } from './engine/export.ts';
import { serveMcp } from './mcp.ts';

const usage = `envguard check <env-file> [--schema .env.schema|.env.example|contract.json] [--compose docker-compose.yml] [--k8s manifest.yaml] [--format text|json|markdown|sarif|annotations] [--production] [--diff] [-o report] [--summary file.md]
envguard scan-example <template> [--format text|json|markdown|sarif|annotations] [--filename .env.example]
envguard rules
envguard mcp`;

export interface CliIo {
  out(line: string): void;
  err(line: string): void;
}

function readText(path: string, label: string): string {
  const data = readFileSync(path);
  if (data.byteLength > 5_000_000) throw new Error(`${label} exceeds 5 MB`);
  return data.toString('utf8');
}

function parseFlags(args: string[]): { positional: string[]; flags: Map<string, string | true> } {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const valueFlags = new Set([
    '--schema',
    '--compose',
    '--k8s',
    '--kubernetes',
    '--format',
    '-o',
    '--summary',
    '--filename',
  ]);
  const boolFlags = new Set(['--production', '--diff', '--help', '-h']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('-')) {
      if (boolFlags.has(arg)) {
        flags.set(arg, true);
        continue;
      }
      if (!valueFlags.has(arg) || i + 1 >= args.length || flags.has(arg))
        throw new Error(usage);
      flags.set(arg, args[++i]);
      continue;
    }
    positional.push(arg);
  }
  return { positional, flags };
}

function run(argv: string[], io: CliIo): number {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    io.out(usage);
    return command ? 0 : 2;
  }
  if (command === 'mcp') {
    void serveMcp();
    return 0;
  }
  if (command === 'rules') {
    for (const id of RULE_IDS) {
      const rule = rules[id];
      io.out(`${rule.id} ${rule.title} — ${rule.summary}`);
    }
    return 0;
  }
  if (command !== 'check' && command !== 'scan-example') {
    io.err(`Unknown command: ${command}`);
    io.err(usage);
    return 2;
  }
  const { positional, flags } = parseFlags(rest);
  const path = positional[0];
  if (!path || positional.length > 1) throw new Error(usage);
  if (flags.has('--help') || flags.has('-h')) {
    io.out(usage);
    return 0;
  }
  const requestedFormat = (flags.get('--format') as Format | undefined) ?? 'text';
  const format = requestedFormat === 'github' ? 'annotations' : requestedFormat;
  if (!formats.includes(requestedFormat)) throw new Error(`Unknown format: ${String(requestedFormat)}`);

  let report;
  let diff;
  let filename = basename(path);
  if (command === 'scan-example') {
    const content = readText(path, 'Example file');
    filename = (flags.get('--filename') as string | undefined) || basename(path) || '.env.example';
    report = scanEnvExampleSecrets(content, filename);
  } else {
    const envText = readText(path, 'Env file');
    const schemaPath = flags.get('--schema') as string | undefined;
    const schemaText = schemaPath ? readText(schemaPath, 'Schema file') : undefined;
    const composePath = flags.get('--compose') as string | undefined;
    const compose = composePath ? readText(composePath, 'Compose file') : undefined;
    const k8sPath = (flags.get('--k8s') ?? flags.get('--kubernetes')) as string | undefined;
    const kubernetes = k8sPath ? readText(k8sPath, 'Kubernetes file') : undefined;
    const production = flags.has('--production');
    report = validateEnvContract(envText, schemaText, {
      filename,
      ...(schemaPath ? { schemaFilename: basename(schemaPath) } : {}),
      production,
      ...(compose !== undefined
        ? { compose, composeName: composePath ? basename(composePath) : 'docker-compose.yml' }
        : {}),
      ...(kubernetes !== undefined
        ? {
            kubernetes,
            kubernetesName: k8sPath ? basename(k8sPath) : 'kubernetes.yaml',
          }
        : {}),
    });
    if (schemaText !== undefined && (flags.has('--diff') || format === 'markdown')) {
      diff = diffContracts(schemaText, envText, {
        baseName: schemaPath ? basename(schemaPath) : 'production .env.example',
        targetName: filename,
      });
    }
  }
  const result = render(report, format, diff);
  const outputPath = flags.get('-o') as string | undefined;
  if (outputPath) writeFileSync(outputPath, result + '\n');
  else io.out(result);
  const summaryPath = flags.get('--summary') as string | undefined;
  if (summaryPath) writeFileSync(summaryPath, render(report, 'markdown', diff) + '\n');
  return report.findings.length ? 1 : 0;
}

export function runCli(
  argv: string[],
  io: CliIo = { out: (line) => console.log(line), err: (line) => console.error(line) },
): number {
  try {
    return run(argv, io);
  } catch (error) {
    io.err(
      `envguard: ${error instanceof Error ? error.message.replace(/[\r\n]+/g, ' ') : 'Command failed'}`,
    );
    return 2;
  }
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  if (process.argv[2] === 'mcp') {
    await serveMcp();
  } else {
    process.exitCode = runCli(process.argv.slice(2));
  }
}
