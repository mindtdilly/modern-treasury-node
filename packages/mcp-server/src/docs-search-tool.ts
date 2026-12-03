import { resolve } from 'node:path';
import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { McpTool, Metadata, asTextContentResult } from './types';
import { LocalDocsSearch } from './local-docs-search';

export const metadata: Metadata = {
  resource: 'all',
  operation: 'read',
  tags: [],
  httpMethod: 'get',
};

export const tool: Tool = {
  name: 'search_docs',
  description: 'Search SDK documentation for methods, parameters, and examples before writing API code.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The query to search for.' },
      language: {
        type: 'string',
        enum: ['http', 'python', 'go', 'typescript', 'javascript', 'terraform', 'ruby', 'java', 'kotlin'],
      },
      detail: { type: 'string', enum: ['default', 'verbose'] },
    },
    required: ['query', 'language'],
  },
  annotations: { readOnlyHint: true },
};

const cache = new Map<string, Promise<LocalDocsSearch>>();
const MAX_CACHED_DIRECTORIES = 16;

function getSearch(docsDir?: string): Promise<LocalDocsSearch> {
  const canonicalDir = docsDir === undefined ? undefined : resolve(docsDir);
  const key = canonicalDir ?? '';
  const existing = cache.get(key);
  if (existing) {
    cache.delete(key);
    cache.set(key, existing);
    return existing;
  }
  const pending = LocalDocsSearch.create(canonicalDir ? { docsDir: canonicalDir } : undefined);
  cache.set(key, pending);
  void pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key);
  });
  if (cache.size > MAX_CACHED_DIRECTORIES) {
    cache.delete(cache.keys().next().value!);
  }
  return pending;
}

export function createDocsSearchTool(docsDir?: string): McpTool {
  const directory = docsDir === undefined ? undefined : resolve(docsDir);
  return {
    metadata,
    tool,
    handler: async ({ args }) => {
      const body = args ?? {};
      if (typeof body['query'] !== 'string' || typeof body['language'] !== 'string') {
        throw new Error('search_docs requires string query and language arguments');
      }
      const search = await getSearch(directory);
      return asTextContentResult(
        search.search({
          query: body['query'],
          language: body['language'],
          detail: typeof body['detail'] === 'string' ? body['detail'] : 'default',
          maxResults: 10,
        }).results,
      );
    },
  };
}

const docsSearchTool = createDocsSearchTool();
export const handler = docsSearchTool.handler;
export default docsSearchTool;
