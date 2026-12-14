import type { ReactElement } from "react";
import { useMemo } from "react";
import type { MarkdownBlock } from "../../models/markdownBlocks.ts";
import { parseMarkdownBlocks } from "../../models/markdownBlocks.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import { useAppTranslation } from "../i18n.ts";
import TUTORIAL_EN from "./tutorial.en.md?raw";
import TUTORIAL_FR from "./tutorial.fr.md?raw";

// The tutorial page (item 38, original #224): the prose lives in a
// hand-editable markdown file per locale, embedded at build time and
// parsed by the measured dialect (headings, paragraphs, lists, code
// fences) - the code is the artifact, the markdown is the narration,
// and both are editable by hand. The code fences feed both tongues
// unchanged; the measured corpus counts render beside the heading so
// the page never hardcodes a quantity. The interactive flattened
// listing of the original's ldflat fences is the flattened view of
// items 39 and 40, not rebuilt here.

/** Props of the TutorialPage component. */
export interface TutorialPageProps {
  readonly corpus: WorkshopCorpus;
}

/** Renders one block of the measured dialect. */
function Block(props: { block: MarkdownBlock }): ReactElement {
  switch (props.block.kind) {
    case "heading": {
      const TagName = props.block.level <= 1 ? "h2" : props.block.level === 2 ? "h3" : "h4";
      return <TagName>{props.block.text}</TagName>;
    }
    case "paragraph":
      return <p>{props.block.text}</p>;
    case "list":
      return (
        <ul>
          {props.block.items.map((item, index) => (
            <li key={index}>{item}</li>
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

/** The tutorial page: the embedded markdown walkthrough, measured. */
export function TutorialPage(props: TutorialPageProps): ReactElement {
  const { t, language } = useAppTranslation();
  const source = language === "fr" ? TUTORIAL_FR : TUTORIAL_EN;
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
          <Block key={index} block={block} />
        ))}
      </div>
    </article>
  );
}
