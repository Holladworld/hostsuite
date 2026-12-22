import { redirect } from 'next/navigation';

export default async function HelpCentreArticleRedirect({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/knowledge/${encodeURIComponent(slug)}`);
}
