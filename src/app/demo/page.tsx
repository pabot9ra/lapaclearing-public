import { getPublicBaseUrl } from "@/lib/env";
import { DemoConsole } from "@/components/demo/DemoConsole";

export const dynamic = "force-dynamic";

export default function DemoPage() {
  const publicBaseUrl = getPublicBaseUrl();
  return <DemoConsole initialPublicBaseUrl={publicBaseUrl} />;
}
