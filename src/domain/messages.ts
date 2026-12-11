// Kernel messages: the domain speaks facts, the boundary renders them.
//
// A MessageFact is a stable code plus named parameters - never a
// pre-rendered string - and renderMessage() turns it into English (the
// workshop default) or French when a template carries one. Codes are
// never translated: they travel through diagnostics, verdicts and
// tests as anchors of meaning (rebuild plan item 04; original
// ADR-0113). This module lands with the language (item 14) because
// its diagnostics are the first kernel messages; later items add
// their codes to the same registry.

/** The languages the workshop speaks. */
export type Language = "en" | "fr";

/** English is the default: the workshop opens in English unless the
 * visitor says otherwise. */
export const DEFAULT_LANGUAGE: Language = "en";

/** Named parameters of a message - strings and numbers only, so a
 * fact stays JSON-serializable and diffable. */
export type MessageParameters = Record<string, string | number>;

/** A stable, untranslated message code plus its named parameters. */
export type MessageCode = string & { readonly brand: "MessageCode" };

export interface MessageFact {
  code: MessageCode;
  parameters?: MessageParameters;
}

/** Build a fact: fact({ code: "tab-in-indentation", parameters: { line: 3 } }). */
export function fact({ code, parameters }: { code: string; parameters?: MessageParameters }): MessageFact {
  const branded = code as MessageCode;
  if (parameters === undefined) return { code: branded };
  return { code: branded, parameters };
}

/** A template renders the parameters into one language. English is
 * required; French is optional content - when absent, renderers fall
 * back to English (original ADR-0113). */
export type MessageTemplate = {
  en: ({ parameters }: { parameters: MessageParameters }) => string;
  fr?: (({ parameters }: { parameters: MessageParameters }) => string) | undefined;
};

/** Parameter access - a missing parameter renders as the empty string
 * rather than crashing a dump. */
function text({ parameters, key }: { parameters: MessageParameters; key: string }): string {
  const value = parameters[key];
  return value === undefined ? "" : String(value);
}

/** The prefix every located diagnostic opens with: "l." plus the line
 * number. One constant carries the marker; the templates name only
 * their own wording. */
const LINE_PREFIX = "l.";

/** All kernel message templates, indexed by stable code. The registry
 * carries the codes introduced so far (the language diagnostics of
 * item 14); each later item adds its own codes here. English is the
 * workshop's tongue; a French template, when present, is pure
 * content that may land without any code change. */
