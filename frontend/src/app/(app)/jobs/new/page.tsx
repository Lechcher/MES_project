import { CreateTicketView } from "@/components/jobs/create-ticket-view";

// The viewer is resolved in the browser from `/api/mes/session`, so this screen
// has no prerendered content. Declaring the segment as allowed to block stops the
// framework from reporting it as an unrenderable segment during validation.

export const instant = false;

export default function CreateTicketPage() {
  return <CreateTicketView />;
}
