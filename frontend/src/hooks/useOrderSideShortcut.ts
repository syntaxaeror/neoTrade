import { useEffect } from "react";

/**
 * Left/Right arrow toggles BUY/SELL while this modal is open.
 * Scoped to window (not a container div) so it works regardless of which
 * element currently has focus — matches useEscapeKey's approach.
 * Ignored while the user is typing in a text/number input so it doesn't
 * fight normal field editing.
 */
export function useOrderSideShortcut(onSelectSide: (side: "B" | "S") => void, active: boolean = true) {
  useEffect(() => {
    if (!active) return;

    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isTyping = ["INPUT", "TEXTAREA"].includes(target.tagName);
      if (isTyping) return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onSelectSide("B");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onSelectSide("S");
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onSelectSide, active]);
}