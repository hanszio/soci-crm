import { ImportDetailClient } from "@/components/lead-imports/detail-client";

export const dynamic = "force-dynamic";

export default async function ImportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ImportDetailClient importId={id} />;
}
