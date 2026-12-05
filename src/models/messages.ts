// Kernel message mechanism. The kernel never pre-renders strings: it
// emits a stable English code plus named parameters, and the UI edge
// resolves the code to a localized string through i18next. Codes are
// English kebab-case from day one; new codes join the closed set here.

/** A named parameter value of a kernel message. */
export type MessageParamValue = string | number;

/** Named parameters of a kernel message - never positional. */
export type MessageParams = Record<string, MessageParamValue>;

/** The closed set of kernel message codes. */
export type KernelMessageCode = "provides" | "expectation-violated" | "built-in-occupied" | "built-in-edited";

/** Every kernel message code, single-sourced. */
export const KERNEL_MESSAGE_CODES: readonly KernelMessageCode[] = [
  "provides",
  "expectation-violated",
  "built-in-occupied",
  "built-in-edited",
];

/**
 * Type guard narrowing an unknown value to a KernelMessageCode.
 */
export function isKernelMessageCode(value: unknown): value is KernelMessageCode {
  return typeof value === "string" && (KERNEL_MESSAGE_CODES as readonly string[]).includes(value);
}

/** A kernel message: a stable code plus named params, never a pre-rendered string. */
export interface KernelMessage {
  readonly code: KernelMessageCode;
  readonly params: MessageParams;
}

/** Fields of createKernelMessage. */
export interface CreateKernelMessageOptions {
  readonly code: KernelMessageCode;
  readonly params?: MessageParams;
}

/**
 * Builds a kernel message from a code and named params (empty by default).
 */
export function createKernelMessage(options: CreateKernelMessageOptions): KernelMessage {
  return { code: options.code, params: options.params ?? {} };
}

/**
 * The i18next translation key of a kernel message code, namespaced under
 * "messages" in the locale files.
 */
export function kernelMessageKey(code: KernelMessageCode): string {
  return `messages.${code}`;
}
