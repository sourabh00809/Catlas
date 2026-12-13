import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Badge, Button, Divider, Kbd, SectionLabel, Spinner } from "./ui";

describe("ui primitives", () => {
  it("renders a button and forwards clicks", () => {
    const onClick = vi.fn();
    render(
      <Button variant="primary" onClick={onClick}>
        Analyze
      </Button>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders badges, labels, keys and dividers", () => {
    render(
      <div>
        <Badge tone="success">verified</Badge>
        <SectionLabel>Evidence</SectionLabel>
        <Kbd>Ctrl K</Kbd>
        <Divider />
        <Spinner />
      </div>,
    );

    expect(screen.getByText("verified")).toBeInTheDocument();
    expect(screen.getByText("Evidence")).toBeInTheDocument();
    expect(screen.getByText("Ctrl K")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
  });
});
