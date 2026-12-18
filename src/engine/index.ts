// Pure-TS engine surface (shared by the browser bundle, CLI, MCP server and API).
export * from './env.ts';
export * from './rules.ts';
export * from './export.ts';

import { parseEnv, parseSchema } from './env.ts';
import {
  rules,
  ruleList,
  validateEnvContract,
  diffContracts,
} from './rules.ts';
import { render } from './export.ts';

export { ruleSamples as RULE_SAMPLES, ruleSamples } from '../web/catalog.ts';

export const RULES = ruleList;
export const RULE_LIST = ruleList;
export const parse = parseEnv;
export const parseContract = parseSchema;
export const validate = validateEnvContract;
export const validateEnv = validateEnvContract;
export const diff = diffContracts;
export const format = render;

export { rules };
