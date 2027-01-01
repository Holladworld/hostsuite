'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Camera, CheckCircle2, Loader2, ShieldCheck, UserRound } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase, useAuth } from '@/lib/supabase-client';
import { toast } from 'sonner';

const BUCKET = 'hostsuite-avatars';
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export default function ProfilePage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [company, setCompany] = useState('');
  const [avatarPath, setAvatarPath] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!user) return;
    const metadata = user.user_metadata ?? {};
    setFirstName(typeof metadata.first_name === 'string' ? metadata.first_name : '');
    setLastName(typeof metadata.last_name === 'string' ? metadata.last_name : '');
    setPhone(typeof metadata.phone === 'string' ? metadata.phone : '');
    setCompany(typeof metadata.company_name === 'string' ? metadata.company_name : '');
    setAvatarPath(typeof metadata.avatar_path === 'string' ? metadata.avatar_path : '');
  }, [user]);

  useEffect(() => {
    if (!avatarPath) { setAvatarUrl(null); return; }
    let cancelled = false;
    void supabase.storage.from(BUCKET).createSignedUrl(avatarPath, 60 * 60)
      .then(({ data, error }) => {
        if (cancelled) return;
        setAvatarUrl(error ? null : data?.signedUrl ?? null);
      });
    return () => { cancelled = true; };
  }, [avatarPath]);

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setSaving(true);
    const { error } = await supabase.auth.updateUser({
      data: {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        full_name: [firstName.trim(), lastName.trim()].filter(Boolean).join(' '),
        phone: phone.trim(),
        company_name: company.trim() || null,
      },
    });
    setSaving(false);
    if (error) { toast.error('We could not save your profile. Please try again.'); return; }
    toast.success('Your profile has been updated.');
  }

  async function uploadAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !user) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('Choose a JPG, PNG or WebP image.');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      toast.error('Your profile image must be 2 MB or smaller.');
      return;
    }
    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = user.id + '/avatar.' + extension;
    setUploading(true);
    const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, file, {
      upsert: true,
      cacheControl: '3600',
      contentType: file.type,
    });
    if (uploadError) {
      setUploading(false);
      console.error('[HostSuite] Profile image upload failed:', uploadError);
      toast.error('We could not upload your image. Please try again shortly.');
      return;
    }
    const { error: metadataError } = await supabase.auth.updateUser({ data: { avatar_path: path } });
    if (metadataError) {
      await supabase.storage.from(BUCKET).remove([path]);
      setUploading(false);
      toast.error('Your image uploaded, but we could not save it to your profile.');
      return;
    }
    setAvatarPath(path);
    setUploading(false);
    toast.success('Profile image updated.');
  }

  if (loading) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>;
  if (!user) { router.replace('/portal'); return null; }

  const initials = (firstName.charAt(0) + lastName.charAt(0)).toUpperCase() || 'U';

  return <div className="min-h-screen bg-background">
    <header className="border-b">
      <div className="mx-auto flex min-h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
        <Link href="/portal/dashboard" className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back to dashboard</Link>
        <span className="font-display text-sm font-semibold">Account profile</span>
      </div>
    </header>
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div>
        <p className="text-sm font-medium text-primary">Your account</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight">Profile & personal details</h1>
        <p className="mt-2 text-sm text-muted-foreground">Keep your contact details current so we can manage your services and reach you when needed.</p>
      </div>
      <section className="mt-7 rounded-2xl border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar className="h-20 w-20 border">
            <AvatarImage src={avatarUrl ?? undefined} alt="Your profile photo" />
            <AvatarFallback className="bg-primary/10 text-xl font-semibold text-primary">{initials}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Profile photo</p>
            <p className="mt-1 text-xs text-muted-foreground">JPG, PNG or WebP · 2 MB maximum</p>
            <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => fileInput.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}
              {uploading ? 'Uploading…' : 'Upload photo'}
            </Button>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={uploadAvatar} />
          </div>
        </div>
      </section>

      <form onSubmit={saveProfile} className="mt-5 space-y-5 rounded-2xl border bg-card p-5 sm:p-6">
        <div className="flex items-center gap-2"><UserRound className="h-4 w-4 text-primary" /><h2 className="font-semibold">Personal details</h2></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="profile-first-name">First name</Label><Input id="profile-first-name" autoComplete="given-name" value={firstName} onChange={(event) => setFirstName(event.target.value)} required /></div>
          <div className="space-y-2"><Label htmlFor="profile-last-name">Last name</Label><Input id="profile-last-name" autoComplete="family-name" value={lastName} onChange={(event) => setLastName(event.target.value)} required /></div>
        </div>
        <div className="space-y-2"><Label htmlFor="profile-email">Email address</Label><Input id="profile-email" value={user.email ?? ''} readOnly disabled /><p className="text-xs text-muted-foreground">Your sign-in email is managed through account security.</p></div>
        <div className="space-y-2"><Label htmlFor="profile-phone">Phone number</Label><Input id="profile-phone" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="profile-company">Business or organisation <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="profile-company" autoComplete="organization" value={company} onChange={(event) => setCompany(event.target.value)} /></div>
        <div className="flex justify-end"><Button type="submit" disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save profile</Button></div>
      </form>

      <section id="verification" className="mt-5 rounded-2xl border bg-card p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Identity verification</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">Some services or transactions may require identity or business verification. If verification is needed, HostSuite will request the relevant information securely here. You do not need to submit identity documents unless we ask you to.</p>
            <div className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-muted-foreground"><CheckCircle2 className="h-4 w-4" /> No verification currently requested</div>
          </div>
        </div>
      </section>
    </main>
  </div>;
}
