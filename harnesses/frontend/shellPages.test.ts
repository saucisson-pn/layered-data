import { asLayerName } from "../../src/domain/identifiers.ts";
import { asFormalismName } from "../../src/domain/formalismNames.ts";
import { asSourceText } from "../../src/domain/language/parser.ts";
import { buildWorkshopInventory } from "../../src/models/workshopInventory.ts";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { initI18n } from "../../src/infrastructure/i18n.ts";
import type { ResourceLoader } from "../../src/infrastructure/i18n.ts";
import { LayerReference } from "../../src/domain/addresses.ts";
import type { RawTree, RawValue } from "../../src/domain/addresses.ts";
import type { ThemeController } from "../../src/services/theme.ts";
import type { ToastService } from "../../src/services/toast.ts";
import type { ToastCode } from "../../src/models/toast.ts";
import type { ModelEditorSessionPort } from "../../src/services/modelEditorSession.ts";
import type { LanguageController } from "../../src/services/language.ts";
import type { AuthState } from "../../src/models/auth.ts";
import type { ReactElement } from "react";

// Anchor tests of the shell pages and chrome (issue 09): the landing
// page carries a real h1, NotFound renders inside the common shell
// shape, the loading state is announced, and the theme picker's copy is
// localized. Components load through Vite SSR (Node cannot run .tsx).

/** In-memory ResourceLoader serving the real locale files from disk. */
function createDiskResourceLoader(): ResourceLoader {
  return {
    loadResource(options) {
      const path = `src/public${options.path}`;
      return Promise.resolve(JSON.parse(readFileSync(path, "utf8")) as unknown);
    },
  };
}

/** A theme controller stub resolving to light. */
const STUB_THEME: ThemeController = {
  getChoice: () => "system",
  getResolved: () => "light",
  setChoice: () => {},
  subscribe: () => () => {},
};

type ComponentModule = Record<string, (props: Record<string, never>) => ReactElement>;

interface LoadComponentOptions {
  readonly server: ViteDevServer;
  readonly path: string;
  readonly name: string;
}

async function loadComponent(options: LoadComponentOptions): Promise<(props: Record<string, unknown>) => ReactElement> {
  const module = (await options.server.ssrLoadModule(resolve(options.path))) as ComponentModule;
  return module[options.name] as (props: Record<string, unknown>) => ReactElement;
}

void describe("shell pages and chrome", () => {
  void it("renders the landing page with a real h1, the 404 page, and the loading state", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const landing = await loadComponent({ server, path: "src/presentation/pages/LandingPage.tsx", name: "LandingPage" });
      const notFound = await loadComponent({ server, path: "src/presentation/pages/NotFoundPage.tsx", name: "NotFoundPage" });
      const loading = await loadComponent({ server, path: "src/presentation/LoadingState.tsx", name: "LoadingState" });
      const emptyCorpus = { trees: {}, sources: {}, inventory: buildWorkshopInventory({ trees: {} }) };
      const landingMarkup = renderToStaticMarkup(createElement(landing, { corpus: emptyCorpus }));
      assert.match(landingMarkup, /<h1>Layered Data<\/h1>/);
      const notFoundMarkup = renderToStaticMarkup(createElement(notFound, {}));
      assert.ok(notFoundMarkup.includes('data-testid="not-found-page"'));
      assert.match(notFoundMarkup, /<h1>404<\/h1>/);
      const loadingMarkup = renderToStaticMarkup(createElement(loading, {}));
      assert.ok(loadingMarkup.includes('role="status"'));
      assert.ok(loadingMarkup.includes('data-testid="loading-state"'));
    } finally {
      await server.close();
    }
  });

  void it("renders the theme picker with localized labels in English and French", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const picker = (await server.ssrLoadModule(resolve("src/presentation/ThemePicker.tsx"))) as unknown as {
        ThemePicker: (props: { readonly theme: ThemeController }) => ReactElement;
      };
      const english = renderToStaticMarkup(createElement(picker.ThemePicker, { theme: STUB_THEME }));
      assert.ok(english.includes('aria-label="Theme"'), `expected the English group label, got: ${english}`);
      assert.ok(english.includes(">Light<") && english.includes(">Dark<") && english.includes(">System<"));
      await instance.changeLanguage("fr");
      const french = renderToStaticMarkup(createElement(picker.ThemePicker, { theme: STUB_THEME }));
      assert.ok(french.includes('aria-label="Thème"'), `expected the French group label, got: ${french}`);
      assert.ok(french.includes(">Clair<") && french.includes(">Sombre<") && french.includes(">Système<"));
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});

