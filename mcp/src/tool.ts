import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import { BackendError } from './backend.ts';

/** Hard cap on what one call sends back, about 6,000 tokens. Pagination keeps answers well under it. */
export const MAX_RESULT_CHARS = 24_000;

/** A failure the model can act on: wrong id, missing confirmation… The message says what to do next. */
export class ToolError extends Error {}

export interface ToolDefinition<In extends z.ZodObject, Out extends z.ZodObject | undefined> {
  name: string;
  title: string;
  description: string;
  input: In;
  /** Shape of structuredContent, published to clients. Omitted for tools whose answer varies (previews). */
  output?: Out;
  annotations: ToolAnnotations;
  handler: (args: z.infer<In>) => Promise<{ data: Record<string, unknown>; text?: string }>;
}

/**
 * Registers a tool with the conventions every tool here follows:
 *  - input checked by a strict Zod schema (unknown keys are an error, not silently dropped);
 *  - answer as structuredContent plus the same JSON as text, for clients that only read text;
 *  - expected failures returned as tool errors with a clear message, never as crashes;
 *  - answers larger than MAX_RESULT_CHARS refused, with a hint to ask for less.
 */
export function defineTool<In extends z.ZodObject, Out extends z.ZodObject | undefined>(
  server: McpServer,
  def: ToolDefinition<In, Out>,
): void {
  const run = async (args: z.infer<In>): Promise<CallToolResult> => {
    try {
      const { data, text } = await def.handler(args);
      const json = JSON.stringify(data);
      if (json.length + (text?.length ?? 0) > MAX_RESULT_CHARS) {
        return error(`The answer is too large (${json.length} characters). Ask for a smaller page (pageSize) or narrower filters.`);
      }
      return {
        structuredContent: data,
        content: text ? [{ type: 'text', text }, { type: 'text', text: json }] : [{ type: 'text', text: json }],
      };
    } catch (e) {
      if (e instanceof ToolError || e instanceof BackendError) return error(e.message);
      process.stderr.write(`[bookshelf-mcp] ${def.name} failed: ${e instanceof Error ? e.stack : String(e)}\n`);
      return error('Internal error in the bookshelf MCP server. The details are in its log.');
    }
  };
  // The SDK's overloads can't follow a generic schema type; the handler is typed by ToolDefinition above.
  (server.registerTool as (...a: unknown[]) => unknown)(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.input,
      ...(def.output && { outputSchema: def.output }),
      annotations: { title: def.title, ...def.annotations },
    },
    run,
  );
}

function error(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}
