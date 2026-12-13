import { AnalyticsPanel } from "@/components/shoptify/analytics-panel";
import { ShoptifyScreen } from "@/components/shoptify/shoptify-screen";

export const instant = false;

export default function ShoptifyAnalyticsPage() {
  return (
    <ShoptifyScreen>
      <AnalyticsPanel />
    </ShoptifyScreen>
  );
}