void describe("logo family", () => {
  void it("picks the palette variant from the resolved theme", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const logo = (await server.ssrLoadModule(resolve("src/presentation/Logo.tsx"))) as unknown as {
        Logo: (props: { readonly resolved: string }) => ReactElement;
      };
      const light = renderToStaticMarkup(createElement(logo.Logo, { resolved: "light" }));
      assert.ok(light.includes('fill="#15803d"'), `expected the light accent, got: ${light}`);
      assert.ok(light.includes('stroke="#0f172a"'), `expected the light base, got: ${light}`);
      assert.ok(light.includes('aria-label="Layered Data"'));
      const dark = renderToStaticMarkup(createElement(logo.Logo, { resolved: "dark" }));
      assert.ok(dark.includes('fill="#4ade80"'), `expected the dark accent, got: ${dark}`);
      assert.ok(dark.includes('stroke="#f1f5f9"'), `expected the dark base, got: ${dark}`);
    } finally {
      await server.close();
    }
  });
});

void describe("the public pages (item 38)", () => {
  /** Builds one tree the compiler's own way: a dictionary of raw values. */
  function tree(entries: Record<string, RawValue>): RawTree {
    return entries;
  }

  /** The synthetic corpus of the page tests: two families, both edge kinds. */
  const TREES: Readonly<Record<string, RawTree>> = {
    graph: tree({}),
    dag: tree({ refines: [new LayerReference({ layer: asLayerName("graph") })] }),
    "petrinet-scheme": tree({ places: [new LayerReference({ layer: asLayerName("graph") })] }),
    "pt-petrinet": tree({ refines: [new LayerReference({ layer: asLayerName("petrinet-scheme") })] }),
  };
  const CORPUS = {
    trees: TREES,
    sources: { graph: "layer graph\n", dag: "layer dag refines @graph\n", "petrinet-scheme": "layer petrinet-scheme\n", "pt-petrinet": "layer pt-petrinet refines @petrinet-scheme\n" },
    inventory: buildWorkshopInventory({ trees: TREES }),
  };

  /** Loads one page component through Vite SSR and renders it statically. */
  async function renderPage(options: { readonly server: ViteDevServer; readonly path: string; readonly name: string; readonly props: Record<string, unknown> }): Promise<string> {
    const module = (await options.server.ssrLoadModule(resolve(options.path))) as Record<string, (props: Record<string, unknown>) => ReactElement>;
    const component = module[options.name] as (props: Record<string, unknown>) => ReactElement;
    return renderToStaticMarkup(createElement(component, options.props));
  }

  void it("renders the landing page with its four doors and the measured counts", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const markup = await renderPage({ server, path: "src/presentation/pages/LandingPage.tsx", name: "LandingPage", props: { corpus: CORPUS } });
      assert.match(markup, /<h1>Layered Data<\/h1>/);
      assert.ok(markup.includes('href="/hierarchy"'), `expected the Discover door, got: ${markup}`);
      assert.ok(markup.includes('href="/formalisms"'));
      assert.ok(markup.includes('href="/views"'));
      assert.ok(markup.includes('href="/install"'));
      // The counts are measured off the corpus: 4 layers, 2 families, 2 generations.
      assert.ok(markup.includes("4 layers"), `expected the measured layer count, got: ${markup}`);
      assert.ok(markup.includes("2 families"));
      assert.ok(markup.includes("2 generations"));
      await instance.changeLanguage("fr");
      const french = await renderPage({ server, path: "src/presentation/pages/LandingPage.tsx", name: "LandingPage", props: { corpus: CORPUS } });
      assert.ok(french.includes("4 couches"), `expected the French measured count, got: ${french}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });

  void it("renders the hierarchy page with the shared graph, the family chips and the legend", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const markup = await renderPage({ server, path: "src/presentation/pages/HierarchyPage.tsx", name: "HierarchyPage", props: { corpus: CORPUS } });
      assert.ok(markup.includes('data-testid="hierarchy-page"'));
      assert.ok(markup.includes('data-testid="refinement-graph"'), `expected the shared graph component, got: ${markup}`);
      // The two edge kinds are drawn distinctly and the legend names them.
      assert.ok(markup.includes("refinement-graph__edge--use"));
      assert.ok(markup.includes("inheritance (refines)"));
      assert.ok(markup.includes("use"));
      // The family chips: one per family, buttons with an honest pressed state.
      assert.ok(markup.includes('aria-pressed="false"'));
      assert.ok(markup.includes("petrinet-scheme"));
      await instance.changeLanguage("fr");
      const french = await renderPage({ server, path: "src/presentation/pages/HierarchyPage.tsx", name: "HierarchyPage", props: { corpus: CORPUS } });
      assert.ok(french.includes("héritage (refines)"));
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });

  void it("renders the formalisms page with the list on the left and exactly one current entry", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
      const markup = await renderPage({ server, path: "src/presentation/pages/FormalismsPage.tsx", name: "FormalismsPage", props: { corpus: CORPUS, layer: "dag" } });
      assert.ok(markup.includes('data-testid="formalisms-page"'));
      // The stable order: dag sorts before graph inside the list.
      const listStart = markup.indexOf("formalisms__list");
      const listEnd = markup.indexOf("formalisms__panel");
      assert.ok(listStart >= 0 && listEnd > listStart);
      const listMarkup = markup.slice(listStart, listEnd);
      assert.ok(listMarkup.indexOf(">dag<") < listMarkup.indexOf(">graph<"), "expected the sorted stable order");
      // Exactly one entry is current.
      assert.equal(markup.split('aria-current="page"').length - 1, 1);
      assert.ok(markup.includes('data-testid="formalism-panel"'));
      assert.ok(markup.includes("layer dag refines @graph"));
      // The unknown formalism answers the truthful missing copy.
      const missing = await renderPage({ server, path: "src/presentation/pages/FormalismsPage.tsx", name: "FormalismsPage", props: { corpus: CORPUS, layer: "elsewhere" } });
      assert.ok(missing.includes('data-testid="formalisms-missing"'));
      assert.ok(missing.includes("elsewhere"));
    } finally {
      await server.close();
    }
  });

  void it("renders the filiation, tutorial, install and views pages truthfully", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const filiation = await renderPage({ server, path: "src/presentation/pages/FiliationPage.tsx", name: "FiliationPage", props: { corpusCount: 4 } });
      assert.ok(filiation.includes('data-testid="filiation-page"'));
      assert.ok(filiation.includes("Frames and semantic networks"));
      assert.ok(filiation.includes("1974–1985"));
      const tutorial = await renderPage({ server, path: "src/presentation/pages/TutorialPage.tsx", name: "TutorialPage", props: { corpus: CORPUS } });
      assert.ok(tutorial.includes('data-testid="tutorial-page"'));
      // The embedded markdown: the prose and the code fence both render.
      assert.ok(tutorial.includes("refinement"));
      assert.ok(tutorial.includes("layer graph"));
      assert.ok(tutorial.includes("4 layers"), `expected the measured tutorial counts, got: ${tutorial}`);
      const install = await renderPage({ server, path: "src/presentation/pages/InstallPage.tsx", name: "InstallPage", props: { corpusCount: 4, extensionVersion: "0.0.0" } });
      assert.ok(install.includes('data-testid="install-page"'));
      assert.ok(install.includes("npm ci"));
      // The extension door of item 45: the .vsix download link and the
      // measured version line, read from the extension's own manifest.
      assert.ok(install.includes('data-testid="install-extension-download"'), `expected the .vsix download link, got: ${install}`);
      assert.ok(install.includes('href="/layered-data.vsix"'));
      assert.ok(install.includes("code --install-extension layered-data.vsix"));
      assert.ok(install.includes("Extension version 0.0.0"), `expected the measured extension version line, got: ${install}`);
      const views = await renderPage({ server, path: "src/presentation/pages/ViewsPage.tsx", name: "ViewsPage", props: { corpus: CORPUS } });
      assert.ok(views.includes('data-testid="views-page"'));
      // Item 51: the rendering has arrived - the door became the room.
      // The synthetic corpus carries no view, so no drawing renders
      // here (the e2e suite drives the real corpus's five); the
      // page's own honest states are pinned.
      assert.ok(views.includes('data-testid="views-rendered"'));
      assert.ok(views.includes('data-testid="views-counts"'));
      assert.ok(!views.includes('data-testid="views-drawing"'), `a corpus without views draws nothing, got: ${views.slice(0, 400)}`);
      assert.ok(!views.includes('data-testid="views-verdicts"'), `a corpus without views states no verdict`);
      // French renders the same pages localized.
      await instance.changeLanguage("fr");
      const frenchTutorial = await renderPage({ server, path: "src/presentation/pages/TutorialPage.tsx", name: "TutorialPage", props: { corpus: CORPUS } });
      assert.ok(frenchTutorial.includes("4 couches"), `expected the French tutorial counts, got: ${frenchTutorial.slice(0, 400)}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });

  void it("renders the shell navigation with exactly one current entry per public route", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
      const shellModule = (await server.ssrLoadModule(resolve("src/presentation/PageShell.tsx"))) as unknown as {
        PageShell: (props: Record<string, unknown>) => ReactElement;
      };
      const shellProps = {
        resolved: "light",
        theme: STUB_THEME,
        auth: { kind: "anonymous" },
        children: createElement("div", {}),
      };
      const hierarchy = renderToStaticMarkup(createElement(shellModule.PageShell, { ...shellProps, activeMenuEntry: "hierarchy" }));
      assert.equal(hierarchy.split('aria-current="page"').length - 1, 1);
      assert.ok(hierarchy.includes('href="/hierarchy"'));
      assert.ok(hierarchy.includes(">Hierarchy<"));
      const none = renderToStaticMarkup(createElement(shellModule.PageShell, { ...shellProps, activeMenuEntry: null }));
      assert.equal(none.split('aria-current="page"').length - 1, 0);
    } finally {
      await server.close();
    }
  });
});

