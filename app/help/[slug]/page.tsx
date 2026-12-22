import { redirect } from 'next/navigation';

export default async function HelpCentreArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  redirect(`/knowledge/${encodeURIComponent(slug)}`);
}
