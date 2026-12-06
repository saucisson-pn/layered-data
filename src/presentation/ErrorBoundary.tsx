import { Component } from "react";
import type { ReactNode } from "react";
import { logEvent } from "../infrastructure/logging.ts";
import { RENDER_ERROR_CODE, boundaryStateFromError, initialBoundaryState } from "../models/errors.ts";
import type { BoundaryState } from "../models/errors.ts";
import { ErrorFallback } from "./ErrorFallback.tsx";

// The ErrorBoundary (issue 09): a render error in any child is caught,
// logged as a structured ERROR event with the cause preserved, and the
// fallback UI replaces the broken tree instead of a blank page.

/** Props of the ErrorBoundary component. */
export interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

/** Catches render errors of its children and renders the fallback. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, BoundaryState> {
  override state: BoundaryState = initialBoundaryState();

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return boundaryStateFromError(error);
  }

  override componentDidCatch(error: unknown): void {
    logEvent({
      level: "ERROR",
      event: "app.render.failed",
      fields: { code: RENDER_ERROR_CODE, cause: String(error) },
    });
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return <ErrorFallback code={this.state.code} />;
    }
    return this.props.children;
  }
}