void describe("the workshop and the editor (item 39)", () => {
  /** Loads one component through Vite SSR and renders it statically. */
  async function renderModule(options: { readonly server: ViteDevServer; readonly path: string; readonly name: string; readonly props: Record<string, unknown> }): Promise<string> {
    const module = (await options.server.ssrLoadModule(resolve(options.path))) as Record<string, (props: Record<string, unknown>) => ReactElement>;
    const component = module[options.name] as (props: Record<string, unknown>) => ReactElement;
    return renderToStaticMarkup(createElement(component, options.props));
  }

  /** A session port that never resolves: effects do not run in a static render anyway. */
  const NEVER_RESOLVING_SESSION: ModelEditorSessionPort = {
    resume: () => new Promise(() => {}),
    save: () => new Promise(() => {}),
    close: () => new Promise(() => {}),
  };

  void it("asks an anonymous visitor to sign in, and keeps an authenticated one on the bounded loading state", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const corpus = { trees: {}, sources: {}, inventory: buildWorkshopInventory({ trees: {} }) };
      const neverResolving = { listVisible: () => new Promise(() => {}), fetchSource: () => new Promise(() => {}) };
      const anonymous = await renderModule({
        server, path: "src/presentation/pages/WorkshopPage.tsx", name: "WorkshopPage",
        props: { auth: { kind: "anonymous" }, corpus, layers: neverResolving },
      });
      assert.ok(anonymous.includes('data-testid="workshop-page"'), `expected the workshop page, got: ${anonymous}`);
      assert.ok(anonymous.includes("Sign in to work in the workshop."), `expected the sign-in prompt, got: ${anonymous}`);
      const authenticated = await renderModule({
        server, path: "src/presentation/pages/WorkshopPage.tsx", name: "WorkshopPage",
        props: { auth: { kind: "authenticated", subject: "alice", name: undefined }, corpus, layers: neverResolving },
      });
      // The static render never runs effects: the bounded load stays on its visible loading state, never a blank.
      assert.ok(authenticated.includes('data-testid="loading-state"'), `expected the bounded loading state, got: ${authenticated}`);
      await instance.changeLanguage("fr");
      const french = await renderModule({
        server, path: "src/presentation/pages/WorkshopPage.tsx", name: "WorkshopPage",
        props: { auth: { kind: "anonymous" }, corpus, layers: neverResolving },
      });
      assert.ok(french.includes("Connectez-vous pour travailler dans l&#x27;atelier."), `expected the French prompt, got: ${french}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });

  void it("renders the panels with their measured data: layers, formalism, flattened, mechanism, cascade", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
      const layers = await renderModule({
        server, path: "src/presentation/workshop/WorkshopLayersPanel.tsx", name: "WorkshopLayersPanel",
        props: {
          layerNames: ["@alice/petri", "graph"],
          currentLayer: "graph",
          builtinCount: 1,
          sharedLayers: [{ name: asFormalismName("@alice/petri"), status: "draft", visibility: "private", source: asSourceText("layer @alice/petri\n") }],
          loadFailures: [{ name: "@bob/gone", reason: "timeout" }],
          parseFailures: [],
          onPick: () => {},
        },
      });
      assert.ok(layers.includes("1 built-in layers · 1 shared formalisms"), `expected the measured counts, got: ${layers}`);
      assert.ok(layers.includes('aria-current="true"'));
      assert.ok(layers.includes("@bob/gone"), "expected the visible load failure");
      const flat = await renderModule({
        server, path: "src/presentation/workshop/FlatDataPanel.tsx", name: "FlatDataPanel",
        props: {
          address: { layer: "child", path: [] },
          rows: [
            { key: "size", kind: "scalar", label: "7", target: null, winner: { layer: "child", path: [] } },
            { key: "color", kind: "scalar", label: '"red"', target: null, winner: { layer: "base", path: [] } },
            { key: "nested", kind: "view", label: "@child/nested", target: { layer: "child", path: ["nested"] }, winner: { layer: "base", path: [] } },
          ],
          selectedKey: null,
          historyLength: 0,
          onBack: () => {},
          onReset: () => {},
          onSegment: () => {},
          onOpen: () => {},
          onSelectKey: () => {},
        },
      });
      assert.ok(flat.includes('data-testid="workshop-address"'));
      assert.ok(flat.includes("@child"), "expected the address strip");
      assert.ok(flat.includes("@base"), "expected the first-wins winner");
      assert.ok(flat.includes("@child/nested"), "expected the view target");
      const mechanism = await renderModule({
        server, path: "src/presentation/workshop/MechanismPanel.tsx", name: "MechanismPanel",
        props: {
          scan: { rows: [
            { source: { layer: "transparentChild", path: [] }, status: "transparent", label: "∅" },
            { source: { layer: "base", path: [] }, status: "provides", label: '"red"' },
          ], winnerIndex: 1 },
          selectedKey: "color",
          closure: [{ layer: "transparentChild", path: [] }, { layer: "base", path: [] }],
        },
      });
      assert.ok(mechanism.includes("transparent"), "expected the transparent status");
      assert.ok(mechanism.includes("provides"), "expected the provides status");
      assert.ok(mechanism.includes("workshop-scan__row--winner"), "expected the winner highlighted");
      assert.ok(mechanism.includes("@base"), "expected the closure fold");
      const cascade = await renderModule({
        server, path: "src/presentation/workshop/CascadePanel.tsx", name: "CascadePanel",
        props: {
          history: [{ layer: "graph", path: [] }, { layer: "child", path: [] }],
          chain: [{ layer: "base", path: [] }],
        },
      });
      assert.ok(cascade.includes("workshop-cascade__card--active"), "expected exactly the last card active");
      assert.ok(cascade.includes("@base"), "expected the refined-types chain");
    } finally {
      await server.close();
    }
  });

  void it("renders the editor door and the two main tabs in the shell menu", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
      const editor = await renderModule({
        server, path: "src/presentation/pages/EditorPage.tsx", name: "EditorPage",
        props: { auth: { kind: "anonymous" }, corpus: { trees: {}, sources: {}, inventory: buildWorkshopInventory({ trees: {} }) }, session: NEVER_RESOLVING_SESSION },
      });
      assert.ok(editor.includes('data-testid="editor-page"'), `expected the editor page, got: ${editor}`);
      assert.ok(editor.includes("Sign in to draw models in the editor."), `expected the sign-in prompt, got: ${editor}`);
      const shellModule = (await server.ssrLoadModule(resolve("src/presentation/PageShell.tsx"))) as unknown as {
        PageShell: (props: Record<string, unknown>) => ReactElement;
      };
      const shell = renderToStaticMarkup(createElement(shellModule.PageShell, {
        resolved: "light",
        theme: STUB_THEME,
        auth: { kind: "anonymous" },
        activeMenuEntry: "workshop",
        children: createElement("div", {}),
      }));
      assert.ok(shell.includes('href="/workshop"'), "expected the Workshop tab in the menu");
      assert.ok(shell.includes('href="/editor"'), "expected the Editor tab in the menu");
      assert.ok(shell.includes(">Workshop<"));
      assert.ok(shell.includes(">Editor<"));
    } finally {
      await server.close();
    }
  });
});

void describe("the source view and the glossary tooltips (item 40)", () => {
  /** Loads one component through Vite SSR and renders it statically. */
  async function renderModule(options: { readonly server: ViteDevServer; readonly path: string; readonly name: string; readonly props: Record<string, unknown> }): Promise<string> {
    const module = (await options.server.ssrLoadModule(resolve(options.path))) as Record<string, (props: Record<string, unknown>) => ReactElement>;
    const component = module[options.name] as (props: Record<string, unknown>) => ReactElement;
    return renderToStaticMarkup(createElement(component, options.props));
  }

  /** The source fixture of the view pins: a note, a head, one member. */
  const SOURCE = [
    "// the note of the layer",
    "layer graph",
    "  specification",
    "    graph",
    "      abstract node",
    "",
  ].join("\n");

  void it("renders the formalism panel's structured source: notes attached, lines clickable", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
      const markup = await renderModule({
        server, path: "src/presentation/workshop/FormalismPanel.tsx", name: "FormalismPanel",
        props: {
          address: { layer: "graph", path: [] },
          declaredRefines: [],
          source: SOURCE,
          onGoto: () => {},
        },
      });
      assert.ok(markup.includes('data-testid="source-view"'), `expected the structured source view, got: ${markup}`);
      // The comment line renders attached, with its note class.
      assert.ok(markup.includes("source-view__line--note"));
      assert.ok(markup.includes("the note of the layer"));
      // The layer head is a clickable targeted line (original #224).
      assert.ok(markup.includes("layer graph"), "expected the layer head line");
      assert.ok(markup.includes("source-view__line--target"), "expected the targeted lines to be clickable");
      // The click hint tells the truth about what a click does.
      assert.ok(markup.includes("Click a line to open its entry in the flattened data."));
    } finally {
      await server.close();
    }
  });

  void it("renders the tutorial's marked notions with their full definitions as tooltips (never truncated)", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const corpus = { trees: {}, sources: {}, inventory: buildWorkshopInventory({ trees: {} }) };
      const markup = await renderModule({
        server, path: "src/presentation/pages/TutorialPage.tsx", name: "TutorialPage",
        props: { corpus },
      });
      // The marked term renders as the localized word with its full definition in the tooltip.
      assert.ok(markup.includes('class="notion"'), `expected marked notion spans, got: ${markup.slice(0, 300)}`);
      assert.ok(markup.includes("A named block of definitions"), "expected the full English definition as the tooltip");
      assert.ok(!markup.includes("…"), "no definition is truncated with an ellipsis");
      assert.ok(markup.includes(">layer<"), "expected the localized term");
      await instance.changeLanguage("fr");
      const french = await renderModule({
        server, path: "src/presentation/pages/TutorialPage.tsx", name: "TutorialPage",
        props: { corpus },
      });
      assert.ok(french.includes("Un bloc de d"), `expected the full French definition as the tooltip, got: ${french.slice(0, 300)}`);
      assert.ok(french.includes(">couche<"), "expected the French term");
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});

void describe("the editor page (item 41)", () => {
  /** Loads one page component through Vite SSR and renders it statically. */
  async function renderPage(options: { readonly server: ViteDevServer; readonly path: string; readonly name: string; readonly props: Record<string, unknown> }): Promise<string> {
    const module = (await options.server.ssrLoadModule(resolve(options.path))) as Record<string, (props: Record<string, unknown>) => ReactElement>;
    const component = module[options.name] as (props: Record<string, unknown>) => ReactElement;
    return renderToStaticMarkup(createElement(component, options.props));
  }

  /** A session port that never resolves: effects do not run in a static render anyway. */
  const STUB_SESSION: ModelEditorSessionPort = {
    resume: () => new Promise(() => {}),
    save: () => new Promise(() => {}),
    close: () => new Promise(() => {}),
  };

  /** A minimal corpus: the editor's own static render does not read it. */
  const CORPUS = { trees: {}, sources: {}, inventory: buildWorkshopInventory({ trees: {} }) };

  void it("asks an anonymous visitor to sign in, in English and in French (original #198)", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const anonymous: AuthState = { kind: "anonymous" };
      const markup = await renderPage({ server, path: "src/presentation/pages/EditorPage.tsx", name: "EditorPage", props: { auth: anonymous, corpus: CORPUS, session: STUB_SESSION } });
      assert.ok(markup.includes('data-testid="editor-page"'), `expected the editor page, got: ${markup}`);
      // The honest sign-in prompt, never an infinite spinner.
      assert.ok(markup.includes("Sign in to draw models in the editor."), `expected the English prompt, got: ${markup}`);
      await instance.changeLanguage("fr");
      const french = await renderPage({ server, path: "src/presentation/pages/EditorPage.tsx", name: "EditorPage", props: { auth: anonymous, corpus: CORPUS, session: STUB_SESSION } });
      assert.ok(french.includes("Connectez-vous pour dessiner des mod"), `expected the French prompt, got: ${french}`);
      assert.ok(french.includes("diteur."), `expected the French prompt's editor mention, got: ${french}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });

  void it("renders the live region beside the loading state for a signed-in visitor", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
      const authenticated: AuthState = { kind: "authenticated", subject: "alice", name: undefined };
      const markup = await renderPage({ server, path: "src/presentation/pages/EditorPage.tsx", name: "EditorPage", props: { auth: authenticated, corpus: CORPUS, session: STUB_SESSION } });
      // The canvas announcements travel through a polite live region.
      assert.ok(markup.includes('data-testid="editor-live-region"'), `expected the live region, got: ${markup}`);
      assert.ok(markup.includes('role="status"'));
      // The resume has not answered yet (the port never resolves in a
      // static render): the honest loading state, no form, no canvas.
      assert.ok(markup.includes('data-testid="loading-state"'));
      assert.ok(!markup.includes('data-testid="editor-canvas"'), `no canvas before the session resumes, got: ${markup}`);
    } finally {
      await server.close();
    }
  });
});

