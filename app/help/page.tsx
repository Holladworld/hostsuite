import { redirect } from 'next/navigation';

// Keep the new Help Centre URL working while the existing knowledge route remains the content source.

export default function HelpCentrePage() {
  redirect('/knowledge');
}
