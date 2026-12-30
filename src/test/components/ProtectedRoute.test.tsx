import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import ProtectedRoute from "../../components/ProtectedRoute";

describe("ProtectedRoute", () => {
  const testChild = <div data-testid="child-content">Protected Content</div>;

  it("shows loading spinner when isLoggedIn is null", () => {
    render(
      <MemoryRouter>
        <ProtectedRoute isLoggedIn={null}>
          {testChild}
        </ProtectedRoute>
      </MemoryRouter>,
    );
    
    const spinner = document.querySelector(".animate-spin");
    expect(spinner).toBeInTheDocument();
    expect(screen.queryByTestId("child-content")).not.toBeInTheDocument();
  });

  it("redirects to signin when not logged in", () => {
    render(
      <MemoryRouter initialEntries={["/protected"]}>
        <Routes>
          <Route
            path="/protected"
            element={
              <ProtectedRoute isLoggedIn={false}>
                {testChild}
              </ProtectedRoute>
            }
          />
          <Route path="/signin" element={<div>Signin page</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Signin page")).toBeInTheDocument();
    expect(screen.queryByTestId("child-content")).not.toBeInTheDocument();
  });

  it("renders children when logged in", () => {
    render(
      <MemoryRouter>
        <ProtectedRoute isLoggedIn={true}>
          {testChild}
        </ProtectedRoute>
      </MemoryRouter>,
    );
    
    expect(screen.getByTestId("child-content")).toBeInTheDocument();
    expect(screen.getByText("Protected Content")).toBeInTheDocument();
  });

  it("has correct loading styling", () => {
    const { container } = render(
      <MemoryRouter>
        <ProtectedRoute isLoggedIn={null}>
          {testChild}
        </ProtectedRoute>
      </MemoryRouter>,
    );
    
    const loader = container.firstChild as HTMLElement;
    expect(loader).toHaveClass("h-screen", "bg-background", "flex", "items-center", "justify-center");
  });

  describe("without an account", () => {
    const app = (initialEntries: string[], initialIndex?: number) => (
      <MemoryRouter initialEntries={initialEntries} initialIndex={initialIndex}>
        <Routes>
          <Route path="/" element={<ProtectedRoute isLoggedIn={false} startWithoutAccount="/library">{testChild}</ProtectedRoute>} />
          <Route path="/library" element={<Link to="/">Home</Link>} />
          <Route path="/signin" element={<div>Signin page</div>} />
        </Routes>
      </MemoryRouter>
    );

    it("starts in the library, and asks for an account only when home is chosen", () => {
      render(app(["/"]));
      expect(screen.queryByText("Signin page")).not.toBeInTheDocument();
      fireEvent.click(screen.getByText("Home"));
      expect(screen.getByText("Signin page")).toBeInTheDocument();
    });
  });
});
