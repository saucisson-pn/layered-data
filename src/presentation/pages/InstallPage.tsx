import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";

// The install page (item 38, original #246): how to run the workshop
// locally - clone, install, the local server without an IdP, the
// verification commands - truthfully for THIS repository, and a
// truthful word on the VS Code extension: the .ld grammar harness
// and the downloadable .vsix are item 45 of the plan, not shipped
// yet, and the page says so instead of promising a link. The command
// blocks are the artifact: code feeds both tongues unchanged.

/** One command block: the artifact, never localized. */
function CodeBlock(props: { children: string }): ReactElement {
  return <pre className="install__code">{props.children}</pre>;
}

/** Props of the InstallPage component. */
export interface InstallPageProps {
  readonly corpusCount: number;
}

/** The install page: run the workshop locally, truthfully. */
export function InstallPage(props: InstallPageProps): ReactElement {
  const { t } = useAppTranslation();
  return (
    <article data-testid="install-page" className="install">
      <h1>{t("install.title")}</h1>
      <p className="install__intro">{t("install.intro", { count: props.corpusCount })}</p>
      <section>
        <h2>{t("install.run.title")}</h2>
        <p>{t("install.run.text")}</p>
        <CodeBlock>{"git clone https://github.com/saucisson-pn/layered-data.git\ncd layered-data\nnpm ci\nAUTH_DISABLED=1 npm run dev:server"}</CodeBlock>
        <p>{t("install.run.ports")}</p>
        <CodeBlock>{"npm run dev      # the workshop, hot reload\nnpm test         # the whole verification chain\nnpm run build    # the production bundle"}</CodeBlock>
      </section>
      <section>
        <h2>{t("install.extension.title")}</h2>
        <p>{t("install.extension.pending")}</p>
      </section>
    </article>
  );
}
