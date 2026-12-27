import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

interface Props {
  children: ReactNode;
  /** Leave the part out instead of showing a message: for extras the page works without. */
  quiet?: boolean;
  /** When this changes (a new page, say), try again. */
  resetKey?: string;
}

/** Keeps one broken part from blanking the whole app. */
export default class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error("Part of the page failed", error);
  }

  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <main role="alert" className="flex min-h-[60vh] flex-col items-center justify-center gap-4 bg-background px-4 text-center text-foreground">
        <h1 className="text-2xl font-semibold">This page couldn't be shown</h1>
        <p className="max-w-md text-muted-foreground">Your documents and settings are safe. Reload the page to try again.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button onClick={() => window.location.reload()}>Reload the page</Button>
          <Button variant="outline" onClick={() => window.location.assign("/support")}>Contact support</Button>
        </div>
      </main>
    );
  }
}
