import { DiscountsPanel } from "@/components/shoptify/discounts-panel";
import { ShoptifyScreen } from "@/components/shoptify/shoptify-screen";

export const instant = false;

export default function ShoptifyDiscountsPage() {
  return (
    <ShoptifyScreen>
      <DiscountsPanel />
    </ShoptifyScreen>
  );
}
