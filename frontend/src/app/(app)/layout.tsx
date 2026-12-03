import { AppNav } from "@/components/shell/app-nav";
import { RequireViewer } from "@/components/shell/require-viewer";
import { ShellSkipLink } from "@/components/shell/skip-link";
import { MesLiveProvider } from "@/lib/mes/live-provider";

// Every screen in this tree resolves its viewer in the browser from
// `/api/mes/session`, so no prerendered shell can hold the screen's content.
export const instant = false;

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireViewer>
      <MesLiveProvider>
        <div className="flex min-h-screen flex-col bg-background">
          <ShellSkipLink />
          <AppNav />
          <main
            id="main-content"
            // The skip link targets this element; tabIndex -1 lets a fragment
            // navigation move focus here without adding it to the tab order.
            tabIndex={-1}
            className="mx-auto w-full max-w-[1312px] flex-1 px-6 py-8"
          >
            {children}
          </main>
        </div>
      </MesLiveProvider>
    </RequireViewer>
  );
}