void describe("the preferences page (item 46)", () => {
  /** Loads one page component through Vite SSR and renders it statically. */
  async function renderPage(options: { readonly server: ViteDevServer; readonly path: string; readonly name: string; readonly props: Record<string, unknown> }): Promise<string> {
    const module = (await options.server.ssrLoadModule(resolve(options.path))) as Record<string, (props: Record<string, unknown>) => ReactElement>;
    const component = module[options.name] as (props: Record<string, unknown>) => ReactElement;
    return renderToStaticMarkup(createElement(component, options.props));
  }

  /** A language controller stub: English, recording nothing (static render). */
  const STUB_LANGUAGE: LanguageController = {
    getLanguage: () => "en",
    setLanguage: () => {},
  };

  void it("asks an anonymous visitor to sign in, in English and in French", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const anonymous: AuthState = { kind: "anonymous" };
      const markup = await renderPage({ server, path: "src/presentation/pages/PreferencesPage.tsx", name: "PreferencesPage", props: { auth: anonymous, language: STUB_LANGUAGE, theme: STUB_THEME } });
      assert.ok(markup.includes('data-testid="preferences-page"'), `expected the preferences page, got: ${markup}`);
      assert.ok(markup.includes("Sign in to set your preferences."), `expected the English prompt, got: ${markup}`);
      await instance.changeLanguage("fr");
      const french = await renderPage({ server, path: "src/presentation/pages/PreferencesPage.tsx", name: "PreferencesPage", props: { auth: anonymous, language: STUB_LANGUAGE, theme: STUB_THEME } });
      assert.ok(french.includes("Connectez-vous pour régler vos préférences."), `expected the French prompt, got: ${french}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });

  void it("renders the language choices and the theme picker for the signed-in visitor", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
      const authenticated: AuthState = { kind: "authenticated", subject: "alice", name: undefined };
      const markup = await renderPage({ server, path: "src/presentation/pages/PreferencesPage.tsx", name: "PreferencesPage", props: { auth: authenticated, language: STUB_LANGUAGE, theme: STUB_THEME } });
      assert.ok(markup.includes('data-testid="preferences-page"'));
      // The two language radios, each named in its own tongue.
      assert.ok(markup.includes('type="radio"'), `expected the language radios, got: ${markup}`);
      assert.ok(markup.includes("English</label>") && markup.includes("Français</label>"));
      // The shared theme picker rides the page.
      assert.ok(markup.includes('data-testid="theme-picker"'), `expected the shared theme picker, got: ${markup}`);
    } finally {
      await server.close();
    }
  });
});

void describe("toast region", () => {
  void it("renders a pushed probe-failure toast with its localized message and dismiss label", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const toastModule = (await server.ssrLoadModule(resolve("src/presentation/toast.tsx"))) as unknown as {
        ToastProvider: (props: { readonly service: ToastService; readonly children: ReactElement }) => ReactElement;
      };
      const serviceModule = (await server.ssrLoadModule(resolve("src/services/toast.ts"))) as unknown as {
        createToastService(): ToastService;
      };
      const toastModel = (await server.ssrLoadModule(resolve("src/models/toast.ts"))) as unknown as {
        toastCode(this: void, value: string): ToastCode;
      };
      const brand = toastModel.toastCode;
      const service = serviceModule.createToastService();
      service.push({ variant: "error", code: brand("probe-failed") });
      const markup = renderToStaticMarkup(
        createElement(toastModule.ToastProvider, { service, children: createElement("div", {}) }),
      );
      assert.ok(markup.includes('data-toast-code="probe-failed"'));
      assert.ok(markup.includes("The health probe failed"), `expected the English message, got: ${markup}`);
      assert.ok(markup.includes("Dismiss"), `expected the English dismiss label, got: ${markup}`);
      await instance.changeLanguage("fr");
      const french = renderToStaticMarkup(
        createElement(toastModule.ToastProvider, { service, children: createElement("div", {}) }),
      );
      assert.ok(french.includes("Échec de la sonde de santé"), `expected the French message, got: ${french}`);
      assert.ok(french.includes("Fermer"), `expected the French dismiss label, got: ${french}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});
