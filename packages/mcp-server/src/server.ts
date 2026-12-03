import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  SetLevelRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import ModernTreasury, { ClientOptions } from 'modern-treasury';
import { codeTool } from './code-tool';
import { createDocsSearchTool } from './docs-search-tool';
import { getInstructions } from './instructions';
import { McpOptions } from './options';
import { blockedMethodsForCodeTool } from './methods';
import { HandlerFunction, McpRequestContext, ToolCallResult, McpTool } from './types';
import { readPackageVersion } from './package-version.cjs';

export const newMcpServer = async ({
  stainlessApiKey,
  customInstructionsPath,
}: {
  stainlessApiKey?: string | undefined;
  customInstructionsPath?: string | undefined;
}) =>
  new McpServer(
    { name: 'modern_treasury_api', version: readPackageVersion() },
    {
      instructions: await getInstructions({ stainlessApiKey, customInstructionsPath }),
      capabilities: { tools: {}, logging: {} },
    },
  );

export async function initMcpServer(params: {
  server: Server | McpServer;
  clientOptions?: ClientOptions;
  mcpOptions?: McpOptions;
  stainlessApiKey?: string | undefined;
  upstreamClientEnvs?: Record<string, string> | undefined;
  mcpSessionId?: string | undefined;
  mcpClientInfo?: { name: string; version: string } | undefined;
}) {
  const server = params.server instanceof McpServer ? params.server.server : params.server;
  const logAtLevel =
    (level: 'debug' | 'info' | 'warning' | 'error') =>
    (message: string, ...rest: unknown[]) => {
      void server.sendLoggingMessage({ level, data: { message, rest } });
    };
  const logger = {
    debug: logAtLevel('debug'),
    info: logAtLevel('info'),
    warn: logAtLevel('warning'),
    error: logAtLevel('error'),
  };
  let client: ModernTreasury | undefined;
  let clientError: Error | undefined;
  let logLevel: 'debug' | 'info' | 'warn' | 'error' | 'off' | undefined;
  const getClient = (): ModernTreasury => {
    if (clientError) throw clientError;
    if (!client) {
      try {
        client = new ModernTreasury({
          logger,
          ...params.clientOptions,
          defaultHeaders: {
            ...params.clientOptions?.defaultHeaders,
            'X-Stainless-MCP': 'true',
          },
        });
        if (logLevel) client = client.withOptions({ logLevel });
      } catch (error) {
        clientError = error instanceof Error ? error : new Error(String(error));
        throw clientError;
      }
    }
    return client;
  };
  const providedTools = selectTools(params.mcpOptions);
  const toolMap = Object.fromEntries(providedTools.map((entry) => [entry.tool.name, entry]));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: providedTools.map((entry) => entry.tool),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const selected = toolMap[request.params.name];
    if (!selected) throw new Error(`Unknown tool: ${request.params.name}`);
    // Documentation search does not need API credentials. Each selected tool closes over
    // its own docs directory; only the immutable search index is cached process-wide.
    if (request.params.name === 'search_docs') {
      return selected.handler({
        reqContext: {} as McpRequestContext,
        args: request.params.arguments ?? {},
      });
    }
    let sdkClient: ModernTreasury;
    try {
      sdkClient = getClient();
    } catch (error) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `Failed to initialize client: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
    return executeHandler({
      handler: selected.handler,
      reqContext: {
        client: sdkClient,
        stainlessApiKey: params.stainlessApiKey ?? params.mcpOptions?.stainlessApiKey,
        upstreamClientEnvs: params.upstreamClientEnvs,
        mcpSessionId: params.mcpSessionId,
        mcpClientInfo: params.mcpClientInfo,
      },
      args: request.params.arguments,
    });
  });
  server.setRequestHandler(SetLevelRequestSchema, async (request) => {
    switch (request.params.level) {
      case 'debug':
        logLevel = 'debug';
        break;
      case 'info':
        logLevel = 'info';
        break;
      case 'notice':
      case 'warning':
        logLevel = 'warn';
        break;
      case 'error':
        logLevel = 'error';
        break;
      default:
        logLevel = 'off';
    }
    if (client) client = client.withOptions({ logLevel });
    return {};
  });
}

export function selectTools(options?: McpOptions): McpTool[] {
  const tools: McpTool[] = [];
  if (options?.includeCodeTool ?? true) {
    tools.push(
      codeTool({
        blockedMethods: blockedMethodsForCodeTool(options),
        codeExecutionMode: options?.codeExecutionMode ?? 'local',
      }),
    );
  }
  if (options?.includeDocsTools ?? true) tools.push(createDocsSearchTool(options?.docsDir));
  return tools;
}

export async function executeHandler({
  handler,
  reqContext,
  args,
}: {
  handler: HandlerFunction;
  reqContext: McpRequestContext;
  args: Record<string, unknown> | undefined;
}): Promise<ToolCallResult> {
  return await handler({ reqContext, args: args ?? {} });
}
