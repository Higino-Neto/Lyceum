import { Toaster } from "react-hot-toast";

const toasterStyle = {
  background: "var(--surface)",
  color: "var(--foreground)",
  border: "1px solid var(--border)",
  borderRadius: "4px",
  padding: "12px 16px",
  fontSize: "14px",
};

/** Toast host themed with the app's semantic tokens (main and reading windows). */
export default function AppToaster() {
  return (
    <Toaster
      position="top-center"
      toastOptions={{
        duration: 4000,
        style: {
          ...toasterStyle,
        },
        success: {
          iconTheme: {
            primary: "var(--primary)",
            secondary: "var(--surface)",
          },
          style: {
            borderColor: "var(--border)",
          },
        },
        error: {
          iconTheme: {
            primary: "var(--destructive)",
            secondary: "var(--surface)",
          },
          style: {
            borderColor: "var(--border)",
          },
        },
      }}
    />
  );
}
