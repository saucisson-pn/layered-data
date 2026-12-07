// Kernel messages: the domain speaks facts, the boundary renders them.
//
// A MessageFact is a stable code plus named params - never a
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
export type MessageParams = Record<string, string | number>;

/** A stable, untranslated message code plus its named parameters. */
export interface MessageFact {
  code: string;
  params?: MessageParams;
}

/** Build a fact: fact("tab-in-indentation", { line: 3 }). */
export function fact(code: string, params?: MessageParams): MessageFact {
  if (params === undefined) return { code };
  return { code, params };
}

/** A template renders the parameters into one language. English is
 * required; French is optional content - when absent, renderers fall
 * back to English (original ADR-0113). */
export type MessageTemplate = {
  en: (params: MessageParams) => string;
  fr?: ((params: MessageParams) => string) | undefined;
};

/** Parameter access - a missing parameter renders as the empty string
 * rather than crashing a dump. */
function text(params: MessageParams, key: string): string {
  const value = params[key];
  return value === undefined ? "" : String(value);
}

/** All kernel message templates, indexed by stable code. The registry
 * carries the codes introduced so far (the language diagnostics of
 * item 14); each later item adds its own codes here. English is the
 * workshop's tongue; a French template, when present, is pure
 * content that may land without any code change. */
