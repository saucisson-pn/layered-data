import type { ReactElement } from "react";
import { useMemo } from "react";
import type { MarkdownBlock } from "../../models/markdownBlocks.ts";
import { parseMarkdownBlocks } from "../../models/markdownBlocks.ts";
import { parseNotionSegments } from "../../models/notions.ts";
import { glossaryEntryOf } from "../../models/glossary.ts";
import type { GlossaryEntry } from "../../models/glossary.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import { useAppTranslation } from "../i18n.ts";
import TUTORIAL_EN from "./tutorial.en.md?raw";
import TUTORIAL_FR from "./tutorial.fr.md?raw";

// The tutorial page (item 38, rebuilt by item 40, original #224,
// #230, findings #317, #323 to #325): the prose lives in a
// hand-editable markdown file per locale, embedded at build time and
// parsed by the measured dialect. The marked notions - ⟪key⟫ -
// resolve to the glossary's localized term with its full definition
// as the tooltip: never truncated, no slice, no ellipsis (the
// finding #317 fix is the absence of the truncation), and the
// coverage property test asserts that every mark of both locales
// resolves to one entry (finding #323's hole is closed by
// measurement). One name per concept: the mark carries the canonical
// key, "first-wins" is the mechanism's single spelling (finding
// #325), and the lens/viewpoint pair is the only rendering
// vocabulary (finding #324). The measured corpus counts render beside
// the heading; the code fences feed both tongues unchanged.

/** Fields of localizedEntry. */
interface LocalizedEntryOptions {
  readonly entry: GlossaryEntry;
  readonly language: string;
}

/** The localized face of one glossary entry. */
function localizedEntry(options: LocalizedEntryOptions): { term: string; definition: string } {
  return options.language.startsWith("fr")
    ? { term: options.entry.term.fr, definition: options.entry.definition.fr }
    : { term: options.entry.term.en, definition: options.entry.definition.en };
}

/** Renders the marked notions of one prose string with their tooltips. */
function NotionText(props: { text: string; language: string }): ReactElement {
  const segments = parseNotionSegments({ text: props.text });
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === "text") {
          return <span key={index}>{segment.text}</span>;
        }
        const entry = glossaryEntryOf({ key: segment.key });
        if (entry === null) {
          // The coverage property test catches this hole loudly; the
          // page never crashes on a stray mark.
          return <span key={index}>{segment.key}</span>;
        }
        const localized = localizedEntry({ entry, language: props.language });
        return (
          <span
            key={index}
            className="notion"
            title={localized.definition}
            aria-label={`${localized.term} : ${localized.definition}`}
          >
            {localized.term}
          </span>
        );
      })}
    </>
  );
}

/** Renders one block of the measured dialect, its notions resolved. */
function Block(props: { block: MarkdownBlock; language: string }): ReactElement {
  switch (props.block.kind) {
    case "heading": {
      const TagName = (props.block.level <= 1 ? "h2" : props.block.level === 2 ? "h3" : "h4") as "h2" | "h3" | "h4";
      return (
        <TagName>
          <NotionText text={props.block.text} language={props.language} />
        </TagName>
      );
    }
    case "paragraph":
      return (
        <p>
          <NotionText text={props.block.text} language={props.language} />
        </p>
      );
    case "list":
      return (
        <ul>
          {props.block.items.map((item, index) => (
            <li key={index}>
              <NotionText text={item} language={props.language} />
            </li>
          ))}
        </ul>
      );
    case "code":
      return <pre className="tutorial__code">{props.block.text}</pre>;
    default: {
      // Exhaustiveness guard over the closed block-kind set.
      const exhaustive: never = props.block;
      throw new Error(`unknown markdown block: ${String(exhaustive)}`);
    }
  }
}

/** Props of the TutorialPage component. */
export interface TutorialPageProps {
  readonly corpus: WorkshopCorpus;
}

/** The tutorial page: the embedded markdown walkthrough, measured and annotated. */
export function TutorialPage(props: TutorialPageProps): ReactElement {
  const { t, language } = useAppTranslation();
  const source = language.startsWith("fr") ? TUTORIAL_FR : TUTORIAL_EN;
  const blocks = useMemo(() => parseMarkdownBlocks({ source }), [source]);
  const { counts } = props.corpus.inventory;
  return (
    <article data-testid="tutorial-page" className="tutorial">
      <h1>{t("tutorial.title")}</h1>
      <p className="tutorial__counts" data-testid="tutorial-counts">
        {t("tutorial.counts", { layers: counts.layers, families: counts.families, generations: counts.generations })}
      </p>
      <div className="tutorial__prose">
        {blocks.map((block, index) => (
          <Block key={index} block={block} language={language} />
        ))}
      </div>
    </article>
  );
}
