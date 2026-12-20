import { CaseDetailClient } from "@/components/case/CaseDetailClient";

export default async function CasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CaseDetailClient caseId={id} />;
}