export const TEMPLATES: Record<string, MessageTemplate> = {
  // ---- tokenizer diagnostics (the .ld language, item 14) ----
  "tab-in-indentation": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": tab refused - indentation counts in spaces",
  },
  "inconsistent-indentation": {
    en: (parameters) =>
      "l." +
      text(parameters, "line") +
      ": inconsistent indentation - no block opens at " +
      text(parameters, "margin") +
      " space(s)",
  },
  "brace-in-source": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": brace refused - the language lives on indentation",
  },
  "unterminated-string": {
    en: (parameters) => "l." + text(parameters, "line") + ": unterminated string",
  },
  "unterminated-code": {
    en: (parameters) =>
      "l." +
      text(parameters, "line") +
      ": unterminated display body - it closes with ]] on the same line",
  },
  "unexpected-character": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": unexpected character '" + text(parameters, "character") + "'",
  },
  // ---- parser diagnostics (the .ld language, item 14) ----
  "token-expected": {
    en: (parameters) =>
      "l." +
      text(parameters, "line") +
      ": expected '" +
      text(parameters, "expected") +
      "', got '" +
      text(parameters, "got") +
      "'",
  },
  "name-expected": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": name expected, got '" + text(parameters, "got") + "'",
  },
  "value-expected": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": value expected, got '" + text(parameters, "got") + "'",
  },
  "fn-outside-display": {
    en: (parameters) =>
      "l." +
      text(parameters, "line") +
      ": a display function is legal only inside a display block of a view - no code slot here",
  },
  "comparison-operator-expected": {
    en: (parameters) =>
      "l." +
      text(parameters, "line") +
      ": comparison operator expected, got '" +
      text(parameters, "got") +
      "'",
  },
  "check-definition-single-name": {
    en: (parameters) => "l." + text(parameters, "line") + ": a check definition names ONE check",
  },
  "definition-string-expected": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": '" + text(parameters, "field") + "' expects a string",
  },
  "definition-field-unknown": {
    en: (parameters) =>
      "l." +
      text(parameters, "line") +
      ": unknown definition field '" +
      text(parameters, "field") +
      "'",
  },
  "judgment-field-unknown": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": unknown judgment field '" + text(parameters, "field") + "'",
  },
  "layer-expected": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": expected 'layer', got '" + text(parameters, "got") + "'",
  },
  "act-expected": {
    en: (parameters) =>
      "l." + text(parameters, "line") + ": act expected, got '" + text(parameters, "got") + "'",
  },
  // ---- space kernel diagnostics (rebuild plan item 13) ----
  "cycle-guard": {
    en: () =>
      "cycle guard: the closure re-entered itself and returned an empty list",
  },
  "no-concrete-target": {
    en: () =>
      "a refinement entry designates no concrete target - its address has no raw node and its closure is empty",
  },
  "ref-not-found": {
    en: (parameters) =>
      "the refinement entry '" + text(parameters, "ref") + "' resolves to nothing",
  },
  "ref-scalar": {
    en: (parameters) =>
      "the refinement entry '" + text(parameters, "ref") + "' resolves to a scalar, not an address",
  },
  "entry-not-designating": {
    en: (parameters) =>
      "a refinement entry is not a designation: " + text(parameters, "entry"),
  },
  // ---- checks and validation (rebuild plan item 15) ----
  "label-unknown": {
    en: (parameters) =>
      "the check label '" + text(parameters, "tag") + "' is unknown to the registry",
    fr: (parameters) =>
      "l'étiquette de check '" + text(parameters, "tag") + "' est inconnue du registre",
  },
  "algorithm-missing": {
    en: (parameters) =>
      "the check '" +
      text(parameters, "tag") +
      "' is declared in the registry but the kernel binds no algorithm to it",
    fr: (parameters) =>
      "le check '" +
      text(parameters, "tag") +
      "' est déclaré au registre mais le noyau ne lui lie aucun algorithme",
  },
  "unreadable-formula": {
    en: (parameters) =>
      "the formula of '" + text(parameters, "tag") + "' cannot be read: " + text(parameters, "detail"),
    fr: (parameters) =>
      "la formule de '" + text(parameters, "tag") + "' est illisible : " + text(parameters, "detail"),
  },
  "exhausted-formula": {
    en: (parameters) =>
      "the formula of '" +
      text(parameters, "tag") +
      "' exhausted its budget (" +
      text(parameters, "steps") +
      " steps) - a diagnostic, never a silent pass",
    fr: (parameters) =>
      "la formule de '" +
      text(parameters, "tag") +
      "' a épuisé son budget (" +
      text(parameters, "steps") +
      " pas) - un diagnostic, jamais un silence",
  },
  "slots-unbound": {
    en: (parameters) =>
      "the check withdraws - its slots are unbound: " + text(parameters, "slots"),
    fr: (parameters) =>
      "le check se retire - ses slots ne sont pas liés : " + text(parameters, "slots"),
  },
  "unknown-label": {
    en: (parameters) =>
      "the layer '" +
      text(parameters, "layer") +
      "' carries the check label '" +
      text(parameters, "tag") +
      "', unknown to the registry and to every couple",
    fr: (parameters) =>
      "la couche '" +
      text(parameters, "layer") +
      "' porte l'étiquette de check '" +
      text(parameters, "tag") +
      "', inconnue du registre et de tout couple",
  },
  "vacant-check": {
    en: (parameters) =>
      "the check '" +
      text(parameters, "tag") +
      "' at " +
      text(parameters, "where") +
      " cannot judge - its slot '" +
      text(parameters, "slot") +
      "' is unbound",
    fr: (parameters) =>
      "le check '" +
      text(parameters, "tag") +
      "' en " +
      text(parameters, "where") +
      " ne peut pas juger - son slot '" +
      text(parameters, "slot") +
      "' n'est pas lié",
  },
  "dead-binding": {
    en: (parameters) =>
      "the layer '" +
      text(parameters, "layer") +
      "' binds the slot '" +
      text(parameters, "slot") +
      "' at its root, dead for the instance-level check '" +
      text(parameters, "tag") +
      "' of '" +
      text(parameters, "readingLayer") +
      "'",
    fr: (parameters) =>
      "la couche '" +
      text(parameters, "layer") +
      "' lie le slot '" +
      text(parameters, "slot") +
      "' à sa racine, mort pour le check d'instance '" +
      text(parameters, "tag") +
      "' de '" +
      text(parameters, "readingLayer") +
      "'",
  },
  "redefined-check": {
    en: (parameters) =>
      "the check '" +
      text(parameters, "name") +
      "' is re-posed divergently: " +
      text(parameters, "definer") +
      " defined it, " +
      text(parameters, "reposer") +
      " re-poses it",
    fr: (parameters) =>
      "le check '" +
      text(parameters, "name") +
      "' est re-posé divergemment : " +
      text(parameters, "definer") +
      " l'a défini, " +
      text(parameters, "reposer") +
      " le re-pose",
  },
  "unsupported-level": {
    en: (parameters) =>
      "the check '" +
      text(parameters, "name") +
      "' at " +
      text(parameters, "where") +
      " declares the level '" +
      text(parameters, "level") +
      "' - the reading judges at layer roots only",
    fr: (parameters) =>
      "le check '" +
      text(parameters, "name") +
      "' en " +
      text(parameters, "where") +
      " déclare le niveau '" +
      text(parameters, "level") +
      "' - la lecture ne juge qu'aux racines des couches",
  },
  "missing-condition": {
    en: (parameters) =>
      "the check '" +
      text(parameters, "name") +
      "' at " +
      text(parameters, "where") +
      " carries a 'when' branch but no condition",
    fr: (parameters) =>
      "le check '" +
      text(parameters, "name") +
      "' en " +
      text(parameters, "where") +
      " porte une branche 'when' sans condition",
  },
  "template-out-of-scope": {
    en: (parameters) =>
      "the message template of '" +
      text(parameters, "name") +
      "' names the term '" +
      text(parameters, "term") +
      "' outside its judgment's quantified scope",
    fr: (parameters) =>
      "le gabarit du message de '" +
      text(parameters, "name") +
      "' nomme le terme '" +
      text(parameters, "term") +
      "' hors de la portée quantifiée de son jugement",
  },
  "expectation-violated": {
    en: (parameters) =>
      "the expected read '" +
      text(parameters, "address") +
      "' of '" +
      text(parameters, "layer") +
      "' is betrayed: expected " +
      text(parameters, "expected") +
      ", read " +
      text(parameters, "read"),
    fr: (parameters) =>
      "la lecture attendue '" +
      text(parameters, "address") +
      "' de '" +
      text(parameters, "layer") +
      "' est trahie : attendu " +
      text(parameters, "expected") +
      ", lu " +
      text(parameters, "read"),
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
    const params = message.params === undefined ? "" : " " + JSON.stringify(message.params);
    return message.code + params;
  }
  const params = message.params ?? {};
  if (language === "fr" && template.fr !== undefined) return template.fr(params);
  return template.en(params);
}
