import { FileView } from "@/components/file/file-view";

export const dynamic = "force-dynamic";

export default async function ContactFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FileView contactId={id} />;
}
