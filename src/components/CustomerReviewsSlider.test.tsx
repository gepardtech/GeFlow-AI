import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CustomerReviewsSlider } from "./CustomerReviewsSlider";

describe("CustomerReviewsSlider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders Saram Zahid's real review without pagination controls when only 1 review exists", () => {
    render(
      <MemoryRouter>
        <CustomerReviewsSlider
          quotes={[
            {
              id: "saram_zahid_digitsons",
              quote:
                "GeFlow strips away the clutter of traditional POS software. With real-time inventory tracking, AI-assisted SKU setup, and built-in customer credit (Udhar) management, everything a store owner needs is one click away.",
              author: "Saram Zahid",
              storeType: "Founder, DigitSons",
              city: "",
            },
          ]}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/Saram Zahid/)).toBeInTheDocument();
    expect(screen.getByText(/Founder, DigitSons/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next review" })).not.toBeInTheDocument();
  });

  it("activates slider controls and switches slides cleanly when multiple reviews exist", () => {
    render(
      <MemoryRouter>
        <CustomerReviewsSlider
          quotes={[
            {
              id: "r1",
              quote: "First verified review text for testing slider.",
              author: "Saram Zahid",
              storeType: "Founder, DigitSons",
              city: "",
            },
            {
              id: "r2",
              quote: "Second verified review text for testing slider.",
              author: "Store Two",
              storeType: "Pharmacy",
              city: "Lahore",
            },
          ]}
        />
      </MemoryRouter>
    );

    const nextBtn = screen.getByRole("button", { name: "Next review" });
    const dots = screen.getAllByRole("tab");
    expect(dots).toHaveLength(2);
    expect(dots[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.click(nextBtn);
    expect(dots[1]).toHaveAttribute("aria-selected", "true");
  });
});
