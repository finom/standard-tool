// Vendored in ./standard-schema.ts for zero dependencies; when copying this file, use the line below instead.
// import type { StandardSchemaV1, StandardJSONSchemaV1 } from '@standard-schema/spec';
import type { StandardJSONSchemaV1, StandardSchemaV1 } from './standard-schema.js';

// Portable LLM tool. Schemas may transform: `Input` is the input schema's input side, `Output` the output schema's output side.
export interface StandardToolV0<Input = unknown, Output = unknown, FormattedOutput = Output, Context = unknown> {
  name: string;
  title?: string;
  description: string;
  inputSchema?: StandardSchemaV1<Input, unknown> & StandardJSONSchemaV1<Input, unknown>;
  outputSchema?: StandardSchemaV1<unknown, Output> & StandardJSONSchemaV1<unknown, Output>;
  meta?: Record<string, unknown>;
  execute(input: Input, context?: Context): FormattedOutput | Promise<FormattedOutput>;
}

// Wraps a handler so `execute` validates in and out, at once unless the handler or a schema is async. Param order is inference-driven: the defaults recover the handler's types when a schema is absent.
export function standardTool<
  ValidatedInput = void,
  Input = ValidatedInput,
  RawOutput = unknown,
  Output = RawOutput,
  Context = unknown,
>(def: {
  name: string;
  title?: string;
  description: string;
  inputSchema?: StandardSchemaV1<Input, ValidatedInput> & StandardJSONSchemaV1<Input, unknown>;
  outputSchema?: StandardSchemaV1<RawOutput, Output> & StandardJSONSchemaV1<RawOutput, unknown>;
  meta?: Record<string, unknown>;
  execute(input: ValidatedInput, context?: Context): RawOutput | Promise<RawOutput>;
}): StandardToolV0<Input, Output, Output, Context> {
  return {
    ...def,
    execute: (input: Input, context?: Context): Output | Promise<Output> => {
      const { inputSchema, outputSchema } = def;
      const value = inputSchema ? validate('input', inputSchema, input) : (input as unknown as ValidatedInput);
      const output =
        value instanceof Promise ? value.then((v) => def.execute(v, context)) : def.execute(value, context);
      if (!outputSchema) return output as Output | Promise<Output>;
      // A handler may return a thenable that is not a Promise, such as a query builder. `await` took those too.
      return typeof (output as PromiseLike<RawOutput> | null)?.then === 'function'
        ? Promise.resolve(output).then((o) => validate('output', outputSchema, o))
        : validate('output', outputSchema, output);
    },
  };
}

export class StandardToolValidationError extends Error {
  readonly name = 'StandardToolValidationError';
  constructor(
    readonly target: 'input' | 'output',
    readonly issues: readonly StandardSchemaV1.Issue[]
  ) {
    super(
      `${target} validation failed: ${issues
        .map((i) => {
          const at = (i.path ?? []).map((s) => String(typeof s === 'object' ? s.key : s)).join('.');
          return at ? `${at}: ${i.message}` : i.message;
        })
        .join('; ')}`
    );
  }
}

function validate<Output>(
  target: 'input' | 'output',
  schema: StandardSchemaV1<unknown, Output>,
  value: unknown
): Output | Promise<Output> {
  const unwrap = (result: StandardSchemaV1.Result<Output>) => {
    if (result.issues) throw new StandardToolValidationError(target, result.issues);
    return result.value;
  };
  const result = schema['~standard'].validate(value);
  return result instanceof Promise ? result.then(unwrap) : unwrap(result);
}

// Optional when copying this file: wrap a neutral tool so failures return as data, not throws.
// Apply once, at the consumer boundary.
export function withFormattedOutput<Input, Output, FormattedOutput = Output | { error: string }, Context = unknown>(
  tool: StandardToolV0<Input, Output, NoInfer<Output>, Context>,
  format?: (result: Output | Error) => FormattedOutput | Promise<FormattedOutput>
): StandardToolV0<Input, Output, FormattedOutput, Context> {
  const fmt = (format ?? ((r: Output | Error) => (r instanceof Error ? { error: r.message } : r))) as (
    result: Output | Error
  ) => FormattedOutput | Promise<FormattedOutput>;
  return {
    ...tool,
    execute: async (input: Input, context?: Context): Promise<FormattedOutput> => {
      let result: Output | Error;
      try {
        result = await tool.execute(input, context);
      } catch (error) {
        result = error instanceof Error ? error : new Error(String(error), { cause: error });
      }
      return fmt(result);
    },
  };
}
