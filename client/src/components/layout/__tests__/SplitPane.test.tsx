import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SplitPane } from "../SplitPane";

const originalInnerWidth = window.innerWidth;

const renderDesktopSplitPane = () => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1440,
  });
  return render(
    <SplitPane
      left={<div>Message editor</div>}
      right={<div>Live preview</div>}
    />,
  );
};

afterEach(() => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalInnerWidth,
  });
});

describe("SplitPane desktop separator", () => {
  it("prevents page scrolling while resizing with arrow keys", () => {
    renderDesktopSplitPane();
    const separator = screen.getByRole("separator");

    const leftEvent = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      separator.dispatchEvent(leftEvent);
    });

    expect(leftEvent.defaultPrevented).toBe(true);
    expect(separator.getAttribute("aria-valuenow")).toBe("48");

    const rightEvent = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      separator.dispatchEvent(rightEvent);
    });

    expect(rightEvent.defaultPrevented).toBe(true);
    expect(separator.getAttribute("aria-valuenow")).toBe("50");
  });

  it("supports Home and End to reach the configured split limits", () => {
    renderDesktopSplitPane();
    const separator = screen.getByRole("separator");

    fireEvent.keyDown(separator, { key: "Home" });
    expect(separator.getAttribute("aria-valuenow")).toBe("28");

    fireEvent.keyDown(separator, { key: "End" });
    expect(separator.getAttribute("aria-valuenow")).toBe("72");
  });

  it("ignores non-primary pointer buttons and clears drag state on window blur", () => {
    renderDesktopSplitPane();
    const separator = screen.getByRole("separator");

    fireEvent.pointerDown(separator, { button: 2, isPrimary: true });
    expect(document.body.style.cursor).toBe("");

    fireEvent.pointerDown(separator, { button: 0, isPrimary: true });
    expect(document.body.style.cursor).toBe("col-resize");

    window.dispatchEvent(new Event("blur"));

    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");
  });
});
