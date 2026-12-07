import { Suspense } from "react";
import { JobsView } from "@/components/jobs/jobs-view";

// The viewer is resolved in the browser from `/api/mes/session`, so this screen
// has no prerendered content. Declaring the segment as allowed to block stops
// the framework from reporting it as an unrenderable segment during validation.

export const instant = false;

export default function JobsPage() {
  return (
    // The board keeps its selection in the URL (`?task=`), and a client
    // component reading search params renders inside a Suspense boundary.
    <Suspense>
      <JobsView />
    </Suspense>
  );
}