export const TEMPLATES: Record<string, MessageTemplate> = {
  // ---- tokenizer diagnostics (the .ld language, item 14) ----
  "tab-in-indentation": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": tab refused - indentation counts in spaces",
  },
  "inconsistent-indentation": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": inconsistent indentation - no block opens at " +
      text({ parameters, key: "margin" }) +
      " space(s)",
  },
  "brace-in-source": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": brace refused - the language lives on indentation",
  },
  "unterminated-string": {
    en: ({ parameters }) => LINE_PREFIX + text({ parameters, key: "line" }) + ": unterminated string",
  },
  "unterminated-code": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": unterminated display body - it closes with ]] on the same line",
  },
  "unexpected-character": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": unexpected character '" + text({ parameters, key: "character" }) + "'",
  },
  // ---- parser diagnostics (the .ld language, item 14) ----
  "nesting-too-deep": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": nesting too deep - a list nests at most " + text({ parameters, key: "limit" }) + " levels",
  },

  "token-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": expected '" +
      text({ parameters, key: "expected" }) +
      "', got '" +
      text({ parameters, key: "got" }) +
      "'",
  },
  "name-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": name expected, got '" + text({ parameters, key: "got" }) + "'",
  },
  "value-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": value expected, got '" + text({ parameters, key: "got" }) + "'",
  },
  "malformed-number": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": malformed number '" +
      text({ parameters, key: "literal" }) +
      "' - one decimal point at most",
  },
  "major-pin-integer-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": a major pin is a non-negative integer - '" +
      text({ parameters, key: "got" }) +
      "' pins nothing",
  },
  "function-outside-display": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": a display function is legal only inside a display block of a view - no code slot here",
  },
  "comparison-operator-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": comparison operator expected, got '" +
      text({ parameters, key: "got" }) +
      "'",
  },
  "check-definition-single-name": {
    en: ({ parameters }) => LINE_PREFIX + text({ parameters, key: "line" }) + ": a check definition names ONE check",
  },
  "definition-string-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": '" + text({ parameters, key: "field" }) + "' expects a string",
  },
  "definition-field-unknown": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": unknown definition field '" +
      text({ parameters, key: "field" }) +
      "'",
  },
  "judgment-field-unknown": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": unknown judgment field '" + text({ parameters, key: "field" }) + "'",
  },
  "layer-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": expected 'layer', got '" + text({ parameters, key: "got" }) + "'",
  },
  "layer-name-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      ": a namespaced layer is written @owner/name, got '" +
      text({ parameters, key: "got" }) +
      "'",
    fr: ({ parameters }) =>
      LINE_PREFIX +
      text({ parameters, key: "line" }) +
      " : une couche espacée s'écrit @propriétaire/nom, reçu '" +
      text({ parameters, key: "got" }) +
      "'",
  },
  "act-expected": {
    en: ({ parameters }) =>
      LINE_PREFIX + text({ parameters, key: "line" }) + ": act expected, got '" + text({ parameters, key: "got" }) + "'",
  },
  // ---- space kernel diagnostics (rebuild plan item 13) ----
  "cycle-guard": {
    en: () =>
      "cycle guard: the closure re-entered itself and returned an empty list",
  },
  // ---- checks and validation (rebuild plan item 15) ----
  "label-unknown": {
    en: ({ parameters }) =>
      "the check label '" + text({ parameters, key: "tag" }) + "' is unknown to the registry",
    fr: ({ parameters }) =>
      "l'étiquette de check '" + text({ parameters, key: "tag" }) + "' est inconnue du registre",
  },
  "algorithm-missing": {
    en: ({ parameters }) =>
      "the check '" +
      text({ parameters, key: "tag" }) +
      "' is declared in the registry but the kernel binds no algorithm to it",
    fr: ({ parameters }) =>
      "le check '" +
      text({ parameters, key: "tag" }) +
      "' est déclaré au registre mais le noyau ne lui lie aucun algorithme",
  },
  "unreadable-formula": {
    en: ({ parameters }) =>
      "the formula of '" + text({ parameters, key: "tag" }) + "' cannot be read: " + text({ parameters, key: "detail" }),
    fr: ({ parameters }) =>
      "la formule de '" + text({ parameters, key: "tag" }) + "' est illisible : " + text({ parameters, key: "detail" }),
  },
  "exhausted-formula": {
    en: ({ parameters }) =>
      "the formula of '" +
      text({ parameters, key: "tag" }) +
      "' exhausted its budget (" +
      text({ parameters, key: "steps" }) +
      " steps) - a diagnostic, never a silent pass",
    fr: ({ parameters }) =>
      "la formule de '" +
      text({ parameters, key: "tag" }) +
      "' a épuisé son budget (" +
      text({ parameters, key: "steps" }) +
      " pas) - un diagnostic, jamais un silence",
  },
  "slots-unbound": {
    en: ({ parameters }) =>
      "the check withdraws - its slots are unbound: " + text({ parameters, key: "slots" }),
    fr: ({ parameters }) =>
      "le check se retire - ses slots ne sont pas liés : " + text({ parameters, key: "slots" }),
  },
  "unknown-label": {
    en: ({ parameters }) =>
      "the layer '" +
      text({ parameters, key: "layer" }) +
      "' carries the check label '" +
      text({ parameters, key: "tag" }) +
      "', unknown to the registry and to every couple",
    fr: ({ parameters }) =>
      "la couche '" +
      text({ parameters, key: "layer" }) +
      "' porte l'étiquette de check '" +
      text({ parameters, key: "tag" }) +
      "', inconnue du registre et de tout couple",
  },
  "vacant-check": {
    en: ({ parameters }) =>
      "the check '" +
      text({ parameters, key: "tag" }) +
      "' at " +
      text({ parameters, key: "where" }) +
      " cannot judge - its slot '" +
      text({ parameters, key: "slot" }) +
      "' is unbound",
    fr: ({ parameters }) =>
      "le check '" +
      text({ parameters, key: "tag" }) +
      "' en " +
      text({ parameters, key: "where" }) +
      " ne peut pas juger - son slot '" +
      text({ parameters, key: "slot" }) +
      "' n'est pas lié",
  },
  "dead-binding": {
    en: ({ parameters }) =>
      "the layer '" +
      text({ parameters, key: "layer" }) +
      "' binds the slot '" +
      text({ parameters, key: "slot" }) +
      "' at its root, dead for the instance-level check '" +
      text({ parameters, key: "tag" }) +
      "' of '" +
      text({ parameters, key: "readingLayer" }) +
      "'",
    fr: ({ parameters }) =>
      "la couche '" +
      text({ parameters, key: "layer" }) +
      "' lie le slot '" +
      text({ parameters, key: "slot" }) +
      "' à sa racine, mort pour le check d'instance '" +
      text({ parameters, key: "tag" }) +
      "' de '" +
      text({ parameters, key: "readingLayer" }) +
      "'",
  },
  "redefined-check": {
    en: ({ parameters }) =>
      "the check '" +
      text({ parameters, key: "name" }) +
      "' is re-posed divergently: " +
      text({ parameters, key: "definer" }) +
      " defined it, " +
      text({ parameters, key: "reposer" }) +
      " re-poses it",
    fr: ({ parameters }) =>
      "le check '" +
      text({ parameters, key: "name" }) +
      "' est re-posé divergemment : " +
      text({ parameters, key: "definer" }) +
      " l'a défini, " +
      text({ parameters, key: "reposer" }) +
      " le re-pose",
  },
  "unsupported-level": {
    en: ({ parameters }) =>
      "the check '" +
      text({ parameters, key: "name" }) +
      "' at " +
      text({ parameters, key: "where" }) +
      " declares the level '" +
      text({ parameters, key: "level" }) +
      "' - the reading judges at layer roots only",
    fr: ({ parameters }) =>
      "le check '" +
      text({ parameters, key: "name" }) +
      "' en " +
      text({ parameters, key: "where" }) +
      " déclare le niveau '" +
      text({ parameters, key: "level" }) +
      "' - la lecture ne juge qu'aux racines des couches",
  },
  "missing-condition": {
    en: ({ parameters }) =>
      "the check '" +
      text({ parameters, key: "name" }) +
      "' at " +
      text({ parameters, key: "where" }) +
      " carries a 'when' branch but no condition",
    fr: ({ parameters }) =>
      "le check '" +
      text({ parameters, key: "name" }) +
      "' en " +
      text({ parameters, key: "where" }) +
      " porte une branche 'when' sans condition",
  },
  "template-out-of-scope": {
    en: ({ parameters }) =>
      "the message template of '" +
      text({ parameters, key: "name" }) +
      "' names the term '" +
      text({ parameters, key: "term" }) +
      "' outside its judgment's quantified scope",
    fr: ({ parameters }) =>
      "le gabarit du message de '" +
      text({ parameters, key: "name" }) +
      "' nomme le terme '" +
      text({ parameters, key: "term" }) +
      "' hors de la portée quantifiée de son jugement",
  },
  "expectation-violated": {
    en: ({ parameters }) =>
      "the expected read '" +
      text({ parameters, key: "address" }) +
      "' of '" +
      text({ parameters, key: "layer" }) +
      "' is betrayed: expected " +
      text({ parameters, key: "expected" }) +
      ", read " +
      text({ parameters, key: "read" }),
    fr: ({ parameters }) =>
      "la lecture attendue '" +
      text({ parameters, key: "address" }) +
      "' de '" +
      text({ parameters, key: "layer" }) +
      "' est trahie : attendu " +
      text({ parameters, key: "expected" }) +
      ", lu " +
      text({ parameters, key: "read" }),
  },
  "no-concrete-target": {
    en: () =>
      "a refinement entry designates no concrete target - its address has no raw node and its closure is empty",
  },
  "reference-not-found": {
    en: ({ parameters }) =>
      "the refinement entry '" + text({ parameters, key: "reference" }) + "' resolves to nothing",
  },
  "reference-scalar": {
    en: ({ parameters }) =>
      "the refinement entry '" + text({ parameters, key: "reference" }) + "' resolves to a scalar, not an address",
  },
  "entry-not-designating": {
    en: ({ parameters }) =>
      "a refinement entry is not a designation: " + text({ parameters, key: "entry" }),
  },
};

/** Render a fact into a language. An unknown code renders as the code
 * followed by its parameters - total, never an exception, and a
 * readable trace of what the domain forgot to declare. */
export function renderMessage({
  message,
  language = DEFAULT_LANGUAGE,
}: {
  message: MessageFact;
  language?: Language;
}): string {
  const template = TEMPLATES[message.code];
  if (template === undefined) {
    const parameters = message.parameters === undefined ? "" : " " + JSON.stringify(message.parameters);
    return message.code + parameters;
  }
  const parameters = message.parameters ?? {};
  if (language === "fr" && template.fr !== undefined) return template.fr({ parameters });
  return template.en({ parameters });
}