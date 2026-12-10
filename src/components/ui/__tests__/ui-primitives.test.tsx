import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Badge, Button, Input, KpiCard, Modal } from "@/components/ui";

describe("HAFNIR UI primitives", () => {
  it("renders Button with loading state and disables interaction", () => {
    const onClick = vi.fn();
    render(
      <Button isLoading onClick={onClick}>
        Submit
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Submit" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("renders Input with label and error state", () => {
    render(
      <Input
        name="email"
        label="Email address"
        placeholder="trader@hafnir.io"
        error="Invalid email"
      />,
    );

    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    expect(screen.getByText("Invalid email")).toBeInTheDocument();
  });

  it("renders KpiCard with value and delta", () => {
    render(
      <KpiCard
        label="Total Balance"
        value="$0.00"
        delta="+12.5%"
        deltaTone="positive"
      />,
    );

    expect(screen.getByText("Total Balance")).toBeInTheDocument();
    expect(screen.getByText("$0.00")).toBeInTheDocument();
    expect(screen.getByText("+12.5%")).toBeInTheDocument();
  });

  it("renders Modal when open and closes on Escape", () => {
    const onClose = vi.fn();
    render(
      <Modal
        open
        onClose={onClose}
        title="Connect Your Wallet"
        badge={<Badge variant="emerald">Optional</Badge>}
      >
        <p>Wallet providers</p>
      </Modal>,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Optional")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
